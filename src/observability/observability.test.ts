import { describe, expect, test } from 'bun:test';
import { trace } from '@opentelemetry/api';
import { createLogger } from './logger';
import { startTracing } from './tracing';

describe('tracing', () => {
  test('registers the global provider and creates spans with a traceId', async () => {
    const tracing = startTracing('scyther-notification-test');
    const span = trace.getTracer('t').startSpan('s');

    expect(span.spanContext().traceId).not.toBe('00000000000000000000000000000000');
    span.end();
    await tracing.shutdown();
  });
});

describe('logger', () => {
  test('includes traceId and spanId of the active span', async () => {
    const lines: string[] = [];
    const log = createLogger('info', { write: (line: string) => void lines.push(line) });
    const tracing = startTracing('scyther-notification-test');

    trace.getTracer('t').startActiveSpan('s', (span) => {
      log.info({ videoId: 'v' }, 'message');
      span.end();
    });
    await tracing.shutdown();

    const entry = JSON.parse(lines[0] ?? '{}');
    expect(entry.msg).toBe('message');
    expect(entry.videoId).toBe('v');
    expect(entry.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(entry.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(entry.service).toBe('scyther-notification');
  });

  test('without an active span, traceId is left out', () => {
    const lines: string[] = [];
    createLogger('info', { write: (line: string) => void lines.push(line) }).info({}, 'x');

    expect(JSON.parse(lines[0] ?? '{}').traceId).toBeUndefined();
  });
});
