import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Чтение как модуль «Плана» (этап 9, `docs/areas/planner.md`).
 *
 * Что появляется: таблица `reading_events` — лёгкий журнал дочитанных глав.
 *
 *   `book_id`       — книга, в которой был переход вперёд;
 *   `chapter_index` — номер главы, в которую перешли (с нуля);
 *   `created_at`    — момент перехода (UTC, `datetime('now')`), по нему «План»
 *                     раскладывает главы по локальным дням сервера;
 *   `IDX_reading_events_created_at` — недельный агрегат «сколько глав за день».
 *
 * Зачем отдельная таблица: `reading_progress` — **одна строка на книгу**
 * (`chapterIndex` перезаписывается), истории переходов в ней нет. Журнал пишет
 * только сервер (`BooksService.saveProgress`) и только когда глава уходит
 * вперёд: скролл внутри главы, повторное сохранение того же `chapterIndex` и
 * возврат назад событиями не считаются. Вес события («дочитанная глава = 2
 * балла») живёт в коде (`planner/planner.intensity.ts`), не в схеме.
 *
 * Диалект-агностик (по образцу AddPlanner / AddExercises):
 *   - postgres: SERIAL / integer / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / integer / datetime / datetime('now')
 */
export class AddReadingEvents1797500000000 implements MigrationInterface {
  name = 'AddReadingEvents1797500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "reading_events" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "book_id" integer NOT NULL,
          "chapter_index" integer NOT NULL DEFAULT (0),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          CONSTRAINT "FK_reading_events_book_id" FOREIGN KEY ("book_id")
            REFERENCES "books" ("id") ON DELETE CASCADE
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_reading_events_created_at" ON "reading_events" ("created_at")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "reading_events" (
        "id" SERIAL NOT NULL,
        "book_id" integer NOT NULL,
        "chapter_index" integer NOT NULL DEFAULT 0,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_reading_events_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_reading_events_book_id" FOREIGN KEY ("book_id")
          REFERENCES "books" ("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_reading_events_created_at" ON "reading_events" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_reading_events_created_at"`);
    await queryRunner.dropTable('reading_events');
  }
}
