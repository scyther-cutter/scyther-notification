import { z } from 'zod';

// Em tempo de execução o consumidor ignora campos desconhecidos (regras de evolução dos
// contratos). Os schemas estritos ficam nos testes de contrato.
const envelope = {
  messageId: z.string().min(1),
  occurredAt: z.string().min(1),
  correlationId: z.string().min(1),
  attempt: z.number().int().positive(),
};

const videoRef = {
  videoId: z.string().min(1),
  userId: z.string().min(1),
  userEmail: z.email(),
  originalFilename: z.string().min(1),
};

const completedSchema = z.object({
  ...envelope,
  type: z.literal('evt.video.completed'),
  payload: z.object({
    ...videoRef,
    frameCount: z.number().int().positive(),
    zipKey: z.string().min(1),
    zipSizeBytes: z.number().int().positive(),
    thumbnailKey: z.string().min(1),
    durationSeconds: z.number().positive(),
  }),
});

const failedSchema = z.object({
  ...envelope,
  type: z.literal('evt.video.failed'),
  payload: z.object({
    ...videoRef,
    errorCode: z.string().min(1),
    errorMessage: z.string(),
  }),
});

const eventSchema = z.discriminatedUnion('type', [completedSchema, failedSchema]);

export type CompletedEvent = z.infer<typeof completedSchema>;
export type FailedEvent = z.infer<typeof failedSchema>;
export type VideoEvent = CompletedEvent | FailedEvent;

export class InvalidMessageError extends Error {
  override name = 'InvalidMessageError';
}

export function decodeEvent(body: string | Uint8Array): VideoEvent {
  let json: unknown;
  try {
    json = JSON.parse(typeof body === 'string' ? body : new TextDecoder().decode(body));
  } catch {
    throw new InvalidMessageError('corpo da mensagem não é JSON');
  }

  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '(raiz)'}: ${issue.message}`)
      .join('; ');
    throw new InvalidMessageError(`evento inválido: ${problems}`);
  }
  return parsed.data;
}
