import { z } from 'zod';

const port = z.coerce.number().int().min(1).max(65535);
const positiveInt = z.coerce.number().int().positive();

const schema = z.object({
  AMQP_URL: z.string().min(1),
  AMQP_QUEUE: z.string().min(1).default('scyther-notification.inbox'),
  AMQP_PREFETCH: positiveInt.default(10),
  REDIS_URL: z.string().min(1),
  IDEMPOTENCY_TTL_SECONDS: positiveInt.default(604800),
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: port.default(1025),
  SMTP_SECURE: z.enum(['true', 'false']).default('false'),
  SMTP_USER: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  MAIL_FROM: z.string().min(1),
  WEB_BASE_URL: z.url(),
  HTTP_PORT: port.default(8080),
  SHUTDOWN_TIMEOUT_SECONDS: positiveInt.default(30),
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
});

export type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
};

export type Config = {
  amqpUrl: string;
  amqpQueue: string;
  amqpPrefetch: number;
  redisUrl: string;
  idempotencyTtlSeconds: number;
  smtp: SmtpConfig;
  mailFrom: string;
  webBaseUrl: string;
  httpPort: number;
  shutdownTimeoutMs: number;
  logLevel: string;
  otlpEndpoint?: string;
};

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`invalid configuration: ${fields}`);
  }
  const e = parsed.data;

  const smtp: SmtpConfig = {
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_SECURE === 'true',
  };
  if (e.SMTP_USER) smtp.user = e.SMTP_USER;
  if (e.SMTP_PASSWORD) smtp.password = e.SMTP_PASSWORD;

  const config: Config = {
    amqpUrl: e.AMQP_URL,
    amqpQueue: e.AMQP_QUEUE,
    amqpPrefetch: e.AMQP_PREFETCH,
    redisUrl: e.REDIS_URL,
    idempotencyTtlSeconds: e.IDEMPOTENCY_TTL_SECONDS,
    smtp,
    mailFrom: e.MAIL_FROM,
    webBaseUrl: withoutTrailingSlashes(e.WEB_BASE_URL),
    httpPort: e.HTTP_PORT,
    shutdownTimeoutMs: e.SHUTDOWN_TIMEOUT_SECONDS * 1000,
    logLevel: e.LOG_LEVEL,
  };
  if (e.OTEL_EXPORTER_OTLP_ENDPOINT)
    config.otlpEndpoint = withoutTrailingSlashes(e.OTEL_EXPORTER_OTLP_ENDPOINT);
  return config;
}

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
}
