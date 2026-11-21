import nodemailer from 'nodemailer';
import type { Logger } from '../logger';

export type MailMessage = { to: string; subject: string; text: string };

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/** Development / test transport: nothing leaves the machine. The message is
 * logged (body included, so verification and reset links are clickable in dev)
 * and kept in memory for tests to inspect. */
export class LogMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private readonly logger: Logger) {}
  async send(message: MailMessage): Promise<void> {
    this.sent.push(message);
    this.logger.info({ mail: { subject: message.subject, body: message.text } }, 'mail (not sent: log transport)');
  }
}

export class SmtpMailer implements Mailer {
  private readonly transport;
  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(url);
  }
  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, to: message.to, subject: message.subject, text: message.text });
  }
}
