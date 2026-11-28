import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env";
import { logger } from "../lib/logger";

let tx: Transporter | null = null;
const transport = () => (tx ??= nodemailer.createTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_PORT === 465, auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined }));

export const appUrl = () => (env.APP_URL ?? env.WEB_ORIGIN.split(",")[0]).trim().replace(/\/+$/, "");

/** Sends an email. Without SMTP settings nothing is sent and the text goes to the server log (handy while testing). Never throws. */
export async function sendMail(to: string, subject: string, text: string): Promise<boolean> {
  if (!env.SMTP_HOST) { logger.warn("email not configured (SMTP_HOST empty); message not sent", { to, subject, text }); return false; }
  try { await transport().sendMail({ from: env.MAIL_FROM, to, subject, text }); return true; }
  catch (e: any) { logger.error("email failed", { to, subject, error: String(e?.message ?? e) }); return false; }
}
