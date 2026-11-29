import { config } from './config.js';

export interface Mail {
  kind: 'reset' | 'verify' | 'tutor_request';
  to: string;
  subject: string;
  text: string;
  html: string;
  /** El enlace del correo, aparte, para que las pruebas lo lean sin parsear el texto. */
  link: string;
}
export type MailTransport = (mail: Mail) => Promise<void>;

export const mailConfigured = Boolean(config.mail.apiKey && config.mail.from);

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/** Proveedor por defecto: Resend (API HTTP, sin dependencias). Sustituible en un solo lugar. */
const resendTransport: MailTransport = async (mail) => {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.mail.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ from: config.mail.from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`El proveedor de correo respondió ${response.status}`);
};

/** Solo desarrollo: el enlace va a la consola del servidor, JAMÁS a la respuesta HTTP. */
const consoleTransport: MailTransport = async (mail) => {
  console.info(`[dev] Correo "${mail.kind}" para ${mail.to}: ${mail.link}`);
};

let transport: MailTransport | null = mailConfigured
  ? resendTransport
  : config.isDevelopment && !config.isTest
    ? consoleTransport
    : null;

/** Permite inyectar un transporte falso en las pruebas. */
export function setMailTransport(next: MailTransport | null): void {
  transport = next;
}

export const canSendMail = () => transport !== null;

async function send(mail: Mail): Promise<void> {
  if (!transport) throw new Error('No hay proveedor de correo configurado.');
  await transport(mail);
}

export function sendPasswordResetEmail(to: string, resetUrl: string): Promise<void> {
  const safeUrl = escapeHtml(resetUrl);
  return send({
    kind: 'reset',
    to,
    link: resetUrl,
    subject: 'Restablece tu contraseña de ApoyandoTec',
    text: `Recibimos una solicitud para restablecer tu contraseña.\n\nAbre este enlace (vence en 30 minutos):\n${resetUrl}\n\nSi no fuiste tú, ignora este mensaje.`,
    html: `<p>Recibimos una solicitud para restablecer tu contraseña.</p><p><a href="${safeUrl}">Restablecer contraseña</a> (vence en 30 minutos).</p><p>Si no fuiste tú, ignora este mensaje.</p>`,
  });
}

export function sendVerificationEmail(to: string, verifyUrl: string): Promise<void> {
  const safeUrl = escapeHtml(verifyUrl);
  return send({
    kind: 'verify',
    to,
    link: verifyUrl,
    subject: 'Confirma tu correo de ApoyandoTec',
    text: `Confirma tu correo para usar Profe Bot.\n\nAbre este enlace (vence en 24 horas):\n${verifyUrl}\n\nSi no creaste una cuenta, ignora este mensaje.`,
    html: `<p>Confirma tu correo para usar Profe Bot.</p><p><a href="${safeUrl}">Confirmar mi correo</a> (vence en 24 horas).</p><p>Si no creaste una cuenta, ignora este mensaje.</p>`,
  });
}

/** Aviso al asesor de una solicitud de asesoría (C-1, paso 4). El alumno aceptó compartir su correo. */
export function sendTutorRequestEmail(
  to: string,
  request: { subject: string; date: string; hours: number; studentEmail: string; link: string },
): Promise<void> {
  const subject = escapeHtml(request.subject || 'una materia');
  const student = escapeHtml(request.studentEmail);
  return send({
    kind: 'tutor_request',
    to,
    link: request.link,
    subject: 'Tienes una solicitud de asesoría en ApoyandoTec',
    text: `Un alumno te pidió una asesoría de ${request.subject || 'una materia'} para el ${request.date} (${request.hours} h).

Escríbele para ponerse de acuerdo: ${request.studentEmail}

Ve tus solicitudes en ${request.link}`,
    html: `<p>Un alumno te pidió una asesoría de <strong>${subject}</strong> para el ${escapeHtml(request.date)} (${request.hours} h).</p><p>Escríbele para ponerse de acuerdo: <a href="mailto:${student}">${student}</a></p><p><a href="${escapeHtml(request.link)}">Ver mis solicitudes</a></p>`,
  });
}
