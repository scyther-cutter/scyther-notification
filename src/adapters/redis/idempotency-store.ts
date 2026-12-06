import type { ClaimResult, IdempotencyStore } from '../../app/ports';

export type RedisCommander = { send(command: string, args: string[]): Promise<unknown> };

type Ttls = {
  ttlSeconds: number;
  pendingTtlSeconds: number;
};

const key = (messageId: string) => `notification:${messageId}`;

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
