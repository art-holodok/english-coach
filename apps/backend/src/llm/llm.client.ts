import { Agent, Dispatcher, ProxyAgent, request } from 'undici';
import type { ZodError, ZodType } from 'zod';
import { isFreeModel, type LlmConfig } from './llm.config';
import type {
  LlmChatOptions,
  LlmChatResponse,
  LlmError,
  LlmErrorCode,
  LlmJsonOptions,
  LlmJsonResponse,
  LlmMessage,
  LlmStreamEvent,
  LlmTimeouts,
  LlmUsage,
} from './llm.types';

/**
 * HTTP-клиент к OpenAI-совместимому API (OpenRouter) — без Nest-зависимостей.
 *
 * Отдельный класс, а не всё в `LlmService`, по двум причинам:
 *   1) его можно запустить из CLI (`npm run llm:ping`) без поднятия Nest и БД;
 *   2) транспорт (прокси/ретраи/таймауты/SSE) проверяется временными скриптами.
 *
 * Правила (задача «шлюз к LLM», D27):
 *   - трафик идёт ТОЛЬКО через `ProxyAgent(LLM_PROXY_URL)`; пустой прокси —
 *     предупреждение в лог, но запрос делается (на проде это 403 — ожидаемо);
 *   - модели — только `:free`, иначе `llm_paid_model_forbidden`;
 *   - явная модель (из `settings.llm`) идёт первой, но при отказе провайдера
 *     шлюз перебирает `LLM_MODELS` — 429/5xx/404 не оставляют без ответа;
 *   - `reasoning: { enabled: false }` в каждом запросе: «думающие» бесплатные
 *     модели иначе съедают `max_tokens` рассуждениями и отдают пустой `content`;
 *   - ретраи: 5xx и сетевые ошибки — до 3 повторов (пауза 0.5 → 1 → 2 с,
 *     `Retry-After` не больше 30 с); `429` — у первой модели **один** короткий
 *     повтор (пауза ≤ 0.5 с), дальше сразу следующая модель списка: лимит висит на
 *     upstream-провайдере free-модели, и три паузы только оттягивают ответ;
 *   - модель, получившая `429`, «остывает» 60 с (`cooldowns`): следующие вызовы
 *     её пропускают. Если остывают все — перебор идёт по полному списку, чтобы
 *     кулдаун не оставил занятие без ответа;
 *   - таймауты: соединение 15 с, первый токен 30 с, ответ целиком 120 с;
 *   - ключ не попадает ни в логи, ни в сообщения ошибок (`maskSecret`).
 */

/** Минимальный логгер: подходит и Nest `Logger`, и `console`. */
export interface LlmLogger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  debug(message: string): void;
}

const consoleLogger: LlmLogger = {
  log: (message) => console.log(message),
  warn: (message) => console.warn(message),
  error: (message) => console.error(message),
  debug: (message) => console.debug(message),
};

/** Таймауты по умолчанию (мс): 15 с соединение, 30 с первый токен, 120 с ответ. */
export const DEFAULT_LLM_TIMEOUTS: LlmTimeouts = {
  connectMs: 15_000,
  firstTokenMs: 30_000,
  totalMs: 120_000,
};

/** Сколько раз повторяем запрос после первой неудачи (5xx, сеть). */
const MAX_RETRIES = 3;
/** Паузы между попытками: 0.5 с, 1 с, 2 с. */
const RETRY_DELAYS_MS = [500, 1_000, 2_000];
/**
 * Сколько раз повторяем `429` у первой (явной) модели.
 *
 * Один короткий повтор — страховка от случайного лимита; дальше сразу следующая
 * модель списка. Три повтора у «мёртвой» свободной модели — это 5–6 с до первого
 * токена (живая приёмка 2026-12-11: gemma 429 на каждом повторе, ответ давал
 * резервный nemotron).
 */
const PRIMARY_MAX_RETRIES_429 = 1;
/** Потолок паузы перед повтором `429`: free-модель не стоит ждать дольше полусекунды. */
const MAX_429_RETRY_DELAY_MS = 500;
/** Потолок паузы из `Retry-After`: провайдер не должен вешать запрос на минуты. */
const MAX_RETRY_AFTER_MS = 30_000;
/**
 * Окно «остывания» модели после `429`.
 *
 * Лимит у бесплатных моделей общий на upstream-провайдера и живёт минутами:
 * без памяти о неудаче каждое следующее сообщение снова бьётся в ту же модель и
 * теряет 1–2 с. Через минуту модель снова участвует в переборе — это не бан,
 * а способ не тратить время на заведомо занятую очередь.
 */
const RATE_LIMIT_COOLDOWN_MS = 60_000;
/**
 * «Рассуждения» выключены для всех вызовов шлюза.
 *
 * Каталог — новые бесплатные «думающие» модели: по умолчанию они тратят
 * `max_tokens` на reasoning, и при небольшом лимите `content` приходит пустым
 * (`finish_reason=length`, `reasoning_tokens` = весь лимит, проверено на проде
 * 2026-12-11: nemotron-3.5-super-vl, max_tokens=120). Перевод, чат и дистилляция
 * рассуждений не требуют, поэтому просим провайдера их не генерировать;
 * `reasoning: { effort: 'low' }` не помогает (сотни reasoning-токенов всё равно).
 */
const REASONING_DISABLED = { enabled: false } as const;
/** Сколько символов тела писать в debug-лог (`LLM_DEBUG=true`). */
const DEBUG_BODY_LIMIT = 2_000;

/** Текст ошибки, из которого вычищен ключ и всё, что похоже на ключ OpenRouter. */
export function maskSecret(text: unknown, secret?: string): string {
  let out = String(text ?? '');
  if (secret) out = out.split(secret).join('***');
  // Ключи OpenRouter: sk-or-v1-..., sk-or-...
  return out.replace(/sk-or-[A-Za-z0-9._-]+/gi, '***');
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * `Retry-After` — либо секунды, либо HTTP-дата. Возвращает мс или `null`.
 */
export function parseRetryAfterMs(value: string | string[] | undefined): number | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (!text) return null;

  if (/^\d+(\.\d+)?$/.test(text)) {
    return Math.max(0, Math.round(parseFloat(text) * 1000));
  }

  const date = Date.parse(text);
  if (Number.isNaN(date)) return null;
  return Math.max(0, date - Date.now());
}

/**
 * Парсер SSE-строк `data: {...}` / `data: [DONE]`.
 *
 * Чанки приходят произвольными кусками: строка может быть разрезана по границе
 * (`{"cho` + `ices":...}`), а в одном чанке может быть несколько строк.
 * Поэтому копим буфер и отдаём только целые строки; `flush()` — хвост без
 * завершающего перевода строки.
 */
export class SseParser {
  private buffer = '';

  push(chunk: string): string[] {
    this.buffer += chunk;
    const payloads: string[] = [];
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      const payload = SseParser.parseLine(line);
      if (payload !== null) payloads.push(payload);
      index = this.buffer.indexOf('\n');
    }
    return payloads;
  }

  flush(): string[] {
    const rest = this.buffer.replace(/\r$/, '');
    this.buffer = '';
    const payload = SseParser.parseLine(rest);
    return payload === null ? [] : [payload];
  }

  /** Одна строка SSE → payload, либо `null` (комментарий, пустая строка, другое поле). */
  private static parseLine(line: string): string | null {
    if (!line) return null;
    // `: OPENROUTER PROCESSING` — keep-alive комментарий OpenRouter.
    if (line.startsWith(':')) return null;
    if (!line.startsWith('data:')) return null;
    const payload = line.slice('data:'.length);
    // После `data:` по спеке один необязательный пробел.
    return payload.startsWith(' ') ? payload.slice(1) : payload;
  }
}

/**
 * Достаёт JSON из ответа модели: чистый JSON, ```json-обёртка или текст с
 * JSON внутри (модели любят добавлять «Вот результат:»).
 * Возвращает `undefined`, если разобрать нечего.
 */
export function extractJsonPayload(raw: string): unknown {
  const text = String(raw ?? '').trim();
  if (!text) return undefined;

  const direct = tryParseJson(text);
  if (direct !== undefined) return direct;

  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    const fromFence = tryParseJson(fence[1].trim());
    if (fromFence !== undefined) return fromFence;
  }

  const start = text.search(/[[{]/);
  const lastBrace = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (start >= 0 && lastBrace > start) {
    return tryParseJson(text.slice(start, lastBrace + 1));
  }

  return undefined;
}

function tryParseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Короткое описание ошибки Zod — без всего дампа, только первые 3 проблемы. */
export function describeZodError(error: ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '(корень)'}: ${issue.message}`)
    .join('; ');
}

function numberOrZero(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function extractUsage(payload: any): LlmUsage {
  const usage = payload?.usage ?? {};
  return {
    tokensIn: numberOrZero(usage.prompt_tokens ?? usage.input_tokens),
    tokensOut: numberOrZero(usage.completion_tokens ?? usage.output_tokens),
  };
}

function extractContent(payload: any): string {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : String(part?.text ?? '')))
      .join('');
  }
  return '';
}

/** Коды undici «сеть не в порядке» — их повторяем (прокси/соединение моргнуло). */
const RETRYABLE_TRANSPORT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_CLOSED',
]);

function errorCodeOf(error: any): string {
  return String(error?.code ?? error?.cause?.code ?? '');
}

function isAbortError(error: any): boolean {
  return (
    error?.name === 'AbortError' ||
    error?.code === 'UND_ERR_ABORTED' ||
    /aborted/i.test(String(error?.message ?? ''))
  );
}

/** Итог одной попытки отправки: успешный ответ или ошибка (уже с маской). */
type SendResult =
  | {
      ok: true;
      response: Dispatcher.ResponseData;
      /** Остановить таймеры и освободить тело, если его не дочитали. */
      cleanup: () => void;
    }
  | { ok: false; error: LlmError };

/** Нормализованные параметры одного вызова (модель уже выбрана). */
interface CallOptions {
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  timeouts: LlmTimeouts;
  /** Просить JSON-объект (`response_format`). */
  json?: boolean;
  /**
   * Сколько раз повторять `429` этой попытки: у первой модели —
   * `PRIMARY_MAX_RETRIES_429`, у остальных — `MAX_RETRIES`.
   */
  maxRetries429: number;
  /** Проверять модель даже в кулдауне после `429` (health-пинг, CLI). */
  skipCooldown: boolean;
  /** Не перебирать резервные модели: ответ должен быть именно от этой (health). */
  exactModel: boolean;
}

export class LlmClient {
  private dispatcher: Dispatcher | null = null;
  /** Модель → монотонное время (мс), до которого её пропускаем после `429`. */
  private readonly cooldowns = new Map<string, number>();

  constructor(
    private readonly config: LlmConfig,
    private readonly logger: LlmLogger = consoleLogger,
  ) {}

  /**
   * Модели, которые прямо сейчас «остывают» после `429`.
   *
   * Нужно проверкам связи: `GET /api/llm/health` показывает `cooling` у каждой
   * модели каталога, `npm run llm:ping` печатает список в конце.
   */
  coolingModels(now: number = Date.now()): string[] {
    const cooling: string[] = [];
    for (const [model, until] of this.cooldowns) {
      if (until > now) cooling.push(model);
      else this.cooldowns.delete(model);
    }
    return cooling;
  }

  /** Одна попытка без стриминга. */
  async complete(opts: LlmChatOptions): Promise<LlmChatResponse> {
    return this.completeWithFallback(this.normalize(opts), opts.model);
  }

  /** Стрим: дельты текста, затем `done` либо `error` (наружу не отдаём — задача чата). */
  stream(opts: LlmChatOptions): AsyncGenerator<LlmStreamEvent> {
    return this.streamWithFallback(this.normalize(opts), opts.model);
  }

  /** JSON + Zod: ответ модели парсится и валидируется схемой вызывающего кода. */
  async json<T>(opts: LlmJsonOptions<T>): Promise<LlmJsonResponse<T>> {
    const result = await this.completeWithFallback(
      this.normalize({ ...opts, json: true }),
      opts.model,
    );
    if (result.ok === false) return result;

    const payload = extractJsonPayload(result.text);
    if (payload === undefined) {
      return {
        ok: false,
        code: 'llm_invalid_json',
        message: 'Ответ модели — не JSON',
        model: result.model,
        usage: result.usage,
        ms: result.ms,
      };
    }

    const validated = opts.schema.safeParse(payload);
    if (!validated.success) {
      return {
        ok: false,
        code: 'llm_invalid_json',
        message: `Ответ модели не прошёл схему: ${describeZodError(validated.error)}`,
        model: result.model,
        usage: result.usage,
        ms: result.ms,
      };
    }

    return { ok: true, data: validated.data, model: result.model, usage: result.usage, ms: result.ms };
  }

  /** Закрыть соединения (в Nest — на `onModuleDestroy`, в CLI — перед выходом). */
  async close(): Promise<void> {
    const dispatcher = this.dispatcher;
    this.dispatcher = null;
    if (dispatcher) await dispatcher.close().catch(() => undefined);
  }

  // ---------------------------------------------------------------------------
  // Модели
  // ---------------------------------------------------------------------------

  /**
   * Список моделей для вызова: переданная явно, затем `LLM_MODELS`
   * в порядке приоритета (без дубля явной). Платная модель — отказ, а не
   * «попробуем всё равно».
   *
   * Явная модель идёт первой, но не остаётся единственной: провайдер отвечает
   * 429 «temporarily rate-limited upstream» на популярные бесплатные модели, и
   * без перебора владелец получал бы `llm_unavailable` вместо ответа. Пустой
   * `LLM_MODELS` — прежнее поведение, только явная модель.
   *
   * Без ключа отвечаем сразу: модель теперь приходит из настроек владельца
   * (`settings.llm`), то есть передаётся почти всегда, а запрос без ключа всё
   * равно получит 401 — только после попытки соединения и ретраев. На стенде
   * без VPN это лишние секунды в каждом занятии и в дистилляции.
   *
   * Модели, получившие `429` меньше минуты назад, из списка выкидываются
   * (кулдаун): повторная отправка не ждёт ту же перегруженную очередь. Если
   * остывают все — возвращается полный список: кулдаун — это оптимизация, а не
   * повод отдать `llm_unavailable`. `skipCooldown` (health, CLI) отключает
   * фильтр: там нужно состояние конкретной модели, а не быстрый ответ;
   * `exactModel` оставляет в списке только её — иначе отказ одной модели
   * маскируется ответом следующей и health показывает «ok» у занятой.
   */
  private resolveModels(
    requested?: string,
    skipCooldown = false,
    exactModel = false,
  ): string[] | LlmError {
    if (!this.config.apiKey) {
      return {
        ok: false,
        code: 'llm_unavailable',
        message: 'OPENROUTER_API_KEY не задан — вызов LLM невозможен',
      };
    }

    if (requested) {
      if (!isFreeModel(requested)) {
        return {
          ok: false,
          code: 'llm_paid_model_forbidden',
          message: `Модель ${requested} не бесплатная: разрешены только модели с суффиксом :free`,
          model: requested,
        };
      }
      if (exactModel) return this.withoutCooling([requested], skipCooldown);
      const others = this.config.models.filter((model) => model !== requested);
      return this.withoutCooling([requested, ...others], skipCooldown);
    }

    if (this.config.models.length === 0) {
      return {
        ok: false,
        code: 'llm_unavailable',
        message: 'Не задан список моделей (LLM_MODELS) — вызывать нечего',
      };
    }

    return this.withoutCooling(this.config.models, skipCooldown);
  }

  /**
   * Убирает из списка модели в кулдауне (просроченные записи попутно чистит).
   * Если после фильтра не осталось ничего — возвращает список как есть.
   */
  private withoutCooling(models: string[], skipCooldown: boolean): string[] {
    const unique = models.filter((model, index) => models.indexOf(model) === index);
    if (skipCooldown) return unique;

    const now = Date.now();
    const fresh = unique.filter((model) => !this.isCooling(model, now));
    if (fresh.length === 0) {
      if (unique.length > 0) {
        this.logger.debug(
          `LLM: все модели (${unique.length}) «остывают» после 429 — перебираем полный список`,
        );
      }
      return unique;
    }
    if (fresh.length < unique.length) {
      const skipped = unique.filter((model) => !fresh.includes(model));
      this.logger.debug(`LLM: пропускаю остывающие модели: ${skipped.join(', ')}`);
    }
    return fresh;
  }

  /** Модель в кулдауне после 429? Просроченная запись удаляется. */
  private isCooling(model: string, now: number): boolean {
    const until = this.cooldowns.get(model);
    if (until === undefined) return false;
    if (until <= now) {
      this.cooldowns.delete(model);
      return false;
    }
    return true;
  }

  /** Запомнить, что модель упёрлась в `429`: следующие вызовы её пропустят. */
  private markCooling(model: string): void {
    this.cooldowns.set(model, Date.now() + RATE_LIMIT_COOLDOWN_MS);
    this.logger.debug(`LLM: модель ${model} остывает ${RATE_LIMIT_COOLDOWN_MS / 1000} с после 429`);
  }

  private normalize(opts: LlmChatOptions & { json?: boolean }): CallOptions {
    return {
      messages: opts.messages,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
      signal: opts.signal,
      timeouts: { ...DEFAULT_LLM_TIMEOUTS, ...(opts.timeouts ?? {}) },
      json: opts.json,
      maxRetries429: MAX_RETRIES,
      skipCooldown: opts.skipCooldown === true,
      exactModel: opts.exactModel === true,
    };
  }

  /** Параметры попытки для модели из позиции `index` списка перебора. */
  private optionsFor(options: CallOptions, index: number): CallOptions {
    // Первая модель — та, что выбрал владелец (или верхняя в `LLM_MODELS`): после
    // `429` жать её не надо, следующая в списке ответит быстрее.
    if (index > 0) return options;
    return { ...options, maxRetries429: PRIMARY_MAX_RETRIES_429 };
  }

  // ---------------------------------------------------------------------------
  // Отправка с ретраями и таймаутами
  // ---------------------------------------------------------------------------

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config.apiKey}`,
      'Content-Type': 'application/json',
      // OpenRouter любит эти два заголовка для атрибуции; ключ/приватность не трогают.
      'HTTP-Referer': 'https://en-coach.duckdns.org',
      'X-Title': 'English Coach',
      Accept: 'application/json',
    };
  }

  private getDispatcher(): Dispatcher {
    if (this.dispatcher) return this.dispatcher;

    const connect = { timeout: DEFAULT_LLM_TIMEOUTS.connectMs };
    if (this.config.proxyUrl) {
      this.dispatcher = new ProxyAgent({
        uri: this.config.proxyUrl,
        connect,
        requestTls: connect,
      });
    } else {
      this.logger.warn('LLM: LLM_PROXY_URL пуст — запрос пойдёт напрямую (на проде это 403)');
      this.dispatcher = new Agent({ connect });
    }
    return this.dispatcher;
  }

  /**
   * POST /chat/completions с ретраями 429/5xx/сетевых ошибок.
   *
   * `429` повторяется не больше `opts.maxRetries429` раз (у первой модели — один
   * короткий повтор): лимит у free-модели висит на upstream-провайдере, и
   * выждать его ретраями нельзя — быстрее отдать запрос следующей модели
   * (`completeWithFallback`/`streamWithFallback`). `5xx` и сетевые ошибки
   * по-прежнему до 3 повторов.
   *
   * Таймеры: общий (120 с) живёт до конца чтения тела, `headersTimeout`
   * (30 с) — до первого токена, `connect.timeout` (15 с) — на соединение.
   */
  private async send(
    model: string,
    payload: Record<string, unknown>,
    opts: CallOptions,
  ): Promise<SendResult> {
    const url = `${this.config.baseUrl}/chat/completions`;
    const body = JSON.stringify(payload);
    if (this.config.debug) {
      this.logger.debug(`LLM debug: POST ${url} body=${truncate(body, DEBUG_BODY_LIMIT)}`);
    }

    let lastError: LlmError = {
      ok: false,
      code: 'llm_unavailable',
      message: 'Провайдер LLM недоступен',
    };
    let retryAfterMs: number | null = null;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      if (attempt > 0) {
        const delay =
          retryAfterMs ??
          RETRY_DELAYS_MS[attempt - 1] ??
          RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
        await sleep(Math.min(delay, MAX_RETRY_AFTER_MS));
      }

      if (opts.signal?.aborted) {
        return { ok: false, error: { ok: false, code: 'llm_aborted', message: 'Запрос отменён' } };
      }

      const controller = new AbortController();
      let timedOut = false;
      const totalTimer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, opts.timeouts.totalMs);
      const onExternalAbort = () => controller.abort();
      opts.signal?.addEventListener('abort', onExternalAbort, { once: true });
      const stopTimers = () => {
        clearTimeout(totalTimer);
        opts.signal?.removeEventListener('abort', onExternalAbort);
      };

      try {
        const response = await request(url, {
          method: 'POST',
          headers: this.headers(),
          body,
          dispatcher: this.getDispatcher(),
          headersTimeout: opts.timeouts.firstTokenMs,
          bodyTimeout: opts.timeouts.firstTokenMs,
          signal: controller.signal,
        });

        if (response.statusCode >= 200 && response.statusCode < 300) {
          const cleanup = () => {
            stopTimers();
            // Тело не дочитали (ошибка парсинга / ранний выход из стрима) — закрываем.
            if (!response.body.readableEnded) {
              try {
                response.body.destroy();
              } catch {
                /* тело уже закрыто */
              }
            }
          };
          return { ok: true, response, cleanup };
        }

        const rawBody = await response.body.text().catch(() => '');
        const masked = truncate(maskSecret(rawBody, this.config.apiKey), 300);
        const mapped = this.describeHttpError(response.statusCode, masked);
        lastError = mapped.error;
        retryAfterMs = parseRetryAfterMs((response.headers as Record<string, string>)['retry-after']);
        stopTimers();

        const is429 = response.statusCode === 429;
        if (is429) {
          // Модель занята на стороне провайдера — следующие вызовы её пропустят.
          this.markCooling(model);
          // Free-модель не стоит ждать дольше секунды: ответ быстрее даст резерв.
          if (retryAfterMs !== null) retryAfterMs = Math.min(retryAfterMs, MAX_429_RETRY_DELAY_MS);
        }
        const retryLimit = is429 ? opts.maxRetries429 : MAX_RETRIES;

        if (!mapped.retryable || attempt >= retryLimit) return { ok: false, error: lastError };
        this.logger.warn(
          `LLM: ${mapped.error.code} (HTTP ${response.statusCode}) — повтор ${attempt + 1}/${retryLimit}`,
        );
        continue;
      } catch (error: any) {
        stopTimers();

        if (opts.signal?.aborted) {
          return { ok: false, error: { ok: false, code: 'llm_aborted', message: 'Запрос отменён' } };
        }

        if (timedOut) {
          // Общий таймаут не повторяем: 4 × 120 с — это не ретрай, а зависание.
          return {
            ok: false,
            error: {
              ok: false,
              code: 'llm_unavailable',
              message: `Таймаут ответа LLM (${opts.timeouts.totalMs} мс)`,
            },
          };
        }

        const code = errorCodeOf(error);
        const retryable = RETRYABLE_TRANSPORT_CODES.has(code) || !code;
        const message = maskSecret(error?.message ?? String(error), this.config.apiKey);
        lastError = {
          ok: false,
          code: 'llm_unavailable',
          message: `Ошибка связи с LLM${code ? ` (${code})` : ''}: ${message}`,
        };
        retryAfterMs = null;

        if (!retryable || attempt === MAX_RETRIES || isAbortError(error)) {
          return { ok: false, error: lastError };
        }
        this.logger.warn(
          `LLM: ${lastError.code} — повтор ${attempt + 1}/${MAX_RETRIES}: ${lastError.message}`,
        );
      }
    }

    return { ok: false, error: lastError };
  }

  /** HTTP-статус провайдера → код шлюза + понятное сообщение (без ключа и стектрейса). */
  private describeHttpError(
    status: number,
    providerMessage: string,
  ): { error: LlmError; retryable: boolean } {
    const tail = providerMessage ? `: ${providerMessage}` : '';

    if (status === 429) {
      return {
        error: {
          ok: false,
          code: 'llm_unavailable',
          message: `Провайдер LLM ограничил частоту запросов (429)${tail}`,
          httpStatus: status,
        },
        retryable: true,
      };
    }
    if (status >= 500) {
      return {
        error: {
          ok: false,
          code: 'llm_unavailable',
          message: `Провайдер LLM ответил ошибкой ${status}${tail}`,
          httpStatus: status,
        },
        retryable: true,
      };
    }
    if (status === 404) {
      return {
        error: {
          ok: false,
          code: 'llm_model_unavailable',
          message: `Модель недоступна (404) — возможно, её сняли с производства${tail}`,
          httpStatus: status,
        },
        retryable: false,
      };
    }
    if (status === 401 || status === 403) {
      return {
        error: {
          ok: false,
          code: 'llm_unavailable',
          message: `Провайдер отклонил запрос (${status}) — проверь OPENROUTER_API_KEY и LLM_PROXY_URL${tail}`,
          httpStatus: status,
        },
        retryable: false,
      };
    }

    return {
      error: {
        ok: false,
        code: 'llm_unavailable',
        message: `Провайдер LLM ответил ошибкой ${status}${tail}`,
        httpStatus: status,
      },
      // 400/402/422 повторять бессмысленно: запрос не станет валидным сам.
      retryable: false,
    };
  }

  // ---------------------------------------------------------------------------
  // Нестриминговый вызов с перебором моделей
  // ---------------------------------------------------------------------------

  private async completeWithFallback(
    opts: CallOptions,
    requested?: string,
  ): Promise<LlmChatResponse> {
    const models = this.resolveModels(requested, opts.skipCooldown, opts.exactModel);
    if (!Array.isArray(models)) return models;

    let lastError: LlmError | null = null;
    for (const [index, model] of models.entries()) {
      const result = await this.completeModel(model, this.optionsFor(opts, index));
      if (result.ok === true) return result;

      lastError = result;
      // Одна `warn`-строка на модель: ключа и тела промпта здесь нет.
      this.logger.warn(`LLM: модель ${model} не ответила (${result.code}): ${result.message}`);
    }

    // `llm_unavailable` — только после перебора всех вариантов списка.
    return lastError ?? {
      ok: false,
      code: 'llm_unavailable',
      message: 'Все модели из LLM_MODELS отказали',
    };
  }

  private async completeModel(model: string, opts: CallOptions): Promise<LlmChatResponse> {
    const startedAt = Date.now();
    const payload: Record<string, unknown> = {
      model,
      messages: opts.messages,
      stream: false,
      temperature: opts.temperature ?? 0.7,
      usage: { include: true },
      reasoning: REASONING_DISABLED,
    };
    if (opts.maxTokens) payload.max_tokens = opts.maxTokens;
    if (opts.json) payload.response_format = { type: 'json_object' };

    const sent = await this.send(model, payload, opts);
    if (sent.ok === false) return { ...sent.error, model };

    try {
      const raw = await sent.response.body.text();
      const parsed = tryParseJson(raw);
      if (parsed === undefined) {
        return {
          ok: false,
          code: 'llm_unavailable',
          message: 'Провайдер вернул не-JSON ответ',
          model,
          ms: Date.now() - startedAt,
        };
      }

      const providerError = parsed?.error;
      if (providerError) {
        const message = maskSecret(
          typeof providerError === 'string' ? providerError : providerError.message ?? 'ошибка провайдера',
          this.config.apiKey,
        );
        return {
          ok: false,
          code: 'llm_unavailable',
          message: `Провайдер LLM вернул ошибку: ${message}`,
          model,
          usage: extractUsage(parsed),
          ms: Date.now() - startedAt,
        };
      }

      return {
        ok: true,
        text: extractContent(parsed),
        model: typeof parsed?.model === 'string' && parsed.model ? parsed.model : model,
        usage: extractUsage(parsed),
        ms: Date.now() - startedAt,
      };
    } catch (error: any) {
      return {
        ok: false,
        code: 'llm_unavailable',
        message: `Не удалось прочитать ответ LLM: ${maskSecret(error?.message ?? error, this.config.apiKey)}`,
        model,
        ms: Date.now() - startedAt,
      };
    } finally {
      sent.cleanup();
    }
  }

  // ---------------------------------------------------------------------------
  // Стрим (SSE)
  // ---------------------------------------------------------------------------

  private async *streamWithFallback(
    opts: CallOptions,
    requested?: string,
  ): AsyncGenerator<LlmStreamEvent> {
    const models = this.resolveModels(requested, opts.skipCooldown, opts.exactModel);
    if (!Array.isArray(models)) {
      yield { type: 'error', code: models.code, message: models.message, model: models.model };
      return;
    }

    const startedAt = Date.now();
    let lastError: LlmError | null = null;

    for (const [index, model] of models.entries()) {
      const attemptOpts = this.optionsFor(opts, index);
      const payload: Record<string, unknown> = {
        model,
        messages: opts.messages,
        stream: true,
        temperature: opts.temperature ?? 0.7,
        usage: { include: true },
        stream_options: { include_usage: true },
        reasoning: REASONING_DISABLED,
      };
      if (opts.maxTokens) payload.max_tokens = opts.maxTokens;

      const sent = await this.send(model, payload, attemptOpts);
      if (sent.ok === false) {
        lastError = { ...sent.error, model };
        // Одна `warn`-строка на модель: ключа и тела промпта здесь нет.
        this.logger.warn(`LLM: модель ${model} не открыла стрим (${lastError.code}): ${lastError.message}`);
        continue;
      }

      const parser = new SseParser();
      const usage: LlmUsage = { tokensIn: 0, tokensOut: 0 };
      let emitted = false;
      let finished = false;
      let firstChunkSeen = false;
      const iterator = (sent.response.body as any)[Symbol.asyncIterator]();

      // «Первый токен 30 с»: заголовки уже пришли, но данные могут не идти.
      let firstTokenTimer: NodeJS.Timeout | null = null;
      const stopFirstTokenTimer = () => {
        if (firstTokenTimer) {
          clearTimeout(firstTokenTimer);
          firstTokenTimer = null;
        }
      };

      try {
        firstTokenTimer = setTimeout(() => {
          try {
            sent.response.body.destroy(new Error('first_token_timeout'));
          } catch {
            /* тело уже закрыто */
          }
        }, opts.timeouts.firstTokenMs);

        while (true) {
          const next = await iterator.next();
          if (next.done) break;

          if (!firstChunkSeen) {
            firstChunkSeen = true;
            stopFirstTokenTimer();
          }

          const chunk = next.value;
          const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
          for (const data of parser.push(text)) {
            if (data === '[DONE]') {
              finished = true;
              break;
            }

            const event = tryParseJson(data);
            if (event === undefined) continue;

            const chunkUsage = extractUsage(event);
            if (chunkUsage.tokensIn || chunkUsage.tokensOut) {
              usage.tokensIn = chunkUsage.tokensIn || usage.tokensIn;
              usage.tokensOut = chunkUsage.tokensOut || usage.tokensOut;
            }

            if (event?.error) {
              const message = maskSecret(
                event.error?.message ?? event.error ?? 'ошибка провайдера',
                this.config.apiKey,
              );
              lastError = {
                ok: false,
                code: 'llm_unavailable',
                message: `Провайдер LLM прервал стрим: ${message}`,
                model,
                usage,
              };
              // Текст уже ушёл вызывающему — менять модель поздно.
              yield { type: 'error', code: lastError.code, message: lastError.message, model };
              return;
            }

            const delta = event?.choices?.[0]?.delta?.content;
            if (typeof delta === 'string' && delta.length > 0) {
              emitted = true;
              yield { type: 'delta', text: delta };
            }
          }

          if (finished) break;
        }

        stopFirstTokenTimer();

        if (!finished && !emitted) {
          lastError = {
            ok: false,
            code: 'llm_unavailable',
            message: 'Стрим закрылся без текста',
            model,
            usage,
          };
          continue;
        }

        yield { type: 'done', model, usage, ms: Date.now() - startedAt };
        return;
      } catch (error: any) {
        stopFirstTokenTimer();

        if (opts.signal?.aborted) {
          yield { type: 'error', code: 'llm_aborted', message: 'Запрос отменён', model };
          return;
        }

        const message = maskSecret(error?.message ?? error, this.config.apiKey);
        if (emitted) {
          // Часть ответа уже отдана — начинать заново с другой модели нельзя.
          yield {
            type: 'error',
            code: 'llm_unavailable',
            message: `Стрим прерван: ${message}`,
            model,
          };
          return;
        }

        lastError = {
          ok: false,
          code: 'llm_unavailable',
          message: `Стрим не открылся: ${message}`,
          model,
          usage,
        };
        this.logger.warn(`LLM: модель ${model} не открыла стрим: ${lastError.message}`);
        continue;
      } finally {
        stopFirstTokenTimer();
        sent.cleanup();
      }
    }

    yield {
      type: 'error',
      code: lastError?.code ?? 'llm_unavailable',
      message: lastError?.message ?? 'Все модели из LLM_MODELS отказали',
      model: lastError?.model,
    };
  }
}
