import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type SendMailOptions, type Transporter } from 'nodemailer';
import type { Environment } from '../config/environment';

@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly smtp: Transporter;
  private readonly from: string;

  constructor(config: ConfigService<Environment, true>) {
    const user = config.get('SMTP_USER', { infer: true });
    const pass = config.get('SMTP_PASSWORD', { infer: true });
    const secure = config.get('SMTP_SECURE', { infer: true });
    this.from = config.get('SMTP_FROM', { infer: true });
    this.smtp = nodemailer.createTransport({
      host: config.get('SMTP_HOST', { infer: true }),
      port: config.get('SMTP_PORT', { infer: true }),
      secure,
      requireTLS: Boolean(user) && !secure,
      auth: user && pass ? { user, pass } : undefined,
      connectionTimeout: 3_000,
      greetingTimeout: 3_000,
      socketTimeout: 5_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async send(message: Pick<SendMailOptions, 'to' | 'subject' | 'text' | 'attachments'>): Promise<void> {
    const result = await this.smtp.sendMail({ from: this.from, ...message });
    if (!result.accepted?.length) throw new Error('SMTP did not accept the recipient');
  }

  onModuleDestroy(): void {
    this.smtp.close();
  }
}
