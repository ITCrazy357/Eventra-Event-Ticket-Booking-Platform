import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Environment } from '../../../config/environment';
import { VerificationPurpose } from '../../../generated/prisma/client';

@Injectable()
export class AuthMailService {
  private readonly logger = new Logger(AuthMailService.name);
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

  sendAction(email: string, purpose: VerificationPurpose, token: string): void {
    const verify = purpose === VerificationPurpose.VERIFY_EMAIL;
    const subject = verify ? 'Eventra email verification' : 'Eventra password reset';
    const endpoint = verify ? 'verify-email' : 'reset-password';

    void this.smtp.sendMail({
      from: this.from,
      to: email,
      subject,
      text: `Use this one-time code with POST /api/v1/auth/${endpoint}.\n\nCode: ${token}\n`,
    }).catch(() => {
      this.logger.warn(`Unable to deliver ${purpose} email`);
    });
  }
}
