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
  /** Chamado quando o broker cancela o consumidor (fila apagada, por exemplo). */
  onCancel?: () => void;
  sleep?: (ms: number) => Promise<void>;
};

const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 10_000;
const STOPPED = Symbol('stopped');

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
      this.deps.onCancel?.();
      return;
    }
    const job = this.handle(msg)
      .catch((error: unknown) =>
        this.deps.log.error({ err: String(error) }, 'erro inesperado ao tratar mensagem'),
      )
      .finally(() => this.inFlight.delete(job));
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
      this.settle(() => channel.nack(msg, false, false), {});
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
    let outcome: NotifyResult | typeof STOPPED;
    try {
      // Erro de infraestrutura (Redis) ou envio em curso: segura a mensagem e tenta de novo.
      // Devolver para a fila na hora gastaria o x-delivery-limit em milissegundos.
      outcome = await this.withBackoff(
        () => this.deps.useCase.execute(event),
        (error) => !(error instanceof SendFailedError),
        ctx,
      );
    } catch (error) {
      if (!(error instanceof SendFailedError)) throw error;
      return this.scheduleRetry(msg, attempt, { ...ctx, err: describeSendError(error.cause) });
    } finally {
      stopTimer();
    }

    if (outcome === STOPPED) return this.requeue(msg, ctx);
    this.settle(() => channel.ack(msg), ctx);
    log.info(
      { ...ctx, result: outcome },
      outcome === 'sent' ? 'e-mail enviado' : 'mensagem duplicada, ignorada',
    );
    return outcome;
  }

  private async scheduleRetry(msg: ConsumeMessage, attempt: number, ctx: object): Promise<Result> {
    const { channel, log, queue, republish } = this.deps;
    const next = nextDestination(queue, attempt);
    const published = await this.withBackoff(
      () => republish(next.queue, msg, next.attempt),
      () => true,
      { ...ctx, queue: next.queue },
    );
    if (published === STOPPED) return this.requeue(msg, ctx);

    this.settle(() => channel.ack(msg), ctx);
    const deadLetter = next.queue.endsWith('.dlq');
    log[deadLetter ? 'error' : 'warn'](
      { ...ctx, queue: next.queue },
      deadLetter
        ? 'envio esgotou as tentativas, mensagem na DLQ'
        : 'envio falhou, agendado novo envio',
    );
    return deadLetter ? 'dead_letter' : 'retry';
  }

  /**
   * Repete a operação com backoff exponencial enquanto o erro for transitório. Se o
   * desligamento começar, desiste e devolve STOPPED para a mensagem voltar à fila.
   */
  private async withBackoff<T>(
    operation: () => Promise<T>,
    isTransient: (error: unknown) => boolean,
    ctx: object,
  ): Promise<T | typeof STOPPED> {
    const sleep = this.deps.sleep ?? Bun.sleep;
    for (let failures = 0; ; failures++) {
      try {
        return await operation();
      } catch (error) {
        if (!isTransient(error)) throw error;
        const delay = Math.min(BACKOFF_BASE_MS * 2 ** failures, BACKOFF_MAX_MS);
        this.deps.log.warn(
          { ...ctx, err: String(error), retryInMs: delay },
          'falha transitória, tentando de novo',
        );
        if (!this.consuming) return STOPPED;
        await sleep(delay);
        if (!this.consuming) return STOPPED;
      }
    }
  }

  private requeue(msg: ConsumeMessage, ctx: object): Result {
    this.deps.log.warn(ctx, 'desligando: devolvendo mensagem para a fila');
    this.settle(() => this.deps.channel.nack(msg, false, true), ctx);
    return 'requeued';
  }

  /** ack/nack lançam se o canal fechou. A mensagem volta sozinha para a fila nesse caso. */
  private settle(action: () => void, ctx: object): void {
    try {
      action();
    } catch (error) {
      this.deps.log.error({ ...ctx, err: String(error) }, 'canal fechado ao confirmar mensagem');
    }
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
