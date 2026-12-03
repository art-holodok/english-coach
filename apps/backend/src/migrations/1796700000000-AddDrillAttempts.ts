import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Мини-отработки на своих ошибках (D29, `progress_and_error_drills`).
 *
 * Что появляется: таблица `drill_attempts` — журнал попыток по темам.
 * Зачем именно таблица, а не только `settings`:
 *   - **идемпотентность**: уникальность `(topic_code, started_at)` — повторная
 *     отправка результата не задваивает события журнала и возвращает тот же
 *     ответ (клиент мог оборваться или нажать «Проверить» дважды);
 *   - **правило «закрыто»**: последняя успешная попытка + отсутствие событий
 *     после неё = тема закрыта в агрегатах (история ошибок не удаляется);
 *   - **история попыток**: `score`/`correct`/`total`/`closed` и ответ по каждому
 *     заданию (`results_json`) — без пересчёта и без сохранения правильных
 *     ответов отдельно (они лежат в `error_topics.drill_recipe_json` и
 *     `error_events.correction`).
 *
 * Отметка «отрабатывали сегодня» живёт в `settings` (`drills.last`, JSON):
 * новая колонка не нужна — таблица настроек уже есть (миграция `AddCards`).
 *
 * Диалект-агностик (по образцу AddErrorTracking):
 *   - postgres: SERIAL / real / BOOLEAN / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / real / integer / datetime / datetime('now')
 */
export class AddDrillAttempts1796700000000 implements MigrationInterface {
  name = 'AddDrillAttempts1796700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "drill_attempts" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "topic_code" varchar(40) NOT NULL,
          "started_at" varchar(40) NOT NULL,
          "score" real NOT NULL DEFAULT (0),
          "correct" integer NOT NULL DEFAULT (0),
          "total" integer NOT NULL DEFAULT (0),
          "success" integer NOT NULL DEFAULT (0),
          "closed" integer NOT NULL DEFAULT (0),
          "results_json" text NOT NULL DEFAULT ('[]'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_drill_attempts_topic_started" ON "drill_attempts" ("topic_code", "started_at")`,
      );
      await queryRunner.query(
        `CREATE INDEX "IDX_drill_attempts_topic_created" ON "drill_attempts" ("topic_code", "created_at")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "drill_attempts" (
        "id" SERIAL NOT NULL,
        "topic_code" character varying(40) NOT NULL,
        "started_at" character varying(40) NOT NULL,
        "score" real NOT NULL DEFAULT 0,
        "correct" integer NOT NULL DEFAULT 0,
        "total" integer NOT NULL DEFAULT 0,
        "success" boolean NOT NULL DEFAULT false,
        "closed" boolean NOT NULL DEFAULT false,
        "results_json" text NOT NULL DEFAULT '[]',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_drill_attempts_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_drill_attempts_topic_started" ON "drill_attempts" ("topic_code", "started_at")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_drill_attempts_topic_created" ON "drill_attempts" ("topic_code", "created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_drill_attempts_topic_created"`);
    await queryRunner.query(`DROP INDEX "UQ_drill_attempts_topic_started"`);
    await queryRunner.dropTable('drill_attempts');
  }
}
