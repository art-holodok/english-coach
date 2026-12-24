import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import type { LlmMessage } from '../llm/llm.types';
import { SettingsService } from '../settings/settings.service';
import type {
  CreateTextbookExerciseDto,
  ParseTextbookDto,
  UpdateTextbookExerciseDto,
  AttemptTextbookDto,
} from './dto/textbook.dto';
import {
  TEXTBOOK_INSTRUCTION_MAX,
  TEXTBOOK_LIST_LIMIT,
  TEXTBOOK_SOURCE_MAX,
  TEXTBOOK_TITLE_MAX,
  cleanOptionalText,
  cleanText,
  isTextbookBlankCorrect,
  normalizeParsedDraft,
  parseStrictBank,
  parseStrictItems,
  readStoredAttemptItems,
  readStoredBank,
  readStoredItems,
  textbookKind,
  type TextbookAttemptResult,
  type TextbookDraft,
  type TextbookExerciseManaged,
  type TextbookExerciseView,
  type TextbookItem,
  type TextbookItemResult,
  type TextbookList,
  type TextbookSummary,
} from './textbook.contract';
import { TextbookAttemptEntity } from './entities/textbook-attempt.entity';
import { TextbookExerciseEntity } from './entities/textbook-exercise.entity';
import {
  TEXTBOOK_PARSE_MAX_TOKENS,
  TEXTBOOK_PARSE_TEMPERATURE,
  buildTextbookParseMessages,
  textbookParseSchema,
} from './textbook.prompt';

/**
 * Коды шлюза LLM → HTTP-статус и русский текст для разбора упражнения.
 *
 * Тот же принцип, что у темы сочинения и предложения плана: `502` — модель
 * ответила не по формату, `503` — недоступна, `429` — дневной лимит токенов.
 * Никаких `500` и английских стектрейсов на экране: владелец видит, что случилось
 * и что делать (вставить текст иначе или повторить).
 */
const TEXTBOOK_LLM_ERRORS: Record<string, { status: number; message: string }> = {
  llm_budget_exceeded: {
    status: 429,
    message:
      'Дневной лимит токенов исчерпан — разбор упражнения вернётся завтра. Попробуйте позже.',
  },
  llm_unavailable: {
    status: 503,
    message:
      'Модель сейчас не отвечает — разобрать текст не получилось. Попробуйте через минуту.',
  },
  llm_model_unavailable: {
    status: 503,
    message: 'Выбранная модель недоступна. Повторите — сервер попробует другую.',
  },
  llm_invalid_json: {
    status: 502,
    message:
      'Модель ответила не по формату — упражнение не разобрано. Попробуйте ещё раз или вставьте текст иначе.',
  },
  llm_paid_model_forbidden: {
    status: 503,
    message:
      'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  },
};

/** Сколько символов технической причины отдаём в `details` (как в чате). */
const ERROR_DETAILS_MAX = 200;

/** Ошибка шлюза → HTTP-ответ с кодом и русским текстом (без стектрейса). */
function textbookLlmError(code: string, details: string): HttpException {
  const mapped = TEXTBOOK_LLM_ERRORS[code] ?? TEXTBOOK_LLM_ERRORS.llm_unavailable;
  return new HttpException(
    {
      code,
      message: mapped.message,
      details: String(details ?? '').slice(0, ERROR_DETAILS_MAX),
    },
    mapped.status,
  );
}

/** `null` вместо «Invalid Date»: даты уходят на клиент ISO-строками. */
function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Строка агрегата из `textbook_attempts` для списка. */
interface AttemptStatsRow {
  exerciseId: number | string;
  count: number | string;
  bestPercent: number | string | null;
  lastAttemptAt: string | Date | null;
}

/**
 * Учебниковые упражнения (Мёрфи, D32, этап 10.2): библиотека, разбор текста
 * моделью, CRUD, прохождение с проверкой на сервере и хранение попыток.
 *
 * Что где:
 *  - `parse()` — `POST /parse`: модель (`settings.llm.brain`, purpose
 *    `textbook_parse`) разбирает текст учебника в черновик; ответ модели
 *    прижимается к контракту (`normalizeParsedDraft`); **ничего не сохраняется**;
 *  - `list()` — `GET /`: до 100 упражнений свежими сверху + агрегат попыток
 *    одним SQL-запросом (без N+1);
 *  - `create()` / `update()` / `remove()` — CRUD; `items`/`bank` проходят строгую
 *    валидацию с русскими `400`; `PATCH` заменяет присланные поля целиком;
 *  - `view()` — `GET /:id`: пункты **без ответов** (проверка на сервере);
 *  - `manage()` — `GET /:id/manage`: то же + эталоны/альтернативы для правки;
 *  - `attempt()` — `POST /:id/attempt`: проверка с нормализацией и
 *    альтернативами, запись в `textbook_attempts`, идемпотентность по
 *    `attemptId` (повтор возвращает записанный разбор).
 *
 * В логи не пишутся ни текст упражнения, ни ответы — только счёт и id (D27).
 */
@Injectable()
export class TextbookService {
  private readonly logger = new Logger(TextbookService.name);

  constructor(
    @InjectRepository(TextbookExerciseEntity)
    private readonly exercisesRepo: Repository<TextbookExerciseEntity>,
    @InjectRepository(TextbookAttemptEntity)
    private readonly attemptsRepo: Repository<TextbookAttemptEntity>,
    private readonly settings: SettingsService,
    private readonly llm: LlmService,
  ) {}

  // ---------------------------------------------------------------------------
  // Разбор текста моделью
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/textbook-exercises/parse` — разобрать текст учебника в черновик.
   *
   * Черновик не сохраняется: владелец видит предпросмотр с эталонами, правит
   * заголовок/пункты и только потом жмёт «Сохранить» (`POST /`). Если модель
   * вернула JSON без единого валидного пункта — `502 llm_invalid_json` с
   * русским текстом (модель не разобрала, а не сервер сломался).
   */
  async parse(dto: ParseTextbookDto): Promise<TextbookDraft> {
    const text = String(dto.text ?? '').trim();
    if (!text) {
      throw new BadRequestException({
        code: 'textbook_text_empty',
        message: 'Вставьте текст упражнения',
      });
    }

    const messages = buildTextbookParseMessages(text);
    const data = await this.requestParse(messages);
    const draft = normalizeParsedDraft(data);

    if (!draft) {
      this.logger.warn('Учебниковое упражнение: модель не вернула ни одного валидного пункта');
      throw new HttpException(
        {
          code: 'llm_invalid_json',
          message:
            'Модель не смогла разобрать текст в пункты с пропусками. Попробуйте ещё раз или вставьте текст иначе.',
        },
        502,
      );
    }

    this.logger.log(
      `Учебниковое упражнение разобрано: пунктов=${draft.items.length}, ` +
        `пропусков=${draft.items.reduce((sum, item) => sum + item.answers.length, 0)}, ` +
        `банк=${draft.bank ? draft.bank.length : 0}`,
    );
    return draft;
  }

  /**
   * Структурированный вызов модели с повтором на дефолтной модели каталога.
   *
   * Модель — «мозг программы» (`settings.llm.brain`), как у темы сочинения и
   * предложения плана. Если выбранную модель сняли с производства (`404` →
   * `llm_model_unavailable`), повторяем один раз на дефолтной модели каталога:
   * это смена модели, а не отказ генерации.
   */
  private async requestParse(
    messages: LlmMessage[],
  ): Promise<Record<string, unknown>> {
    const brain = (await this.settings.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];

    let lastCode = 'llm_unavailable';
    let lastMessage = 'Модель не ответила';

    for (let attempt = 0; attempt < Math.max(models.length, 1); attempt += 1) {
      const model = models[attempt];

      const result = await this.llm.json({
        schema: textbookParseSchema,
        messages,
        temperature: TEXTBOOK_PARSE_TEMPERATURE,
        maxTokens: TEXTBOOK_PARSE_MAX_TOKENS,
        purpose: 'textbook_parse',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) return result.data as Record<string, unknown>;

      lastCode = result.code;
      lastMessage = result.message;

      if (result.code === 'llm_model_unavailable' && model) {
        const next = fallbackModel('brain', model);
        if (!models.includes(next)) {
          models.push(next);
          this.logger.warn(`Разбор упражнения: модель ${model} недоступна — повторяю на ${next}`);
          continue;
        }
      }

      break;
    }

    // Текст упражнения в лог не пишем (D27): только код отказа.
    this.logger.warn(`Разбор упражнения: status=error code=${lastCode}`);
    throw textbookLlmError(lastCode, lastMessage);
  }

  // ---------------------------------------------------------------------------
  // Список и деталь
  // ---------------------------------------------------------------------------

  /** `GET /api/textbook-exercises` — до 100 упражнений, свежие сверху. */
  async list(): Promise<TextbookList> {
    const rows = await this.exercisesRepo.find({
      order: { createdAt: 'DESC', id: 'DESC' },
      take: TEXTBOOK_LIST_LIMIT,
    });
    if (rows.length === 0) return { items: [] };

    const ids = rows.map((row) => row.id);
    const stats = await this.attemptsRepo
      .createQueryBuilder('a')
      .select('a.exercise_id', 'exerciseId')
      .addSelect('COUNT(*)', 'count')
      .addSelect('MAX(a.percent)', 'bestPercent')
      .addSelect('MAX(a.created_at)', 'lastAttemptAt')
      .where('a.exercise_id IN (:...ids)', { ids })
      .groupBy('a.exercise_id')
      .getRawMany<AttemptStatsRow>();

    const statsByExercise = new Map<number, AttemptStatsRow>();
    for (const row of stats) statsByExercise.set(Number(row.exerciseId), row);

    const items: TextbookSummary[] = rows.map((row) => {
      const itemsRows = readStoredItems(row.itemsJson);
      const bank = readStoredBank(row.bankJson);
      const attemptStats = statsByExercise.get(row.id);
      const attemptsCount = Number(attemptStats?.count ?? 0);
      const bestPercent =
        attemptStats?.bestPercent === null || attemptStats?.bestPercent === undefined
          ? null
          : Math.round(Number(attemptStats.bestPercent));

      return {
        id: row.id,
        title: String(row.title ?? ''),
        source: row.source ?? null,
        instruction: row.instruction ?? null,
        kind: textbookKind(bank),
        itemsCount: itemsRows.length,
        blanksCount: itemsRows.reduce((sum, item) => sum + item.answers.length, 0),
        attemptsCount,
        bestPercent: attemptsCount > 0 ? bestPercent : null,
        lastAttemptAt: attemptsCount > 0 ? toIso(attemptStats?.lastAttemptAt) : null,
      };
    });

    return { items };
  }

  /**
   * `GET /api/textbook-exercises/:id` — упражнение для прохождения.
   *
   * Ответов и альтернатив здесь нет: проверка только на сервере, иначе
   * упражнение превращается в переписывание готового ответа. Эталоны приходят
   * в разборе попытки — уже после того, как ученик ответил.
   */
  async view(id: number): Promise<TextbookExerciseView> {
    const exercise = await this.requireExercise(id);
    const bank = readStoredBank(exercise.bankJson);
    const items = readStoredItems(exercise.itemsJson);

    return {
      id: exercise.id,
      title: String(exercise.title ?? ''),
      source: exercise.source ?? null,
      instruction: exercise.instruction ?? null,
      kind: textbookKind(bank),
      bank,
      items: items.map((item) => ({ id: item.id, segments: item.segments })),
    };
  }

  /** `GET /api/textbook-exercises/:id/manage` — то же + эталоны и альтернативы. */
  async manage(id: number): Promise<TextbookExerciseManaged> {
    const exercise = await this.requireExercise(id);
    return this.managedOf(exercise);
  }

  // ---------------------------------------------------------------------------
  // CRUD
  // ---------------------------------------------------------------------------

  /** `POST /api/textbook-exercises` — создать упражнение из черновика. */
  async create(dto: CreateTextbookExerciseDto): Promise<TextbookExerciseManaged> {
    const title = cleanText(dto.title).slice(0, TEXTBOOK_TITLE_MAX);
    if (!title) {
      throw new BadRequestException({
        code: 'textbook_invalid',
        message: 'Впишите название упражнения',
      });
    }

    const bank = parseStrictBank(dto.bank);
    const items = parseStrictItems(dto.items);

    const exercise = await this.exercisesRepo.save(
      this.exercisesRepo.create({
        title,
        source: cleanOptionalText(dto.source, TEXTBOOK_SOURCE_MAX),
        instruction: cleanOptionalText(dto.instruction, TEXTBOOK_INSTRUCTION_MAX),
        bankJson: bank ? JSON.stringify(bank) : null,
        itemsJson: JSON.stringify(items),
      }),
    );

    this.logger.log(
      `Учебниковое упражнение #${exercise.id} создано: пунктов=${items.length}, ` +
        `вид=${textbookKind(bank)}`,
    );
    return this.managedOf(exercise);
  }

  /**
   * `PATCH /api/textbook-exercises/:id` — частичная правка.
   *
   * Присланные поля заменяются целиком: `items` проходит ту же валидацию и
   * нормализацию `id` (`i1..iN`), `bank` — ту же проверку; `source` и
   * `instruction` можно сбросить в `null`. Пустое название — `400`.
   */
  async update(id: number, dto: UpdateTextbookExerciseDto): Promise<TextbookExerciseManaged> {
    const exercise = await this.requireExercise(id);
    const patch: Partial<TextbookExerciseEntity> = { updatedAt: new Date() };

    if (dto.title !== undefined) {
      const title = cleanText(dto.title).slice(0, TEXTBOOK_TITLE_MAX);
      if (!title) {
        throw new BadRequestException({
          code: 'textbook_invalid',
          message: 'Название упражнения не может быть пустым',
        });
      }
      patch.title = title;
    }

    if (dto.source !== undefined) {
      patch.source = cleanOptionalText(dto.source, TEXTBOOK_SOURCE_MAX);
    }

    if (dto.instruction !== undefined) {
      patch.instruction = cleanOptionalText(dto.instruction, TEXTBOOK_INSTRUCTION_MAX);
    }

    if (dto.bank !== undefined) {
      const bank = parseStrictBank(dto.bank);
      patch.bankJson = bank ? JSON.stringify(bank) : null;
    }

    if (dto.items !== undefined) {
      const items = parseStrictItems(dto.items);
      patch.itemsJson = JSON.stringify(items);
    }

    await this.exercisesRepo.update(exercise.id, patch);
    return this.manage(exercise.id);
  }

  /**
   * `DELETE /api/textbook-exercises/:id` — физическое удаление упражнения
   * вместе с его попытками (история без упражнения бессмысленна).
   */
  async remove(id: number): Promise<{ ok: true; id: number }> {
    const exercise = await this.requireExercise(id);

    await this.attemptsRepo.delete({ exerciseId: exercise.id });
    await this.exercisesRepo.delete(exercise.id);

    this.logger.log(`Учебниковое упражнение #${exercise.id} удалено вместе с попытками`);
    return { ok: true, id: exercise.id };
  }

  // ---------------------------------------------------------------------------
  // Попытка
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/textbook-exercises/:id/attempt` — проверить ответы и записать
   * попытку.
   *
   * Порядок:
   *  1. упражнение существует (`404`), иначе идемпотентность проверить не к чему;
   *  2. повтор с тем же `attemptId` → записанный разбор из `answers_json`, новая
   *     строка не создаётся;
   *  3. проверка на сервере по всем пунктам упражнения: пропуск без ответа или с
   *     пустой строкой — неверный (не `400`); ответ верен, если после
   *     нормализации совпал с эталоном или любым `alternatives`;
   *  4. запись итога (`correct`/`total`/`percent` + разбор) в `textbook_attempts`;
   *     гонка одинаковых запросов ловится уникальным ключом и возвращает
   *     записанный разбор.
   *
   * `expected` (эталон) приходит в разборе **после** проверки — это то, что
   * ученик и так увидит на экране разбора.
   */
  async attempt(id: number, dto: AttemptTextbookDto): Promise<TextbookAttemptResult> {
    const exercise = await this.requireExercise(id);
    const attemptId = String(dto.attemptId ?? '').trim();

    const existing = await this.attemptsRepo.findOne({ where: { attemptId } });
    if (existing) return this.replay(existing);

    const items = readStoredItems(exercise.itemsJson);
    if (items.length === 0) {
      throw new BadRequestException({
        code: 'textbook_empty',
        message: 'В упражнении нет пунктов — отредактируйте его',
      });
    }

    const knownIds = new Set(items.map((item) => item.id));
    const submitted = new Map<string, string[]>();
    for (const entry of dto.answers ?? []) {
      const itemId = String(entry?.itemId ?? '').trim();
      if (!itemId) continue;
      if (!knownIds.has(itemId)) {
        throw new BadRequestException({
          code: 'textbook_item_not_found',
          message: 'Пункт не найден в упражнении — обновите упражнение и попробуйте снова',
        });
      }
      if (submitted.has(itemId)) continue;
      submitted.set(
        itemId,
        Array.isArray(entry.answers) ? entry.answers.map((value) => String(value ?? '').trim()) : [],
      );
    }

    const resultItems: TextbookItemResult[] = [];
    let correct = 0;
    let total = 0;

    for (const item of items) {
      const given = submitted.get(item.id) ?? [];
      const blankResults = item.answers.map((expected, index) => {
        const givenText = String(given[index] ?? '').trim();
        const alternatives = item.alternatives?.[index] ?? [];
        const blankCorrect = isTextbookBlankCorrect(givenText, expected, alternatives);
        return { index, given: givenText, correct: blankCorrect, expected };
      });

      const itemCorrect = blankResults.every((blank) => blank.correct);
      total += blankResults.length;
      correct += blankResults.filter((blank) => blank.correct).length;
      resultItems.push({ itemId: item.id, correct: itemCorrect, answers: blankResults });
    }

    const percent = total > 0 ? Math.round((correct / total) * 100) : 0;
    const result: TextbookAttemptResult = { attemptId, correct, total, percent, items: resultItems };

    try {
      await this.attemptsRepo.save(
        this.attemptsRepo.create({
          exerciseId: exercise.id,
          attemptId,
          correct,
          total,
          percent,
          answersJson: JSON.stringify(resultItems),
        }),
      );
    } catch (e) {
      // Гонка двух одинаковых запросов: уникальный `attempt_id` уже занят —
      // отдаём записанный разбор, а не ошибку.
      const recorded = await this.attemptsRepo.findOne({ where: { attemptId } });
      if (recorded) return this.replay(recorded);
      throw e;
    }

    this.logger.log(
      `Учебниковое упражнение #${exercise.id}: верно=${correct}/${total} (${percent}%)`,
    );
    return result;
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  /** Найти упражнение или `404` (удалённое/несуществующее — одно и то же). */
  private async requireExercise(id: number): Promise<TextbookExerciseEntity> {
    const exercise = await this.exercisesRepo.findOne({ where: { id } });
    if (!exercise) {
      throw new NotFoundException({
        code: 'textbook_not_found',
        message: 'Упражнение не найдено',
      });
    }
    return exercise;
  }

  /** Деталь с ответами: для `POST /`, `PATCH /:id` и `GET /:id/manage`. */
  private managedOf(exercise: TextbookExerciseEntity): TextbookExerciseManaged {
    const bank = readStoredBank(exercise.bankJson);
    const items: TextbookItem[] = readStoredItems(exercise.itemsJson);

    return {
      id: exercise.id,
      title: String(exercise.title ?? ''),
      source: exercise.source ?? null,
      instruction: exercise.instruction ?? null,
      kind: textbookKind(bank),
      bank,
      items,
    };
  }

  /** Ответ на повтор с тем же `attemptId` — записанный разбор. */
  private replay(row: TextbookAttemptEntity): TextbookAttemptResult {
    return {
      attemptId: row.attemptId,
      correct: Number(row.correct ?? 0),
      total: Number(row.total ?? 0),
      percent: Number(row.percent ?? 0),
      items: readStoredAttemptItems(row.answersJson),
    };
  }
}
