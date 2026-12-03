import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Учёт ошибок и прогресса (D29).
 *
 * Что появляется (семантика — `apps/backend/src/errors/`):
 *   - `error_topics` — закрытый справочник тем: `code` (unique, snake_case),
 *     `label_ru`, `weight` (1..5, вклад в оценку уровня), `drill_recipe_json`
 *     (рецепт отработки, появится позже), `active`. Наполняется идемпотентным
 *     сидом (`ErrorTopicsService.onModuleInit`), поэтому новых тем не нужно
 *     добавлять миграцией;
 *   - `error_events` — append-only журнал ошибок: `topic_code`, `excerpt`
 *     (фраза владельца, ≤200), `correction` (как надо, ≤200), `confidence`
 *     0..1, `source` (`chat|review|essay|drill`), `source_id`, `created_at`.
 *     Индекс `(topic_code, created_at)` — под агрегаты; уникальность
 *     `(source_id, source, topic_code, excerpt_hash)` — идемпотентность:
 *     повторный разбор того же источника не плодит дубли;
 *   - `progress_snapshots` — недельные срезы: `period_start` (понедельник,
 *     unique), `level_json` (грамматика/словарь/письмо, 0..100), `errors_json`
 *     (топ тем). Таблица только дополняется — история не перезаписывается;
 *   - `distill_jobs` — «очередь» фонового разбора без брокера: `source`,
 *     `source_id` (unique вместе — идемпотентная постановка), `status`
 *     (`pending|done|failed`), `attempts`, `last_error`, `word_count`
 *     (знаменатель «на 100 слов»), `text` (что разбираем).
 *
 * Плюс `learner_profile.level_signals_json` — последние сигналы уровня: новый
 * уровень принимается после 3 совпадающих подряд (гистерезис D29).
 *
 * Диалект-агностик (по образцу AddChatSessionsProfile / AddCards):
 *   - postgres: SERIAL / TIMESTAMP / BOOLEAN / real / now()
 *   - sqlite:   AUTOINCREMENT / datetime / integer / real / datetime('now')
 */
export class AddErrorTracking1796600000000 implements MigrationInterface {
  name = 'AddErrorTracking1796600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "error_topics" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "code" varchar(40) NOT NULL,
          "label_ru" varchar(80) NOT NULL,
          "weight" integer NOT NULL DEFAULT (3),
          "drill_recipe_json" text,
          "active" integer NOT NULL DEFAULT (1)
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "IDX_error_topics_code" ON "error_topics" ("code")`,
      );

      await queryRunner.query(`
        CREATE TABLE "error_events" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "topic_code" varchar(40) NOT NULL,
          "excerpt" varchar(200) NOT NULL DEFAULT (''),
          "correction" varchar(200) NOT NULL DEFAULT (''),
          "confidence" real NOT NULL DEFAULT (0.5),
          "source" varchar(16) NOT NULL,
          "source_id" integer NOT NULL,
          "excerpt_hash" varchar(40) NOT NULL,
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_error_events_topic_created" ON "error_events" ("topic_code", "created_at")`,
      );
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_error_events_source_topic_excerpt" ON "error_events" ("source_id", "source", "topic_code", "excerpt_hash")`,
      );

      await queryRunner.query(`
        CREATE TABLE "progress_snapshots" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "period_start" date NOT NULL,
          "level_json" text NOT NULL DEFAULT ('{}'),
          "errors_json" text NOT NULL DEFAULT ('[]'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "IDX_progress_snapshots_period_start" ON "progress_snapshots" ("period_start")`,
      );

      await queryRunner.query(`
        CREATE TABLE "distill_jobs" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "source" varchar(16) NOT NULL,
          "source_id" integer NOT NULL,
          "status" varchar(16) NOT NULL DEFAULT ('pending'),
          "attempts" integer NOT NULL DEFAULT (0),
          "last_error" text,
          "word_count" integer NOT NULL DEFAULT (0),
          "text" text NOT NULL DEFAULT (''),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "updated_at" datetime
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_distill_jobs_source" ON "distill_jobs" ("source", "source_id")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_distill_jobs_status" ON "distill_jobs" ("status")`,
      );

      await queryRunner.query(
        `ALTER TABLE "learner_profile" ADD COLUMN "level_signals_json" text NOT NULL DEFAULT '[]'`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "error_topics" (
        "id" SERIAL NOT NULL,
        "code" character varying(40) NOT NULL,
        "label_ru" character varying(80) NOT NULL,
        "weight" integer NOT NULL DEFAULT 3,
        "drill_recipe_json" text,
        "active" boolean NOT NULL DEFAULT true,
        CONSTRAINT "PK_error_topics_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_error_topics_code" ON "error_topics" ("code")`,
    );

    await queryRunner.query(`
      CREATE TABLE "error_events" (
        "id" SERIAL NOT NULL,
        "topic_code" character varying(40) NOT NULL,
        "excerpt" character varying(200) NOT NULL DEFAULT '',
        "correction" character varying(200) NOT NULL DEFAULT '',
        "confidence" real NOT NULL DEFAULT 0.5,
        "source" character varying(16) NOT NULL,
        "source_id" integer NOT NULL,
        "excerpt_hash" character varying(40) NOT NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_error_events_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_error_events_topic_created" ON "error_events" ("topic_code", "created_at")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_error_events_source_topic_excerpt" ON "error_events" ("source_id", "source", "topic_code", "excerpt_hash")`,
    );

    await queryRunner.query(`
      CREATE TABLE "progress_snapshots" (
        "id" SERIAL NOT NULL,
        "period_start" date NOT NULL,
        "level_json" text NOT NULL DEFAULT '{}',
        "errors_json" text NOT NULL DEFAULT '[]',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_progress_snapshots_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_progress_snapshots_period_start" ON "progress_snapshots" ("period_start")`,
    );

    await queryRunner.query(`
      CREATE TABLE "distill_jobs" (
        "id" SERIAL NOT NULL,
        "source" character varying(16) NOT NULL,
        "source_id" integer NOT NULL,
        "status" character varying(16) NOT NULL DEFAULT 'pending',
        "attempts" integer NOT NULL DEFAULT 0,
        "last_error" text,
        "word_count" integer NOT NULL DEFAULT 0,
        "text" text NOT NULL DEFAULT '',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP,
        CONSTRAINT "PK_distill_jobs_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_distill_jobs_source" ON "distill_jobs" ("source", "source_id")`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_distill_jobs_status" ON "distill_jobs" ("status")`);

    await queryRunner.query(
      `ALTER TABLE "learner_profile" ADD COLUMN "level_signals_json" text NOT NULL DEFAULT '[]'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "learner_profile" DROP COLUMN "level_signals_json"`,
    );

    await queryRunner.query(`DROP INDEX "IDX_distill_jobs_status"`);
    await queryRunner.query(`DROP INDEX "UQ_distill_jobs_source"`);
    await queryRunner.dropTable('distill_jobs');

    await queryRunner.query(`DROP INDEX "IDX_progress_snapshots_period_start"`);
    await queryRunner.dropTable('progress_snapshots');

    await queryRunner.query(`DROP INDEX "UQ_error_events_source_topic_excerpt"`);
    await queryRunner.query(`DROP INDEX "IDX_error_events_topic_created"`);
    await queryRunner.dropTable('error_events');

    await queryRunner.query(`DROP INDEX "IDX_error_topics_code"`);
    await queryRunner.dropTable('error_topics');
  }
}
