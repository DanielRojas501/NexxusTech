// Las migraciones .sql viajan junto al servidor compilado (db.ts las lee junto a sí mismo).
import { cpSync } from 'node:fs';

const out = process.argv[2] ?? 'dist-server';
cpSync('server/migrations', `${out}/server/migrations`, { recursive: true });
