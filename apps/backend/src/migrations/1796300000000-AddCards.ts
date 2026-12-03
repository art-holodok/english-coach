import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Карточки повторения: `cards`, `reviews` и пользовательские настройки `settings`.
 *
 * Что появляется (семантика — D20/D23/D26, код — `apps/backend/src/cards/`):
 *   - `cards` — карточка на каждое направление лексемы (`word_tr`, `tr_word`).
 *     `srs_json` — снимок состояния планировщика `ts-fsrs` (даты внутри — строки),
 *     `due_at` и `state` — его проекция в колонки для выборок очереди;
 *     `(lexeme_id, direction)` уникальны: повторная генерация не создаёт дубль;
 *   - `reviews` — журнал оценок. Ссылается и на лексему, и на карточку
 *     (`card_id` nullable): история повторений слова переживает перегенерацию
 *     карточек. `elapsed_days` — целых суток с предыдущей оценки.
 *     Индексы по `reviewed_at` (счётчики дня) и `card_id` (окно идемпотентности);
 *   - `settings` — пары «ключ → JSON» (`cards` → `{ newPerDay }`): дневной лимит
 *     новых карточек принадлежит владельцу, а не коду.
 *
 * Диалект-агностик (по образцу InitSchema / AddFileEntity / AddAppOpens / AddBooks / AddLexemes):
 *   - postgres: SERIAL / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / datetime / datetime('now')
 */
export class AddCards1796300000000 implements MigrationInterface {
  name = 'AddCards1796300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "cards" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "lexeme_id" integer NOT NULL,
          "direction" varchar(16) NOT NULL,
          "deck" varchar(32) NOT NULL DEFAULT ('default'),
          "srs_json" text,
          "due_at" datetime,
          "state" varchar(16) NOT NULL DEFAULT ('new'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "deleted_at" datetime,
          CONSTRAINT "UQ_cards_lexeme_direction" UNIQUE ("lexeme_id", "direction")
        )
      `);
      await queryRunner.query(`CREATE INDEX "IDX_cards_lexeme_id" ON "cards" ("lexeme_id")`);
      await queryRunner.query(`CREATE INDEX "IDX_cards_due_at" ON "cards" ("due_at")`);

      await queryRunner.query(`
        CREATE TABLE "reviews" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "lexeme_id" integer NOT NULL,
          "card_id" integer,
          "direction" varchar(16) NOT NULL,
          "mode" varchar(16) NOT NULL,
          "rating" varchar(16) NOT NULL,
          "reviewed_at" datetime NOT NULL,
          "elapsed_days" integer NOT NULL DEFAULT (0)
        )
      `);
      await queryRunner.query(`CREATE INDEX "IDX_reviews_lexeme_id" ON "reviews" ("lexeme_id")`);
      await queryRunner.query(`CREATE INDEX "IDX_reviews_card_id" ON "reviews" ("card_id")`);
      await queryRunner.query(`CREATE INDEX "IDX_reviews_reviewed_at" ON "reviews" ("reviewed_at")`);

      await queryRunner.query(`
        CREATE TABLE "settings" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "key" varchar(64) NOT NULL,
          "value_json" text NOT NULL,
          CONSTRAINT "UQ_settings_key" UNIQUE ("key")
        )
      `);
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "cards" (
        "id" SERIAL NOT NULL,
        "lexeme_id" integer NOT NULL,
        "direction" character varying(16) NOT NULL,
        "deck" character varying(32) NOT NULL DEFAULT 'default',
        "srs_json" text,
        "due_at" TIMESTAMP,
        "state" character varying(16) NOT NULL DEFAULT 'new',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "deleted_at" TIMESTAMP,
        CONSTRAINT "PK_cards_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_cards_lexeme_direction" UNIQUE ("lexeme_id", "direction")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_cards_lexeme_id" ON "cards" ("lexeme_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_cards_due_at" ON "cards" ("due_at")`);

    await queryRunner.query(`
      CREATE TABLE "reviews" (
        "id" SERIAL NOT NULL,
        "lexeme_id" integer NOT NULL,
        "card_id" integer,
        "direction" character varying(16) NOT NULL,
        "mode" character varying(16) NOT NULL,
        "rating" character varying(16) NOT NULL,
        "reviewed_at" TIMESTAMP NOT NULL,
        "elapsed_days" integer NOT NULL DEFAULT 0,
        CONSTRAINT "PK_reviews_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_reviews_lexeme_id" ON "reviews" ("lexeme_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_reviews_card_id" ON "reviews" ("card_id")`);
    await queryRunner.query(`CREATE INDEX "IDX_reviews_reviewed_at" ON "reviews" ("reviewed_at")`);

    await queryRunner.query(`
      CREATE TABLE "settings" (
        "id" SERIAL NOT NULL,
        "key" character varying(64) NOT NULL,
        "value_json" text NOT NULL,
        CONSTRAINT "PK_settings_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_settings_key" UNIQUE ("key")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.dropTable('settings');
    await queryRunner.dropTable('reviews');
    await queryRunner.dropTable('cards');
  }
}
