import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Добавляет таблицу `app_opens` — счётчик открытий приложения (метрика D25).
 * Одна строка = одно открытие: время (`occurred_at`) и источник (`source`).
 * Индекс по `occurred_at` нужен агрегатам статистики (окно «последние 7 дней»).
 *
 * Диалект-агностик (по образцу InitSchema / AddFileEntity):
 *   - postgres: SERIAL / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / datetime / CURRENT_TIMESTAMP
 */
export class AddAppOpens1796192077384 implements MigrationInterface {
  name = 'AddAppOpens1796192077384';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "app_opens" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "occurred_at" datetime NOT NULL DEFAULT (CURRENT_TIMESTAMP),
          "source" varchar(16) NOT NULL DEFAULT ('web')
        )
      `);
    } else {
      await queryRunner.query(`
        CREATE TABLE "app_opens" (
          "id" SERIAL NOT NULL,
          "occurred_at" TIMESTAMP NOT NULL DEFAULT now(),
          "source" character varying(16) NOT NULL DEFAULT 'web',
          CONSTRAINT "PK_app_opens_id" PRIMARY KEY ("id")
        )
      `);
    }

    await queryRunner.query(
      `CREATE INDEX "IDX_app_opens_occurred_at" ON "app_opens" ("occurred_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_app_opens_occurred_at"`);
    await queryRunner.dropTable('app_opens');
  }
}
