import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { CardEntity } from '../cards/entities/card.entity';
import { LexemeEntity } from '../lexemes/entities/lexeme.entity';
import { todayDate } from '../settings/settings.service';
import type { AttemptExerciseDto } from './dto/exercise.dto';
import {
  buildExerciseItem,
  isItemAnswerCorrect,
  toPublicExerciseItem,
  type BuiltExerciseItem,
  type ExerciseLexeme,
} from './exercises.build';
import {
  EXERCISES_DAILY_MAX,
  EXERCISES_PER_LEXEME_MAX,
  parseRecipeSteps,
  type ExerciseItem,
  type ExerciseRecipeStep,
} from './exercises.recipes';
import { ExerciseAttemptEntity } from './entities/exercise-attempt.entity';
import { ExerciseRecipeEntity } from './entities/exercise-recipe.entity';
import { EXERCISE_RECIPE_SEEDS } from './recipes.seed';

/** Сколько лексем словаря просматриваем при сборке набора (свежие сверху). */
const LEXEME_POOL_LIMIT = 200;

/** Состояния карточек, которым набор даёт приоритет: слово уже в работе. */
const PRIORITY_CARD_STATES = new Set(['learning', 'review', 'relearning']);

/** Ответ `GET /api/exercises/daily`. */
export interface ExerciseDailySet {
  /** Дата набора `YYYY-MM-DD` (Москва) — по ней же набор пересобирается в попытке. */
  date: string;
  /** Лексики нет — упражнений не будет (это не ошибка). */
  reason?: 'no_lexemes';
  /** Задания дня, ≤ 10; правильных ответов в них нет. */
  items: ExerciseItem[];
}

/** Разбор одного ответа: верно ли и что было правильным. */
export interface ExerciseAnswerResult {
  itemId: string;
  correct: boolean;
  /** Эталон — показывается только после проверки. */
  expected: string;
}

/** Ответ `POST /api/exercises/attempt`. */
export interface ExerciseAttemptResult {
  results: ExerciseAnswerResult[];
  correct: number;
  total: number;
  /** Процент верных 0..100 — для полосы прогресса. */
  percent: number;
}

/** Рецепт, готовый к сборке: ключ + разобранные шаги. */
interface ActiveRecipe {
  key: string;
  steps: ExerciseRecipeStep[];
}

const percentOf = (correct: number, total: number): number =>
  total > 0 ? Math.round((correct / total) * 100) : 0;

/**
 * Упражнения на чанках (D22, этап 7): дневной набор и проверка попытки.
 *
 * Что делает сервис:
 *  - **сид рецептов** (`onModuleInit`) — `upsert` по `key` из
 *    `recipes.seed.ts`: новые рецепты появляются при старте сами, а строки,
 *    которых в сиде больше нет, не удаляются (на `recipe_key` ссылается история
 *    попыток); рецепт, выключенный руками в БД, сид обратно не включает;
 *  - `daily()` — собирает до десяти заданий на текущей лексике владельца:
 *    приоритет словам, чьи карточки в `learning`/`review`, затем свежие `new`;
 *    одна лексема — не больше двух заданий; лексики нет — `items: []` и
 *    `reason: 'no_lexemes'`;
 *  - `attempt(dto)` — мягкая проверка ответов и запись построчно в
 *    `exercise_attempts`; повторная отправка того же `attemptId` возвращает
 *    записанный результат и не плодит строки.
 *
 * Почему дневной набор не хранится в БД: он **детерминированно пересобирается**
 * по `date` + рецепт + лексема (`exercises.build.ts`), поэтому `itemId` — это
 * ключ, а не ссылка. При `POST /attempt` набор дня пересобирается заново (для
 * сегодняшней даты и для даты из `startedAt`) и по `itemId` находится эталон —
 * клиенту правильный ответ не отдаётся никогда, а эталон, с которым сверяли,
 * остаётся в строке попытки (`expected`) на случай повтора.
 *
 * В логи не пишутся ни слова владельца, ни ответы — только счёт (D27).
 */
@Injectable()
export class ExercisesService implements OnModuleInit {
  private readonly logger = new Logger(ExercisesService.name);

  constructor(
    @InjectRepository(ExerciseRecipeEntity)
    private readonly recipesRepo: Repository<ExerciseRecipeEntity>,
    @InjectRepository(ExerciseAttemptEntity)
    private readonly attemptsRepo: Repository<ExerciseAttemptEntity>,
    @InjectRepository(LexemeEntity)
    private readonly lexemesRepo: Repository<LexemeEntity>,
    @InjectRepository(CardEntity)
    private readonly cardsRepo: Repository<CardEntity>,
  ) {}

  /**
   * Синхронизация рецептов при старте. Ошибка сида не валит API: без рецептов
   * дневной набор просто окажется пустым, а остальные разделы продолжат работу
   * (как бэкфилл карточек и справочник тем ошибок).
   */
  async onModuleInit(): Promise<void> {
    try {
      const created = await this.seed();
      if (created > 0) {
        this.logger.log(`Рецепты упражнений: добавлено ${created} новых`);
      }
    } catch (e) {
      this.logger.warn(
        `Не удалось синхронизировать рецепты упражнений: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Сид рецептов
  // ---------------------------------------------------------------------------

  /**
   * Идемпотентный сид рецептов: `upsert` по `key`, число новых строк — в лог.
   *
   * Правила слияния с БД:
   *  - подпись, рендерер, шаги, порядок — из сида (это код методики);
   *  - `prompt_template` руками в БД важнее (`COALESCE`), сид его не затирает;
   *  - `enabled` — «выключено» в БД сильнее сида: рецепт, выключенный владельцем
   *    в базе, после рестарта сам не включится;
   *  - строки, которых в сиде нет, не удаляются.
   */
  async seed(): Promise<number> {
    const before = await this.recipesRepo.count();

    for (const recipe of EXERCISE_RECIPE_SEEDS) {
      await this.recipesRepo.query(
        `
          INSERT INTO "exercise_recipes" (
            "key", "title_ru", "renderer", "steps_json", "prompt_template",
            "enabled", "sort", "created_at", "updated_at"
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
          ON CONFLICT ("key") DO UPDATE SET
            "title_ru" = excluded."title_ru",
            "renderer" = excluded."renderer",
            "steps_json" = excluded."steps_json",
            "prompt_template" = COALESCE(
              "exercise_recipes"."prompt_template",
              excluded."prompt_template"
            ),
            "enabled" = ("exercise_recipes"."enabled" AND excluded."enabled"),
            "sort" = excluded."sort",
            "updated_at" = datetime('now')
        `,
        [
          recipe.key,
          recipe.titleRu,
          recipe.renderer,
          JSON.stringify(recipe.steps),
          recipe.promptTemplate ?? null,
          recipe.enabled === false ? 0 : 1,
          recipe.sort ?? 0,
        ],
      );
    }

    const after = await this.recipesRepo.count();
    return Math.max(0, after - before);
  }

  // ---------------------------------------------------------------------------
  // Дневной набор
  // ---------------------------------------------------------------------------

  /** `GET /api/exercises/daily` — задания на сегодня (без правильных ответов). */
  async daily(): Promise<ExerciseDailySet> {
    const date = todayDate();
    const [recipes, lexemes] = await Promise.all([this.activeRecipes(), this.lexemePool()]);

    if (lexemes.length === 0) return { date, reason: 'no_lexemes', items: [] };

    const items = this.buildDailyItems(date, recipes, lexemes);
    return { date, items: items.map(toPublicExerciseItem) };
  }

  // ---------------------------------------------------------------------------
  // Попытка
  // ---------------------------------------------------------------------------

  /**
   * `POST /api/exercises/attempt` — проверить ответы и записать попытку.
   *
   * Порядок важен: сначала идемпотентность (тот же `attemptId` → тот же ответ),
   * потом пересборка дневного набора и поиск эталона по `itemId` (неизвестное
   * задание — 400: попытка не должна «съесть» ответ в пустоту), затем мягкая
   * проверка и построчная запись.
   */
  async attempt(dto: AttemptExerciseDto): Promise<ExerciseAttemptResult> {
    const attemptId = String(dto.attemptId ?? '').trim();

    const existing = await this.attemptsRepo.find({
      where: { attemptId },
      order: { id: 'ASC' },
    });
    if (existing.length > 0) return this.replay(existing);

    const index = await this.itemIndex(dto.startedAt);
    const seen = new Set<string>();
    const answered: Array<{ item: BuiltExerciseItem; answer: string }> = [];

    for (const entry of dto.answers ?? []) {
      const itemId = String(entry?.itemId ?? '').trim();
      if (!itemId || seen.has(itemId)) continue;

      const item = index.get(itemId);
      if (!item) {
        throw new BadRequestException('Задание не найдено в наборе — обновите экран упражнений');
      }

      seen.add(itemId);
      answered.push({ item, answer: String(entry.answer ?? '') });
    }

    if (answered.length === 0) {
      throw new BadRequestException('В попытке нет ни одного задания из набора');
    }

    const results: ExerciseAnswerResult[] = answered.map(({ item, answer }) => ({
      itemId: item.itemId,
      correct: isItemAnswerCorrect(item, answer),
      expected: item.expected,
    }));

    try {
      await this.attemptsRepo.save(
        answered.map(({ item, answer }, position) =>
          this.attemptsRepo.create({
            attemptId,
            itemId: item.itemId,
            recipeKey: item.recipeKey,
            lexemeId: item.lexemeId,
            answer,
            correct: results[position].correct,
            expected: item.expected,
          }),
        ),
      );
    } catch (e) {
      // Гонка двух одинаковых запросов: уникальный ключ `(attempt_id, item_id)`
      // уже занят — отдаём записанный результат, а не ошибку.
      const recorded = await this.attemptsRepo.find({
        where: { attemptId },
        order: { id: 'ASC' },
      });
      if (recorded.length > 0) return this.replay(recorded);
      throw e;
    }

    const total = results.length;
    const correct = results.filter((result) => result.correct).length;
    this.logger.log(`Упражнения: заданий=${total} верных=${correct}`);

    return { results, correct, total, percent: percentOf(correct, total) };
  }

  // ---------------------------------------------------------------------------
  // Внутреннее
  // ---------------------------------------------------------------------------

  /** Включённые рецепты в порядке обхода (`sort`, затем `key`). */
  private async activeRecipes(): Promise<ActiveRecipe[]> {
    const rows = await this.recipesRepo.find({
      where: { enabled: true },
      order: { sort: 'ASC', key: 'ASC' },
    });

    const recipes: ActiveRecipe[] = [];
    for (const row of rows) {
      const steps = parseRecipeSteps(row.stepsJson);
      // Битый или пустой `steps_json` — рецепт пропускаем: набор не должен
      // падать из-за строки, которую поправили руками.
      if (steps.length === 0) {
        this.logger.warn(`Рецепт упражнения ${row.key} пропущен: шаги не разобраны`);
        continue;
      }
      recipes.push({ key: row.key, steps });
    }
    return recipes;
  }

  /**
   * Текущая лексика владельца в порядке приоритета: сначала слова, чьи карточки
   * уже в работе (`learning`/`review`/`relearning`), затем свежие `new`.
   * Мягко удалённые TypeORM отсекает сам (`@DeleteDateColumn`).
   */
  private async lexemePool(): Promise<ExerciseLexeme[]> {
    const rows = await this.lexemesRepo.find({
      order: { createdAt: 'DESC', id: 'DESC' },
      take: LEXEME_POOL_LIMIT,
    });
    if (rows.length === 0) return [];

    const cards = await this.cardsRepo.find({
      where: { lexemeId: In(rows.map((row) => row.id)) },
    });
    const prioritized = new Set<number>();
    for (const card of cards) {
      if (PRIORITY_CARD_STATES.has(card.state)) prioritized.add(card.lexemeId);
    }

    const pool: ExerciseLexeme[] = rows
      .filter((row) => String(row.text ?? '').trim().length > 0)
      .map((row) => ({
        id: row.id,
        text: row.text,
        translation: row.translation,
        context: row.context,
      }));

    return [
      ...pool.filter((lexeme) => prioritized.has(lexeme.id)),
      ...pool.filter((lexeme) => !prioritized.has(lexeme.id)),
    ];
  }

  /**
   * Собрать задания дня: идём по лексемам в порядке приоритета, внутри лексемы —
   * по рецептам, но окно рецептов сдвигается на её номер (`index + offset`).
   * Так при трёх рецептах и трёх словах в наборе появляются все три типа
   * упражнений, а не только первые два (на одну лексему — не больше двух
   * заданий). Рецепт, которому лексема не подошла, просто пропускается.
   */
  private buildDailyItems(
    date: string,
    recipes: ActiveRecipe[],
    lexemes: ExerciseLexeme[],
  ): BuiltExerciseItem[] {
    if (recipes.length === 0) return [];

    const items: BuiltExerciseItem[] = [];

    for (let index = 0; index < lexemes.length; index += 1) {
      if (items.length >= EXERCISES_DAILY_MAX) break;

      const lexeme = lexemes[index];
      let added = 0;

      for (
        let offset = 0;
        offset < recipes.length && added < EXERCISES_PER_LEXEME_MAX;
        offset += 1
      ) {
        if (items.length >= EXERCISES_DAILY_MAX) break;

        const recipe = recipes[(index + offset) % recipes.length];
        const item = buildExerciseItem({
          date,
          recipeKey: recipe.key,
          steps: recipe.steps,
          lexeme,
          pool: lexemes,
        });
        if (!item) continue;

        items.push(item);
        added += 1;
      }
    }

    return items;
  }

  /**
   * Карта `itemId → задание` с эталоном: дневной набор пересобирается для
   * сегодняшней даты и для даты из `startedAt` (упражнение могли начать до
   * полуночи). Сборка детерминированная, поэтому `itemId` совпадает с тем, что
   * видел экран.
   */
  private async itemIndex(startedAt?: string): Promise<Map<string, BuiltExerciseItem>> {
    const dates = new Set<string>([todayDate()]);
    if (startedAt) {
      const parsed = new Date(startedAt);
      if (!Number.isNaN(parsed.getTime())) dates.add(todayDate(parsed));
    }

    const [recipes, lexemes] = await Promise.all([this.activeRecipes(), this.lexemePool()]);
    const index = new Map<string, BuiltExerciseItem>();
    if (recipes.length === 0 || lexemes.length === 0) return index;

    for (const date of dates) {
      for (const item of this.buildDailyItems(date, recipes, lexemes)) {
        if (!index.has(item.itemId)) index.set(item.itemId, item);
      }
    }

    return index;
  }

  /** Повторная отправка того же `attemptId`: отдаём записанный результат. */
  private replay(rows: ExerciseAttemptEntity[]): ExerciseAttemptResult {
    const results: ExerciseAnswerResult[] = rows.map((row) => ({
      itemId: row.itemId,
      correct: Boolean(row.correct),
      expected: row.expected ?? '',
    }));

    const total = results.length;
    const correct = results.filter((result) => result.correct).length;
    return { results, correct, total, percent: percentOf(correct, total) };
  }
}
