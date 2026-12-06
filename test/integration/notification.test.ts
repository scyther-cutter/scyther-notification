import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import amqp, { type Channel, type ChannelModel } from 'amqplib';
import failedExample from '../../contracts/examples/evt.video.failed.json';
import completedExample from '../../contracts/examples/evt.video.completed.json';
import { loadConfig } from '../../src/config';
import { type Service, startService } from '../../src/service';
import { startStack, type Stack } from './containers';

const QUEUE = 'scyther-notifier.inbox';
const silentLog = { info() {}, warn() {}, error() {} };

type Mail = { To: { Address: string }[]; Subject: string };

async function eventually<T>(read: () => Promise<T>, ok: (value: T) => boolean, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  let value = await read();
  while (!ok(value) && Date.now() < deadline) {
    await Bun.sleep(200);
    value = await read();
  }
  return value;
}

describe.skipIf(!process.env.INTEGRATION)('integração', () => {
  let stack: Stack;
  let connection: ChannelModel;
  let channel: Channel;
  let service: Service | undefined;

  const configFor = (smtpPort: number) =>
    loadConfig({
      AMQP_URL: stack.amqpUrl,
      REDIS_URL: stack.redisUrl,
      SMTP_HOST: stack.smtpHost,
      SMTP_PORT: String(smtpPort),
      MAIL_FROM: 'Scyther <nao-responda@scyther.local>',
      WEB_BASE_URL: 'http://localhost:5173',
      HTTP_PORT: String(20000 + Math.floor(Math.random() * 20000)),
      SHUTDOWN_TIMEOUT_SECONDS: '5',
    });

  const mails = async (): Promise<Mail[]> =>
    ((await (await fetch(`${stack.mailpitApi}/messages`)).json()) as { messages: Mail[] }).messages;

  const publish = (body: { messageId: string; type: string; correlationId: string }) =>
    channel.publish('scyther.events', body.type, Buffer.from(JSON.stringify(body)), {
      contentType: 'application/json',
      deliveryMode: 2,
      messageId: body.messageId,
      type: body.type,
      correlationId: body.correlationId,
    });

  const withNewId = <T extends object>(example: T) => ({
    ...example,
    messageId: crypto.randomUUID(),
  });

  beforeAll(async () => {
    stack = await startStack();
    connection = await amqp.connect(stack.amqpUrl);
    channel = await connection.createChannel();
  }, 180_000);

  afterAll(async () => {
    await service?.stop();
    await connection?.close();
    await stack?.stop();
  }, 60_000);

  beforeEach(async () => {
    await service?.stop();
    service = undefined;
    await fetch(`${stack.mailpitApi}/messages`, { method: 'DELETE' });
  });

  test('evt.video.failed vira um e-mail para o usuário', async () => {
    service = await startService(configFor(stack.smtpPort), silentLog);
    expect(service.isReady()).toBe(true);

    publish(withNewId(failedExample));

    const received = await eventually(mails, (m) => m.length > 0, 10_000);
    expect(received).toHaveLength(1);
    expect(received[0]?.To[0]?.Address).toBe('lucas@example.com');
    expect(received[0]?.Subject).toBe('Não conseguimos processar corrompido.mp4');
  });

  test('evt.video.completed vira um e-mail de conclusão', async () => {
    service = await startService(configFor(stack.smtpPort), silentLog);

    publish(withNewId(completedExample));

    const received = await eventually(mails, (m) => m.length > 0, 10_000);
    expect(received[0]?.Subject).toBe('Seus frames de aula1.mp4 estão prontos');
  });

  test('a mesma mensagem entregue duas vezes gera um e-mail', async () => {
    service = await startService(configFor(stack.smtpPort), silentLog);
    const event = withNewId(failedExample);

    publish(event);
    publish(event);
    await eventually(mails, (m) => m.length > 0, 10_000);
    await Bun.sleep(1_000);

    expect(await mails()).toHaveLength(1);
  });

  test('com o SMTP fora, a mensagem passa pelas filas de espera e cai na DLQ', async () => {
    // Porta onde nada escuta: o envio falha com ECONNREFUSED em toda tentativa.
    service = await startService(configFor(1), silentLog);
    const event = withNewId(failedExample);

    publish(event);

    const dlq = await eventually(
      () => channel.checkQueue(`${QUEUE}.dlq`),
      (q) => q.messageCount > 0,
      60_000,
    );
    expect(dlq.messageCount).toBe(1);

    const dead = await channel.get(`${QUEUE}.dlq`, { noAck: true });
    if (!dead) throw new Error('DLQ vazia');
    expect(JSON.parse(dead.content.toString()).messageId).toBe(event.messageId);
    expect(dead.properties.headers?.['x-notification-attempt']).toBe(3);
    expect(await mails()).toHaveLength(0);
  }, 90_000);
});
