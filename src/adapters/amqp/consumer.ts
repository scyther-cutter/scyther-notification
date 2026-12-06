import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { ConsumeMessage } from 'amqplib';
import { SendFailedError, type NotifyResult } from '../../app/notify-video-outcome';
import { decodeEvent, InvalidMessageError, type VideoEvent } from '../../domain/events';
import { nextDestination, readAttempt } from './retry';

export type ConsumerChannel = {
  consume(
    queue: string,
    onMessage: (msg: ConsumeMessage | null) => void,
    options?: { noAck?: boolean },
  ): Promise<{ consumerTag: string }>;
  ack(msg: ConsumeMessage): void;
  nack(msg: ConsumeMessage, allUpTo?: boolean, requeue?: boolean): void;
  cancel(consumerTag: string): Promise<unknown>;
};

/** Publica a mensagem na fila pela exchange padrão e só resolve depois do confirm. */
export type Republisher = (queue: string, msg: ConsumeMessage, attempt: number) => Promise<void>;

export type Result = NotifyResult | 'retry' | 'dead_letter' | 'invalid' | 'requeued';

export type ConsumerMetrics = {
  messages: { inc(labels: { type: string; result: Result }): void };
  sendDuration: { startTimer(labels: { type: string }): () => unknown };
};

export type Log = {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
};

type Deps = {
  channel: ConsumerChannel;
  republish: Republisher;
  queue: string;
  useCase: { execute(event: VideoEvent): Promise<NotifyResult> };
  metrics: ConsumerMetrics;
  log: Log;
};

const tracer = trace.getTracer('scyther-notification');

export class Consumer {
  private consumerTag?: string;
  private consuming = false;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(private readonly deps: Deps) {}

  async start(): Promise<void> {
    const { consumerTag } = await this.deps.channel.consume(
      this.deps.queue,
      (msg) => this.onMessage(msg),
      { noAck: false },
    );
    this.consumerTag = consumerTag;
    this.consuming = true;
    this.deps.log.info({ queue: this.deps.queue }, 'consumindo');
  }

  isConsuming(): boolean {
    return this.consuming;
  }

  /** Resolve quando não há mensagem em processamento. */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all(this.inFlight);
  }

  async stop(timeoutMs: number): Promise<void> {
    this.consuming = false;
    if (this.consumerTag) {
      // Se o cancel falhar, o canal já caiu e as mensagens sem ack voltam para a fila.
      await this.deps.channel.cancel(this.consumerTag).catch(() => undefined);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const outcome = await Promise.race([this.idle().then(() => 'idle' as const), timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') {
      this.deps.log.warn({ pending: this.inFlight.size }, 'prazo de desligamento vencido');
    }
  }

  private onMessage(msg: ConsumeMessage | null): void {
    if (!msg) {
      this.consuming = false;
      this.deps.log.error({ queue: this.deps.queue }, 'consumidor cancelado pelo broker');
      return;
    }
    const job = this.handle(msg).finally(() => this.inFlight.delete(job));
    this.inFlight.add(job);
  }

  private handle(msg: ConsumeMessage): Promise<void> {
    const headers = (msg.properties.headers ?? {}) as Record<string, unknown>;
    const type = String(msg.properties.type ?? 'unknown');
    const parent = propagation.extract(context.active(), headers);

    return context.with(parent, () =>
      tracer.startActiveSpan(`consume ${type}`, { kind: SpanKind.CONSUMER }, async (span) => {
        try {
          const result = await this.process(msg, headers);
          span.setAttribute('scyther.notification.result', result);
          this.deps.metrics.messages.inc({ type, result });
        } catch (error) {
          span.recordException(error as Error);
          span.setStatus({ code: SpanStatusCode.ERROR });
          throw error;
        } finally {
          span.end();
        }
      }),
    );
  }

  private async process(msg: ConsumeMessage, headers: Record<string, unknown>): Promise<Result> {
    const { channel, log } = this.deps;
    let event: VideoEvent;
    try {
      event = decodeEvent(msg.content);
    } catch (error) {
      if (!(error instanceof InvalidMessageError)) throw error;
      log.error(
        { err: error.message, messageId: msg.properties.messageId },
        'mensagem inválida, enviando para a DLQ',
      );
      channel.nack(msg, false, false);
      return 'invalid';
    }

    const attempt = readAttempt(headers);
    const ctx = {
      messageId: event.messageId,
      videoId: event.payload.videoId,
      type: event.type,
      attempt,
    };
    const stopTimer = this.deps.metrics.sendDuration.startTimer({ type: event.type });
    try {
      const result = await this.deps.useCase.execute(event);
      channel.ack(msg);
      log.info(
        { ...ctx, result },
        result === 'sent' ? 'e-mail enviado' : 'mensagem duplicada, ignorada',
      );
      return result;
    } catch (error) {
      if (!(error instanceof SendFailedError)) {
        log.warn({ ...ctx, err: String(error) }, 'erro de infraestrutura, devolvendo para a fila');
        channel.nack(msg, false, true);
        return 'requeued';
      }
      return this.scheduleRetry(msg, attempt, { ...ctx, err: describeSendError(error.cause) });
    } finally {
      stopTimer();
    }
  }

  private async scheduleRetry(msg: ConsumeMessage, attempt: number, ctx: object): Promise<Result> {
    const { channel, log, queue, republish } = this.deps;
    const next = nextDestination(queue, attempt);
    try {
      await republish(next.queue, msg, next.attempt);
    } catch (error) {
      log.warn(
        { ...ctx, queue: next.queue, publishErr: String(error) },
        'falha ao republicar, devolvendo para a fila',
      );
      channel.nack(msg, false, true);
      return 'requeued';
    }
    channel.ack(msg);
    const deadLetter = next.queue.endsWith('.dlq');
    log[deadLetter ? 'error' : 'warn'](
      { ...ctx, queue: next.queue },
      deadLetter
        ? 'envio esgotou as tentativas, mensagem na DLQ'
        : 'envio falhou, agendado novo envio',
    );
    return deadLetter ? 'dead_letter' : 'retry';
  }
}

/**
 * A mensagem de erro do SMTP costuma repetir o destinatário. O log leva só os campos que
 * identificam o tipo de falha.
 */
export function describeSendError(error: unknown): {
  name: string;
  code?: string;
  responseCode?: number;
} {
  if (!(error instanceof Error)) return { name: typeof error };
  const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
  return {
    name: error.name,
    ...(typeof code === 'string' && { code }),
    ...(typeof responseCode === 'number' && { responseCode }),
  };
}
