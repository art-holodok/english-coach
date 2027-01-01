import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  PayloadTooLargeException,
} from '@nestjs/common';
import { SPEECH_CONFIG, MAX_SPEECH_BYTES, type SpeechConfig } from './speech.config';
import { SpeechClient } from './speech.client';

/** Часть `Express.Multer.File`, которая нужна сервису. */
export interface UploadedAudioFile {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
  size?: number;
}

/** Ответ `POST /api/speech/transcriptions`. */
export interface SpeechTranscriptionResponse {
  text: string;
}

/** Русские тексты ошибок — их же ждёт интерфейс (`utils/speech.ts`). */
export const SPEECH_ERROR_TEXTS = {
  empty: 'Запись пустая — ничего не отправлено',
  notAudio: 'Пришлите аудиофайл — этот формат не поддерживается',
  tooLarge: 'Запись больше 25 МБ — попробуйте разбить на части',
  notConfigured: 'Распознавание речи не настроено',
  rateLimited: 'Слишком много запросов, попробуйте через минуту',
  timeout: 'Сервис распознавания не ответил вовремя — попробуйте ещё раз',
  unavailable: 'Сервис распознавания речи недоступен — попробуйте ещё раз',
} as const;

function speechError(status: HttpStatus, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

/**
 * Распознавание речи (Groq STT, `whisper-large-v3-turbo`) — задача 12.1.
 *
 * Аудио на сервере не сохраняется: буфер из multipart уходит в Groq и
 * забывается. В лог — ровно одна строка на попытку распознавания (модель,
 * длительность запроса, размер, итог), без текста реплики и без ключа.
 */
@Injectable()
export class SpeechService implements OnModuleDestroy {
  private readonly logger = new Logger(SpeechService.name);

  constructor(
    @Inject(SPEECH_CONFIG) private readonly config: SpeechConfig,
    private readonly client: SpeechClient,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.client.close();
  }

  async transcribe(
    file: UploadedAudioFile | undefined,
    language?: string,
  ): Promise<SpeechTranscriptionResponse> {
    if (!file?.buffer?.length) {
      throw new BadRequestException({ code: 'speech_empty', message: SPEECH_ERROR_TEXTS.empty });
    }

    const bytes = file.size ?? file.buffer.byteLength;
    if (bytes > MAX_SPEECH_BYTES) {
      throw new PayloadTooLargeException({
        code: 'speech_too_large',
        message: SPEECH_ERROR_TEXTS.tooLarge,
      });
    }

    const mimeType = String(file.mimetype ?? '').toLowerCase();
    if (!mimeType.startsWith('audio/')) {
      throw new BadRequestException({
        code: 'speech_not_audio',
        message: SPEECH_ERROR_TEXTS.notAudio,
      });
    }

    const startedAt = Date.now();
    if (!this.config.apiKey) {
      this.logResult(bytes, startedAt, 'not_configured');
      throw speechError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'speech_not_configured',
        SPEECH_ERROR_TEXTS.notConfigured,
      );
    }

    const result = await this.client.transcribe({
      buffer: file.buffer,
      fileName: file.originalname || 'audio.webm',
      mimeType,
      language,
    });

    if (result.ok === false) {
      this.logResult(bytes, startedAt, result.kind);
      if (result.kind === 'rate_limited') {
        throw speechError(
          HttpStatus.TOO_MANY_REQUESTS,
          'speech_rate_limited',
          SPEECH_ERROR_TEXTS.rateLimited,
        );
      }
      if (result.kind === 'timeout') {
        throw speechError(
          HttpStatus.GATEWAY_TIMEOUT,
          'speech_timeout',
          SPEECH_ERROR_TEXTS.timeout,
        );
      }
      throw speechError(
        HttpStatus.BAD_GATEWAY,
        'speech_unavailable',
        SPEECH_ERROR_TEXTS.unavailable,
      );
    }

    const text = result.text.trim();
    this.logResult(bytes, startedAt, text ? 'ok' : 'empty');
    return { text };
  }

  /** Одна строка на распознавание: модель, длительность, размер, итог. Без текста и ключа. */
  private logResult(bytes: number, startedAt: number, outcome: string): void {
    this.logger.log(
      `Речь: модель=${this.config.model} bytes=${bytes} durationMs=${Date.now() - startedAt} итог=${outcome}`,
    );
  }
}
