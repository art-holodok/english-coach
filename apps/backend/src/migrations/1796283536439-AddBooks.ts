import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Библиотека книг: `books`, `book_chapters`, `reading_progress`.
 *
 * Что появляется:
 *   - `books` — метаданные загруженной книги (EPUB/FB2); `deleted_at` — мягкое
 *     удаление, чтобы случайное нажатие не убивало текст и прогресс;
 *   - `book_chapters` — санитизированный HTML глав по порядку чтения
 *     (`chapter_index`), длина текста для процента и восстановления позиции;
 *   - `reading_progress` — одна позиция на книгу (`book_id` уникален): глава +
 *     смещение в символах + процент. С Mac и с Android читается одна строка.
 *
 * Диалект-агностик (по образцу InitSchema / AddFileEntity / AddAppOpens):
 *   - postgres: SERIAL / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / datetime / CURRENT_TIMESTAMP
 */
export class AddBooks1796283536439 implements MigrationInterface {
  name = 'AddBooks1796283536439';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "books" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "title" varchar(512) NOT NULL,
          "author" varchar(512) NOT NULL DEFAULT (''),
          "format" varchar(16) NOT NULL,
          "file_name" varchar(255) NOT NULL DEFAULT (''),
          "file_size" integer NOT NULL DEFAULT (0),
          "chapter_count" integer NOT NULL DEFAULT (0),
          "created_at" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
          "updated_at" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
          "deleted_at" datetime
        )
      `);

      await queryRunner.query(`
        CREATE TABLE "book_chapters" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "book_id" integer NOT NULL,
          "chapter_index" integer NOT NULL,
          "title" varchar(512) NOT NULL DEFAULT (''),
          "html" text NOT NULL,
          "length" integer NOT NULL DEFAULT (0),
          CONSTRAINT "UQ_book_chapters_book_index" UNIQUE ("book_id", "chapter_index"),
          CONSTRAINT "FK_book_chapters_book_id" FOREIGN KEY ("book_id")
            REFERENCES "books" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
        )
      `);

      await queryRunner.query(`
        CREATE TABLE "reading_progress" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "book_id" integer NOT NULL,
          "chapter_index" integer NOT NULL DEFAULT (0),
          "char_offset" integer NOT NULL DEFAULT (0),
          "percent" real NOT NULL DEFAULT (0),
          "updated_at" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
          CONSTRAINT "UQ_reading_progress_book_id" UNIQUE ("book_id"),
          CONSTRAINT "FK_reading_progress_book_id" FOREIGN KEY ("book_id")
            REFERENCES "books" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
        )
      `);
    } else {
      await queryRunner.query(`
        CREATE TABLE "books" (
          "id" SERIAL NOT NULL,
          "title" character varying(512) NOT NULL,
          "author" character varying(512) NOT NULL DEFAULT '',
          "format" character varying(16) NOT NULL,
          "file_name" character varying(255) NOT NULL DEFAULT '',
          "file_size" integer NOT NULL DEFAULT 0,
          "chapter_count" integer NOT NULL DEFAULT 0,
          "created_at" TIMESTAMP NOT NULL DEFAULT now(),
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
          "deleted_at" TIMESTAMP,
          CONSTRAINT "PK_books_id" PRIMARY KEY ("id")
        )
      `);

      await queryRunner.query(`
        CREATE TABLE "book_chapters" (
          "id" SERIAL NOT NULL,
          "book_id" integer NOT NULL,
          "chapter_index" integer NOT NULL,
          "title" character varying(512) NOT NULL DEFAULT '',
          "html" text NOT NULL,
          "length" integer NOT NULL DEFAULT 0,
          CONSTRAINT "UQ_book_chapters_book_index" UNIQUE ("book_id", "chapter_index"),
          CONSTRAINT "PK_book_chapters_id" PRIMARY KEY ("id"),
          CONSTRAINT "FK_book_chapters_book_id" FOREIGN KEY ("book_id")
            REFERENCES "books" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
        )
      `);

      await queryRunner.query(`
        CREATE TABLE "reading_progress" (
          "id" SERIAL NOT NULL,
          "book_id" integer NOT NULL,
          "chapter_index" integer NOT NULL DEFAULT 0,
          "char_offset" integer NOT NULL DEFAULT 0,
          "percent" real NOT NULL DEFAULT 0,
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
          CONSTRAINT "UQ_reading_progress_book_id" UNIQUE ("book_id"),
          CONSTRAINT "PK_reading_progress_id" PRIMARY KEY ("id"),
          CONSTRAINT "FK_reading_progress_book_id" FOREIGN KEY ("book_id")
            REFERENCES "books" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
        )
      `);
    }

    await queryRunner.query(
      `CREATE INDEX "IDX_book_chapters_book_id" ON "book_chapters" ("book_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_book_chapters_book_id"`);
    await queryRunner.dropTable('reading_progress');
    await queryRunner.dropTable('book_chapters');
    await queryRunner.dropTable('books');
  }
}
