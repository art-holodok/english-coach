import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Response } from 'express';
import { Repository } from 'typeorm';
import { LlmService } from '../llm/llm.service';
import type { LlmMessage, LlmStreamEvent } from '../llm/llm.types';
import { fallbackModel } from '../llm/llm-catalog';
import { DistillService } from '../errors/distill.service';
import { ProgressService } from '../errors/progress.service';
import { ProfileService } from '../profile/profile.service';
import { ScenarioExercisesService } from '../scenario-exercises/scenario.service';
import { SettingsService } from '../settings/settings.service';
import { SessionEntity } from './entities/session.entity';
import { SessionMessageEntity } from './entities/session-message.entity';
import { PromptService } from './prompt.service';
import { CreateMessageDto, CreateSessionDto, ListSessionsQueryDto, UpdateSessionDto } from './dto/session.dto';
import { endSse, openSse, writeSse } from './sse';

/** Сколько занятий отдаём в списке по умолчанию. */
const DEFAULT_LIMIT = 30;

/** Ограничение ответа репетитора: длинный разбор не нужен, лимит страхует шлюз. */
const MAX_REPLY_TOKENS = 900;

/** Длина заголовка занятия из первого сообщения. */
const TITLE_FROM_MESSAGE_MAX = 60;

/** Часовой пояс для «Занятие <дата>» — тот же, что на экранах. */
const TIME_ZONE = 'Europe/Moscow';

/**
 * Понятный по-русски текст ошибки шлюза. Техническая причина уходит отдельным
 * полем `details`, код — полем `code`: экран показывает текст и код, а не
 * стектрейс провайдера.
 */
const LLM_ERROR_MESSAGES: Record<string, string> = {
  llm_budget_exceeded:
    'Дневной лимит токенов исчерпан — репетитор сможет ответить завтра. Сообщение сохранено.',
  llm_unavailable:
    'Репетитор сейчас не отвечает: модель недоступна. Попробуйте ещё раз через минуту.',
  llm_model_unavailable:
    'Выбранная модель перестала быть доступной. Ответ придёт от другой модели — просто повторите запрос.',
  llm_paid_model_forbidden:
    'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  llm_invalid_json: 'Ответ модели не удалось разобрать. Попробуйте ещё раз.',
  llm_aborted: 'Запрос отменён.',
};

/** Занятие в списке (`GET /api/sessions`) — без тел сообщений. */
export interface SessionSummary {
  id: number;
  kind: string;
  title: string;
  /** Когда занятие было (ISO, UTC) — по нему список и сортируется. */
  occurredAt: string;
  createdAt: string;
  /** Сколько реплик в занятии. */
  messageCount: number;
  /** Время последней реплики (ISO, UTC); `null` — реплик ещё нет. */
  lastMessageAt: string | null;
}

/** Ответ `GET /api/sessions`. */
export interface SessionList {
  items: SessionSummary[];
  /** Сколько занятий всего (для листания). */
  total: number;
  /**
   * Сколько занятий было за последние 7 календарных дней (включая сегодня).
   * Считается на сервере: на клиенте из `items` при листании было бы неверно.
   */
  weekCount: number;
}

/** Реплика занятия в ответах API. */
export interface SessionMessage {
  id: number;
  /** `user` | `assistant` | `system`. */
  role: string;
  content: string;
  /** `true` — ответ оборвался (частичный текст сохранён). */
  interrupted: boolean;
  /** Токены промпта по данным провайдера; `null` — не пришли. */
  tokensIn: number | null;
  /** Токены ответа по данным провайдера; `null` — не пришли. */
  tokensOut: number | null;
  createdAt: string;
}

/** Ответ `GET /api/sessions/:id` — занятие и его сообщения по порядку. */
export interface SessionDetail {
  id: number;
  kind: string;
  title: string;
  occurredAt: string;
  createdAt: string;
  /** Резюме занятия текстом, если оно есть. */
  summary: string | null;
  messages: SessionMessage[];
}

/**
 * Чем закончился один проход стрима.
 *
 * `closed` — поток закрылся без `done`/`error` (шлюз так не делает, но текст
 * уже мог уйти клиенту); `error` — шлюз назвал код. `text` — всё, что успело
 * прийти, — сохраняется как прерванный ответ в любом из этих случаев.
 */
type ChatStreamOutcome =
  | { kind: 'done'; text: string; event: Extract<LlmStreamEvent, { type: 'done' }> }
  | { kind: 'error'; text: string; event: Extract<LlmStreamEvent, { type: 'error' }> }
  | { kind: 'closed'; text: string };

/** Заголовок по умолчанию: «Занятие 05.12.2026» (локальная дата владельца). */
export function defaultSessionTitle(now: Date = new Date()): string {
  const date = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: TIME_ZONE,
  }).format(now);
  return `Занятие ${date}`;
}

/**
 * Заголовок из первого сообщения ученика — без LLM.
 *
 * Берём первые ~60 символов и обрезаем по границе слова: «I want to discuss my
 * progress» → «I want to discuss my progress», а длинная фраза не рвётся
 * посреди слова. Переносы строк схлопываются — заголовок живёт в одну строку.
 */
export function titleFromMessage(text: string): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  if (flat.length <= TITLE_FROM_MESSAGE_MAX) return flat;

  const cut = flat.slice(0, TITLE_FROM_MESSAGE_MAX);
  const lastSpace = cut.lastIndexOf(' ');
  const base = (lastSpace > TITLE_FROM_MESSAGE_MAX / 3 ? cut.slice(0, lastSpace) : cut).replace(
    /[\s.,;:!?—–-]+$/,
    '',
  );
  return `${base}…`;
}

/**
 * Занятия с репетитором: список, история, стриминг ответа.
 *
 * Порядок записи при отправке сообщения принципиален:
 *   1) проверяем занятие (404 — до открытия потока, обычным JSON-ответом);
 *   2) сохраняем реплику ученика — **до** вызова модели, иначе при обрыве она
 *      потеряется, а история станет «ответ без вопроса»;
 *   3) собираем промпт (профиль + окно истории) и открываем SSE;
 *   4) стримим дельты, по завершении сохраняем ответ ассистента одной строкой
 *      с `tokensIn/tokensOut` из `usage`;
 *   5) обрыв (сеть, отмена, ошибка модели) — частичный ответ сохраняется с
 *      `interrupted = true`, ученик видит, что ответ неполный.
 *
 * Отмена: `AbortController` живёт на запрос, закрытие соединения (`res.on('close')`)
 * его взводит — брошенный стрим не тратит токены и не пишет в закрытый ответ.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    @InjectRepository(SessionEntity)
    private readonly sessions: Repository<SessionEntity>,
    @InjectRepository(SessionMessageEntity)
    private readonly messages: Repository<SessionMessageEntity>,
    private readonly llm: LlmService,
    private readonly prompts: PromptService,
    private readonly profile: ProfileService,
    private readonly distill: DistillService,
    private readonly settings: SettingsService,
    private readonly progress: ProgressService,
    private readonly scenarios: ScenarioExercisesService,
  ) {}

  // ---------------------------------------------------------------------------
  // Занятия
  // ---------------------------------------------------------------------------

  /** Новое занятие. Без заголовка — «Занятие <дата>». */
  async create(dto: CreateSessionDto): Promise<SessionSummary> {
    const now = new Date();
    const title = (dto.title ?? '').trim() || defaultSessionTitle(now);
    const session = this.sessions.create({
      kind: 'chat',
      title,
      summaryJson: null,
      occurredAt: now,
    });
    const saved = await this.sessions.save(session);
    return this.toSummary(saved, 0, null);
  }

  /** Список занятий: заголовок, дата, число реплик — без тел сообщений. */
  async list(query: ListSessionsQueryDto): Promise<SessionList> {
    const limit = query.limit ?? DEFAULT_LIMIT;
    const offset = query.offset ?? 0;

    // «Занятия за неделю» — счётчик главной страницы. Считается по календарным
    // дням сервера (`occurred_at` лежит строкой в локальной зоне, см.
    // `database/datetime.ts`), а не по `createdAt`: занятие могло начаться раньше
    // и продлиться позже, но дата у него одна — когда реально говорили.
    const weekRows: Array<{ weekCount: number | string }> = await this.sessions.query(`
      SELECT COUNT(*) AS weekCount FROM "sessions"
      WHERE "deleted_at" IS NULL
        AND "occurred_at" >= date('now', '-6 days', 'localtime')
    `);
    const weekCount = Number(weekRows[0]?.weekCount ?? 0);

    const [rows, total] = await this.sessions.findAndCount({
      order: { occurredAt: 'DESC', id: 'DESC' },
      take: limit,
      skip: offset,
    });

    if (rows.length === 0) return { items: [], total, weekCount };

    // Один агрегат на все занятия вместо N+1: количество реплик и время последней.
    const counts: Array<{ sessionId: number | string; count: number | string; last: string }> =
      await this.messages
        .createQueryBuilder('m')
        .select('m.session_id', 'sessionId')
        .addSelect('COUNT(*)', 'count')
        .addSelect('MAX(m.created_at)', 'last')
        .where('m.session_id IN (:...ids)', { ids: rows.map((row) => row.id) })
        .groupBy('m.session_id')
        .getRawMany();

    const bySession = new Map(
      counts.map((row) => [
        Number(row.sessionId),
        { count: Number(row.count ?? 0), last: row.last ? this.toIso(row.last) : null },
      ]),
    );

    return {
      items: rows.map((row) => {
        const stats = bySession.get(row.id);
        return this.toSummary(row, stats?.count ?? 0, stats?.last ?? null);
      }),
      total,
      weekCount,
    };
  }

  /** Занятие целиком: сообщения по порядку (для восстановления диалога). */
  async detail(id: number): Promise<SessionDetail> {
    const session = await this.requireSession(id);
    const messages = await this.messages.find({
      where: { sessionId: session.id },
      order: { id: 'ASC' },
    });

    return {
      id: session.id,
      kind: session.kind,
      title: session.title,
      occurredAt: this.toIso(session.occurredAt),
      createdAt: this.toIso(session.createdAt),
      summary: this.summaryText(session.summaryJson),
      messages: messages.map((message) => this.toMessage(message)),
    };
  }

  /** Переименование: меняется только заголовок. */
  async rename(id: number, dto: UpdateSessionDto): Promise<SessionDetail> {
    const session = await this.requireSession(id);
    await this.sessions.update(session.id, { title: dto.title });
    return this.detail(session.id);
  }

  /** Мягкое удаление: занятие уходит из списка, история остаётся в БД. */
  async remove(id: number): Promise<{ ok: true; id: number }> {
    const session = await this.requireSession(id);
    await this.sessions.softDelete(session.id);
    return { ok: true, id: session.id };
  }

  // ---------------------------------------------------------------------------
  // Стриминг ответа
  // ---------------------------------------------------------------------------

  /**
   * Отправить реплику и отдать ответ репетитора потоком SSE.
   *
   * Ошибки до открытия потока (нет занятия, неверное тело) — обычный HTTP-ответ,
   * чтобы клиент получил JSON. После открытия потока всё общение идёт событиями:
   * `start` → `delta`... → `done` либо `error`.
   */
  async streamReply(sessionId: number, dto: CreateMessageDto, res: Response): Promise<void> {
    const session = await this.requireSession(sessionId);

    // 1. Реплика ученика — до обращения к модели (обрыв её уже не потеряет).
    const userMessage = await this.saveUserMessage(session, dto);

    // 2. Промпт: профиль + окно истории (уже вместе с этой репликой).
    const [history, profile, chatSettings, planner, scenarioTheme] = await Promise.all([
      this.messages.find({ where: { sessionId: session.id }, order: { id: 'ASC' } }),
      this.profile.get(),
      this.settings.getChat(),
      // Анкета «зачем вы учите язык» (этап 8.2): из неё в промпт идёт одна
      // строка о цели. Читаем всегда, даже при `coaching = false`: цель — не
      // замечание, а контекст занятия.
      this.settings.getPlanner(),
      // Темы последнего сценария конструктора (10.3): контекст для занятия.
      this.scenarios.latestPromptTheme(),
    ]);

    // «Темы в фокусе» — только в режиме «Разбор» (D29): в свободном разговоре
    // статистика в промпт не попадает вообще.
    const focus = chatSettings.coaching ? await this.progress.focus() : [];

    const prompt = this.prompts.build(
      profile,
      { title: session.title, summary: this.summaryText(session.summaryJson) },
      history,
      { focus, plan: planner.plan, scenario: scenarioTheme },
    );

    // Состав промпта — только в `debug` и без текстов: ни реплик ученика, ни
    // ответов модели (D27: free-модели могут логировать запросы).
    this.logger.debug(
      `Промпт занятия ${session.id}: сообщений=${prompt.length - 1} ` +
        `разбор=${chatSettings.coaching ? 'on' : 'off'} ` +
        `фокус=${focus.length > 0 ? focus.map((topic) => topic.code).join(',') : 'нет'}`,
    );

    // 3. Поток.
    openSse(res);

    let finished = false;
    const controller = new AbortController();
    const onClose = () => {
      if (finished) return;
      // Клиент закрыл вкладку/ушёл со страницы: отменяем стрим у провайдера.
      controller.abort();
    };
    res.on('close', onClose);

    writeSse(res, 'start', {
      sessionId: session.id,
      userMessageId: userMessage.id,
      title: session.title,
      retry: Boolean(dto.retry),
    });

    // Модель для общения и заданий — из настроек владельца (`settings.llm.chat`).
    // Если её сняли с производства (404 → `llm_model_unavailable`), ответ
    // повторяется на дефолтной модели каталога: занятие не должно упираться в
    // «модель недоступна» только потому, что провайдер убрал free-вариант.
    const chatModel = (await this.settings.getLlm()).chat;
    const models: string[] = [chatModel];

    let text = '';
    try {
      for (const model of models) {
        const outcome = await this.streamOnce(prompt, res, controller.signal, model);
        text = outcome.text;

        if (outcome.kind === 'done') {
          const saved = await this.saveAssistant(session, text, {
            tokensIn: outcome.event.usage.tokensIn,
            tokensOut: outcome.event.usage.tokensOut,
            interrupted: false,
          });

          // Фоновый разбор ошибок этой реплики (D29). Именно `void`: дистилляция
          // не должна задерживать ответ и тем более ломать его ошибкой модели —
          // задача живёт в `distill_jobs`, воркер разберёт её после ответа.
          void this.distill.enqueue({
            source: 'chat',
            sourceId: userMessage.id,
            text: userMessage.content,
          });

          writeSse(res, 'done', {
            messageId: saved?.id ?? null,
            tokensIn: outcome.event.usage.tokensIn,
            tokensOut: outcome.event.usage.tokensOut,
            interrupted: false,
          });
          finished = true;
          endSse(res);
          return;
        }

        if (outcome.kind === 'error') {
          // Модель снята с производства: пока текст не начал идти, повторяем
          // на другой модели каталога (одна попытка — дальше это уже отказ).
          if (
            outcome.event.code === 'llm_model_unavailable' &&
            !text.trim() &&
            models.length < 2
          ) {
            const next = fallbackModel('chat', model);
            this.logger.warn(
              `Чат: модель ${model} недоступна (${outcome.event.code}) — повторяю на ${next}`,
            );
            models.push(next);
            continue;
          }

          await this.finishWithError(session, text, outcome.event, res);
          finished = true;
          endSse(res);
          return;
        }

        // Стрим закрылся без `done`/`error` — считаем обрывом (шлюз так не делает,
        // но история важнее предположений: текст не должен пропасть).
        await this.finishBroken(session, text, 'Стрим закрылся без завершения', res);
        finished = true;
        endSse(res);
        return;
      }

      // Обе модели каталога оказались недоступны — штатный отказ, не зависание.
      await this.finishBroken(session, text, 'Модель недоступна (404)', res, {
        code: 'llm_model_unavailable',
      });
      finished = true;
      endSse(res);
    } catch (error: any) {
      this.logger.warn(`Чат: стрим прервался: ${error?.message ?? error}`);
      await this.finishBroken(session, text, 'Стрим прервался', res);
      finished = true;
      endSse(res);
    } finally {
      finished = true;
      res.off('close', onClose);
    }
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  /**
   * Один проход стрима на конкретной модели: пишет `delta` в SSE и сообщает,
   * чем всё кончилось. Сохранение ответа и `done` — на вызывающей стороне: там
   * же решается, повторять ли на другой модели.
   */
  private async streamOnce(
    prompt: LlmMessage[],
    res: Response,
    signal: AbortSignal,
    model?: string,
  ): Promise<ChatStreamOutcome> {
    let text = '';

    for await (const event of this.llm.chat({
      messages: prompt,
      stream: true,
      signal,
      purpose: 'chat',
      maxTokens: MAX_REPLY_TOKENS,
      ...(model ? { model } : {}),
    })) {
      if (event.type === 'delta') {
        text += event.text;
        writeSse(res, 'delta', { text: event.text });
        continue;
      }

      if (event.type === 'done') return { kind: 'done', text, event };
      return { kind: 'error', text, event };
    }

    return { kind: 'closed', text };
  }

  /** Сохранить частичный текст и отдать событие `error` (обрыв, таймаут, отказ). */
  private async finishBroken(
    session: SessionEntity,
    text: string,
    details: string,
    res: Response,
    opts: { code?: string } = {},
  ): Promise<void> {
    const saved = await this.saveAssistant(session, text, {
      tokensIn: null,
      tokensOut: null,
      interrupted: true,
    });
    const code = opts.code ?? 'llm_unavailable';

    writeSse(res, 'error', {
      code,
      message: LLM_ERROR_MESSAGES[code] ?? 'Репетитор не смог ответить. Попробуйте ещё раз.',
      details,
      partial: Boolean(saved),
      messageId: saved?.id ?? null,
    });
  }

  /** Сохранить частичный ответ и отдать событие `error`. */
  private async finishWithError(
    session: SessionEntity,
    text: string,
    event: Extract<LlmStreamEvent, { type: 'error' }>,
    res: Response,
  ): Promise<void> {
    const interrupted = Boolean(text.trim());
    const saved = await this.saveAssistant(session, text, {
      tokensIn: null,
      tokensOut: null,
      interrupted: true,
    });

    if (event.code !== 'llm_aborted') {
      this.logger.warn(
        `Чат: модель не закончила ответ (${event.code})${interrupted ? ' — сохранён частичный текст' : ''}`,
      );
    }

    writeSse(res, 'error', {
      code: event.code,
      message: LLM_ERROR_MESSAGES[event.code] ?? 'Репетитор не смог ответить. Попробуйте ещё раз.',
      details: event.message,
      partial: Boolean(saved),
      messageId: saved?.id ?? null,
    });
  }

  /**
   * Сохранить реплику ученика.
   *
   * Обычный путь — новая строка. С `retry` — переиспользуем последнюю реплику с
   * тем же текстом (она уже в истории) и убираем прерванный ответ, чтобы после
   * повтора в истории не было двух вопросов и «половины» ответа.
   */
  private async saveUserMessage(
    session: SessionEntity,
    dto: CreateMessageDto,
  ): Promise<SessionMessageEntity> {
    const content = dto.content.trim();
    const now = new Date();

    if (dto.retry) {
      const last = await this.messages.find({
        where: { sessionId: session.id },
        order: { id: 'DESC' },
        take: 2,
      });
      const lastAssistant = last[0]?.role === 'assistant' ? last[0] : null;
      const candidate = lastAssistant ? last[1] : last[0];

      if (candidate && candidate.role === 'user' && candidate.content.trim() === content) {
        if (lastAssistant?.interrupted) {
          await this.messages.delete({ id: lastAssistant.id });
        }
        await this.touch(session, now, null);
        return candidate;
      }
    }

    const existingCount = await this.messages.count({ where: { sessionId: session.id } });
    const message = await this.messages.save(
      this.messages.create({
        sessionId: session.id,
        role: 'user',
        content,
        tokensIn: null,
        tokensOut: null,
        interrupted: false,
      }),
    );

    // Первое сообщение задаёт заголовок занятия («I want to discuss my progress»).
    const title = existingCount === 0 ? titleFromMessage(content) || session.title : null;
    await this.touch(session, now, title);
    return message;
  }

  /** Обновить «когда было занятие» (и, если нужно, заголовок) в памяти и в БД. */
  private async touch(session: SessionEntity, at: Date, title: string | null): Promise<void> {
    session.occurredAt = at;
    if (title) session.title = title;
    await this.sessions.update(session.id, { occurredAt: at, ...(title ? { title } : {}) });
  }

  /**
   * Сохранить ответ ассистента одной строкой.
   *
   * Пустой текст без обрыва не сохраняем: пустая реплика в ленте выглядела бы
   * поломкой. Пустой текст с обрывом — тоже (нечего показывать), а вот
   * частичный сохраняем с `interrupted = true`.
   */
  private async saveAssistant(
    session: SessionEntity,
    text: string,
    meta: { tokensIn: number | null; tokensOut: number | null; interrupted: boolean },
  ): Promise<SessionMessageEntity | null> {
    const content = text.trim();
    if (!content) return null;

    return this.messages.save(
      this.messages.create({
        sessionId: session.id,
        role: 'assistant',
        content,
        tokensIn: meta.tokensIn,
        tokensOut: meta.tokensOut,
        interrupted: meta.interrupted,
      }),
    );
  }

  /** Занятие или 404 — обычным JSON-ответом, до открытия SSE. */
  private async requireSession(id: number): Promise<SessionEntity> {
    const session = await this.sessions.findOne({ where: { id } });
    if (!session) throw new NotFoundException(`Занятие ${id} не найдено`);
    return session;
  }

  /** Резюме занятия из `summaryJson`: строка либо `{ text | summary }`. */
  private summaryText(raw: string | null): string | null {
    if (!raw) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (typeof parsed === 'string') return parsed.trim() || null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const text = String((parsed as any).text ?? (parsed as any).summary ?? '').trim();
      return text || null;
    }
    return null;
  }

  private toSummary(
    session: SessionEntity,
    messageCount: number,
    lastMessageAt: string | null,
  ): SessionSummary {
    return {
      id: session.id,
      kind: session.kind,
      title: session.title,
      occurredAt: this.toIso(session.occurredAt),
      createdAt: this.toIso(session.createdAt),
      messageCount,
      lastMessageAt,
    };
  }

  private toMessage(message: SessionMessageEntity): SessionMessage {
    return {
      id: message.id,
      role: message.role,
      content: message.content,
      interrupted: Boolean(message.interrupted),
      tokensIn: message.tokensIn ?? null,
      tokensOut: message.tokensOut ?? null,
      createdAt: this.toIso(message.createdAt),
    };
  }

  /** Дата из БД → ISO (SQLite отдаёт строку, Postgres — `Date`). */
  private toIso(value: Date | string | null | undefined): string {
    if (!value) return new Date(0).toISOString();
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? new Date(0).toISOString() : value.toISOString();
    }
    const text = String(value);
    const parsed = new Date(text.includes('T') ? text : text.replace(' ', 'T'));
    return Number.isNaN(parsed.getTime()) ? new Date(0).toISOString() : parsed.toISOString();
  }
}
