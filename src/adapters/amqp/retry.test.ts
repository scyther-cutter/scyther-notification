import { describe, expect, test } from 'bun:test';
import { ATTEMPT_HEADER, nextDestination, readAttempt } from './retry';

const QUEUE = 'scyther-notification.inbox';

describe('nextDestination', () => {
  test.each([
    [1, `${QUEUE}.retry.5s`, 2],
    [2, `${QUEUE}.retry.30s`, 3],
    [3, `${QUEUE}.dlq`, 3],
    [7, `${QUEUE}.dlq`, 7],
  ])('tentativa %i falhou → %s (tentativa %i)', (attempt, queue, next) => {
    expect(nextDestination(QUEUE, attempt)).toEqual({ queue, attempt: next });
  });
});

describe('readAttempt', () => {
  test('no header is the first attempt', () => {
    expect(readAttempt(undefined)).toBe(1);
    expect(readAttempt({})).toBe(1);
  });

  test('reads number and string', () => {
    expect(readAttempt({ [ATTEMPT_HEADER]: 2 })).toBe(2);
    expect(readAttempt({ [ATTEMPT_HEADER]: '3' })).toBe(3);
  });

  test('invalid value becomes 1', () => {
    expect(readAttempt({ [ATTEMPT_HEADER]: 'abc' })).toBe(1);
    expect(readAttempt({ [ATTEMPT_HEADER]: 0 })).toBe(1);
  });
});
