import { describe, expect, test } from 'bun:test';
import completedExample from '../../contracts/examples/evt.video.completed.json';
import failedExample from '../../contracts/examples/evt.video.failed.json';
import { renderEmail } from './emails';
import { decodeEvent, type FailedEvent } from './events';
import { escapeHtml } from './html';

const WEB = 'https://app.test';
const completed = decodeEvent(JSON.stringify(completedExample));
const failedWith = (payload: Partial<FailedEvent['payload']>) =>
  decodeEvent(
    JSON.stringify({ ...failedExample, payload: { ...failedExample.payload, ...payload } }),
  );

describe('e-mail de falha', () => {
  test('vai para o usuário com assunto que cita o arquivo', () => {
    const email = renderEmail(failedWith({}), WEB);

    expect(email.to).toBe('lucas@example.com');
    expect(email.subject).toBe('Não conseguimos processar corrompido.mp4');
  });

  test('explica INVALID_MEDIA em linguagem do usuário', () => {
    const email = renderEmail(failedWith({ errorCode: 'INVALID_MEDIA' }), WEB);

    expect(email.text).toContain('não é um vídeo válido');
    expect(email.html).toContain('não é um vídeo válido');
  });

  test.each(['FFMPEG_ERROR', 'STORAGE_ERROR'])('sugere tentar de novo para %s', (errorCode) => {
    const email = renderEmail(failedWith({ errorCode }), WEB);

    expect(email.text).toContain('tentar de novo');
  });

  test('não sugere tentar de novo para TOO_LONG', () => {
    expect(renderEmail(failedWith({ errorCode: 'TOO_LONG' }), WEB).text).not.toContain(
      'tentar de novo',
    );
  });

  test('usa texto genérico e o errorMessage para código desconhecido', () => {
    const email = renderEmail(
      failedWith({ errorCode: 'NOVO_CODIGO', errorMessage: 'Detalhe do worker.' }),
      WEB,
    );

    expect(email.text).toContain('Ocorreu um erro inesperado');
    expect(email.text).toContain('Detalhe do worker.');
  });

  test('leva o link do vídeo no front', () => {
    expect(renderEmail(failedWith({}), WEB).html).toContain(
      `${WEB}/videos/3f6c1e2a-8b4d-4c1f-9a7e-2d5b6c8e9f01`,
    );
  });
});

describe('e-mail de conclusão', () => {
  const email = renderEmail(completed, WEB);

  test('tem assunto que cita o arquivo', () => {
    expect(email.subject).toBe('Seus frames de aula1.mp4 estão prontos');
    expect(email.to).toBe('lucas@example.com');
  });

  test('leva o link do vídeo no front', () => {
    expect(email.html).toContain(`${WEB}/videos/3f6c1e2a-8b4d-4c1f-9a7e-2d5b6c8e9f01`);
    expect(email.text).toContain(`${WEB}/videos/3f6c1e2a-8b4d-4c1f-9a7e-2d5b6c8e9f01`);
  });

  test('mostra frames, tamanho e duração legíveis', () => {
    for (const body of [email.html, email.text]) {
      expect(body).toContain('312 frames');
      expect(body).toContain('48 MB');
      expect(body).toContain('5 min 12 s');
    }
  });
});

describe('escape de HTML', () => {
  test('escapa o nome do arquivo vindo do usuário', () => {
    const email = renderEmail(failedWith({ originalFilename: '<script>"x"</script>.mp4' }), WEB);

    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;&quot;x&quot;&lt;/script&gt;.mp4');
  });

  test('escapeHtml cobre os cinco caracteres', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});

describe('código de erro com nome de propriedade de objeto', () => {
  test.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    '%s usa o texto genérico',
    (errorCode) => {
      const email = renderEmail(failedWith({ errorCode }), WEB);

      expect(email.text).toContain('Ocorreu um erro inesperado');
    },
  );
});
