import type { Email } from '../domain/emails';

export interface IdempotencyStore {
  /** Reserva o messageId. Devolve false se ele já foi reservado antes. */
  claim(messageId: string): Promise<boolean>;
  release(messageId: string): Promise<void>;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}
