import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Словарь слов из книг: `lexemes`.
 *
 * Что появляется:
 *   - `text` — слово/фраза в нормализованном виде;
 *   - `translation` — перевод на момент добавления (может отсутствовать: не
 *     всякое слово есть в локальном словаре, но сохранить его всё равно можно);
 *   - `context` — **предложение**, в котором встретилось слово;
 *   - `source_book_id` / `source_chapter_index` / `source_offset` — откуда слово
 *     взято (книга, глава, смещение в символах текста главы);
 *   - `status` — состояние изучения (`new`; карточки и FSRS — этап 3, они
 *     появятся отдельной таблицей `cards` и сошлются на `lexemes`);
 *   - `deleted_at` — мягкое удаление: слово пропадает из списков, строка остаётся.
 *
 * Уникальность `(source_book_id, source_chapter_index, source_offset, text)`:
 * повторный тап по тому же слову в том же месте не создаёт дубликат (сервис
 * отвечает 200 с существующей записью), а то же слово в другом месте — создаёт:
 * у него другой контекст.
 *
 * Диалект-агностик (по образцу InitSchema / AddFileEntity / AddAppOpens / AddBooks):
 *   - postgres: SERIAL / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / datetime / CURRENT_TIMESTAMP
 */
export class AddLexemes1796290802339 implements MigrationInterface {
  name = 'AddLexemes1796290802339';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "lexemes" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "text" varchar(255) NOT NULL,
          "translation" text,
          "context" text NOT NULL,
          "source_book_id" integer NOT NULL,
          "source_chapter_index" integer NOT NULL DEFAULT (0),
          "source_offset" integer NOT NULL DEFAULT (0),
          "status" varchar(16) NOT NULL DEFAULT ('new'),
          "created_at" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
          "deleted_at" datetime,
          CONSTRAINT "UQ_lexemes_source" UNIQUE ("source_book_id", "source_chapter_index", "source_offset", "text")
        )
      `);
    } else {
      await queryRunner.query(`
        CREATE TABLE "lexemes" (
          "id" SERIAL NOT NULL,
          "text" character varying(255) NOT NULL,
          "translation" text,
          "context" text NOT NULL,
          "source_book_id" integer NOT NULL,
          "source_chapter_index" integer NOT NULL DEFAULT 0,
          "source_offset" integer NOT NULL DEFAULT 0,
          "status" character varying(16) NOT NULL DEFAULT 'new',
          "created_at" TIMESTAMP NOT NULL DEFAULT now(),
          "deleted_at" TIMESTAMP,
          CONSTRAINT "PK_lexemes_id" PRIMARY KEY ("id"),
          CONSTRAINT "UQ_lexemes_source" UNIQUE ("source_book_id", "source_chapter_index", "source_offset", "text")
        )
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('lexemes');
  }
}
