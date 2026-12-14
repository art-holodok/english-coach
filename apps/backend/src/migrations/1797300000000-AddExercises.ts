import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Упражнения на чанках (D22, этап 7, `docs/areas/exercises.md`).
 *
 * Что появляется — две таблицы:
 *
 *   `exercise_recipes` — **рецепты упражнений, данные, а не код**. Строка =
 *   тип упражнения: `renderer` (примитив отрисовки из фиксированного набора
 *   `mask` | `choice` | `typing` | `order`) + `steps_json` (схема шагов: откуда
 *   материал, откуда эталон, какие ограничения). Новая методика на существующем
 *   примитиве = новая строка в сиде (`recipes.seed.ts`, `upsert` по `key` при
 *   старте API), без правки сервиса и контроллера.
 *     - `key` уникален (`UQ_exercise_recipes_key`) и человекочитаем
 *       (`cloze_context`): он уходит в API заданий (`recipeKey`) и в
 *       `exercise_attempts.recipe_key`;
 *     - `prompt_template` — резерв под LLM-рецепты (D22: «плюс, опционально,
 *       prompt-шаблон»); в v1 упражнения детерминированные, поле `NULL`;
 *     - `enabled` — выключатель без удаления: выключенный рецепт не попадает в
 *       дневной набор, но его строка и история попыток остаются (сид обратно не
 *       включает);
 *     - `sort` — порядок обхода рецептов при сборке набора.
 *
 *   `exercise_attempts` — история ответов **построчно** (одна строка на задание
 *   попытки, а не на попытку, как `drill_attempts`): так видно, какой рецепт и
 *   какая лексема «не идут», без пересчёта.
 *     - `attempt_id` — uuid от клиента, ключ идемпотентности: повторная отправка
 *       той же попытки не плодит записи (`UQ_exercise_attempts_attempt_item` по
 *       `(attempt_id, item_id)`) и возвращает записанный разбор;
 *     - `item_id` — uuid задания из `GET /api/exercises/daily`: сам дневной
 *       набор в БД не хранится, он детерминированно пересобирается по дате,
 *       рецепту и лексеме (`exercises.build.ts`), поэтому `item_id` — не ссылка,
 *       а ключ;
 *     - `expected` — эталон, с которым сверяли ответ: нужен, чтобы повтор по
 *       `attemptId` отдал тот же разбор, даже если слово удалили из словаря или
 *       наступил следующий день (пересобрать задание уже нельзя);
 *     - `IDX_exercise_attempts_attempt_id` — поиск попытки при повторе,
 *       `IDX_exercise_attempts_created_at` — свежая история сверху.
 *
 * Сид рецептов в миграцию не входит: его делает `ExercisesService.onModuleInit`
 * (`upsert` по `key`), поэтому источник правды о рецептах один — `recipes.seed.ts`.
 *
 * Диалект-агностик (по образцу AddDrillAttempts / AddEssays):
 *   - postgres: SERIAL / character varying / boolean / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / integer / datetime / datetime('now')
 */
export class AddExercises1797300000000 implements MigrationInterface {
  name = 'AddExercises1797300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "exercise_recipes" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "key" varchar(60) NOT NULL,
          "title_ru" varchar(120) NOT NULL,
          "renderer" varchar(16) NOT NULL,
          "steps_json" text NOT NULL DEFAULT ('[]'),
          "prompt_template" text,
          "enabled" integer NOT NULL DEFAULT (1),
          "sort" integer NOT NULL DEFAULT (0),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_exercise_recipes_key" ON "exercise_recipes" ("key")`,
      );

      await queryRunner.query(`
        CREATE TABLE "exercise_attempts" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "attempt_id" varchar(64) NOT NULL,
          "item_id" varchar(64) NOT NULL,
          "recipe_key" varchar(60) NOT NULL,
          "lexeme_id" integer NOT NULL DEFAULT (0),
          "answer" text NOT NULL DEFAULT (''),
          "correct" integer NOT NULL DEFAULT (0),
          "expected" text,
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_exercise_attempts_attempt_item" ON "exercise_attempts" ("attempt_id", "item_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_exercise_attempts_attempt_id" ON "exercise_attempts" ("attempt_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_exercise_attempts_created_at" ON "exercise_attempts" ("created_at")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "exercise_recipes" (
        "id" SERIAL NOT NULL,
        "key" character varying(60) NOT NULL,
        "title_ru" character varying(120) NOT NULL,
        "renderer" character varying(16) NOT NULL,
        "steps_json" text NOT NULL DEFAULT '[]',
        "prompt_template" text,
        "enabled" boolean NOT NULL DEFAULT true,
        "sort" integer NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_exercise_recipes_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_exercise_recipes_key" ON "exercise_recipes" ("key")`,
    );

    await queryRunner.query(`
      CREATE TABLE "exercise_attempts" (
        "id" SERIAL NOT NULL,
        "attempt_id" character varying(64) NOT NULL,
        "item_id" character varying(64) NOT NULL,
        "recipe_key" character varying(60) NOT NULL,
        "lexeme_id" integer NOT NULL DEFAULT 0,
        "answer" text NOT NULL DEFAULT '',
        "correct" boolean NOT NULL DEFAULT false,
        "expected" text,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_exercise_attempts_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_exercise_attempts_attempt_item" ON "exercise_attempts" ("attempt_id", "item_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_exercise_attempts_attempt_id" ON "exercise_attempts" ("attempt_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_exercise_attempts_created_at" ON "exercise_attempts" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_exercise_attempts_created_at"`);
    await queryRunner.query(`DROP INDEX "IDX_exercise_attempts_attempt_id"`);
    await queryRunner.query(`DROP INDEX "UQ_exercise_attempts_attempt_item"`);
    await queryRunner.dropTable('exercise_attempts');

    await queryRunner.query(`DROP INDEX "UQ_exercise_recipes_key"`);
    await queryRunner.dropTable('exercise_recipes');
  }
}
