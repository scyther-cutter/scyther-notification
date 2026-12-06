import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { TracerProvider } from '@opentelemetry/sdk-trace';
import type { ConsumeMessage } from 'amqplib';
import completedExample from '../../../contracts/examples/evt.video.completed.json';
import failedExample from '../../../contracts/examples/evt.video.failed.json';
import { InFlightError, SendFailedError } from '../../app/notify-video-outcome';
import type { VideoEvent } from '../../domain/events';
import { Consumer, type ConsumerChannel, type Republisher } from './consumer';
import { ATTEMPT_HEADER } from './retry';

const QUEUE = 'scyther-notification.inbox';
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';

class FakeChannel implements ConsumerChannel {
  onMessage?: (msg: ConsumeMessage | null) => void;
  acks: ConsumeMessage[] = [];
  nacks: { msg: ConsumeMessage; requeue: boolean }[] = [];
  cancelled: string[] = [];

  async consume(_queue: string, onMessage: (msg: ConsumeMessage | null) => void) {
    this.onMessage = onMessage;
    return { consumerTag: 'tag-1' };
  }
  ack(msg: ConsumeMessage) {
    this.acks.push(msg);
  }
  nack(msg: ConsumeMessage, _allUpTo?: boolean, requeue?: boolean) {
    this.nacks.push({ msg, requeue: requeue ?? true });
  }
  async cancel(consumerTag: string) {
    this.cancelled.push(consumerTag);
    return { consumerTag };
  }
}

const message = (body: unknown, headers: Record<string, unknown> = {}): ConsumeMessage =>
  ({
    content: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
    fields: { deliveryTag: 1, redelivered: false, exchange: 'scyther.events', routingKey: 'x' },
    properties: { headers, type: 'evt.video.failed', messageId: 'm' },
  }) as unknown as ConsumeMessage;

type UseCase = { execute(event: VideoEvent): Promise<'sent' | 'duplicate'> };

const counts = () => {
  const recorded: string[] = [];
  return {
    recorded,
    metrics: {
      messages: {
        inc: (labels: { type: string; result: string }) => void recorded.push(labels.result),
      },
      sendDuration: { startTimer: () => () => 0 },
    },
  };
};

const silentLog = { info() {}, warn() {}, error() {} };

type Extra = Partial<ConstructorParameters<typeof Consumer>[0]>;

function setup(useCase: UseCase, republish?: Republisher, extra: Extra = {}) {
  const channel = new FakeChannel();
  const republished: { queue: string; attempt: number }[] = [];
  const sleeps: number[] = [];
  const { recorded, metrics } = counts();
  const consumer = new Consumer({
    channel,
    queue: QUEUE,
    useCase,
    metrics,
    log: silentLog,
    sleep: async (ms) => void sleeps.push(ms),
    republish:
      republish ??
      (async (queue, _msg, attempt) => {
        republished.push({ queue, attempt });
      }),
    ...extra,
  });
  return { channel, consumer, republished, recorded, sleeps };
}

async function deliver(channel: FakeChannel, consumer: Consumer, msg: ConsumeMessage) {
  channel.onMessage?.(msg);
  await consumer.idle();
}

const sendFails: UseCase = {
  execute: async () => {
    throw new SendFailedError('smtp');
  },
};

describe('Consumer', () => {
  test('confirma a mensagem quando envia', async () => {
    const { channel, consumer, recorded } = setup({ execute: async () => 'sent' });
    await consumer.start();
    const msg = message(failedExample);

    await deliver(channel, consumer, msg);

    expect(channel.acks).toEqual([msg]);
    expect(recorded).toEqual(['sent']);
  });

  test('confirma duplicata sem reenviar', async () => {
    const { channel, consumer, recorded } = setup({ execute: async () => 'duplicate' });
    await consumer.start();

    await deliver(channel, consumer, message(completedExample));

    expect(channel.acks).toHaveLength(1);
    expect(recorded).toEqual(['duplicate']);
  });

  test('corpo inválido vai para a DLQ', async () => {
    const { channel, consumer, recorded } = setup({ execute: async () => 'sent' });
    await consumer.start();

    await deliver(channel, consumer, message('{quebrado'));

    expect(channel.nacks.map((n) => n.requeue)).toEqual([false]);
    expect(channel.acks).toHaveLength(0);
    expect(recorded).toEqual(['invalid']);
  });

  test.each([
    [undefined, `${QUEUE}.retry.5s`, 2, 'retry'],
    [2, `${QUEUE}.retry.30s`, 3, 'retry'],
    [3, `${QUEUE}.dlq`, 3, 'dead_letter'],
  ])('falha de envio na tentativa %p → %s', async (header, queue, attempt, result) => {
    const { channel, consumer, republished, recorded } = setup(sendFails);
    await consumer.start();
    const headers = header === undefined ? {} : { [ATTEMPT_HEADER]: header };
    const msg = message(failedExample, headers);

    await deliver(channel, consumer, msg);

    expect(republished).toEqual([{ queue, attempt }]);
    expect(channel.acks).toEqual([msg]);
    expect(recorded).toEqual([result]);
  });

  test('ignora o attempt do worker no envelope', async () => {
    const { channel, consumer, republished } = setup(sendFails);
    await consumer.start();

    await deliver(channel, consumer, message({ ...failedExample, attempt: 3 }));

    expect(republished).toEqual([{ queue: `${QUEUE}.retry.5s`, attempt: 2 }]);
  });

  test('segura a mensagem e republica de novo quando o confirm falha', async () => {
    let calls = 0;
    const { channel, consumer, sleeps, recorded } = setup(sendFails, async () => {
      calls++;
      if (calls === 1) throw new Error('nack do broker');
    });
    await consumer.start();
    const msg = message(failedExample);

    await deliver(channel, consumer, msg);

    expect(calls).toBe(2);
    expect(sleeps).toEqual([1000]);
    expect(channel.nacks).toHaveLength(0);
    expect(channel.acks).toEqual([msg]);
    expect(recorded).toEqual(['retry']);
  });

  test('segura a mensagem e tenta de novo, com backoff, quando o Redis falha', async () => {
    let calls = 0;
    const { channel, consumer, republished, recorded, sleeps } = setup({
      execute: async () => {
        calls++;
        if (calls <= 5) throw new Error('redis fora do ar');
        return 'sent';
      },
    });
    await consumer.start();

    await deliver(channel, consumer, message(failedExample));

    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 10000]);
    expect(republished).toHaveLength(0);
    expect(channel.nacks).toHaveLength(0);
    expect(channel.acks).toHaveLength(1);
    expect(recorded).toEqual(['sent']);
  });

  test('envio em curso (InFlightError) espera e tenta de novo', async () => {
    let calls = 0;
    const { channel, consumer, sleeps } = setup({
      execute: async () => {
        calls++;
        if (calls === 1) throw new InFlightError('em curso');
        return 'duplicate';
      },
    });
    await consumer.start();

    await deliver(channel, consumer, message(failedExample));

    expect(sleeps).toEqual([1000]);
    expect(channel.acks).toHaveLength(1);
  });

  test('devolve para a fila se o desligamento começa durante a espera', async () => {
    let consumer: Consumer | undefined;
    const ctx = setup(
      {
        execute: async () => {
          throw new Error('redis fora do ar');
        },
      },
      undefined,
      {
        sleep: async () => {
          void consumer?.stop(1000);
        },
      },
    );
    consumer = ctx.consumer;
    await consumer.start();

    await deliver(ctx.channel, consumer, message(failedExample));

    expect(ctx.channel.acks).toHaveLength(0);
    expect(ctx.channel.nacks.map((n) => n.requeue)).toEqual([true]);
    expect(ctx.recorded).toEqual(['requeued']);
  });

  test('ack que lança (canal fechado) não derruba o processo', async () => {
    const errors: string[] = [];
    const { channel, consumer } = setup({ execute: async () => 'sent' }, undefined, {
      log: { ...silentLog, error: (_obj: object, msg?: string) => void errors.push(msg ?? '') },
    });
    channel.ack = () => {
      throw new Error('Channel closed');
    };
    channel.nack = () => {
      throw new Error('Channel closed');
    };
    await consumer.start();

    await deliver(channel, consumer, message(failedExample));

    expect(errors.length).toBeGreaterThan(0);
  });

  describe('trace', () => {
    const contextManager = new AsyncLocalStorageContextManager();

    beforeAll(() => {
      contextManager.enable();
      context.setGlobalContextManager(contextManager);
      propagation.setGlobalPropagator(new W3CTraceContextPropagator());
      trace.setGlobalTracerProvider(new TracerProvider());
    });

    afterAll(() => {
      trace.disable();
      propagation.disable();
      context.disable();
    });

    test('continua o trace do traceparent recebido', async () => {
      let seen: string | undefined;
      const { channel, consumer } = setup({
        execute: async () => {
          seen = trace.getActiveSpan()?.spanContext().traceId;
          return 'sent';
        },
      });
      await consumer.start();

      await deliver(
        channel,
        consumer,
        message(failedExample, { traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01` }),
      );

      expect(seen).toBe(TRACE_ID);
    });
  });

  describe('desligamento', () => {
    let release: () => void;
    let useCase: UseCase;

    beforeEach(() => {
      const gate = new Promise<void>((resolve) => (release = resolve));
      useCase = {
        execute: async () => {
          await gate;
          return 'sent';
        },
      };
    });

    test('para de consumir e espera os envios em curso', async () => {
      const { channel, consumer } = setup(useCase);
      await consumer.start();
      expect(consumer.isConsuming()).toBe(true);
      channel.onMessage?.(message(failedExample));

      const stopping = consumer.stop(1000);
      expect(consumer.isConsuming()).toBe(false);
      expect(channel.cancelled).toEqual(['tag-1']);
      expect(channel.acks).toHaveLength(0);

      release();
      await stopping;
      expect(channel.acks).toHaveLength(1);
    });

    test('não espera além do prazo', async () => {
      const { channel, consumer } = setup(useCase);
      await consumer.start();
      channel.onMessage?.(message(failedExample));

      const started = Date.now();
      await consumer.stop(20);

      expect(Date.now() - started).toBeLessThan(500);
      expect(channel.acks).toHaveLength(0);
      release();
    });

    test('mensagem nula (consumidor cancelado pelo broker) avisa quem compõe o serviço', async () => {
      let cancelled = 0;
      const { channel, consumer } = setup(useCase, undefined, { onCancel: () => void cancelled++ });
      await consumer.start();

      channel.onMessage?.(null);

      expect(consumer.isConsuming()).toBe(false);
      expect(cancelled).toBe(1);
    });
  });
});

describe('logs', () => {
  test('não registram a mensagem crua do erro de SMTP (pode conter e-mail)', async () => {
    const lines: string[] = [];
    const capture = (obj: object, msg?: string) => void lines.push(JSON.stringify({ ...obj, msg }));
    const smtpError = Object.assign(
      new Error('550 5.1.1 <lucas@example.com>: recipient rejected'),
      {
        code: 'EENVELOPE',
        responseCode: 550,
      },
    );
    const channel = new FakeChannel();
    const consumer = new Consumer({
      channel,
      queue: QUEUE,
      useCase: {
        execute: async () => {
          throw new SendFailedError('falha', { cause: smtpError });
        },
      },
      metrics: counts().metrics,
      log: { info: capture, warn: capture, error: capture },
      republish: async () => undefined,
    });
    await consumer.start();

    await deliver(channel, consumer, message(failedExample));

    const output = lines.join('\n');
    expect(output).not.toContain('lucas@example.com');
    expect(output).toContain('EENVELOPE');
    expect(output).toContain('550');
  });
});
