/**
 * M-5 / M-6: migraciones numeradas, healthcheck con base de datos y rate limit compartido
 * entre instancias.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-'.padEnd(48, 'x');
process.env.APP_URL = 'https://app.example.com';

const { createApp } = await import('../app.js');
const { db, migrate } = await import('../db.js');

const repoRoot = join(import.meta.dirname, '..', '..');

/** Arranca db.ts en otro proceso contra una base PGlite en disco y devuelve lo que imprima `script`. */
function runAgainst(dataDir: string, script: string) {
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
    cwd: repoRoot,
    env: {
      PATH: process.env.PATH ?? '',
      DOTENV_CONFIG_PATH: 'no-existe.env',
      NODE_ENV: 'development',
      JWT_SECRET: 'a'.repeat(48),
      DATABASE_PATH: dataDir,
    },
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(run.status, 0, run.stderr || `terminó con ${run.signal}`);
  return JSON.parse(run.stdout.trim().split('\n').pop()!);
}

describe('M-6: migraciones numeradas', () => {
  let dataDir = '';
  before(() => {
    // Una base como la de producción hoy: creada con el schema.sql anterior y con datos.
    // Se crea en otro proceso: una segunda instancia de PGlite en este proceso se cuelga.
    dataDir = mkdtempSync(join(tmpdir(), 'apoyandotec-mig-'));
    const fixture = join(import.meta.dirname, 'fixtures', 'schema-antes-de-migraciones.sql');
    runAgainst(dataDir, `
      const { readFileSync } = await import('node:fs');
      const { PGlite } = await import('@electric-sql/pglite');
      const legacy = new PGlite(process.env.DATABASE_PATH);
      await legacy.exec(readFileSync(${JSON.stringify(fixture)}, 'utf8'));
      await legacy.exec(\`
        INSERT INTO users (id, email, password_hash, full_name) VALUES
          ('00000000-0000-4000-8000-000000000001', 'vieja@example.com', 'x', 'Alumna'),
          ('00000000-0000-4000-8000-000000000002', 'asesor@example.com', 'x', 'Asesor');
        INSERT INTO tutor_profiles (id, created_by_id, full_name, hourly_rate)
          VALUES ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000002', 'Ing. Viejo', 200);
        INSERT INTO bookings (created_by_id, tutor_id, tutor_name, date, hours, total_amount, platform_commission, status, stripe_session_id)
          VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000aa', 'Ing. Viejo', '2026-12-01', 1, 200, 30, 'confirmed', 'cs_old');
        INSERT INTO prof_insights (created_by_id, subject_id, kind, title, body)
          VALUES ('00000000-0000-4000-8000-000000000001', 'calculo', 'tip', 'Tip viejo', 'Texto libre');
      \`);
      await legacy.close();
      console.log('{}');
    `);
  });
  after(() => rmSync(dataDir, { recursive: true, force: true }));

  it('una base creada con el schema.sql anterior se actualiza sin perder datos', () => {
    const result = runAgainst(dataDir, `
      const { db } = await import('./server/db.ts');
      const versions = (await db.query('SELECT version FROM schema_migrations ORDER BY version')).map((r) => r.version);
      const users = (await db.query('SELECT count(*)::int AS n FROM users'))[0].n;
      const booking = (await db.query("SELECT status, stripe_session_id FROM bookings"))[0];
      const columns = (await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name IN ('email_verified_at', 'ai_calls_today')")).length;
      const insights = (await db.query('SELECT count(*)::int AS n FROM prof_insights'))[0].n;
      let restrict = 'no';
      try { await db.query("DELETE FROM tutor_profiles WHERE id = '00000000-0000-4000-8000-0000000000aa'"); } catch { restrict = 'si'; }
      await db.query("UPDATE bookings SET status = 'awaiting_payment'");
      await db.close(); // PGlite deja la carpeta en estado sucio si el proceso sale sin cerrar
      console.log(JSON.stringify({ versions, users, booking, columns, restrict, insights }));
    `);
    assert.deepEqual(result.versions, ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010']);
    assert.equal(result.users, 2, 'los usuarios siguen ahí');
    assert.deepEqual(result.booking, { status: 'confirmed', stripe_session_id: 'cs_old' });
    assert.equal(result.columns, 2, 'las columnas nuevas de users existen');
    assert.equal(result.restrict, 'si', 'la FK nueva impide borrar un asesor con reservas');
    assert.equal(result.insights, 1, 'los tips viejos de Cátedra se conservan hasta exportarlos (Fase 2)');
  });

  it('volver a arrancar no aplica nada otra vez', () => {
    const result = runAgainst(dataDir, `
      const { db, migrate } = await import('./server/db.ts');
      const again = await migrate();
      const rows = (await db.query('SELECT count(*)::int AS n FROM schema_migrations'))[0].n;
      await db.close();
      console.log(JSON.stringify({ again, rows }));
    `);
    assert.deepEqual(result, { again: [], rows: 10 });
  });

  it('dos arranques simultáneos sobre la misma base aplican cada migración una sola vez', async () => {
    await db.query('DELETE FROM schema_migrations WHERE version = $1', ['003']);
    await db.query('DROP TABLE rate_limit_hits');
    const [a, b] = await Promise.all([migrate(), migrate()]);
    assert.deepEqual([...a, ...b], ['003_rate_limits.sql'], 'solo uno de los dos la aplica');
    const rows = await db.query('SELECT version FROM schema_migrations ORDER BY version');
    assert.deepEqual(rows.map((r) => r.version), ['001', '002', '003', '004', '005', '006', '007', '008', '009', '010']);
  });
});

describe('M-6: el rate limit se comparte entre instancias', () => {
  it('los fallos de login en una instancia cuentan en la otra', async () => {
    const servers = [createApp().listen(0), createApp().listen(0)];
    try {
      const urls = servers.map((s) => `http://127.0.0.1:${(s.address() as AddressInfo).port}`);
      const login = (i: number) =>
        fetch(`${urls[i]}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'objetivo@example.com', password: 'mala-clave-123' }),
        }).then((r) => r.status);
      const statuses: number[] = [];
      for (let i = 0; i < 8; i += 1) statuses.push(await login(i % 2)); // límite: 8 fallos por IP + cuenta
      assert.deepEqual(statuses, Array(8).fill(401));
      assert.equal(await login(0), 429);
      assert.equal(await login(1), 429, 'la otra instancia ve el mismo contador');
    } finally {
      for (const s of servers) s.close();
    }
  });
});

describe('M-5: healthcheck', () => {
  it('responde 200 con la base viva y 503 en menos de 3 s si se cae; /api/live no depende de ella', async () => {
    const server = createApp().listen(0);
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      assert.equal((await fetch(`${url}/api/health`)).status, 200);
      await db.close(); // simula Postgres caído (va al final: después no hay base)
      const started = Date.now();
      const down = await fetch(`${url}/api/health`);
      assert.equal(down.status, 503);
      assert.ok(Date.now() - started < 3_000);
      assert.equal((await fetch(`${url}/api/live`)).status, 200);
    } finally {
      server.close();
    }
  });
});

describe('Fase 6: operación (B-11, B-14, retención)', () => {
  it('el x-request-id del proxy se respeta y vuelve en la respuesta', async () => {
    const server = createApp().listen(0);
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const reply = await fetch(`${url}/api/live`, { headers: { 'x-request-id': 'railway-abc-123' } });
      assert.equal(reply.headers.get('x-request-id'), 'railway-abc-123');
      const generated = await fetch(`${url}/api/live`);
      assert.match(generated.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
    } finally {
      server.close();
    }
  });

  it('el servidor compilado (node, sin tsx) aplica las migraciones', () => {
    // Dentro del repo (node_modules/.cache): el build necesita resolver las dependencias de node_modules.
    mkdirSync(join(repoRoot, 'node_modules', '.cache'), { recursive: true });
    const out = mkdtempSync(join(repoRoot, 'node_modules', '.cache', 'build-'));
    try {
      const tsc = spawnSync(process.execPath, [join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json', '--outDir', out], { cwd: repoRoot, encoding: 'utf8' });
      assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
      const copy = spawnSync(process.execPath, ['scripts/copy-migrations.mjs', out], { cwd: repoRoot, encoding: 'utf8' });
      assert.equal(copy.status, 0, copy.stderr);
      const dbUrl = new URL(`file:///${join(out, 'server', 'db.js').replace(/\\/g, '/')}`).href;
      const run = spawnSync(process.execPath, ['--input-type=module', '-e', `const { db } = await import(${JSON.stringify(dbUrl)});
        const n = (await db.query('SELECT count(*)::int AS n FROM schema_migrations'))[0].n; await db.close(); console.log(n);`], {
        cwd: repoRoot,
        env: { PATH: process.env.PATH ?? '', DOTENV_CONFIG_PATH: 'no-existe.env', NODE_ENV: 'test', JWT_SECRET: 'a'.repeat(48) },
        encoding: 'utf8',
      });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(Number(run.stdout.trim().split('\n').pop()), 10);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

});
