import { join } from 'node:path';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';

const fixtures = join(import.meta.dir, '..', 'fixtures');

export type Stack = {
  amqpUrl: string;
  managementUrl: string;
  redisUrl: string;
  smtpHost: string;
  smtpPort: number;
  mailpitApi: string;
  stop(): Promise<void>;
};

export async function startStack(): Promise<Stack> {
  const [rabbit, redis, mailpit] = await Promise.all([
    new GenericContainer('rabbitmq:4.2-management-alpine')
      .withEnvironment({ RABBITMQ_DEFAULT_USER: 'scyther', RABBITMQ_DEFAULT_PASS: 'scyther' })
      .withCopyFilesToContainer([
        { source: join(fixtures, 'rabbitmq.conf'), target: '/etc/rabbitmq/conf.d/20-scyther.conf' },
        { source: join(fixtures, 'definitions.json'), target: '/etc/rabbitmq/definitions.json' },
      ])
      .withExposedPorts(5672, 15672)
      .withWaitStrategy(Wait.forLogMessage('Server startup complete'))
      .withStartupTimeout(120_000)
      .start(),
    new GenericContainer('redis:7.4-alpine').withExposedPorts(6379).start(),
    new GenericContainer('axllent/mailpit:v1.34')
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp('/api/v1/messages', 8025))
      .start(),
  ]);
  const containers: StartedTestContainer[] = [rabbit, redis, mailpit];

  return {
    amqpUrl: `amqp://scyther:scyther@${rabbit.getHost()}:${rabbit.getMappedPort(5672)}`,
    managementUrl: `http://${rabbit.getHost()}:${rabbit.getMappedPort(15672)}`,
    redisUrl: `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`,
    smtpHost: mailpit.getHost(),
    smtpPort: mailpit.getMappedPort(1025),
    mailpitApi: `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}/api/v1`,
    stop: async () => {
      await Promise.all(containers.map((c) => c.stop()));
    },
  };
}
