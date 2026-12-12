import type { ZodType } from 'zod';

/**
 * Типы шлюза к LLM (OpenRouter, OpenAI-совместимый протокол).
 *
 * Здесь только «словарь» — значение и поведение живут в `llm.client.ts`
 * (транспорт: прокси, ретраи, таймауты, SSE, Zod) и `llm.service.ts`
 * (учёт расхода, дневной лимит, health, лог при старте).
 */

/** Роль сообщения в диалоге — как в OpenAI-совместимом API. */
export type LlmRole = 'system' | 'user' | 'assistant';

/** Одно сообщение промпта. */
export interface LlmMessage {
  role: LlmRole;
  content: string;
}

/**
 * Коды ошибок шлюза. Наружу (в API) отдаём именно код, а не текст провайдера:
 * сообщение может содержать детали сети и не должно быть стектрейсом.
 */
export type LlmErrorCode =
  /** Запрошена модель без суффикса `:free` — платные модели запрещены. */
  | 'llm_paid_model_forbidden'
  /** Все модели из `LLM_MODELS` отказали (сеть, прокси, 5xx, 429 после ретраев). */
  | 'llm_unavailable'
  /**
   * Явно выбранная модель не найдена у провайдера (HTTP 404): её сняли
   * с производства. Отдельный код, а не `llm_unavailable`, — чтобы вызывающий
   * код мог повторить запрос на дефолтной модели каталога
   * (`fallbackModel()`), а не показать «репетитор молчит».
   */
  | 'llm_model_unavailable'
  /** Дневной лимит токенов (`LLM_DAILY_TOKEN_LIMIT`) исчерпан — провайдер не вызывался. */
  | 'llm_budget_exceeded'
  /** Ответ модели не JSON или не прошёл Zod-схему. */
  | 'llm_invalid_json'
  /** Вызывающий код отменил запрос (`AbortSignal`) — например, клиент закрыл соединение. */
  | 'llm_aborted';

/** Расход токенов одного вызова (0, если провайдер их не вернул). */
export interface LlmUsage {
  tokensIn: number;
  tokensOut: number;
}

/** Ошибка вызова. Никогда не содержит ключ: строки прогоняются через маску. */
export interface LlmError {
  ok: false;
  code: LlmErrorCode;
  message: string;
  /** Модель, на которой остановились (последняя из списка приоритета). */
  model?: string;
  /**
   * HTTP-статус провайдера, если отказ пришёл ответом (429/5xx/404/…).
   * Нужен шлюзу, чтобы отличить rate limit (429) от прочих отказов в логе;
   * наружу (в API) не отдаётся.
   */
  httpStatus?: number;
  /** Сколько токенов успели потратить (для журнала `llm_calls`). */
  usage?: LlmUsage;
  /** Длительность вызова в мс (для журнала). */
  ms?: number;
}

/** Успешный нестриминговый ответ. */
export interface LlmChatResult {
  ok: true;
  text: string;
  model: string;
  usage: LlmUsage;
  ms: number;
}

/** Ответ `chat()` без стриминга. */
export type LlmChatResponse = LlmChatResult | LlmError;

/**
 * Событие стрима: дельты текста, затем `done` (или `error`).
 * Отдельный `done` нужен, чтобы вызывающий код узнал модель/токены/время
 * и записал журнал ровно один раз.
 */
export type LlmStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'error'; code: LlmErrorCode; message: string; model?: string }
  | { type: 'done'; model: string; usage: LlmUsage; ms: number };

/** Таймауты одного вызова (мс); по умолчанию — `DEFAULT_LLM_TIMEOUTS` в клиенте. */
export interface LlmTimeouts {
  /** Установка соединения (в т.ч. CONNECT через прокси). */
  connectMs: number;
  /** До первого токена: заголовки ответа и первый чанк стрима. */
  firstTokenMs: number;
  /** Ответ целиком. */
  totalMs: number;
}

/** Параметры вызова `chat()`. */
export interface LlmChatOptions {
  messages: LlmMessage[];
  /**
   * Конкретная модель. Если не задана — идём по `LLM_MODELS` в порядке приоритета.
   * Модель без суффикса `:free` отвергается кодом `llm_paid_model_forbidden`.
   */
  model?: string;
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  /** Куда пишем расход: `chat`, `translate`, `grade`, `extract`, `health`, ... */
  purpose?: string;
  /** Отмена (например, клиент закрыл соединение). */
  signal?: AbortSignal;
  /** Переопределение таймаутов (health-пинг — короткий). */
  timeouts?: Partial<LlmTimeouts>;
  /**
   * Не пропускать модель, которая «остывает» после недавнего `429`.
   *
   * По умолчанию шлюз выкидывает такие модели из перебора (кулдаун ~60 с), чтобы
   * занятие не ждало перегруженную очередь. Проверкам связи (`GET /api/llm/health`,
   * `npm run llm:ping`) нужно состояние конкретной модели — они ставят `true`.
   */
  skipCooldown?: boolean;
  /**
   * Проверить только указанную модель, без перебора резервных.
   *
   * Нужно проверкам связи: иначе отказ одной модели (429) маскируется ответом
   * следующей, и health показывает «ok» у занятой модели — ровно та ошибка,
   * из-за которой «мёртвый» вариант в `/settings` долго не замечается.
   */
  exactModel?: boolean;
}

/** Параметры `json()`: ответ модели разбирается и валидируется Zod-схемой. */
export interface LlmJsonOptions<T> {
  /** Схема, которой должен соответствовать ответ. Передаёт вызывающий код. */
  schema: ZodType<T>;
  messages: LlmMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  purpose?: string;
  signal?: AbortSignal;
  timeouts?: Partial<LlmTimeouts>;
}

/** Успешный структурированный ответ: уже провалидированные данные. */
export interface LlmJsonResult<T> {
  ok: true;
  data: T;
  model: string;
  usage: LlmUsage;
  ms: number;
}

/** Ответ `json()` — либо валидные данные, либо код ошибки (`llm_invalid_json` и др.). */
export type LlmJsonResponse<T> = LlmJsonResult<T> | LlmError;
