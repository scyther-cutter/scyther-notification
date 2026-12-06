// O attempt do envelope é do worker; usá-lo deixaria um failed com attempt 3 sem nenhum reenvio.
export const ATTEMPT_HEADER = 'x-notification-attempt';

const waitQueues = ['.retry.5s', '.retry.30s'];

export function readAttempt(headers?: Record<string, unknown>): number {
  const attempt = Number(headers?.[ATTEMPT_HEADER]);
  return Number.isInteger(attempt) && attempt >= 1 ? attempt : 1;
}

export function nextDestination(
  queue: string,
  attempt: number,
): { queue: string; attempt: number } {
  const wait = waitQueues[attempt - 1];
  return wait ? { queue: queue + wait, attempt: attempt + 1 } : { queue: `${queue}.dlq`, attempt };
}
