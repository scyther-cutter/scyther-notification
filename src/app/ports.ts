import type { Email } from '../domain/emails';

export type ClaimResult = 'claimed' | 'done' | 'in_flight';

export interface IdempotencyStore {
  claim(messageId: string): Promise<ClaimResult>;
  markDone(messageId: string): Promise<void>;
  release(messageId: string): Promise<void>;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}
