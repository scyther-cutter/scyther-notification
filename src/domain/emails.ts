import type { CompletedEvent, FailedEvent, VideoEvent } from './events';
import { escapeHtml } from './html';

export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

type ErrorText = { explicacao: string; podeTentarDeNovo: boolean };

const errorTexts: Record<string, ErrorText> = {
  INVALID_MEDIA: {
    explicacao: 'O arquivo enviado não é um vídeo válido ou está corrompido.',
    podeTentarDeNovo: false,
  },
  TOO_LONG: {
    explicacao: 'O vídeo passa da duração máxima aceita.',
    podeTentarDeNovo: false,
  },
  TOO_LARGE: {
    explicacao: 'O arquivo passa do tamanho máximo aceito.',
    podeTentarDeNovo: false,
  },
  SOURCE_NOT_FOUND: {
    explicacao: 'O vídeo original não está mais disponível. Ele pode ter expirado.',
    podeTentarDeNovo: false,
  },
  FFMPEG_ERROR: {
    explicacao: 'Tivemos um problema ao extrair os frames do vídeo.',
    podeTentarDeNovo: true,
  },
  STORAGE_ERROR: {
    explicacao: 'Tivemos um problema ao ler ou gravar os arquivos.',
    podeTentarDeNovo: true,
  },
};

const unknownError: ErrorText = {
  explicacao: 'Ocorreu um erro inesperado durante o processamento.',
  podeTentarDeNovo: true,
};

export function renderEmail(event: VideoEvent, webBaseUrl: string): Email {
  const link = `${webBaseUrl}/videos/${encodeURIComponent(event.payload.videoId)}`;
  return event.type === 'evt.video.completed'
    ? completedEmail(event, link)
    : failedEmail(event, link);
}

function failedEmail(event: FailedEvent, link: string): Email {
  const { originalFilename, errorCode, errorMessage } = event.payload;
  const known = Object.hasOwn(errorTexts, errorCode) ? errorTexts[errorCode] : undefined;
  const error = known ?? unknownError;
  const nextStep = error.podeTentarDeNovo
    ? 'Você pode tentar de novo pela página do vídeo.'
    : 'Confira o arquivo e envie outro vídeo.';
  const paragraphs = [
    `Não conseguimos extrair os frames de ${originalFilename}.`,
    error.explicacao,
    ...(known ? [] : [`Detalhe: ${errorMessage}`]),
    nextStep,
  ];

  return {
    to: event.payload.userEmail,
    subject: `Não conseguimos processar ${originalFilename}`,
    text: [...paragraphs, `Ver o vídeo: ${link}`].join('\n\n'),
    html: layout({
      title: 'Não conseguimos processar seu vídeo',
      accent: '#c0392b',
      paragraphs,
      button: { label: 'Ver o vídeo', href: link },
    }),
  };
}

function completedEmail(event: CompletedEvent, link: string): Email {
  const { originalFilename, frameCount, zipSizeBytes, durationSeconds } = event.payload;
  const paragraphs = [
    `Terminamos de processar ${originalFilename}.`,
    `${frameCount} frames extraídos de ${formatDuration(durationSeconds)} de vídeo, num zip de ${formatBytes(zipSizeBytes)}.`,
    'O download fica disponível por 7 dias.',
  ];

  return {
    to: event.payload.userEmail,
    subject: `Seus frames de ${originalFilename} estão prontos`,
    text: [...paragraphs, `Baixar os frames: ${link}`].join('\n\n'),
    html: layout({
      title: 'Seus frames estão prontos',
      accent: '#2e7d32',
      paragraphs,
      button: { label: 'Baixar os frames', href: link },
    }),
  };
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = value >= 10 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${String(rounded).replace('.', ',')} ${units[unit]}`;
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.round(totalSeconds);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const parts = [h && `${h} h`, m && `${m} min`, (s || seconds === 0) && `${s} s`];
  return parts.filter(Boolean).join(' ');
}

type Layout = {
  title: string;
  accent: string;
  paragraphs: string[];
  button: { label: string; href: string };
};

function layout({ title, accent, paragraphs, button }: Layout): string {
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 16px;line-height:1.5">${escapeHtml(p)}</p>`)
    .join('');
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:8px;border-top:4px solid ${accent}">
<tr><td style="padding:32px">
<h1 style="margin:0 0 24px;font-size:20px">${escapeHtml(title)}</h1>
${body}
<p style="margin:24px 0 0"><a href="${escapeHtml(button.href)}" style="display:inline-block;padding:12px 20px;background:${accent};color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(button.label)}</a></p>
</td></tr>
</table>
<p style="max-width:560px;margin:16px auto 0;font-size:12px;color:#71717a;text-align:center">Scyther — processamento de vídeos. Este é um e-mail automático.</p>
</body>
</html>`;
}
