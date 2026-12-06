import type { Registry } from 'prom-client';

type Options = { port: number; ready: () => boolean; registry: Registry };

export function startHttpServer({ port, ready, registry }: Options) {
  const server = Bun.serve({
    port,
    async fetch(request) {
      switch (new URL(request.url).pathname) {
        case '/healthz':
          return new Response('ok');
        case '/readyz':
          return ready() ? new Response('ok') : new Response('não pronto', { status: 503 });
        case '/metrics':
          return new Response(await registry.metrics(), {
            headers: { 'content-type': registry.contentType },
          });
        default:
          return new Response('não encontrado', { status: 404 });
      }
    },
  });
  return {
    port: server.port as number,
    stop: () => server.stop(true),
  };
}
