import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Профиль ученика и занятия с репетитором (D21).
 *
 * Что появляется (семантика — `apps/backend/src/profile/` и `apps/backend/src/chat/`):
 *   - `learner_profile` — одна строка (id = 1): `level` (стартовая калибровка),
 *     `level_history_json` (только дописывается при смене уровня), `goals_json`,
 *     `errors_json` (частые ошибки с примерами, до 50), `method_json` (как вести
 *     занятие). JSON-поля — текстом, как `settings.value_json`: состав свободный,
 *     корректность обеспечивает сервис при чтении;
 *   - `sessions` — занятие: `kind` (`chat` пока единственный), `title` (из первого
 *     сообщения либо «Занятие <дата>»), `summary_json` (резюме, пишется позже),
 *     `occurred_at` (когда было — обновляется новой репликой), `created_at`,
 *     `deleted_at` (удаление мягкое). Индекс по `occurred_at` — под список;
 *   - `session_messages` — реплики: `role` (`user|assistant|system`), `content`,
 *     `tokens_in`/`tokens_out` (`NULL`, если провайдер не прислал `usage`),
 *     `interrupted` (ответ оборвался — текст частичный). Индекс по `session_id`:
 *     лента всегда читается «по занятию».
 *
 * Диалект-агностик (по образцу InitSchema / AddCards / AddLlmCalls):
 *   - postgres: SERIAL / TIMESTAMP / BOOLEAN / now()
 *   - sqlite:   AUTOINCREMENT / datetime / integer / datetime('now')
 */
export class AddChatSessionsProfile1796500000000 implements MigrationInterface {
  name = 'AddChatSessionsProfile1796500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "learner_profile" (
          "id" integer PRIMARY KEY NOT NULL,
          "level" varchar(4),
          "level_history_json" text NOT NULL DEFAULT ('[]'),
          "goals_json" text NOT NULL DEFAULT ('[]'),
          "errors_json" text NOT NULL DEFAULT ('[]'),
          "method_json" text NOT NULL DEFAULT ('{}'),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);

      await queryRunner.query(`
        CREATE TABLE "sessions" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "kind" varchar(16) NOT NULL DEFAULT ('chat'),
          "title" varchar(200) NOT NULL DEFAULT (''),
          "summary_json" text,
          "occurred_at" datetime NOT NULL DEFAULT (datetime('now')),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "deleted_at" datetime
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_sessions_occurred_at" ON "sessions" ("occurred_at")`,
      );

      await queryRunner.query(`
        CREATE TABLE "session_messages" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "session_id" integer NOT NULL,
          "role" varchar(16) NOT NULL,
          "content" text NOT NULL DEFAULT (''),
          "tokens_in" integer,
          "tokens_out" integer,
          "interrupted" integer NOT NULL DEFAULT (0),
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_session_messages_session_id" ON "session_messages" ("session_id")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "learner_profile" (
        "id" integer NOT NULL,
        "level" character varying(4),
        "level_history_json" text NOT NULL DEFAULT '[]',
        "goals_json" text NOT NULL DEFAULT '[]',
        "errors_json" text NOT NULL DEFAULT '[]',
        "method_json" text NOT NULL DEFAULT '{}',
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_learner_profile_id" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE TABLE "sessions" (
        "id" SERIAL NOT NULL,
        "kind" character varying(16) NOT NULL DEFAULT 'chat',
        "title" character varying(200) NOT NULL DEFAULT '',
        "summary_json" text,
        "occurred_at" TIMESTAMP NOT NULL DEFAULT now(),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "deleted_at" TIMESTAMP,
        CONSTRAINT "PK_sessions_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(`CREATE INDEX "IDX_sessions_occurred_at" ON "sessions" ("occurred_at")`);

    await queryRunner.query(`
      CREATE TABLE "session_messages" (
        "id" SERIAL NOT NULL,
        "session_id" integer NOT NULL,
        "role" character varying(16) NOT NULL,
        "content" text NOT NULL DEFAULT '',
        "tokens_in" integer,
        "tokens_out" integer,
        "interrupted" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_session_messages_id" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_session_messages_session_id" ON "session_messages" ("session_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_session_messages_session_id"`);
    await queryRunner.dropTable('session_messages');
    await queryRunner.query(`DROP INDEX "IDX_sessions_occurred_at"`);
    await queryRunner.dropTable('sessions');
    await queryRunner.dropTable('learner_profile');
  }
}
