import { HttpException, HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { spawn } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import * as fsSync from 'fs';
import { tmpdir } from 'os';
import * as path from 'path';
import { TTS_CONFIG, type TtsConfig } from './tts.config';
import {
  TTS_ERROR_TEXTS,
  TTS_SPEED_DEFAULT,
  TTS_TEXT_MAX,
  isValidTtsSpeed,
  ttsSpeedMessage,
} from './tts.validation';

/** Результат синтеза: wav-байты и признак попадания в кэш (`X-TTS-Cache`). */
export interface TtsResult {
  buffer: Buffer;
  cache: 'hit' | 'miss';
}

/** Внутренняя причина сбоя Piper: таймаут или ошибка/пустой wav. */
class TtsFailure extends Error {
  constructor(readonly kind: 'timeout' | 'failed') {
    super(kind);
  }
}

function ttsError(status: HttpStatus, code: string, message: string): HttpException {
  return new HttpException({ code, message }, status);
}

/** Команда запуска Piper из строки `PIPER_BIN`: `python3 -m piper` → [`python3`, `-m`, `piper`]. */
function splitCommand(line: string): string[] {
  return line.trim().split(/\s+/).filter(Boolean);
}

/** Валидный заголовок RIFF/WAVE — не отдаём битый файл как озвучку. */
function isWav(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WAVE'
  );
}

/**
 * Озвучка текста локальным Piper (задача 12.2, D24).
 *
 * Piper запускается отдельным процессом (`PIPER_BIN`, по умолчанию
 * `python3 -m piper`) с моделью `-m`, конфигом `-c`, входом/выходом через файлы
 * во временном каталоге и `--length-scale 1/speed`. Таймаут — `PIPER_TIMEOUT_MS`.
 *
 * Кэш: `TTS_CACHE_DIR/<sha256(text + '\n' + speed)>.wav`; запись атомарная
 * (tmp → rename). Параллельные запросы одного ключа ждут один синтез и получают
 * тот же результат. В лог — одна строка на запрос (скорость, число символов,
 * длительность, кэш, итог), без текста реплики.
 */
@Injectable()
export class TtsService {
  private readonly logger = new Logger(TtsService.name);
  private readonly inFlight = new Map<string, Promise<Buffer>>();

  constructor(@Inject(TTS_CONFIG) private readonly config: TtsConfig) {}

  async synthesize(input: { text?: unknown; speed?: unknown }): Promise<TtsResult> {
    const startedAt = Date.now();
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    const chars = text.length;

    if (!text) {
      this.logResult(startedAt, '-', 0, '-', 'empty');
      throw ttsError(HttpStatus.BAD_REQUEST, 'tts_empty_text', TTS_ERROR_TEXTS.empty);
    }
    if (text.length > TTS_TEXT_MAX) {
      this.logResult(startedAt, '-', chars, '-', 'too_long');
      throw ttsError(HttpStatus.BAD_REQUEST, 'tts_text_too_long', TTS_ERROR_TEXTS.tooLong);
    }

    const speed =
      input.speed === undefined || input.speed === null ? TTS_SPEED_DEFAULT : input.speed;
    if (!isValidTtsSpeed(speed)) {
      this.logResult(startedAt, String(speed), chars, '-', 'invalid_speed');
      throw ttsError(
        HttpStatus.BAD_REQUEST,
        'tts_invalid_speed',
        ttsSpeedMessage(speed),
      );
    }

    if (!this.config.enabled) {
      this.logResult(startedAt, speed, chars, '-', 'disabled');
      throw ttsError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'tts_disabled',
        TTS_ERROR_TEXTS.disabled,
      );
    }
    if (!fsSync.existsSync(this.config.modelPath)) {
      this.logResult(startedAt, speed, chars, '-', 'no_model');
      throw ttsError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'tts_disabled',
        TTS_ERROR_TEXTS.disabled,
      );
    }

    const key = createHash('sha256').update(`${text}\n${speed}`).digest('hex');
    const cachePath = path.join(this.config.cacheDir, `${key}.wav`);

    const cached = await this.readCache(cachePath);
    if (cached) {
      this.logResult(startedAt, speed, chars, 'hit', 'ok');
      return { buffer: cached, cache: 'hit' };
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      try {
        const buffer = await pending;
        this.logResult(startedAt, speed, chars, 'hit', 'shared');
        return { buffer, cache: 'hit' };
      } catch (error) {
        // Сбой общего синтеза — тот же 502, что и у запроса-владельца.
        this.failFrom(startedAt, speed, chars, 'hit', error);
      }
    }

    // Убираем из карты и успех, и ошибку: иначе упавший синтез «залипнет» навсегда.
    const tracked = this.render(text, speed, cachePath).finally(() => {
      if (this.inFlight.get(key) === tracked) this.inFlight.delete(key);
    });
    this.inFlight.set(key, tracked);

    try {
      const buffer = await tracked;
      this.logResult(startedAt, speed, chars, 'miss', 'ok');
      return { buffer, cache: 'miss' };
    } catch (error) {
      this.failFrom(startedAt, speed, chars, 'miss', error);
    }
  }

  /** Сбой Piper → строка лога и HTTP 502 с русским текстом (`tts_timeout`/`tts_failed`). */
  private failFrom(
    startedAt: number,
    speed: number | string,
    chars: number,
    cache: 'hit' | 'miss',
    error: unknown,
  ): never {
    const kind = error instanceof TtsFailure ? error.kind : 'failed';
    this.logResult(startedAt, speed, chars, cache, kind);
    if (kind === 'timeout') {
      throw ttsError(HttpStatus.BAD_GATEWAY, 'tts_timeout', TTS_ERROR_TEXTS.timeout);
    }
    throw ttsError(HttpStatus.BAD_GATEWAY, 'tts_failed', TTS_ERROR_TEXTS.failed);
  }

  /** Синтез через Piper с атомарной записью в кэш. */
  private async render(text: string, speed: number, cachePath: string): Promise<Buffer> {
    const tempDir = await fs.mkdtemp(path.join(tmpdir(), 'ec-tts-'));
    const inputPath = path.join(tempDir, 'input.txt');
    const outputPath = path.join(tempDir, 'output.wav');
    const tempCache = path.join(
      this.config.cacheDir,
      `.${path.basename(cachePath)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`,
    );

    try {
      await fs.writeFile(inputPath, text, 'utf8');
      await fs.mkdir(this.config.cacheDir, { recursive: true });

      const [command, ...baseArgs] = splitCommand(this.config.piperBin);
      if (!command) throw new TtsFailure('failed');

      const args = [
        ...baseArgs,
        '-m',
        this.config.modelPath,
        '-c',
        this.config.configPath,
        '-i',
        inputPath,
        '-f',
        outputPath,
        '--length-scale',
        String(1 / speed),
      ];
      await this.runPiper(command, args);

      let buffer: Buffer;
      try {
        buffer = await fs.readFile(outputPath);
      } catch {
        throw new TtsFailure('failed');
      }
      if (!buffer.length || !isWav(buffer)) throw new TtsFailure('failed');

      await fs.writeFile(tempCache, buffer);
      await fs.rename(tempCache, cachePath);
      return buffer;
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      await fs.rm(tempCache, { force: true }).catch(() => undefined);
    }
  }

  /** Запуск Piper с таймаутом; stdout не нужен (результат — файл `-f`). */
  private runPiper(command: string, args: string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(command, args, { stdio: ['ignore', 'ignore', 'ignore'], env: process.env });
      } catch {
        reject(new TtsFailure('failed'));
        return;
      }

      let finished = false;
      const timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        try {
          child.kill('SIGTERM');
        } catch {
          /* процесс уже завершился */
        }
        setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            /* процесс уже завершился */
          }
        }, 500).unref?.();
        reject(new TtsFailure('timeout'));
      }, this.config.timeoutMs);

      child.on('error', () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        reject(new TtsFailure('failed'));
      });

      child.on('close', (code) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new TtsFailure('failed'));
      });
    });
  }

  /** Чтение кэша: битый/пустой файл не отдаём (пересинтезируем). */
  private async readCache(cachePath: string): Promise<Buffer | null> {
    try {
      const buffer = await fs.readFile(cachePath);
      return buffer.length && isWav(buffer) ? buffer : null;
    } catch {
      return null;
    }
  }

  /** Одна строка на запрос: скорость, длина текста, длительность, кэш, итог. */
  private logResult(
    startedAt: number,
    speed: number | string,
    chars: number,
    cache: string,
    outcome: string,
  ): void {
    this.logger.log(
      `Озвучка: speed=${speed} chars=${chars} durationMs=${Date.now() - startedAt} ` +
        `cache=${cache} итог=${outcome}`,
    );
  }
}
