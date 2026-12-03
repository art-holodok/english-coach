import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Словарь: источник слова может отсутствовать — слова добавляются вручную.
 *
 * Что меняется (задача `cards_intake_and_list`, раздел «Словарь»):
 *
 *  1. `lexemes.source_book_id` становится **nullable**. До этого слово всегда
 *     приходило из книги; ручной ввод из раздела «Словарь» книги не имеет
 *     (`NULL` — «добавлено вручную»), а `source_chapter_index`/`source_offset`
 *     остаются нулями.
 *  2. Появляется частичный уникальный индекс `UQ_lexemes_manual_text` по
 *     `LOWER(text)` **только среди ручных слов** (`source_book_id IS NULL`):
 *     повторная отправка той же формы не создаёт дубликат, а книжные слова не
 *     конфликтуют между собой (то же слово из книги и из ручного ввода — разные
 *     записи с разным контекстом). Обычный уникальный ключ `UQ_lexemes_source`
 *     здесь не работает: в SQLite/PostgreSQL `NULL` не равен `NULL`, поэтому
 *     ручные строки в нём не сталкиваются.
 *
 * SQLite не умеет `ALTER COLUMN ... DROP NOT NULL`, поэтому таблица
 * пересобирается (данные и `UQ_lexemes_source` сохраняются; внешних ключей на
 * `lexemes` нет — `cards.lexeme_id`/`reviews.lexeme_id` числовые).
 *
 * Откат удаляет индекс и **оставляет колонку nullable**: обратное сужение
 * потребовало бы удалить ручные слова из словаря, а откат миграции не должен
 * терять данные владельца.
 */
export class AddLexemeManualSource1796400000000 implements MigrationInterface {
  name = 'AddLexemeManualSource1796400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "lexemes_new" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "text" varchar(255) NOT NULL,
          "translation" text,
          "context" text NOT NULL,
          "source_book_id" integer,
          "source_chapter_index" integer NOT NULL DEFAULT (0),
          "source_offset" integer NOT NULL DEFAULT (0),
          "status" varchar(16) NOT NULL DEFAULT ('new'),
          "created_at" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
          "deleted_at" datetime,
          CONSTRAINT "UQ_lexemes_source" UNIQUE ("source_book_id", "source_chapter_index", "source_offset", "text")
        )
      `);

      await queryRunner.query(`
        INSERT INTO "lexemes_new"
          ("id", "text", "translation", "context", "source_book_id",
           "source_chapter_index", "source_offset", "status", "created_at", "deleted_at")
        SELECT
          "id", "text", "translation", "context", "source_book_id",
          "source_chapter_index", "source_offset", "status", "created_at", "deleted_at"
        FROM "lexemes"
      `);

      await queryRunner.query(`DROP TABLE "lexemes"`);
      await queryRunner.query(`ALTER TABLE "lexemes_new" RENAME TO "lexemes"`);
    } else {
      await queryRunner.query(`ALTER TABLE "lexemes" ALTER COLUMN "source_book_id" DROP NOT NULL`);
    }

    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_lexemes_manual_text"
        ON "lexemes" (LOWER("text"))
        WHERE "source_book_id" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_lexemes_manual_text"`);
  }
}
