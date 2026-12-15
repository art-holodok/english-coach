import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Планировщик, шаг 1: измерение активности (`docs/areas/planner.md`, этап 8.1).
 *
 * Что появляется: таблица `planner_activity_time` — агрегат «сколько секунд
 * активного времени провели в модуле за календарный день».
 *
 *   `day`     — календарный день сервера `YYYY-MM-DD` (`date('now','localtime')`,
 *               как в `app_opens`): «минуты за день» — свойство дня, а не момента;
 *   `module`  — `cards` | `exercises` | `essays` | `chat` | `drills`: список закрыт,
 *               потому что это ось недельного графика и целевого микса;
 *   `seconds` — секунды, прибавленные `POST /api/planner/time` (валидация 1..3600
 *               за запрос — на сервисе);
 *   `updated_at` — когда строку обновили в последний раз.
 *
 * Уникальный индекс `UQ_planner_activity_time_day_module (day, module)` — не
 * украшение, а рабочий ключ: запись идёт `INSERT ... ON CONFLICT DO UPDATE`,
 * поэтому одна пара «день + модуль» = одна строка, и таблица не растёт от
 * каждого тика таймера на клиенте.
 *
 * Чего НЕ появляется: `planner_items` (ручной чек-лист из
 * `docs/tutor/20-architecture.md`) — план на шаге 8.1 задаётся целью и миксом в
 * `settings.planner`, чек-лист остаётся на следующий шаг этапа. Интенсивность
 * по модулям тоже не хранится: она считается из `reviews`, `exercise_attempts`,
 * `drill_attempts`, `essays`, `session_messages` (правило — в
 * `planner/planner.intensity.ts`), поэтому пересчёт не требует миграции данных.
 *
 * Диалект-агностик (по образцу AddExercises / AddEssays):
 *   - postgres: SERIAL / character varying / integer / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / integer / datetime / datetime('now')
 */
export class AddPlanner1797400000000 implements MigrationInterface {
  name = 'AddPlanner1797400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "planner_activity_time" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "day" varchar(10) NOT NULL,
          "module" varchar(16) NOT NULL,
          "seconds" integer NOT NULL DEFAULT (0),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE UNIQUE INDEX "UQ_planner_activity_time_day_module" ON "planner_activity_time" ("day", "module")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "planner_activity_time" (
        "id" SERIAL NOT NULL,
        "day" character varying(10) NOT NULL,
        "module" character varying(16) NOT NULL,
        "seconds" integer NOT NULL DEFAULT 0,
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_planner_activity_time_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_planner_activity_time_day_module" ON "planner_activity_time" ("day", "module")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_planner_activity_time_day_module"`);
    await queryRunner.dropTable('planner_activity_time');
  }
}
