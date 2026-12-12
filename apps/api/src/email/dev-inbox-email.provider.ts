import { Injectable } from '@nestjs/common';
import { canonicalizeEmail, type DevEmailMessage } from '@splitwiser/shared';
import { generateEntityId } from '../common/constants.js';
import type { IEmailProvider, SendEmailInput } from './email.interface.js';

const MAX_INBOX_MESSAGES = 200;

@Injectable()
export class DevInboxEmailProvider implements IEmailProvider {
  private readonly messages: DevEmailMessage[] = [];

  async sendEmail(input: SendEmailInput): Promise<DevEmailMessage> {
    const message: DevEmailMessage = {
      id: generateEntityId('eml'),
      to: canonicalizeEmail(input.to),
      subject: input.subject,
      body: input.body,
      ...(input.actionUrl !== undefined ? { actionUrl: input.actionUrl } : {}),
      ...(input.token !== undefined ? { token: input.token } : {}),
      sentAt: new Date().toISOString(),
    };

    this.messages.unshift(message);
    if (this.messages.length > MAX_INBOX_MESSAGES) {
      this.messages.length = MAX_INBOX_MESSAGES;
    }

    if (process.env.NODE_ENV !== 'test') {
      console.log(
        `[DevInbox] To: ${message.to} | Subject: ${message.subject}${
          message.actionUrl ? ` | Link: ${message.actionUrl}` : ''
        }`,
      );
    }

    return message;
  }

  listInbox(email?: string): DevEmailMessage[] {
    if (!email || email.trim().length === 0) {
      return [...this.messages];
    }
    const target = canonicalizeEmail(email);
    return this.messages.filter((m) => m.to === target);
  }

  clearInbox(): void {
    this.messages.length = 0;
  }
}
