import type { IdempotencyStore } from '../../app/ports';

/** Subconjunto do RedisClient do Bun usado aqui. */
export type RedisCommander = { send(command: string, args: string[]): Promise<unknown> };

const key = (messageId: string) => `notification:${messageId}`;

export class RedisIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly redis: RedisCommander,
    private readonly ttlSeconds: number,
  ) {}

  async claim(messageId: string): Promise<boolean> {
    const reply = await this.redis.send('SET', [
      key(messageId),
      '1',
      'NX',
      'EX',
      String(this.ttlSeconds),
    ]);
    return reply === 'OK';
  }

  async release(messageId: string): Promise<void> {
    await this.redis.send('DEL', [key(messageId)]);
  }
}
