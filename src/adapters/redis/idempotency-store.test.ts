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
  test('claims as pending with SET NX and a short TTL', async () => {
    const redis = new FakeRedis();

    expect(await store(redis).claim('abc')).toBe('claimed');
    expect(redis.calls).toEqual([['SET', ['notification:abc', 'pending', 'NX', 'EX', '120']]]);
  });

  test('a key already marked as sent is a duplicate', async () => {
    const redis = new FakeRedis();
    redis.replies = [null, 'sent'];

    expect(await store(redis).claim('abc')).toBe('done');
    expect(redis.calls[1]).toEqual(['GET', ['notification:abc']]);
  });

  test('a pending key is a send in flight', async () => {
    const redis = new FakeRedis();
    redis.replies = [null, 'pending'];

    expect(await store(redis).claim('abc')).toBe('in_flight');
  });

  test('marks as sent with the long TTL', async () => {
    const redis = new FakeRedis();

    await store(redis).markDone('abc');

    expect(redis.calls).toEqual([['SET', ['notification:abc', 'sent', 'EX', '60']]]);
  });

  test('releases with DEL', async () => {
    const redis = new FakeRedis();

    await store(redis).release('abc');

    expect(redis.calls).toEqual([['DEL', ['notification:abc']]]);
  });
});
