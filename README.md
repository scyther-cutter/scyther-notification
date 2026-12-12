# scyther-notification

Serviço de notificação do Scyther. Consome os eventos finais do worker e manda e-mail ao usuário:

| Evento                | E-mail                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `evt.video.failed`    | "Não conseguimos processar {arquivo}", com o motivo em linguagem do usuário e o próximo passo              |
| `evt.video.completed` | "Seus frames de {arquivo} estão prontos", com frames, duração, tamanho do zip e link para o vídeo no front |

O aviso de falha é exigência do enunciado. O de conclusão é extra.

Design, ADRs e contratos: [`scyther-cutter/scyther-docs`](https://github.com/scyther-cutter/scyther-docs)
(design deste serviço em `docs/superpowers/specs/2026-12-06-scyther-notification-design.md`).

## Como funciona

```
worker ──▶ scyther.events ──▶ scyther-notification.inbox ──▶ scyther-notification ──▶ SMTP (Mailpit)
                                     ▲     │ falha de envio
                     TTL 5s / 30s    │     ▼
                         .retry.5s / .retry.30s          3ª falha ──▶ .dlq
```

1. Decodifica o envelope. Campos desconhecidos são ignorados, e um `errorCode` novo recebe um
   texto genérico. Corpo inválido vai direto para a DLQ.
2. Continua o trace do header `traceparent`, então o span do notifier aparece no mesmo trace do
   worker.
3. Reserva o `messageId` no Redis em dois estados (ADR 0006):
   - `SET notification:{id} pending NX EX 120`: envio em curso. Se a chave já está `pending`, outro
     envio está acontecendo (ou um processo morreu no meio dele): espera e tenta de novo.
   - Se a chave está `sent`, é redelivery: confirma sem enviar de novo.
4. Envia o e-mail, marca `SET notification:{id} sent EX 7d` e faz o `ack`.
5. Se o envio falha, libera a chave e republica o **corpo intacto** na fila de espera seguinte
   pela exchange padrão, com publisher confirm. Só depois faz o `ack` da original:

   | Tentativa de envio | Falhou →                                              |
   | ------------------ | ----------------------------------------------------- |
   | 1 (sem header)     | `<fila>.retry.5s`, header `x-notification-attempt: 2` |
   | 2                  | `<fila>.retry.30s`, header `3`                        |
   | 3                  | `<fila>.dlq`                                          |

   As tentativas ficam no header, e não no `attempt` do envelope. O `attempt` conta as tentativas de
   processamento do worker: um `failed` que chega com `attempt: 3` ainda tem três tentativas de
   envio.

6. Se o Redis falha ou a republicação não é confirmada, o notifier **segura a mensagem** e tenta de
   novo com backoff (1 s, 2 s, 4 s… até 10 s), sem devolvê-la para a fila. Assim não gasta o
   `x-delivery-limit` em loop. No SIGTERM, o que está esperando volta para a fila. Nenhum e-mail
   sai sem a guarda de idempotência.
7. Se o Redis desiste de reconectar, se a conexão com o RabbitMQ cai ou se o broker cancela o
   consumidor, o processo sai com código 1 e o orquestrador reinicia.

Garantias:

- Se o processo morre **durante** o envio, a reserva `pending` expira em 120 s e a redelivery
  envia. O e-mail não se perde.
- Se o processo morre **depois** do envio e antes de marcar `sent`, o e-mail sai duas vezes. É a
  única duplicata possível, além de um timeout do SMTP depois de o servidor já ter aceitado a
  mensagem.
- Se o envio falha e o Redis cai no mesmo instante, a liberação da chave falha. A reserva
  `pending` expira e o retry envia.

## Rodar local

Precisa do `scyther-chart` ao lado deste repositório, porque o compose inclui o dele.

```sh
make run          # docker compose up --build
```

| O quê                       | Onde                                                 |
| --------------------------- | ---------------------------------------------------- |
| Health, readiness, métricas | http://localhost:8082/healthz, `/readyz`, `/metrics` |
| E-mails enviados            | http://localhost:8025 (Mailpit)                      |
| RabbitMQ                    | http://localhost:15672 (`scyther` / `scyther`)       |

Para disparar um e-mail sem o worker, publique um exemplo dos contratos pelo painel do RabbitMQ
(exchange `scyther.events`, routing key igual ao `type`).

## Configuração

| Variável                      | Padrão                       |                                                                      |
| ----------------------------- | ---------------------------- | -------------------------------------------------------------------- |
| `AMQP_URL`                    | —                            | obrigatória                                                          |
| `AMQP_QUEUE`                  | `scyther-notification.inbox` | as filas de espera e a DLQ derivam deste nome                        |
| `AMQP_PREFETCH`               | `10`                         | envios em paralelo                                                   |
| `REDIS_URL`                   | —                            | obrigatória                                                          |
| `IDEMPOTENCY_TTL_SECONDS`     | `604800` (7 dias)            |                                                                      |
| `SMTP_HOST`                   | —                            | obrigatória                                                          |
| `SMTP_PORT`                   | `1025`                       |                                                                      |
| `SMTP_SECURE`                 | `false`                      | TLS direto (porta 465)                                               |
| `SMTP_USER`, `SMTP_PASSWORD`  | —                            | para SMTP real (ADR 0014)                                            |
| `MAIL_FROM`                   | —                            | obrigatória, ex. `Scyther <nao-responda@scyther.local>`              |
| `WEB_BASE_URL`                | —                            | obrigatória. O link do e-mail é `{WEB_BASE_URL}/videos/{videoId}`    |
| `HTTP_PORT`                   | `8080`                       |                                                                      |
| `SHUTDOWN_TIMEOUT_SECONDS`    | `30`                         | espera dos envios em curso no SIGTERM                                |
| `LOG_LEVEL`                   | `info`                       |                                                                      |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | —                            | sem ela, os spans não são exportados (os logs ainda levam `traceId`) |

## Testes

```sh
make test         # unitários e contrato
make test-all     # + integração (Testcontainers: RabbitMQ, Redis, Mailpit; precisa de Docker)
make cover        # gate de 80% (o CI roda com a integração)
make lint         # oxlint, oxfmt, tsc
```

- **Contrato:** os schemas e exemplos em `contracts/` são cópia do `scyther-docs`.
  `make sync-contracts` atualiza a cópia e `make check-contracts` falha se ela divergir.
- **Integração:** sobe o RabbitMQ com a topologia real (`test/fixtures`, cópia do `scyther-chart`;
  `make sync-fixtures` atualiza). Verifica o e-mail no Mailpit, a deduplicação, e o caminho
  completo retry 5s → 30s → DLQ com o SMTP fora do ar.

## Métricas

- `scyther_notification_messages_total{type,result}`, com `result` em `sent`, `duplicate`,
  `retry`, `dead_letter`, `invalid` e `requeued`.
- `scyther_notification_send_duration_seconds{type}`.

## CI

`.github/workflows/ci.yml`, em todo PR e na `main`:

1. `qualidade`: oxlint, oxfmt, tsc, testes com integração, gate de 80% e SonarCloud quando o
   secret `SONAR_TOKEN` existe.
2. `contratos`: `make check-contracts` contra o `scyther-docs` (secret `DOCS_TOKEN`).
3. `imagem`: build e scan do Trivy (falha com CVE alta ou crítica que tenha correção).
4. `publicar` (só na `main`): carrega a imagem já escaneada e faz push no ECR com a tag do commit
   e `latest`. Fica num job à parte para as credenciais nunca dividirem o runner com o scanner. O push precisa dos secrets `AWS_ACCESS_KEY_ID`,
   `AWS_SECRET_ACCESS_KEY` e `AWS_SESSION_TOKEN` da sessão do Academy.

Toda action de terceiros é fixada por SHA de commit, com a versão em comentário.
