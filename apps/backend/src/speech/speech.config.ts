/**
 * Конфигурация распознавания речи (Groq STT, задача 12.1, D24).
 *
 * Читается из `process.env` в `SpeechModule` через `useFactory` (та же схема,
 * что у `llm.config.ts` и `files/s3.config.ts`).
 *
 * Переменные (`docs/areas/env-vars.md`):
 *   GROQ_API_KEY        — ключ Groq (только на сервере; пусто → 503);
 *   SPEECH_BASE_URL     — база OpenAI-совместимого API, дефолт `https://api.groq.com/openai/v1`;
 *   SPEECH_STT_MODEL    — модель STT, дефолт `whisper-large-v3-turbo`;
 *   SPEECH_PROXY_URL    — HTTP CONNECT-прокси; пусто → `LLM_PROXY_URL` (D27).
 *
 * Секрет в лог/ответы не попадает: наружу только маска (`maskSpeechSecret`).
 */
export interface SpeechConfig {
  /** Ключ Groq. В логи и ответы не попадает. */
  apiKey: string;
  /** База API без хвостового слэша, например `https://api.groq.com/openai/v1`. */
  baseUrl: string;
  /** Модель распознавания (Groq: `whisper-large-v3-turbo`). */
  model: string;
  /** HTTP CONNECT-прокси; пустая строка — идём напрямую. */
  proxyUrl: string;
}

/** Токен конфига (как `LLM_CONFIG` в `llm/`). */
export const SPEECH_CONFIG = Symbol('SPEECH_CONFIG');

export const DEFAULT_SPEECH_BASE_URL = 'https://api.groq.com/openai/v1';
export const DEFAULT_SPEECH_STT_MODEL = 'whisper-large-v3-turbo';

/** Предел Groq (free) и контракта API — 25 МБ на аудиофайл. */
export const MAX_SPEECH_BYTES = 25 * 1024 * 1024;

/** Таймаут одного запроса к Groq — 60 с (контракт задачи 12.1). */
export const SPEECH_TIMEOUT_MS = 60_000;

/** Допустимые значения необязательного поля `language` (авто — поле не передаётся). */
export const SPEECH_LANGUAGES = ['en', 'ru'] as const;
export type SpeechLanguage = (typeof SPEECH_LANGUAGES)[number];

export function loadSpeechConfigFromEnv(): SpeechConfig {
  return {
    apiKey: (process.env.GROQ_API_KEY || '').trim(),
    baseUrl: (process.env.SPEECH_BASE_URL || DEFAULT_SPEECH_BASE_URL)
      .trim()
      .replace(/\/+$/, ''),
    model: (process.env.SPEECH_STT_MODEL || DEFAULT_SPEECH_STT_MODEL).trim(),
    proxyUrl: (process.env.SPEECH_PROXY_URL || process.env.LLM_PROXY_URL || '').trim(),
  };
}

/** Одна строка при старте: без ключа и без аудио. */
export function describeSpeechConfig(config: SpeechConfig): string {
  const proxy = config.proxyUrl ? 'есть' : 'нет';
  const key = config.apiKey ? 'есть' : 'нет';
  return `Speech: model=${config.model}, base=${config.baseUrl}, proxy=${proxy}, key=${key}`;
}
