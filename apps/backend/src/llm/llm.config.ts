/**
 * Конфигурация LLM-шлюза, читается из `process.env` в `LlmModule` (useFactory).
 * `@nestjs/config` в проекте нет — образец тот же, что у `files/s3.config.ts`.
 *
 * Переменные (см. `docker/env.tutor.example` и `docs/areas/env-vars.md`):
 *   OPENROUTER_API_KEY     — ключ провайдера (только на сервере, наружу маска);
 *   LLM_PROXY_URL          — HTTP CONNECT-прокси VPN-gateway (D27); пусто = напрямую;
 *   LLM_MODELS             — список моделей через запятую, порядок = приоритет;
 *   LLM_DAILY_TOKEN_LIMIT  — дневной лимит токенов (0 = без лимита);
 *   LLM_BASE_URL           — база OpenAI-совместимого API (для тестов/другого провайдера);
 *   LLM_DEBUG              — `true`: писать усечённое тело запроса в debug-лог.
 */
export interface LlmConfig {
  /** Ключ провайдера. В логи и ответы не попадает — только через маску. */
  apiKey: string;
  /** База API без хвостового слэша, например `https://openrouter.ai/api/v1`. */
  baseUrl: string;
  /** HTTP CONNECT-прокси; пустая строка — идём напрямую (на проде это 403, D27). */
  proxyUrl: string;
  /** Разрешённые модели в порядке приоритета — только `:free`. */
  models: string[];
  /** Записи `LLM_MODELS` без `:free`: игнорируются, о них пишем предупреждение при старте. */
  paidModelsIgnored: string[];
  /** Дневной лимит токенов (`tokensIn + tokensOut` за календарный день сервера). */
  dailyTokenLimit: number;
  /** Писать ли усечённое тело запроса в debug-лог (по умолчанию выключено). */
  debug: boolean;
}

/** Токен провайдера конфига (как `S3_CONFIG` в `files/`). */
export const LLM_CONFIG = Symbol('LLM_CONFIG');

export const DEFAULT_LLM_BASE_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_LLM_DAILY_TOKEN_LIMIT = 200_000;

/**
 * Бесплатная ли модель. Сейчас разрешены только `:free`-модели OpenRouter
 * (платные — отдельное решение владельца, задача их не включает).
 */
export function isFreeModel(modelId: string): boolean {
  return /:free$/i.test(String(modelId ?? '').trim());
}

function parseList(value: string | undefined): string[] {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseIntOrDefault(value: string | undefined, defaultValue: number): number {
  const n = parseInt(String(value ?? '').trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : defaultValue;
}

function parseBooleanEnv(value: string | undefined): boolean {
  const v = String(value ?? '').trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'yes';
}

/** Собирает конфиг из `process.env` (значения по умолчанию — рабочие для dev). */
export function loadLlmConfigFromEnv(): LlmConfig {
  const requested = parseList(process.env.LLM_MODELS);
  const models = requested.filter(isFreeModel);
  const paidModelsIgnored = requested.filter((model) => !isFreeModel(model));

  return {
    apiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
    baseUrl: (process.env.LLM_BASE_URL || DEFAULT_LLM_BASE_URL).trim().replace(/\/+$/, ''),
    proxyUrl: (process.env.LLM_PROXY_URL || '').trim(),
    models,
    paidModelsIgnored,
    dailyTokenLimit: parseIntOrDefault(
      process.env.LLM_DAILY_TOKEN_LIMIT,
      DEFAULT_LLM_DAILY_TOKEN_LIMIT,
    ),
    debug: parseBooleanEnv(process.env.LLM_DEBUG),
  };
}

/**
 * Одна строка лога при старте: `LLM: proxy=есть, models=<список>, budget=<лимит>/день`.
 * Ключа здесь нет и быть не может.
 */
export function describeLlmConfig(config: LlmConfig): string {
  const proxy = config.proxyUrl ? 'есть' : 'нет';
  const models = config.models.length > 0 ? config.models.join(', ') : '(список пуст)';
  const budget = config.dailyTokenLimit > 0 ? `${config.dailyTokenLimit}/день` : 'без лимита';
  return `LLM: proxy=${proxy}, models=${models}, budget=${budget}`;
}
