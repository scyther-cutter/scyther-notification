import { RedisClient } from 'bun';
import { Consumer } from './adapters/amqp/consumer';
import { connectAmqp, createRepublisher } from './adapters/amqp/connection';
import { startHttpServer } from './adapters/http/server';
import { RedisIdempotencyStore } from './adapters/redis/idempotency-store';
import { createTransport, SmtpMailer } from './adapters/smtp/mailer';
import { NotifyVideoOutcome } from './app/notify-video-outcome';
import { loadConfig } from './config';
import { createLogger } from './observability/logger';
import { createMetrics } from './observability/metrics';
import { startTracing } from './observability/tracing';

const config = loadConfig(process.env);
const tracing = startTracing('scyther-notification', config.otlpEndpoint);
const log = createLogger(config.logLevel);
const metrics = createMetrics();

const redis = new RedisClient(config.redisUrl);
await redis.connect();
const transport = createTransport(config.smtp);
const amqp = await connectAmqp(config.amqpUrl, config.amqpPrefetch);

const consumer = new Consumer({
  channel: amqp.channel,
  republish: createRepublisher(amqp.confirmChannel),
  queue: config.amqpQueue,
  useCase: new NotifyVideoOutcome({
    store: new RedisIdempotencyStore(redis, config.idempotencyTtlSeconds),
    mailer: new SmtpMailer(transport, config.mailFrom),
    webBaseUrl: config.webBaseUrl,
  }),
  metrics,
  log,
});

const http = startHttpServer({
  port: config.httpPort,
  ready: () => consumer.isConsuming() && redis.connected,
  registry: metrics.registry,
});

let shuttingDown = false;

async function shutdown(signal: string, exitCode: number) {
  if (shuttingDown) return;
  shuttingDown = true;
  log.info({ signal }, 'desligando');
  await consumer.stop(config.shutdownTimeoutMs);
  // Fechar a conexão devolve para a fila o que ainda não teve ack.
  await amqp.connection.close().catch(() => undefined);
  redis.close();
  transport.close();
  await http.stop();
  await tracing.shutdown();
  process.exit(exitCode);
}

// Sem reconexão: se o broker cair, o processo sai e o orquestrador reinicia (como o worker).
amqp.connection.on('close', () => {
  if (!shuttingDown) {
    log.error({}, 'conexão com o RabbitMQ fechada');
    void shutdown('amqp-close', 1);
  }
});
amqp.connection.on('error', (err: Error) =>
  log.error({ err: err.message }, 'erro na conexão com o RabbitMQ'),
);

process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('SIGINT', () => void shutdown('SIGINT', 0));

await consumer.start();
log.info({ port: http.port, queue: config.amqpQueue }, 'scyther-notification no ar');
