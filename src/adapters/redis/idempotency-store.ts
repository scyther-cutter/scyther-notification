import type { ClaimResult, IdempotencyStore } from '../../app/ports';

/** Subconjunto do RedisClient do Bun usado aqui. */
export type RedisCommander = { send(command: string, args: string[]): Promise<unknown> };

type Ttls = {
  /** Quanto tempo uma mensagem enviada fica marcada como enviada. */
  ttlSeconds: number;
  /** Quanto tempo dura a reserva de um envio em curso. Precisa passar do tempo máximo de envio. */
  pendingTtlSeconds: number;
};

const key = (messageId: string) => `notification:${messageId}`;

/**
 * Dois estados por messageId: pending (envio em curso, TTL curto) e sent (TTL longo). Se o
 * processo morrer no meio do envio, a reserva pending expira e a redelivery envia de novo.
 */
export class RedisIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly redis: RedisCommander,
    private readonly ttls: Ttls,
  ) {}

  async claim(messageId: string): Promise<ClaimResult> {
    const reply = await this.redis.send('SET', [
      key(messageId),
      'pending',
      'NX',
      'EX',
      String(this.ttls.pendingTtlSeconds),
    ]);
    if (reply === 'OK') return 'claimed';
    const current = await this.redis.send('GET', [key(messageId)]);
    return current === 'sent' ? 'done' : 'in_flight';
  }

  async markDone(messageId: string): Promise<void> {
    await this.redis.send('SET', [key(messageId), 'sent', 'EX', String(this.ttls.ttlSeconds)]);
  }

  async release(messageId: string): Promise<void> {
    await this.redis.send('DEL', [key(messageId)]);
  }
}
