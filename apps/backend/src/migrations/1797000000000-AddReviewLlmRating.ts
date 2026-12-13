import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Продуктивное повторение (D26): колонка `reviews.llm_rating`.
 *
 * Зачем отдельная колонка, а не правка `rating`: оценки append-only (D23), а
 * «что предложила модель» и «что поставил владелец» — два разных факта. В
 * `rating` лежит **итоговая** оценка владельца (её и применяет FSRS), в
 * `llm_rating` — предложение градера: видно расхождение «модель сказала hard,
 * владелец — good» и можно потом проверить, насколько градер шумит.
 *
 * `nullable` обязателен: у узнавания (`self`/`choice`) и у ответов, когда модель
 * была недоступна, предложения нет — `NULL`, а не «good по умолчанию».
 *
 * Заодно — индекс по `mode` для дневного лимита продукции
 * (`settings.cards.productionPerDay`): счётчик считает оценки
 * `mode = 'production'` за календарный день, и их число растёт вместе с
 * историей повторений.
 *
 * Диалект-агностик (по образцу AddCards / AddDrillAttempts):
 *   - postgres: character varying / ALTER TABLE ADD COLUMN
 *   - sqlite:   varchar + ADD COLUMN (SQLite не умеет UNIQUE/NOT NULL без дефолта в ADD COLUMN)
 */
export class AddReviewLlmRating1797000000000 implements MigrationInterface {
  name = 'AddReviewLlmRating1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    await queryRunner.query(
      isSqlite
        ? `ALTER TABLE "reviews" ADD COLUMN "llm_rating" varchar(16)`
        : `ALTER TABLE "reviews" ADD COLUMN "llm_rating" character varying(16)`,
    );

    await queryRunner.query(
      `CREATE INDEX "IDX_reviews_mode_reviewed_at" ON "reviews" ("mode", "reviewed_at")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_reviews_mode_reviewed_at"`);
    await queryRunner.query(`ALTER TABLE "reviews" DROP COLUMN "llm_rating"`);
  }
}
