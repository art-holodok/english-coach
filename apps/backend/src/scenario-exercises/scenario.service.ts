import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { ZodType } from 'zod';
import { fallbackModel } from '../llm/llm-catalog';
import { LlmService } from '../llm/llm.service';
import type { LlmMessage } from '../llm/llm.types';
import { LexemesService } from '../lexemes/lexemes.service';
import { DistillService, excerptHash, normalizeExcerpt } from '../errors/distill.service';
import { ErrorTopicsService } from '../errors/error-topics.service';
import { ProfileService } from '../profile/profile.service';
import { SettingsService } from '../settings/settings.service';
import { cleanText } from '../textbook/textbook.contract';
import type {
  AttemptScenarioDto,
  CreateScenarioExerciseDto,
  ProposeScenarioDto,
} from './dto/scenario.dto';
import {
  SCENARIO_LIST_LIMIT,
  isScenarioBankAnswerCorrect,
  isScenarioChunkExact,
  normalizeScenarioDraft,
  parseStrictScenarioDraft,
  readStoredAttemptResult,
  readStoredScenario,
  serializeScenario,
  type ScenarioAttemptResult,
  type ScenarioChunkResult,
  type ScenarioDraft,
  type ScenarioItem,
  type ScenarioItemView,
  type ScenarioList,
  type ScenarioManaged,
  type ScenarioStage,
  type ScenarioStageType,
  type ScenarioSummary,
  type ScenarioView,
} from './scenario.contract';
import {
  CHUNK_GRADE_MAX_TOKENS,
  CHUNK_GRADE_TEMPERATURE,
  SCENARIO_BUILD_MAX_TOKENS,
  SCENARIO_BUILD_TEMPERATURE,
  buildChunkGradeMessages,
  buildScenarioBuildMessages,
  chunkGradeSchema,
  postProcessChunkGrade,
  scenarioBuildSchema,
} from './scenario.prompt';
import { ScenarioAttemptEntity } from './entities/scenario-attempt.entity';
import { ScenarioExerciseEntity } from './entities/scenario-exercise.entity';

/**
 * Коды шлюза LLM → HTTP-статус и русский текст для сборки сценария.
 *
 * Как у разбора учебникового упражнения и темы сочинения: `502` — модель
 * ответила не по формату, `503` — недоступна, `429` — дневной лимит токенов.
 * Никаких `500` и английских стектрейсов.
 */
const SCENARIO_LLM_ERRORS: Record<string, { status: number; message: string }> = {
  llm_budget_exceeded: {
    status: 429,
    message:
      'Дневной лимит токенов исчерпан — сценарий соберётся завтра. Описание и материал остались на месте, попробуйте позже.',
  },
  llm_unavailable: {
    status: 503,
    message:
      'Модель сейчас не отвечает — собрать сценарий не получилось. Описание и материал остались на месте, попробуйте через минуту.',
  },
  llm_model_unavailable: {
    status: 503,
    message: 'Выбранная модель недоступна. Нажмите «Повторить» — сервер попробует другую.',
  },
  llm_invalid_json: {
    status: 502,
    message:
      'Модель не смогла собрать сценарий по формату. Попробуйте ещё раз или опишите методику иначе.',
  },
  llm_paid_model_forbidden: {
    status: 503,
    message:
      'Настроена платная модель, а разрешены только бесплатные. Нужна правка настроек сервера.',
  },
};

const ERROR_DETAILS_MAX = 200;

function scenarioLlmError(code: string, details: string): HttpException {
  const mapped = SCENARIO_LLM_ERRORS[code] ?? SCENARIO_LLM_ERRORS.llm_unavailable;
  return new HttpException(
    {
      code,
      message: mapped.message,
      details: String(details ?? '').slice(0, ERROR_DETAILS_MAX),
    },
    mapped.status,
  );
}

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

interface AttemptStatsRow {
  exerciseId: number | string;
  count: number | string;
  bestPercent: number | string | null;
  lastAttemptAt: string | Date | null;
}

/** Тема для промпта репетитора — последний сценарий и его чанки. */
export interface ScenarioPromptTheme {
  title: string;
  description: string;
  chunks: Array<{ text: string; translation: string | null }>;
}

/** Тема из справочника ошибок для неверного чанка: многословный — коллокация, одиночный — лексика. */
function chunkErrorTopic(expected: string): string {
  const words = String(expected ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 1 ? 'collocations' : 'vocabulary';
}

/**
 * Конструктор сценария упражнения (D32, этап 10.3).
 *
 *  - `propose()` — `POST /propose`: модель (`settings.llm.brain`, purpose
 *    `scenario_build`) собирает черновик по описанию и материалу; ответ
 *    прижимается к контракту (`normalizeScenarioDraft`), ничего не сохраняется;
 *  - `list()` / `create()` / `view()` / `manage()` / `remove()` — библиотека
 *    сценариев (как у учебниковых упражнений);
 *  - `attempt()` — `POST /:id/attempt`: проверка `bank_fill` точная (нормализация
 *    `textbook.contract.ts`), `chunk_gap` — точная ИЛИ семантическая через LLM
 *    (`purpose: chunk_grade` по образцу D26). Точное совпадение модель не зовёт.
 *    Деградация модели — не `500`: точная проверка работает, а несовпавший ответ
 *    засчитывается неверным с честным `method: 'unavailable'` и пояснением.
 *    Идемпотентность по `attemptId`; побочные эффекты (лексемы+карточки,
 *    `error_events`) — после записи попытки, их сбой не отменяет разбор.
 *  - `latestPromptTheme()` — последний сценарий и его чанки для промпта
 *    репетитора (секция `PromptService`).
 *
 * В логи не пишутся ни описание/материал, ни ответы владельца — только счёт и id (D27).
 */
@Injectable()
export class ScenarioExercisesService {
  private readonly logger = new Logger(ScenarioExercisesService.name);

  constructor(
    @InjectRepository(ScenarioExerciseEntity)
    private readonly exercisesRepo: Repository<ScenarioExerciseEntity>,
    @InjectRepository(ScenarioAttemptEntity)
    private readonly attemptsRepo: Repository<ScenarioAttemptEntity>,
    private readonly settings: SettingsService,
    private readonly llm: LlmService,
    private readonly profile: ProfileService,
    private readonly lexemes: LexemesService,
    private readonly distill: DistillService,
    private readonly errorTopics: ErrorTopicsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Сборка моделью
  // ---------------------------------------------------------------------------

  /** `POST /api/scenario-exercises/propose` — собрать черновик (не сохраняется). */
  async propose(dto: ProposeScenarioDto): Promise<ScenarioDraft> {
    const description = String(dto.description ?? '').trim();
    const material = String(dto.material ?? '').trim();
    if (!description) {
      throw new BadRequestException({
        code: 'scenario_description_empty',
        message: 'Опишите сценарий словами',
      });
    }
    if (!material) {
      throw new BadRequestException({
        code: 'scenario_material_empty',
        message: 'Добавьте материал — предложения или текст для упражнения',
      });
    }

    const profile = await this.profile.get();
    const messages = buildScenarioBuildMessages({
      description,
      material,
      level: profile.level,
    });

    const data = await this.requestBuild(messages);
    const draft = normalizeScenarioDraft(data);
    if (!draft) {
      this.logger.warn('Сценарий: модель не вернула валидных пунктов/чанков');
      throw new HttpException(
        {
          code: 'llm_invalid_json',
          message:
            'Модель не смогла собрать сценарий с пунктами и чанками. Попробуйте ещё раз или опишите методику иначе.',
        },
        502,
      );
    }

    this.logger.log(
      `Сценарий собран: пунктов=${draft.items.length}, ` +
        `чанков=${draft.items.reduce((sum, item) => sum + item.chunks.length, 0)}, ` +
        `банк=${draft.stages.find((stage) => stage.type === 'bank_fill')?.bank?.length ?? 0}`,
    );
    return draft;
  }

  /** Структурированный вызов модели с повтором на дефолтной модели каталога. */
  private async requestBuild(messages: LlmMessage[]): Promise<Record<string, unknown>> {
    const brain = (await this.settings.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];
    let lastCode = 'llm_unavailable';
    let lastMessage = 'Модель не ответила';

    for (let attempt = 0; attempt < Math.max(models.length, 1); attempt += 1) {
      const model = models[attempt];
      const result = await this.llm.json({
        schema: scenarioBuildSchema,
        messages,
        temperature: SCENARIO_BUILD_TEMPERATURE,
        maxTokens: SCENARIO_BUILD_MAX_TOKENS,
        purpose: 'scenario_build',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) return result.data as Record<string, unknown>;

      lastCode = result.code;
      lastMessage = result.message;

      if (result.code === 'llm_model_unavailable' && model) {
        const next = fallbackModel('brain', model);
        if (!models.includes(next)) {
          models.push(next);
          this.logger.warn(`Сценарий: модель ${model} недоступна — повторяю на ${next}`);
          continue;
        }
      }
      break;
    }

    this.logger.warn(`Сценарий: сборка не удалась code=${lastCode}`);
    throw scenarioLlmError(lastCode, lastMessage);
  }

  /** Один структурированный вызов модели (без выброса) — для семантической проверки чанка. */
  private async gradeChunk(
    expected: string,
    given: string,
    sentence: string,
  ): Promise<{ ok: true; close: boolean; feedback: string } | { ok: false }> {
    const messages = buildChunkGradeMessages({ expected, given, sentence });
    const brain = (await this.settings.getLlm()).brain;
    const models: string[] = brain ? [brain] : [];

    for (let attempt = 0; attempt < Math.max(models.length, 1); attempt += 1) {
      const model = models[attempt];
      const result = await this.llm.json({
        schema: chunkGradeSchema,
        messages,
        temperature: CHUNK_GRADE_TEMPERATURE,
        maxTokens: CHUNK_GRADE_MAX_TOKENS,
        purpose: 'chunk_grade',
        ...(model ? { model } : {}),
      });

      if (result.ok === true) {
        const grade = postProcessChunkGrade(result.data);
        return { ok: true, ...grade };
      }

      if (result.code === 'llm_model_unavailable' && model) {
        const next = fallbackModel('brain', model);
        if (!models.includes(next)) {
          models.push(next);
          this.logger.warn(`Сценарий: chunk_grade — модель ${model} недоступна, повторяю на ${next}`);
          continue;
        }
      }

      this.logger.warn(`Сценарий: chunk_grade не удался code=${result.code}`);
      return { ok: false };
    }

    return { ok: false };
  }

  // ---------------------------------------------------------------------------
  // Список и деталь
  // ---------------------------------------------------------------------------

  /** `GET /api/scenario-exercises` — до 100 сценариев, свежие сверху. */
  async list(): Promise<ScenarioList> {
    const rows = await this.exercisesRepo.find({
      order: { createdAt: 'DESC', id: 'DESC' },
      take: SCENARIO_LIST_LIMIT,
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

    const items: ScenarioSummary[] = rows.map((row) => {
      const stored = readStoredScenario(row.stagesJson);
      const stages = (stored?.stages ?? []).map((stage) => stage.type);
      const chunksCount = (stored?.items ?? []).reduce((sum, item) => sum + item.chunks.length, 0);
      const statsRow = statsByExercise.get(row.id);
      const attemptsCount = Number(statsRow?.count ?? 0);
      const bestPercent =
        statsRow?.bestPercent === null || statsRow?.bestPercent === undefined
          ? null
          : Math.round(Number(statsRow.bestPercent));

      return {
        id: row.id,
        title: String(row.title ?? ''),
        description: String(row.description ?? ''),
        stages: stages as ScenarioStageType[],
        itemsCount: stored?.items.length ?? 0,
        chunksCount,
        attemptsCount,
        bestPercent: attemptsCount > 0 ? bestPercent : null,
        lastAttemptAt: attemptsCount > 0 ? toIso(statsRow?.lastAttemptAt) : null,
      };
    });

    return { items };
  }

  /** `GET /api/scenario-exercises/:id` — для прохождения, без эталонов. */
  async view(id: number): Promise<ScenarioView> {
    const exercise = await this.requireExercise(id);
    const stored = readStoredScenario(exercise.stagesJson);
    if (!stored) {
      throw new BadRequestException({
        code: 'scenario_empty',
        message: 'В сценарии испорчены данные — удалите его и соберите заново',
      });
    }
    const items: ScenarioItemView[] = stored.items.map((item) => ({
      id: item.id,
      text: item.text,
      segments: item.segments,
      chunks: item.chunks.map((chunk) => ({
        id: chunk.id,
        text: chunk.text,
        start: chunk.start,
        end: chunk.end,
      })),
    }));

    return {
      id: exercise.id,
      title: String(exercise.title ?? ''),
      description: String(exercise.description ?? ''),
      stages: stored.stages,
      items,
    };
  }

  /** `GET /api/scenario-exercises/:id/manage` — с эталонами и переводами чанков. */
  async manage(id: number): Promise<ScenarioManaged> {
    const exercise = await this.requireExercise(id);
    return this.managedOf(exercise);
  }

  // ---------------------------------------------------------------------------
  // CRUD
  // ---------------------------------------------------------------------------

  /** `POST /api/scenario-exercises` — сохранить черновик сценария. */
  async create(dto: CreateScenarioExerciseDto): Promise<ScenarioManaged> {
    const draft = parseStrictScenarioDraft(dto);
    const exercise = await this.exercisesRepo.save(
      this.exercisesRepo.create({
        title: draft.title,
        description: draft.description,
        stagesJson: serializeScenario(draft.stages, draft.items),
      }),
    );
    this.logger.log(
      `Сценарий #${exercise.id} создан: пунктов=${draft.items.length}, ` +
        `чанков=${draft.items.reduce((sum, item) => sum + item.chunks.length, 0)}`,
    );
    return this.managedOf(exercise);
  }

  /** `DELETE /api/scenario-exercises/:id` — физически удалить сценарий и попытки. */
  async remove(id: number): Promise<{ ok: true; id: number }> {
    const exercise = await this.requireExercise(id);
    await this.attemptsRepo.delete({ exerciseId: exercise.id });
    await this.exercisesRepo.delete(exercise.id);
    this.logger.log(`Сценарий #${exercise.id} удалён вместе с попытками`);
    return { ok: true, id: exercise.id };
  }

  // ---------------------------------------------------------------------------
  // Попытка
  // ---------------------------------------------------------------------------

  /** `POST /api/scenario-exercises/:id/attempt` — проверить и записать попытку. */
  async attempt(id: number, dto: AttemptScenarioDto): Promise<ScenarioAttemptResult> {
    const exercise = await this.requireExercise(id);
    const attemptId = cleanText(dto.attemptId);

    const existing = await this.attemptsRepo.findOne({ where: { attemptId } });
    if (existing) return this.replay(existing);

    const stored = readStoredScenario(exercise.stagesJson);
    if (!stored || stored.items.length === 0) {
      throw new BadRequestException({
        code: 'scenario_empty',
        message: 'В сценарии нет пунктов — удалите его и соберите заново',
      });
    }

    // ── Индекс пунктов и чанков ───────────────────────────────────────────
    const itemsById = new Map<string, ScenarioItem>();
    const chunksById = new Map<
      string,
      { chunk: ScenarioItem['chunks'][number]; item: ScenarioItem }
    >();
    const allChunkIds: string[] = [];
    for (const item of stored.items) {
      itemsById.set(item.id, item);
      for (const chunk of item.chunks) {
        chunksById.set(chunk.id, { chunk, item });
        allChunkIds.push(chunk.id);
      }
    }

    // ── Ответы bank_fill ──────────────────────────────────────────────────
    const submittedBank = new Map<string, string[]>();
    for (const entry of dto.bankAnswers ?? []) {
      const itemId = cleanText(entry?.itemId);
      if (!itemId) continue;
      if (!itemsById.has(itemId)) {
        throw new BadRequestException({
          code: 'scenario_item_not_found',
          message: 'Пункт не найден в сценарии — обновите страницу и попробуйте снова',
        });
      }
      if (submittedBank.has(itemId)) continue;
      submittedBank.set(
        itemId,
        Array.isArray(entry.answers) ? entry.answers.map((value) => String(value ?? '').trim()) : [],
      );
    }

    // ── Отмеченные чанки (по умолчанию все) ──────────────────────────────
    let pickedList: string[];
    if (dto.pickedChunks === undefined) {
      pickedList = allChunkIds;
    } else {
      const seen = new Set<string>();
      for (const rawId of dto.pickedChunks) {
        const chunkId = cleanText(rawId);
        if (!chunkId) continue;
        if (!chunksById.has(chunkId)) {
          throw new BadRequestException({
            code: 'scenario_chunk_not_found',
            message: 'Чанк не найден в сценарии — обновите страницу и попробуйте снова',
          });
        }
        seen.add(chunkId);
      }
      // Порядок результатов — канонический, как в сценарии.
      pickedList = allChunkIds.filter((chunkId) => seen.has(chunkId));
    }
    const pickedSet = new Set(pickedList);

    // ── Ответы chunk_gap ──────────────────────────────────────────────────
    const submittedChunks = new Map<string, string>();
    for (const entry of dto.chunkAnswers ?? []) {
      const chunkId = cleanText(entry?.chunkId);
      if (!chunkId) continue;
      if (!chunksById.has(chunkId)) {
        throw new BadRequestException({
          code: 'scenario_chunk_not_found',
          message: 'Чанк не найден в сценарии — обновите страницу и попробуйте снова',
        });
      }
      if (submittedChunks.has(chunkId)) continue;
      submittedChunks.set(chunkId, String(entry.answer ?? '').trim());
    }

    // ── Проверка bank_fill (точная, нормализация textbook.contract) ───────
    const bankItems: ScenarioAttemptResult['stages']['bank_fill']['items'] = [];
    let correct = 0;
    let total = 0;

    for (const item of stored.items) {
      const givenRow = submittedBank.get(item.id) ?? [];
      const blankResults = item.answers.map((expected, index) => {
        const given = String(givenRow[index] ?? '').trim();
        const isCorrect = isScenarioBankAnswerCorrect(given, expected);
        total += 1;
        if (isCorrect) correct += 1;
        return { index, given, correct: isCorrect, expected };
      });
      bankItems.push({
        itemId: item.id,
        correct: blankResults.every((blank) => blank.correct),
        answers: blankResults,
      });
    }

    // ── Проверка chunk_gap (точная, для несовпавших — LLM) ────────────────
    const chunkResults: ScenarioChunkResult[] = [];
    const gapByItem = new Map<string, ScenarioChunkResult[]>();
    let semanticUnavailable = false;

    for (const chunkId of pickedList) {
      const entry = chunksById.get(chunkId)!;
      const expected = entry.chunk.text;
      const given = submittedChunks.get(chunkId) ?? '';
      let result: ScenarioChunkResult;

      if (!given) {
        result = {
          chunkId,
          itemId: entry.item.id,
          expected,
          given: '',
          correct: false,
          method: 'empty',
          close: false,
          feedback: 'Ответ пустой — чанк не введён.',
        };
      } else if (isScenarioChunkExact(given, expected)) {
        result = {
          chunkId,
          itemId: entry.item.id,
          expected,
          given,
          correct: true,
          method: 'exact',
          close: true,
          feedback: 'Точное совпадение — модель не понадобилась.',
        };
      } else {
        const grade = await this.gradeChunk(expected, given, entry.item.text);
        if (grade.ok) {
          result = {
            chunkId,
            itemId: entry.item.id,
            expected,
            given,
            correct: grade.close,
            method: 'semantic',
            close: grade.close,
            feedback:
              grade.feedback ||
              (grade.close
                ? 'Смысл передан верно.'
                : 'По смыслу это не тот чанк — вспомните, как он звучал в предложении.'),
          };
        } else {
          semanticUnavailable = true;
          result = {
            chunkId,
            itemId: entry.item.id,
            expected,
            given,
            correct: false,
            method: 'unavailable',
            close: false,
            feedback:
              'Семантическая проверка недоступна: модель не ответила. Ответ засчитан как неверный — попробуйте ещё раз позже.',
          };
        }
      }

      total += 1;
      if (result.correct) correct += 1;
      chunkResults.push(result);

      const list = gapByItem.get(entry.item.id) ?? [];
      list.push(result);
      gapByItem.set(entry.item.id, list);
    }

    const gapItems: ScenarioAttemptResult['stages']['chunk_gap']['items'] = [];
    for (const item of stored.items) {
      const list = gapByItem.get(item.id);
      if (list && list.length > 0) gapItems.push({ itemId: item.id, chunks: list });
    }

    const percent = total > 0 ? Math.round((correct / total) * 100) : 0;
    const result: ScenarioAttemptResult = {
      attemptId,
      correct,
      total,
      percent,
      stages: {
        bank_fill: { items: bankItems },
        chunk_pick: { pickedChunks: pickedList },
        chunk_gap: { items: gapItems, semanticUnavailable },
      },
    };

    const answersPayload = {
      bankAnswers: (dto.bankAnswers ?? []).map((entry) => ({
        itemId: entry.itemId,
        answers: entry.answers ?? [],
      })),
      pickedChunks: pickedList,
      chunkAnswers: (dto.chunkAnswers ?? []).map((entry) => ({
        chunkId: entry.chunkId,
        answer: entry.answer ?? '',
      })),
    };

    let saved: ScenarioAttemptEntity;
    try {
      saved = await this.attemptsRepo.save(
        this.attemptsRepo.create({
          exerciseId: exercise.id,
          attemptId,
          answersJson: JSON.stringify(answersPayload),
          resultJson: JSON.stringify(result),
          correct,
          total,
          percent,
        }),
      );
    } catch (e) {
      const recorded = await this.attemptsRepo.findOne({ where: { attemptId } });
      if (recorded) return this.replay(recorded);
      throw e;
    }

    // Побочные эффекты — после записи; их сбой не отменяет разбор.
    await this.applySideEffects(saved.id, stored.items, pickedList, chunksById, chunkResults);

    this.logger.log(`Сценарий #${exercise.id}: верно=${correct}/${total} (${percent}%)`);
    return result;
  }

  /**
   * Побочные эффекты попытки:
   *  1. отмеченные незнакомые чанки → словарь (`LexemesService.create`,
   *     дедуп по `LOWER(text)`, контекст — предложение) и карточки (D20);
   *  2. неверные ответы `chunk_gap` → журнал `error_events` (ближайшая тема:
   *     `collocations` для многословных чанков, `vocabulary` для одиночных);
   *  3. темы сценария для промпта репетитора читаются из `scenario_exercises`
   *     (`latestPromptTheme`), отдельной записи не требуют.
   */
  private async applySideEffects(
    attemptRowId: number,
    items: ScenarioItem[],
    pickedList: string[],
    chunksById: Map<string, { chunk: ScenarioItem['chunks'][number]; item: ScenarioItem }>,
    chunkResults: ScenarioChunkResult[],
  ): Promise<void> {
    // 1. Лексемы + карточки.
    for (const chunkId of pickedList) {
      const entry = chunksById.get(chunkId);
      if (!entry) continue;
      const translation = String(entry.chunk.translation ?? '').trim();
      if (!translation) continue;
      try {
        await this.lexemes.create({
          text: entry.chunk.text.slice(0, 120),
          translation: translation.slice(0, 400),
          context: entry.item.text.slice(0, 400),
        });
      } catch (e) {
        this.logger.warn(
          `Сценарий: чанк «${entry.chunk.text}» не добавлен в словарь (${
            e instanceof Error ? e.message : e
          })`,
        );
      }
    }

    // 2. Журнал ошибок по неверным чанкам с непустым ответом.
    const mistakes = chunkResults.filter((result) => !result.correct && result.given.trim().length > 0);
    if (mistakes.length === 0) return;

    try {
      const knownTopics = await this.errorTopics.activeCodes();
      const byKey = new Map<string, {
        topicCode: string;
        excerpt: string;
        correction: string;
        confidence: number;
        excerptHash: string;
      }>();

      for (const mistake of mistakes) {
        const excerpt = mistake.given.slice(0, 200);
        const normalized = normalizeExcerpt(excerpt);
        if (!normalized) continue;
        let topicCode = chunkErrorTopic(mistake.expected);
        if (!knownTopics.has(topicCode)) {
          topicCode = knownTopics.has('collocations')
            ? 'collocations'
            : (knownTopics.values().next().value ?? '');
        }
        if (!topicCode) continue;
        const hash = excerptHash(normalized);
        const key = `${topicCode}:${hash}`;
        if (byKey.has(key)) continue;
        byKey.set(key, {
          topicCode,
          excerpt,
          correction: mistake.expected.slice(0, 200),
          confidence: mistake.method === 'semantic' ? 0.8 : 0.6,
          excerptHash: hash,
        });
      }

      if (byKey.size > 0) {
        await this.distill.recordErrors({
          source: 'scenario',
          sourceId: attemptRowId,
          errors: [...byKey.values()],
        });
      }
    } catch (e) {
      this.logger.warn(
        `Сценарий: ошибки не записались в журнал (${e instanceof Error ? e.message : e})`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Промпт репетитора
  // ---------------------------------------------------------------------------

  /**
   * Темы последнего сценария для промпта репетитора: название, описание и до
   * пяти чанков с переводом. Пусто/нет сценариев — `null` (секции в промпте нет).
   */
  async latestPromptTheme(): Promise<ScenarioPromptTheme | null> {
    try {
      const rows = await this.exercisesRepo.find({
        order: { createdAt: 'DESC', id: 'DESC' },
        take: 1,
      });
      const row = rows[0];
      if (!row) return null;
      const stored = readStoredScenario(row.stagesJson);
      const chunks: Array<{ text: string; translation: string | null }> = [];
      const seen = new Set<string>();
      for (const item of stored?.items ?? []) {
        for (const chunk of item.chunks) {
          const key = chunk.text.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          chunks.push({ text: chunk.text, translation: chunk.translation });
          if (chunks.length >= 5) break;
        }
        if (chunks.length >= 5) break;
      }
      const title = String(row.title ?? '').trim();
      if (!title) return null;
      this.logger.debug(`Сценарий для промпта: id=${row.id} чанков=${chunks.length}`);
      return { title, description: String(row.description ?? '').trim(), chunks };
    } catch (e) {
      this.logger.warn(
        `Сценарий для промпта не прочитан (${e instanceof Error ? e.message : e})`,
      );
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  private async requireExercise(id: number): Promise<ScenarioExerciseEntity> {
    const exercise = await this.exercisesRepo.findOne({ where: { id } });
    if (!exercise) {
      throw new NotFoundException({
        code: 'scenario_not_found',
        message: 'Сценарий не найден',
      });
    }
    return exercise;
  }

  private managedOf(exercise: ScenarioExerciseEntity): ScenarioManaged {
    const stored = readStoredScenario(exercise.stagesJson);
    return {
      id: exercise.id,
      title: String(exercise.title ?? ''),
      description: String(exercise.description ?? ''),
      stages: stored?.stages ?? [],
      items: stored?.items ?? [],
    };
  }

  private replay(row: ScenarioAttemptEntity): ScenarioAttemptResult {
    const stored = readStoredAttemptResult(row.resultJson);
    if (stored) {
      return { ...stored, attemptId: row.attemptId };
    }
    return {
      attemptId: row.attemptId,
      correct: Number(row.correct ?? 0),
      total: Number(row.total ?? 0),
      percent: Number(row.percent ?? 0),
      stages: {
        bank_fill: { items: [] },
        chunk_pick: { pickedChunks: [] },
        chunk_gap: { items: [], semanticUnavailable: false },
      },
    };
  }
}
