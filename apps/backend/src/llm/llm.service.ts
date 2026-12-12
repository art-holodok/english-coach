import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { LLM_CONFIG, describeLlmConfig, type LlmConfig } from './llm.config';
import { LlmClient } from './llm.client';
import { LlmCallEntity } from './entities/llm-call.entity';
import type {
  LlmChatOptions,
  LlmChatResponse,
  LlmError,
  LlmJsonOptions,
  LlmJsonResponse,
  LlmStreamEvent,
  LlmUsage,
} from './llm.types';
import type { LlmHealthCatalogModel, LlmHealthModel, LlmHealthResponse } from './dto/llm-health.dto';
import { LLM_CATALOG } from './llm-catalog';

/** Сколько живёт кэш health-проверки: чаще раза в минуту провайдера не дёргаем. */
const HEALTH_CACHE_MS = 60_000;
/** Таймаут одного «ping» в health: проверка должна укладываться в несколько секунд. */
const HEALTH_PING_TIMEOUT_MS = 10_000;
/**
 * Таймаут «ping» модели каталога — короче: это дополнительная проверка.
 *
 * Каталог — варианты выбора владельца, а не список работы прямо сейчас; если
 * модель не ответила за 3 с, для здоровья достаточно «не ответила».
 */
const HEALTH_CATALOG_TIMEOUT_MS = 3_000;
/** Токенов на «ping» — 1, температура 0: проверяем связь, а не качество ответа. */
const HEALTH_PING_MAX_TOKENS = 1;

/**
 * Единый серверный клиент к LLM (D27): транспорт — в `LlmClient`, здесь —
 * учёт расхода, дневной лимит, health и единственная строка лога при старте.
 *
 * Ключ провайдера не покидает сервер: в логах только `model`, `purpose`,
 * `tokens`, `ms`, `status`; тексты промптов на уровне `info` не пишем
 * (`LLM_DEBUG=true` — отдельный debug-лог с усечённым телом).
 *
 * Вызовы отдают код ошибки, а не исключение: `llm_unavailable`,
 * `llm_paid_model_forbidden`, `llm_budget_exceeded`, `llm_invalid_json`,
 * `llm_aborted`. Стектрейсов наружу нет — вызывающий код решает, что показать.
 */
@Injectable()
export class LlmService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LlmService.name);
  private healthCache: { at: number; promise: Promise<LlmHealthResponse> } | null = null;

  constructor(
    @InjectRepository(LlmCallEntity)
    private readonly calls: Repository<LlmCallEntity>,
    @Inject(LLM_CONFIG)
    private readonly config: LlmConfig,
    private readonly client: LlmClient,
  ) {}

  onModuleInit(): void {
    // Одна строка при старте: без ключа, без промптов.
    this.logger.log(describeLlmConfig(this.config));

    if (this.config.paidModelsIgnored.length > 0) {
      this.logger.warn(
        `LLM: в LLM_MODELS есть платные модели, они отключены (разрешены только :free): ${this.config.paidModelsIgnored.join(', ')}`,
      );
    }
    if (!this.config.apiKey) {
      this.logger.warn('LLM: OPENROUTER_API_KEY пуст — вызовы вернут llm_unavailable');
    }
    if (this.config.models.length === 0) {
      this.logger.warn('LLM: LLM_MODELS пуст — бесплатных моделей нет, вызывать нечего');
    }
    if (!this.config.proxyUrl) {
      this.logger.warn('LLM: LLM_PROXY_URL пуст — провайдер ответит 403 (D27)');
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.close();
  }

  /**
   * Вызов модели.
   *
   * `stream: true` — возвращает `AsyncIterable<LlmStreamEvent>` (дельты текста,
   * затем `done`/`error`); без стриминга — `Promise<LlmChatResponse>`.
   * Наружу стрим пока не отдаём (это задача чата), но шлюз обязан уметь.
   */
  chat(opts: LlmChatOptions & { stream: true }): AsyncIterable<LlmStreamEvent>;
  chat(opts: LlmChatOptions & { stream?: false }): Promise<LlmChatResponse>;
  chat(opts: LlmChatOptions): Promise<LlmChatResponse> | AsyncIterable<LlmStreamEvent> {
    if (opts.stream) return this.stream(opts);
    return this.complete(opts);
  }

  /**
   * Структурированный ответ: JSON + Zod-схема вызывающего кода.
   *
   * Невалидный ответ — `llm_invalid_json`. В журнал `llm_calls` строка пишется
   * (токены уже потрачены, дневной лимит должен их видеть), но никаких данных
   * в БД приложения при этом не попадает — вызывающий код получает ошибку.
   */
  async json<T>(opts: LlmJsonOptions<T>): Promise<LlmJsonResponse<T>> {
    const purpose = opts.purpose ?? 'json';
    const startedAt = Date.now();

    const budgetError = await this.checkBudget();
    if (budgetError) return budgetError;

    const result = await this.client.json(opts);

    if (result.ok === true) {
      await this.record({
        model: result.model,
        purpose,
        tokensIn: result.usage.tokensIn,
        tokensOut: result.usage.tokensOut,
        durationMs: result.ms,
        status: 'ok',
        errorCode: null,
      });
      this.logCall(purpose, result.model, 'ok', result.usage, result.ms);
      return result;
    }

    const usage = result.usage ?? { tokensIn: 0, tokensOut: 0 };
    const durationMs = result.ms ?? Date.now() - startedAt;
    await this.record({
      model: result.model ?? '—',
      purpose,
      tokensIn: usage.tokensIn,
      tokensOut: usage.tokensOut,
      durationMs,
      status: 'error',
      errorCode: result.code,
    });
    this.logCall(purpose, result.model ?? '—', `error:${result.code}`, usage, durationMs);
    return result;
  }

  /**
   * Проверка связи: короткий «ping» (1 токен) по `LLM_MODELS` до первого успеха,
   * плюс отдельно — модели каталога (`llm.catalog`), чтобы «мёртвый» вариант
   * в `/settings` не оставался незамеченным.
   *
   * Результат кэшируется на 60 с — healthcheck не должен жечь дневной лимит.
   * Шлюзовой кулдаун при пинге игнорируется (`skipCooldown`): здесь нужно
   * состояние конкретной модели, а не быстрый ответ.
   */
  async health(): Promise<LlmHealthResponse> {
    const now = Date.now();
    if (this.healthCache && now - this.healthCache.at < HEALTH_CACHE_MS) {
      return this.healthCache.promise;
    }
    const promise = this.runHealth();
    this.healthCache = { at: now, promise };
    return promise;
  }

  /** Израсходовано токенов за календарный день сервера (SQL, как в `app-opens`). */
  async usedToday(): Promise<number> {
    try {
      const rows: Array<{ used: number | string }> = await this.calls.query(
        `SELECT COALESCE(SUM("tokens_in" + "tokens_out"), 0) AS used
           FROM "llm_calls"
          WHERE date("created_at", 'localtime') = date('now', 'localtime')`,
      );
      return Number(rows?.[0]?.used ?? 0);
    } catch (error: any) {
      // Учёт — не повод не ответить: таблицы может ещё не быть (миграции не накатили).
      this.logger.warn(`LLM: не удалось посчитать расход токенов: ${error?.message ?? error}`);
      return 0;
    }
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  private async complete(opts: LlmChatOptions): Promise<LlmChatResponse> {
    const purpose = opts.purpose ?? 'chat';
    const startedAt = Date.now();

    const budgetError = await this.checkBudget();
    if (budgetError) return budgetError;

    const result = await this.client.complete(opts);

    if (result.ok === true) {
      await this.record({
        model: result.model,
        purpose,
        tokensIn: result.usage.tokensIn,
        tokensOut: result.usage.tokensOut,
        durationMs: result.ms,
        status: 'ok',
        errorCode: null,
      });
      this.logCall(purpose, result.model, 'ok', result.usage, result.ms);
      return result;
    }

    const usage = result.usage ?? { tokensIn: 0, tokensOut: 0 };
    const durationMs = result.ms ?? Date.now() - startedAt;
    await this.record({
      model: result.model ?? '—',
      purpose,
      tokensIn: usage.tokensIn,
      tokensOut: usage.tokensOut,
      durationMs,
      status: 'error',
      errorCode: result.code,
    });
    this.logCall(purpose, result.model ?? '—', `error:${result.code}`, usage, durationMs);
    return result;
  }

  /** Стрим с учётом расхода: журнал пишется ровно один раз — на `done` или `error`. */
  private async *stream(opts: LlmChatOptions): AsyncGenerator<LlmStreamEvent> {
    const purpose = opts.purpose ?? 'chat';
    const startedAt = Date.now();

    const budgetError = await this.checkBudget();
    if (budgetError) {
      // Провайдер не вызывался — записывать в llm_calls нечего.
      yield { type: 'error', code: budgetError.code, message: budgetError.message };
      return;
    }

    for await (const event of this.client.stream(opts)) {
      if (event.type === 'delta') {
        yield event;
        continue;
      }

      if (event.type === 'done') {
        await this.record({
          model: event.model,
          purpose,
          tokensIn: event.usage.tokensIn,
          tokensOut: event.usage.tokensOut,
          durationMs: event.ms,
          status: 'ok',
          errorCode: null,
        });
        this.logCall(purpose, event.model, 'ok', event.usage, event.ms);
        yield event;
        return;
      }

      const durationMs = Date.now() - startedAt;
      await this.record({
        model: event.model ?? '—',
        purpose,
        tokensIn: 0,
        tokensOut: 0,
        durationMs,
        status: 'error',
        errorCode: event.code,
      });
      this.logCall(purpose, event.model ?? '—', `error:${event.code}`, { tokensIn: 0, tokensOut: 0 }, durationMs);
      yield event;
      return;
    }
  }

  /**
   * Дневной лимит токенов. Считаем `tokensIn + tokensOut` за календарный день
   * сервера и сравниваем с `LLM_DAILY_TOKEN_LIMIT`; `0` — лимит выключен.
   * Превышение — `llm_budget_exceeded` без обращения к провайдеру.
   */
  private async checkBudget(): Promise<LlmError | null> {
    const limit = this.config.dailyTokenLimit;
    if (!(limit > 0)) return null;

    const used = await this.usedToday();
    if (used < limit) return null;

    this.logger.warn(`LLM: дневной лимит токенов исчерпан (${used}/${limit}) — вызов пропущен`);
    return {
      ok: false,
      code: 'llm_budget_exceeded',
      message: `Дневной лимит токенов исчерпан (${used} из ${limit}) — попробуйте завтра`,
    };
  }

  /** Пишет строку журнала. Ошибка записи не должна ломать сам вызов модели. */
  private async record(entry: {
    model: string;
    purpose: string;
    tokensIn: number;
    tokensOut: number;
    durationMs: number;
    status: 'ok' | 'error';
    errorCode: string | null;
  }): Promise<void> {
    try {
      await this.calls.insert({
        model: entry.model.slice(0, 128),
        purpose: entry.purpose.slice(0, 32),
        tokensIn: entry.tokensIn,
        tokensOut: entry.tokensOut,
        durationMs: entry.durationMs,
        status: entry.status,
        errorCode: entry.errorCode,
        // Время ставит БД (UTC) — как в app_opens: дневной лимит считает localtime.
        createdAt: () => "datetime('now')",
      });
    } catch (error: any) {
      this.logger.warn(`LLM: не удалось записать llm_calls: ${error?.message ?? error}`);
    }
  }

  /** Одна строка на вызов: только model/purpose/tokens/ms/status. */
  private logCall(
    purpose: string,
    model: string,
    status: string,
    usage: LlmUsage,
    durationMs: number,
  ): void {
    const line = `LLM ${purpose}: model=${model} status=${status} tokens=${usage.tokensIn}/${usage.tokensOut} ms=${durationMs}`;
    if (status === 'ok') this.logger.log(line);
    else this.logger.warn(line);
  }

  private async runHealth(): Promise<LlmHealthResponse> {
    const used = await this.usedToday();
    const budget = { used, limit: this.config.dailyTokenLimit };
    const proxyConfigured = Boolean(this.config.proxyUrl);
    const models: LlmHealthModel[] = [];
    const catalog: LlmHealthCatalogModel[] = [];

    const fail = (error: string): LlmHealthResponse => ({
      ok: false,
      proxyConfigured,
      models,
      budget,
      error,
    });

    if (!this.config.apiKey) return fail('OPENROUTER_API_KEY не задан');
    if (this.config.models.length === 0) return fail('Список моделей (LLM_MODELS) пуст');
    if (this.config.dailyTokenLimit > 0 && used >= this.config.dailyTokenLimit) {
      return fail('Дневной лимит токенов исчерпан');
    }

    // Проверяем модели по порядку приоритета, останавливаемся на первом успехе:
    // 429 у бесплатной модели — это не «шлюз лежит», а лимит провайдера.
    for (const model of this.config.models) {
      const result = await this.client.complete({
        messages: [{ role: 'user', content: 'ping' }],
        model,
        temperature: 0,
        maxTokens: HEALTH_PING_MAX_TOKENS,
        purpose: 'health',
        // Проверяем именно эту модель: кулдаун и перебор резервных здесь помешали бы —
        // отказ одной модели иначе маскируется ответом следующей.
        skipCooldown: true,
        exactModel: true,
        // Короткий таймаут: health не должен ждать 120 с.
        timeouts: { firstTokenMs: HEALTH_PING_TIMEOUT_MS, totalMs: HEALTH_PING_TIMEOUT_MS },
      });

      await this.recordPing(model, result);
      models.push({
        id: model,
        ok: result.ok,
        ms: result.ok === true ? result.ms : (result.ms ?? 0),
        error: result.ok === true ? undefined : result.message,
      });

      if (result.ok === true) break;
    }

    // Модели каталога — то, из чего владелец выбирает на `/settings`. Без этой
    // проверки «мёртвая» модель каталога видна только по жалобе «репетитор
    // молчит». Модели, уже проверенные выше, повторно не пингуем.
    const cooling = new Set(this.client.coolingModels());
    for (const entry of LLM_CATALOG) {
      const known = models.find((model) => model.id === entry.id);
      if (known) {
        catalog.push({ ...known, inModels: true, cooling: cooling.has(entry.id) });
        continue;
      }

      const result = await this.client.complete({
        messages: [{ role: 'user', content: 'ping' }],
        model: entry.id,
        temperature: 0,
        maxTokens: HEALTH_PING_MAX_TOKENS,
        purpose: 'health',
        skipCooldown: true,
        exactModel: true,
        timeouts: { firstTokenMs: HEALTH_CATALOG_TIMEOUT_MS, totalMs: HEALTH_CATALOG_TIMEOUT_MS },
      });

      await this.recordPing(entry.id, result);
      catalog.push({
        id: entry.id,
        inModels: this.config.models.includes(entry.id),
        ok: result.ok,
        ms: result.ok === true ? result.ms : (result.ms ?? 0),
        error: result.ok === true ? undefined : result.message,
        cooling: cooling.has(entry.id),
      });
    }

    return { ok: models.some((model) => model.ok), proxyConfigured, models, catalog, budget };
  }

  /** Одна строка `llm_calls` за health-пинг (токены уже потрачены). */
  private async recordPing(model: string, result: LlmChatResponse): Promise<void> {
    await this.record({
      model,
      purpose: 'health',
      tokensIn: result.ok === true ? result.usage.tokensIn : (result.usage?.tokensIn ?? 0),
      tokensOut: result.ok === true ? result.usage.tokensOut : (result.usage?.tokensOut ?? 0),
      durationMs: result.ok === true ? result.ms : (result.ms ?? 0),
      status: result.ok === true ? 'ok' : 'error',
      errorCode: result.ok === true ? null : result.code,
    });
  }
}
