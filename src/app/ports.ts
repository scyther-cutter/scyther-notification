import type { Email } from '../domain/emails';

/**
 * claimed: reservado agora, pode enviar.
 * done: já foi enviado antes (duplicata).
 * in_flight: outro envio está em curso, ou um processo morreu no meio dele e a reserva ainda
 * não expirou.
 */
export type ClaimResult = 'claimed' | 'done' | 'in_flight';

export interface IdempotencyStore {
  claim(messageId: string): Promise<ClaimResult>;
  markDone(messageId: string): Promise<void>;
  release(messageId: string): Promise<void>;
}

export interface Mailer {
  send(email: Email): Promise<void>;
}
