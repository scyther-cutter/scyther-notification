import { describe, expect, test } from 'bun:test';
import completedExample from '../../contracts/examples/evt.video.completed.json';
import failedExample from '../../contracts/examples/evt.video.failed.json';
import processExample from '../../contracts/examples/cmd.video.process.json';
import { decodeEvent, InvalidMessageError } from './events';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

describe('decodeEvent', () => {
  test('decodifica evt.video.completed', () => {
    const event = decodeEvent(encode(completedExample));

    expect(event.type).toBe('evt.video.completed');
    expect(event.messageId).toBe(completedExample.messageId);
    expect(event.payload.userEmail).toBe('lucas@example.com');
  });

  test('decodifica evt.video.failed a partir de string', () => {
    const event = decodeEvent(JSON.stringify(failedExample));

    expect(event.type).toBe('evt.video.failed');
    if (event.type !== 'evt.video.failed') throw new Error('tipo inesperado');
    expect(event.payload.errorCode).toBe('INVALID_MEDIA');
  });

  test('aceita campos desconhecidos no envelope e no payload', () => {
    const body = {
      ...failedExample,
      novoCampo: 'x',
      payload: { ...failedExample.payload, outroCampo: 1 },
    };

    expect(decodeEvent(encode(body)).type).toBe('evt.video.failed');
  });

  test('aceita errorCode que ainda não conhece', () => {
    const body = { ...failedExample, payload: { ...failedExample.payload, errorCode: 'NOVO' } };

    const event = decodeEvent(encode(body));
    if (event.type !== 'evt.video.failed') throw new Error('tipo inesperado');
    expect(event.payload.errorCode).toBe('NOVO');
  });

  test('rejeita tipo que o notifier não trata', () => {
    expect(() => decodeEvent(encode(processExample))).toThrow(InvalidMessageError);
  });

  test('rejeita JSON quebrado', () => {
    expect(() => decodeEvent('{nao é json')).toThrow(InvalidMessageError);
  });

  test('rejeita evento sem userEmail', () => {
    const { userEmail: _, ...payload } = failedExample.payload;
    expect(() => decodeEvent(encode({ ...failedExample, payload }))).toThrow(InvalidMessageError);
  });
});
