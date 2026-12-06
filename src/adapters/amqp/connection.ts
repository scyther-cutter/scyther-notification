import amqp, {
  type Channel,
  type ChannelModel,
  type ConfirmChannel,
  type ConsumeMessage,
} from 'amqplib';
import type { Republisher } from './consumer';
import { ATTEMPT_HEADER } from './retry';

export type AmqpHandles = {
  connection: ChannelModel;
  channel: Channel;
  confirmChannel: ConfirmChannel;
};

export async function connectAmqp(url: string, prefetch: number): Promise<AmqpHandles> {
  const connection = await amqp.connect(url);
  const channel = await connection.createChannel();
  await channel.prefetch(prefetch);
  const confirmChannel = await connection.createConfirmChannel();
  return { connection, channel, confirmChannel };
}

export function createRepublisher(confirmChannel: ConfirmChannel): Republisher {
  return (queue: string, msg: ConsumeMessage, attempt: number) =>
    new Promise<void>((resolve, reject) => {
      const { properties } = msg;
      confirmChannel.publish(
        '',
        queue,
        msg.content,
        {
          contentType: properties.contentType ?? 'application/json',
          deliveryMode: 2,
          messageId: properties.messageId,
          type: properties.type,
          correlationId: properties.correlationId,
          timestamp: properties.timestamp,
          headers: { ...(properties.headers ?? {}), [ATTEMPT_HEADER]: attempt },
        },
        (err) => (err ? reject(err) : resolve()),
      );
    });
}
