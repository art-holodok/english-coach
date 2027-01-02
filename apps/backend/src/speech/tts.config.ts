/**
 * Конфигурация озвучки (TTS, локальный Piper; задача 12.2, D24).
 *
 * Читается из `process.env` в `SpeechModule` через `useFactory` (как
 * `speech.config.ts`). Переменные (`docs/areas/env-vars.md`):
 *
 *   TTS_ENABLED        — `true`/`false`; пусто → включена, если файл модели найден;
 *   PIPER_BIN          — команда запуска Piper, дефолт `python3 -m piper`
 *                        (в e2e — заглушка `e2e/fixtures/fake-piper.sh`);
 *   PIPER_MODEL_PATH   — файл модели, дефолт `./data/tts/en_US-ryan-high.onnx`;
 *   TTS_CACHE_DIR      — каталог кэша wav, дефолт `./data/tts`;
 *   PIPER_TIMEOUT_MS   — таймаут синтеза, дефолт 15000.
 *
 * Конфиг модели Piper (`-c`) лежит рядом: `<модель>.onnx.json`. В лог при
 * старте попадает одна строка без текстов и секретов.
 */
import * as fs from 'fs';
import * as path from 'path';

export interface TtsConfig {
  /** Включена ли озвучка (явный флаг или найденная модель). */
  enabled: boolean;
  /** Команда запуска Piper (может быть составной: `python3 -m piper`). */
  piperBin: string;
  /** Абсолютный путь к `.onnx`-модели голоса. */
  modelPath: string;
  /** Абсолютный путь к конфигу модели (`.onnx.json`). */
  configPath: string;
  /** Абсолютный путь к каталогу кэша wav. */
  cacheDir: string;
  /** Таймаут одного синтеза, мс. */
  timeoutMs: number;
}

/** Токен конфига (как `SPEECH_CONFIG` в `speech.config.ts`). */
export const TTS_CONFIG = Symbol('TTS_CONFIG');

export const DEFAULT_PIPER_BIN = 'python3 -m piper';
export const DEFAULT_PIPER_MODEL_PATH = './data/tts/en_US-ryan-high.onnx';
export const DEFAULT_TTS_CACHE_DIR = './data/tts';
export const DEFAULT_PIPER_TIMEOUT_MS = 15_000;

/** `true`/`false` из env; пусто/неизвестно → `null` (решает наличие модели). */
function parseBooleanEnv(value: string | undefined): boolean | null {
  if (value === undefined) return null;
  const text = value.trim().toLowerCase();
  if (!text) return null;
  if (['true', '1', 'yes', 'on'].includes(text)) return true;
  if (['false', '0', 'no', 'off'].includes(text)) return false;
  return null;
}

/** Конфиг Piper рядом с моделью: `x.onnx` → `x.onnx.json`. */
function configPathFor(modelPath: string): string {
  return modelPath.endsWith('.onnx') ? `${modelPath}.json` : `${modelPath}.onnx.json`;
}

export function loadTtsConfigFromEnv(): TtsConfig {
  const modelPath = path.resolve(
    (process.env.PIPER_MODEL_PATH || DEFAULT_PIPER_MODEL_PATH).trim(),
  );
  const cacheDir = path.resolve((process.env.TTS_CACHE_DIR || DEFAULT_TTS_CACHE_DIR).trim());
  const piperBin = (process.env.PIPER_BIN || DEFAULT_PIPER_BIN).trim() || DEFAULT_PIPER_BIN;

  const timeoutRaw = Number(process.env.PIPER_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw > 0
      ? Math.floor(timeoutRaw)
      : DEFAULT_PIPER_TIMEOUT_MS;

  const explicit = parseBooleanEnv(process.env.TTS_ENABLED);
  const modelFound = fs.existsSync(modelPath);
  const enabled = explicit === null ? modelFound : explicit === true;

  return {
    enabled,
    piperBin,
    modelPath,
    configPath: configPathFor(modelPath),
    cacheDir,
    timeoutMs,
  };
}

/** Одна строка при старте: без текстов и секретов. */
export function describeTtsConfig(config: TtsConfig): string {
  return (
    `TTS: enabled=${config.enabled ? 'да' : 'нет'}, piper=${config.piperBin}, ` +
    `model=${config.modelPath}, cache=${config.cacheDir}, timeoutMs=${config.timeoutMs}`
  );
}
