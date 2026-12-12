import type { DevEmailMessage } from '@splitwiser/shared';

export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');

export interface SendEmailInput {
  to: string;
  subject: string;
  body: string;
  actionUrl?: string;
  token?: string;
}

export interface IEmailProvider {
  sendEmail(input: SendEmailInput): Promise<DevEmailMessage>;
  listInbox(email?: string): DevEmailMessage[];
  clearInbox(): void;
}
