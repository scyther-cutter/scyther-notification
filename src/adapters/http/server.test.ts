import { afterEach, describe, expect, test } from 'bun:test';
import { createMetrics } from '../../observability/metrics';
import { startHttpServer } from './server';

let ready = false;
const metrics = createMetrics();
const server = startHttpServer({ port: 0, ready: () => ready, registry: metrics.registry });
const url = (path: string) => `http://localhost:${server.port}${path}`;

afterEach(() => {
  ready = false;
});

describe('operations server', () => {
  test('/healthz answers 200', async () => {
    expect((await fetch(url('/healthz'))).status).toBe(200);
  });

  test('/readyz answers 503 when not ready', async () => {
    expect((await fetch(url('/readyz'))).status).toBe(503);
  });

  test('/readyz answers 200 when ready', async () => {
    ready = true;
    expect((await fetch(url('/readyz'))).status).toBe(200);
  });

  test('/metrics exposes the service metrics', async () => {
    metrics.messages.inc({ type: 'evt.video.failed', result: 'sent' });
    const response = await fetch(url('/metrics'));

    expect(response.headers.get('content-type')).toContain('text/plain');
    const body = await response.text();
    expect(body).toContain('scyther_notification_messages_total');
    expect(body).toContain('scyther_notification_send_duration_seconds');
  });

  test('any other route answers 404', async () => {
    expect((await fetch(url('/x'))).status).toBe(404);
  });

  test('stop shuts the server down', async () => {
    const other = startHttpServer({ port: 0, ready: () => true, registry: metrics.registry });
    await other.stop();
    await expect(fetch(`http://localhost:${other.port}/healthz`)).rejects.toThrow();
  });
});
