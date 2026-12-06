import { describe, expect, test } from 'bun:test';
import { RedisIdempotencyStore, type RedisCommander } from './idempotency-store';

class FakeRedis implements RedisCommander {
  calls: [string, string[]][] = [];
  replies: unknown[] = [];
  async send(command: string, args: string[]) {
    this.calls.push([command, args]);
    return this.replies.length > 0 ? this.replies.shift() : 'OK';
  }
}

const store = (redis: RedisCommander) =>
  new RedisIdempotencyStore(redis, { ttlSeconds: 60, pendingTtlSeconds: 120 });

describe('RedisIdempotencyStore', () => {
  test('reserva como pending com SET NX e TTL curto', async () => {
    const redis = new FakeRedis();

    expect(await store(redis).claim('abc')).toBe('claimed');
    expect(redis.calls).toEqual([['SET', ['notification:abc', 'pending', 'NX', 'EX', '120']]]);
  });

  test('chave já marcada como enviada é duplicata', async () => {
    const redis = new FakeRedis();
    redis.replies = [null, 'sent'];

    expect(await store(redis).claim('abc')).toBe('done');
    expect(redis.calls[1]).toEqual(['GET', ['notification:abc']]);
  });

  test('chave pending é envio em curso', async () => {
    const redis = new FakeRedis();
    redis.replies = [null, 'pending'];

    expect(await store(redis).claim('abc')).toBe('in_flight');
  });

  test('marca como enviada com o TTL longo', async () => {
    const redis = new FakeRedis();

    await store(redis).markDone('abc');

    expect(redis.calls).toEqual([['SET', ['notification:abc', 'sent', 'EX', '60']]]);
  });

  test('libera com DEL', async () => {
    const redis = new FakeRedis();

    await store(redis).release('abc');

    expect(redis.calls).toEqual([['DEL', ['notification:abc']]]);
  });
});
