import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Кэш переводов предложений и абзацев (`translations`, задача
 * `reader_sentence_paragraph_translation`).
 *
 * Зачем таблица: перевод делает LLM-шлюз, и каждое обращение тратит дневной
 * лимит токенов (`LLM_DAILY_TOKEN_LIMIT`). Один и тот же абзац читается не один
 * раз, а кэш в памяти процесса не пережил бы перезапуск контейнера. Поэтому кэш
 * в БД, и записи в нём — часть работы сервера, а не клиента.
 *
 * Колонки (семантика — `apps/backend/src/translation/`):
 *   - `hash` — `sha256(kind + text + model)`, **уникальный** ключ кэша: модель в
 *     ключе потому, что после её смены в настройках старый перевод не должен
 *     выдаваться как новый. Уникальный индекс — это и есть «кэш один раз на текст»;
 *   - `kind` — `sentence` | `paragraph`: два режима читалки;
 *   - `text` — нормализованный запрос (пробелы схлопнуты): то, что реально ушло
 *     модели, и то, из чего посчитан `hash`;
 *   - `translation` — готовый перевод простым текстом (без markdown-оберток);
 *   - `model` — модель, которая перевела (при снятой модели — запасная каталога);
 *   - `created_at` — когда перевели (UTC, ставит БД, как в `llm_calls`).
 *
 * Тексты книг здесь есть только в объёме запрошенного фрагмента (R9: глава
 * целиком не отправляется и не сохраняется).
 *
 * Диалект-агностик (по образцу AddLlmCalls / AddThemeProfiles):
 *   - postgres: SERIAL / character varying / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / datetime / datetime('now')
 */
export class AddTranslations1796900000000 implements MigrationInterface {
  name = 'AddTranslations1796900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "translations" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "hash" varchar(64) NOT NULL,
          "kind" varchar(16) NOT NULL,
          "text" text NOT NULL,
          "translation" text NOT NULL,
          "model" varchar(128) NOT NULL,
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
    } else {
      await queryRunner.query(`
        CREATE TABLE "translations" (
          "id" SERIAL NOT NULL,
          "hash" character varying(64) NOT NULL,
          "kind" character varying(16) NOT NULL,
          "text" text NOT NULL,
          "translation" text NOT NULL,
          "model" character varying(128) NOT NULL,
          "created_at" TIMESTAMP NOT NULL DEFAULT now(),
          CONSTRAINT "PK_translations_id" PRIMARY KEY ("id")
        )
      `);
    }

    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_translations_hash" ON "translations" ("hash")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_translations_hash"`);
    await queryRunner.dropTable('translations');
  }
}
