import { describe, expect, test } from 'bun:test';
import completedExample from '../../contracts/examples/evt.video.completed.json';
import failedExample from '../../contracts/examples/evt.video.failed.json';
import processExample from '../../contracts/examples/cmd.video.process.json';
import { decodeEvent, InvalidMessageError } from './events';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('decodeEvent', () => {
  test('decodes evt.video.completed', () => {
    const event = decodeEvent(encode(completedExample));

    expect(event.type).toBe('evt.video.completed');
    expect(event.messageId).toBe(completedExample.messageId);
    expect(event.payload.userEmail).toBe('lucas@example.com');
  });

  test('decodes evt.video.failed from a string', () => {
    const event = decodeEvent(JSON.stringify(failedExample));

    expect(event.type).toBe('evt.video.failed');
    if (event.type !== 'evt.video.failed') throw new Error('unexpected type');
    expect(event.payload.errorCode).toBe('INVALID_MEDIA');
  });

  test('accepts unknown fields in the envelope and payload', () => {
    const body = {
      ...failedExample,
      novoCampo: 'x',
      payload: { ...failedExample.payload, outroCampo: 1 },
    };

    expect(decodeEvent(encode(body)).type).toBe('evt.video.failed');
  });

  test('accepts an errorCode it does not know yet', () => {
    const body = { ...failedExample, payload: { ...failedExample.payload, errorCode: 'NOVO' } };

    const event = decodeEvent(encode(body));
    if (event.type !== 'evt.video.failed') throw new Error('unexpected type');
    expect(event.payload.errorCode).toBe('NOVO');
  });

  test('rejects a type the notifier does not handle', () => {
    expect(() => decodeEvent(encode(processExample))).toThrow(InvalidMessageError);
  });

  test('rejects broken JSON', () => {
    expect(() => decodeEvent('{not json')).toThrow(InvalidMessageError);
  });

  test('rejects an event without userEmail', () => {
    const { userEmail: _, ...payload } = failedExample.payload;
    expect(() => decodeEvent(encode({ ...failedExample, payload }))).toThrow(InvalidMessageError);
  });
});
