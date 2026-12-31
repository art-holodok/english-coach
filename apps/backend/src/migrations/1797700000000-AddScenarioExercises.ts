import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Конструктор сценария упражнения (D32, этап 10.3).
 *
 * Что появляется — две таблицы:
 *
 *   `scenario_exercises` — сценарии, собранные моделью по описанию владельца.
 *     - `title` (≤200) — название; `description` (≤4000) — описание методики
 *       словами (редактируется в предпросмотре, уходит в промпт репетитора);
 *     - `stages_json` — JSON `{ stages, items }`: три этапа (`bank_fill`,
 *       `chunk_pick`, `chunk_gap`) и общий набор предложений (части текста,
 *       эталоны, чанки-кандидаты с позициями);
 *     - `created_at`/`updated_at` — когда создано и правилось;
 *     - `IDX_scenario_exercises_created_at` — список «свежие сверху».
 *
 *   `scenario_attempts` — попытки прохождения (одна строка на попытку).
 *     - `exercise_id` — сценарий (`scenario_exercises.id`); при удалении
 *       сценария попытки удаляет сервис (`ScenarioExercisesService.remove`);
 *     - `attempt_id` (uuid от клиента) — ключ идемпотентности
 *       (`UQ_scenario_attempts_attempt_id`);
 *     - `answers_json` — присланные ответы (`bankAnswers`, `pickedChunks`,
 *       `chunkAnswers`), `result_json` — полный разбор попытки для повтора;
 *     - `correct`/`total`/`percent` — итог в колонках: список сценариев и
 *       «План» считают по ним (`scenario_attempts` в
 *       `planner/planner.service.ts`, 3 балла за попытку в модуле `exercises`);
 *     - `IDX_scenario_attempts_exercise_id` — агрегат попыток по сценарию,
 *       `IDX_scenario_attempts_created_at` — свежие попытки сверху.
 *
 * Диалект-агностик (по образцу AddTextbookExercises / AddReadingEvents):
 *   - postgres: SERIAL / character varying / integer / text / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / integer / text / datetime / datetime('now')
 */
export class AddScenarioExercises1797700000000 implements MigrationInterface {
  name = 'AddScenarioExercises1797700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "scenario_exercises" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "title" varchar(200) NOT NULL,
          "description" varchar(4000) NOT NULL DEFAULT (''),
          "stages_json" text NOT NULL DEFAULT ('{}'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_scenario_exercises_created_at" ON "scenario_exercises" ("created_at")`,
      );

      await queryRunner.query(`
        CREATE TABLE "scenario_attempts" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "exercise_id" integer NOT NULL,
          "attempt_id" varchar(64) NOT NULL,
          "answers_json" text NOT NULL DEFAULT ('{}'),
          "result_json" text NOT NULL DEFAULT ('{}'),
          "correct" integer NOT NULL DEFAULT (0),
          "total" integer NOT NULL DEFAULT (0),
          "percent" integer NOT NULL DEFAULT (0),
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_scenario_attempts_attempt_id" ON "scenario_attempts" ("attempt_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_scenario_attempts_exercise_id" ON "scenario_attempts" ("exercise_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_scenario_attempts_created_at" ON "scenario_attempts" ("created_at")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "scenario_exercises" (
        "id" SERIAL NOT NULL,
        "title" character varying(200) NOT NULL,
        "description" character varying(4000) NOT NULL DEFAULT '',
        "stages_json" text NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_scenario_exercises_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_scenario_exercises_created_at" ON "scenario_exercises" ("created_at")`,
    );

    await queryRunner.query(`
      CREATE TABLE "scenario_attempts" (
        "id" SERIAL NOT NULL,
        "exercise_id" integer NOT NULL,
        "attempt_id" character varying(64) NOT NULL,
        "answers_json" text NOT NULL DEFAULT '{}',
        "result_json" text NOT NULL DEFAULT '{}',
        "correct" integer NOT NULL DEFAULT 0,
        "total" integer NOT NULL DEFAULT 0,
        "percent" integer NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_scenario_attempts_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_scenario_attempts_attempt_id" ON "scenario_attempts" ("attempt_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_scenario_attempts_exercise_id" ON "scenario_attempts" ("exercise_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_scenario_attempts_created_at" ON "scenario_attempts" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_scenario_attempts_created_at"`);
    await queryRunner.query(`DROP INDEX "IDX_scenario_attempts_exercise_id"`);
    await queryRunner.query(`DROP INDEX "UQ_scenario_attempts_attempt_id"`);
    await queryRunner.dropTable('scenario_attempts');

    await queryRunner.query(`DROP INDEX "IDX_scenario_exercises_created_at"`);
    await queryRunner.dropTable('scenario_exercises');
  }
}
