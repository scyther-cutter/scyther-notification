import { describe, expect, test } from 'bun:test';
import { RedisIdempotencyStore, type RedisCommander } from './idempotency-store';

class FakeRedis implements RedisCommander {
  calls: [string, string[]][] = [];
  reply: unknown = 'OK';
  async send(command: string, args: string[]) {
    this.calls.push([command, args]);
    return this.reply;
  }
}

describe('RedisIdempotencyStore', () => {
  test('reserva com SET NX EX e a chave notification:{id}', async () => {
    const redis = new FakeRedis();

    expect(await new RedisIdempotencyStore(redis, 60).claim('abc')).toBe(true);
    expect(redis.calls).toEqual([['SET', ['notification:abc', '1', 'NX', 'EX', '60']]]);
  });

  test('devolve false quando a chave já existe', async () => {
    const redis = new FakeRedis();
    redis.reply = null;

    expect(await new RedisIdempotencyStore(redis, 60).claim('abc')).toBe(false);
  });

  test('libera com DEL', async () => {
    const redis = new FakeRedis();

    await new RedisIdempotencyStore(redis, 60).release('abc');

    expect(redis.calls).toEqual([['DEL', ['notification:abc']]]);
  });
});
