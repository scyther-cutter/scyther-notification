import { describe, expect, test } from 'bun:test';
import { loadConfig } from './config';

const required = {
  AMQP_URL: 'amqp://scyther:scyther@localhost:5672',
  REDIS_URL: 'redis://localhost:6379',
  SMTP_HOST: 'localhost',
  MAIL_FROM: 'Scyther <nao-responda@scyther.local>',
  WEB_BASE_URL: 'http://localhost:5173',
};

describe('loadConfig', () => {
  test('applies the defaults', () => {
    const config = loadConfig(required);

    expect(config.amqpQueue).toBe('scyther-notification.inbox');
    expect(config.amqpPrefetch).toBe(10);
    expect(config.idempotencyTtlSeconds).toBe(604800);
    expect(config.httpPort).toBe(8080);
    expect(config.shutdownTimeoutMs).toBe(30000);
    expect(config.logLevel).toBe('info');
    expect(config.smtp).toEqual({ host: 'localhost', port: 1025, secure: false });
    expect(config.otlpEndpoint).toBeUndefined();
  });

  test('reads the given values', () => {
    const config = loadConfig({
      ...required,
      AMQP_QUEUE: 'outra.fila',
      AMQP_PREFETCH: '4',
      IDEMPOTENCY_TTL_SECONDS: '60',
      SMTP_PORT: '465',
      SMTP_SECURE: 'true',
      SMTP_USER: 'usuario',
      SMTP_PASSWORD: 'senha',
      HTTP_PORT: '9090',
      SHUTDOWN_TIMEOUT_SECONDS: '5',
      LOG_LEVEL: 'debug',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://alloy:4318/',
    });

    expect(config.amqpQueue).toBe('outra.fila');
    expect(config.amqpPrefetch).toBe(4);
    expect(config.idempotencyTtlSeconds).toBe(60);
    expect(config.smtp).toEqual({
      host: 'localhost',
      port: 465,
      secure: true,
      user: 'usuario',
      password: 'senha',
    });
    expect(config.httpPort).toBe(9090);
    expect(config.shutdownTimeoutMs).toBe(5000);
    expect(config.logLevel).toBe('debug');
    expect(config.otlpEndpoint).toBe('http://alloy:4318');
  });

  test.each(['AMQP_URL', 'REDIS_URL', 'SMTP_HOST', 'MAIL_FROM', 'WEB_BASE_URL'])(
    'exige %s',
    (name) => {
      const env: Record<string, string | undefined> = { ...required, [name]: undefined };
      expect(() => loadConfig(env)).toThrow(name);
    },
  );

  test('rejects a port that is not a number', () => {
    expect(() => loadConfig({ ...required, SMTP_PORT: 'abc' })).toThrow('SMTP_PORT');
  });

  test('strips the trailing slash from WEB_BASE_URL', () => {
    expect(loadConfig({ ...required, WEB_BASE_URL: 'https://app.test/' }).webBaseUrl).toBe(
      'https://app.test',
    );
  });
});
