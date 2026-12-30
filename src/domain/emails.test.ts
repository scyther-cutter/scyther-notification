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

describe('failure e-mail', () => {
  test('goes to the user with a subject that names the file', () => {
    const email = renderEmail(failedWith({}), WEB);

    expect(email.to).toBe('lucas@example.com');
    expect(email.subject).toBe('Não conseguimos processar corrompido.mp4');
  });

  test('explains INVALID_MEDIA in user language', () => {
    const email = renderEmail(failedWith({ errorCode: 'INVALID_MEDIA' }), WEB);

    expect(email.text).toContain('não é um vídeo válido');
    expect(email.html).toContain('não é um vídeo válido');
  });

  test.each(['FFMPEG_ERROR', 'STORAGE_ERROR'])('suggests retrying for %s', (errorCode) => {
    const email = renderEmail(failedWith({ errorCode }), WEB);

    expect(email.text).toContain('tentar de novo');
  });

  test('does not suggest retrying for TOO_LONG', () => {
    expect(renderEmail(failedWith({ errorCode: 'TOO_LONG' }), WEB).text).not.toContain(
      'tentar de novo',
    );
  });

  test('uses generic text and the errorMessage for an unknown code', () => {
    const email = renderEmail(
      failedWith({ errorCode: 'NOVO_CODIGO', errorMessage: 'Detalhe do worker.' }),
      WEB,
    );

    expect(email.text).toContain('Ocorreu um erro inesperado');
    expect(email.text).toContain('Detalhe do worker.');
  });

  test('carries the link to the video in the web app', () => {
    expect(renderEmail(failedWith({}), WEB).html).toContain(
      `${WEB}/videos/3f6c1e2a-8b4d-4c1f-9a7e-2d5b6c8e9f01`,
    );
  });
});

describe('completion e-mail', () => {
  const email = renderEmail(completed, WEB);

  test('has a subject that names the file', () => {
    expect(email.subject).toBe('Seus frames de aula1.mp4 estão prontos');
    expect(email.to).toBe('lucas@example.com');
  });

  test('carries the link to the video in the web app', () => {
    expect(email.html).toContain(`${WEB}/videos/3f6c1e2a-8b4d-4c1f-9a7e-2d5b6c8e9f01`);
    expect(email.text).toContain(`${WEB}/videos/3f6c1e2a-8b4d-4c1f-9a7e-2d5b6c8e9f01`);
  });

  test('shows readable frames, size and duration', () => {
    for (const body of [email.html, email.text]) {
      expect(body).toContain('312 frames');
      expect(body).toContain('48 MB');
      expect(body).toContain('5 min 12 s');
    }
  });
});

describe('HTML escaping', () => {
  test('escapes the user-supplied file name', () => {
    const email = renderEmail(failedWith({ originalFilename: '<script>"x"</script>.mp4' }), WEB);

    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;&quot;x&quot;&lt;/script&gt;.mp4');
  });

  test('escapeHtml covers the five characters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });
});

describe('error code named like an object property', () => {
  test.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    '%s uses the generic text',
    (errorCode) => {
      const email = renderEmail(failedWith({ errorCode }), WEB);

      expect(email.text).toContain('Ocorreu um erro inesperado');
    },
  );
});
