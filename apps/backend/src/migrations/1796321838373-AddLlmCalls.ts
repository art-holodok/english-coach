import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Журнал вызовов LLM (`llm_calls`) — расход и диагностика шлюза (D27).
 *
 * Что появляется (семантика — `apps/backend/src/llm/`):
 *   - `model` — модель, которой ушёл запрос (только `:free`; при отказе до
 *     вызова — `-`), `purpose` — сценарий (`chat`, `translate`, `grade`,
 *     `extract`, `json`, `health`, `ping`);
 *   - `tokens_in` / `tokens_out` — расход; по ним считается дневной лимит
 *     (`LLM_DAILY_TOKEN_LIMIT`) SQL-суммой за `date(created_at, 'localtime')`;
 *   - `duration_ms`, `status` (`ok`/`error`), `error_code` — диагностика.
 *     Строка пишется и на неуспешный вызов: 429/5xx тоже жгут квоту провайдера;
 *   - индекс по `created_at` — под выборку «за сегодня».
 *
 * Промптов, ответов и ключей здесь нет: free-модели могут логировать промпты,
 * а журнал — только числа (см. `docs/tutor/30-ai-and-agents.md`).
 *
 * Диалект-агностик (по образцу InitSchema / AddAppOpens / AddCards):
 *   - postgres: SERIAL / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / datetime / datetime('now')
 */
export class AddLlmCalls1796321838373 implements MigrationInterface {
  name = 'AddLlmCalls1796321838373';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "llm_calls" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "model" varchar(128) NOT NULL,
          "purpose" varchar(32) NOT NULL,
          "tokens_in" integer NOT NULL DEFAULT (0),
          "tokens_out" integer NOT NULL DEFAULT (0),
          "duration_ms" integer NOT NULL DEFAULT (0),
          "status" varchar(16) NOT NULL DEFAULT ('ok'),
          "error_code" varchar(64),
          "created_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
    } else {
      await queryRunner.query(`
        CREATE TABLE "llm_calls" (
          "id" SERIAL NOT NULL,
          "model" character varying(128) NOT NULL,
          "purpose" character varying(32) NOT NULL,
          "tokens_in" integer NOT NULL DEFAULT 0,
          "tokens_out" integer NOT NULL DEFAULT 0,
          "duration_ms" integer NOT NULL DEFAULT 0,
          "status" character varying(16) NOT NULL DEFAULT 'ok',
          "error_code" character varying(64),
          "created_at" TIMESTAMP NOT NULL DEFAULT now(),
          CONSTRAINT "PK_llm_calls_id" PRIMARY KEY ("id")
        )
      `);
    }

    await queryRunner.query(
      `CREATE INDEX "IDX_llm_calls_created_at" ON "llm_calls" ("created_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_llm_calls_created_at"`);
    await queryRunner.dropTable('llm_calls');
  }
}
