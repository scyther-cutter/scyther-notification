import { loadConfig } from './config';
import { createLogger } from './observability/logger';
import { startTracing } from './observability/tracing';
import { startService } from './service';

const config = loadConfig(process.env);
const tracing = startTracing('scyther-notification', config.otlpEndpoint);
const log = createLogger(config.logLevel);
const service = await startService(config, log);

async function shutdown(reason: string, exitCode: number) {
  log.info({ reason }, 'desligando');
  await service.stop();
  await tracing.shutdown();
  process.exit(exitCode);
}

// Sem reconexão: se o broker cair, o processo sai e o orquestrador reinicia (como o worker).
service.onConnectionLost(() => void shutdown('amqp-close', 1));
process.on('SIGTERM', () => void shutdown('SIGTERM', 0));
process.on('SIGINT', () => void shutdown('SIGINT', 0));

log.info({ port: service.httpPort, queue: config.amqpQueue }, 'scyther-notification no ar');
