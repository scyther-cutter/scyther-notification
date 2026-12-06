import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import type { Result } from '../adapters/amqp/consumer';

export type Metrics = {
  registry: Registry;
  messages: Counter<'type' | 'result'>;
  sendDuration: Histogram<'type'>;
};

export function createMetrics(): Metrics {
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  return {
    registry,
    messages: new Counter({
      name: 'scyther_notification_messages_total',
      help: 'Mensagens consumidas, por tipo de evento e resultado.',
      labelNames: ['type', 'result'] as const,
      registers: [registry],
    }),
    sendDuration: new Histogram({
      name: 'scyther_notification_send_duration_seconds',
      help: 'Tempo para tratar um evento (idempotência e envio do e-mail).',
      labelNames: ['type'] as const,
      buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
      registers: [registry],
    }),
  };
}

// Garante em tempo de compilação que os resultados do consumidor cabem no rótulo.
export type ResultLabel = Result;
