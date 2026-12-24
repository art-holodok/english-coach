import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Учебниковые упражнения (Мёрфи, D32, этап 10.2).
 *
 * Что появляется — две таблицы:
 *
 *   `textbook_exercises` — сами упражнения, загруженные владельцем из книги.
 *     - `title` (≤200) — заголовок; `source` (≤200) и `instruction` (≤2000) —
 *       источник («Murphy Unit 5») и задание словами, обе nullable;
 *     - `bank_json` — JSON-массив слов банка для перетаскивания; `NULL` — режим
 *       ввода (`kind = 'typing'`). Пустой банк пишем как `NULL`;
 *     - `items_json` — JSON-массив пунктов `TextbookItem[]`: текст разрезан на
 *       `segments` (`segments.length = answers.length + 1`), эталоны в
 *       `answers`, допустимые варианты в `alternatives`;
 *     - `created_at`/`updated_at` — когда создано и правилось;
 *     - `IDX_textbook_exercises_created_at` — список «свежие сверху».
 *
 *   `textbook_attempts` — попытки прохождения (одна строка на попытку).
 *     - `exercise_id` — упражнение (`textbook_exercises.id`); при удалении
 *       упражнения его попытки удаляет сервис (`TextbookService.remove`);
 *     - `attempt_id` (uuid от клиента) — ключ идемпотентности
 *       (`UQ_textbook_attempts_attempt_id`): повторная отправка возвращает
 *       записанный разбор и не создаёт строку;
 *     - `correct`/`total`/`percent` — итог попытки в колонках: по ним список
 *       считает `attemptsCount`/`bestPercent`/`lastAttemptAt`, а «План» —
 *       интенсивность (`textbook_attempts` в `planner/planner.service.ts`,
 *       2 балла за попытку в модуле `exercises`);
 *     - `answers_json` — разбор попытки (`TextbookItemResult[]`): что ввели,
 *       верно ли и эталон. Нужен, чтобы повтор по `attemptId` отдал тот же
 *       разбор, даже если упражнение успели отредактировать;
 *     - `IDX_textbook_attempts_exercise_id` — агрегат попыток по упражнению,
 *       `IDX_textbook_attempts_created_at` — свежие попытки сверху.
 *
 * Диалект-агностик (по образцу AddExercises / AddReadingEvents):
 *   - postgres: SERIAL / character varying / integer / text / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / integer / text / datetime / datetime('now')
 */
export class AddTextbookExercises1797600000000 implements MigrationInterface {
  name = 'AddTextbookExercises1797600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "textbook_exercises" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "title" varchar(200) NOT NULL,
          "source" varchar(200),
          "instruction" varchar(2000),
          "bank_json" text,
          "items_json" text NOT NULL DEFAULT ('[]'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_textbook_exercises_created_at" ON "textbook_exercises" ("created_at")`,
      );

      await queryRunner.query(`
        CREATE TABLE "textbook_attempts" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "exercise_id" integer NOT NULL,
          "attempt_id" varchar(64) NOT NULL,
          "correct" integer NOT NULL DEFAULT (0),
          "total" integer NOT NULL DEFAULT (0),
          "percent" integer NOT NULL DEFAULT (0),
          "answers_json" text NOT NULL DEFAULT ('[]'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_textbook_attempts_attempt_id" ON "textbook_attempts" ("attempt_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_textbook_attempts_exercise_id" ON "textbook_attempts" ("exercise_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_textbook_attempts_created_at" ON "textbook_attempts" ("created_at")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "textbook_exercises" (
        "id" SERIAL NOT NULL,
        "title" character varying(200) NOT NULL,
        "source" character varying(200),
        "instruction" character varying(2000),
        "bank_json" text,
        "items_json" text NOT NULL DEFAULT '[]',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_textbook_exercises_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_textbook_exercises_created_at" ON "textbook_exercises" ("created_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "textbook_attempts" (
        "id" SERIAL NOT NULL,
        "exercise_id" integer NOT NULL,
        "attempt_id" character varying(64) NOT NULL,
        "correct" integer NOT NULL DEFAULT 0,
        "total" integer NOT NULL DEFAULT 0,
        "percent" integer NOT NULL DEFAULT 0,
        "answers_json" text NOT NULL DEFAULT '[]',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_textbook_attempts_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_textbook_attempts_attempt_id" ON "textbook_attempts" ("attempt_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_textbook_attempts_exercise_id" ON "textbook_attempts" ("exercise_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_textbook_attempts_created_at" ON "textbook_attempts" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_textbook_attempts_created_at"`);
    await queryRunner.query(`DROP INDEX "IDX_textbook_attempts_exercise_id"`);
    await queryRunner.query(`DROP INDEX "UQ_textbook_attempts_attempt_id"`);
    await queryRunner.dropTable('textbook_attempts');

    await queryRunner.query(`DROP INDEX "IDX_textbook_exercises_created_at"`);
    await queryRunner.dropTable('textbook_exercises');
  }
}
