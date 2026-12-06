import { RedisClient } from 'bun';
import { Consumer, type Log } from './adapters/amqp/consumer';
import { connectAmqp, createRepublisher } from './adapters/amqp/connection';
import { startHttpServer } from './adapters/http/server';
import { RedisIdempotencyStore } from './adapters/redis/idempotency-store';
import { createTransport, SmtpMailer } from './adapters/smtp/mailer';
import { NotifyVideoOutcome } from './app/notify-video-outcome';
import type { Config } from './config';
import { createMetrics } from './observability/metrics';

export type Service = {
  httpPort: number;
  isReady(): boolean;
  /** Para de consumir, espera os envios em curso e fecha as conexões. */
  stop(): Promise<void>;
  /** Chamado se o RabbitMQ ou o Redis caírem de vez fora de um stop(). */
  onConnectionLost(listener: () => void): void;
};

// Precisa passar do tempo máximo de um envio (timeouts do SMTP somam 40 s).
const PENDING_TTL_SECONDS = 120;

export async function startService(config: Config, log: Log): Promise<Service> {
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
      store: new RedisIdempotencyStore(redis, {
        ttlSeconds: config.idempotencyTtlSeconds,
        pendingTtlSeconds: PENDING_TTL_SECONDS,
      }),
      mailer: new SmtpMailer(transport, config.mailFrom),
      webBaseUrl: config.webBaseUrl,
    }),
    metrics,
    log,
    onCancel: () => connectionLost('consumidor cancelado pelo broker'),
  });
  const isReady = () => consumer.isConsuming() && redis.connected;
  const http = startHttpServer({
    port: config.httpPort,
    ready: isReady,
    registry: metrics.registry,
  });

  let stopping = false;
  const lostListeners: (() => void)[] = [];
  amqp.connection.on('error', (err: Error) =>
    log.error({ err: err.message }, 'erro na conexão com o RabbitMQ'),
  );
  function connectionLost(reason: string) {
    if (stopping) return;
    log.error({ reason }, 'dependência perdida, encerrando');
    for (const listener of lostListeners) listener();
  }
  amqp.connection.on('close', () => connectionLost('conexão com o RabbitMQ fechada'));
  // O cliente do Bun só chama onclose depois de esgotar as tentativas de reconexão.
  // oxlint-disable-next-line unicorn/prefer-add-event-listener -- RedisClient só expõe onclose
  redis.onclose = () => connectionLost('conexão com o Redis perdida');

  await consumer.start();

  return {
    httpPort: http.port,
    isReady,
    onConnectionLost: (listener) => void lostListeners.push(listener),
    async stop() {
      if (stopping) return;
      stopping = true;
      await consumer.stop(config.shutdownTimeoutMs);
      // Fechar a conexão devolve para a fila o que ainda não teve ack.
      await amqp.connection.close().catch(() => undefined);
      redis.close();
      transport.close();
      await http.stop();
    },
  };
}
