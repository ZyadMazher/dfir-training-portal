import nodemailer, { type Transporter } from "nodemailer";
import { config } from "../config.js";
import { logger } from "./logger.js";

let transport: Transporter | null = null;

function getTransport(): Transporter {
  transport ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.secure,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  return transport;
}

/** Sends one email through the company SMTP relay. Without SMTP (development only) the message is logged. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  if (!config.smtp.host) {
    if (config.isProduction) throw new Error("SMTP is not configured");
    logger.info("dev_mail_not_sent", { to, subject, text });
    return;
  }
  await getTransport().sendMail({ from: config.smtp.from, to, subject, text });
}
