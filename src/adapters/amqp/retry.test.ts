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
  test('sem header é a primeira tentativa', () => {
    expect(readAttempt(undefined)).toBe(1);
    expect(readAttempt({})).toBe(1);
  });

  test('lê número e string', () => {
    expect(readAttempt({ [ATTEMPT_HEADER]: 2 })).toBe(2);
    expect(readAttempt({ [ATTEMPT_HEADER]: '3' })).toBe(3);
  });

  test('valor inválido vira 1', () => {
    expect(readAttempt({ [ATTEMPT_HEADER]: 'abc' })).toBe(1);
    expect(readAttempt({ [ATTEMPT_HEADER]: 0 })).toBe(1);
  });
});
