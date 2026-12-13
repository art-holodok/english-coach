import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Офлайн-повторения (D23): колонка `reviews.client_event_id`.
 *
 * Зачем: офлайн-оценки копятся в браузере (outbox) и уходят пачкой, когда
 * появилась сеть. Пачку можно отправить повторно (обрыв после отправки, повтор
 * при `5xx`, две вкладки) — и тогда без ключа идемпотентности одна и та же
 * оценка записалась бы дважды и дважды сдвинула FSRS. `client_event_id` — uuid,
 * который клиент генерирует **до** отправки; уникальный индекс делает вставку
 * второй такой строки невозможной, а сервер отвечает `duplicate`, ничего не
 * меняя в расписании карточки.
 *
 * `nullable` обязателен: у онлайн-оценок ключа нет (им хватает окна двойного
 * клика в `createReview()`). `NULL` в уникальном индексе не конфликтует — и
 * SQLite, и Postgres разрешают сколько угодно `NULL` в уникальном индексе.
 *
 * Диалект-агностик (по образцу AddReviewLlmRating):
 *   - postgres: character varying / ALTER TABLE ADD COLUMN
 *   - sqlite:   varchar + ADD COLUMN (SQLite не умеет UNIQUE в ADD COLUMN,
 *               поэтому уникальность — отдельным индексом)
 */
export class AddReviewClientEventId1797100000000 implements MigrationInterface {
  name = 'AddReviewClientEventId1797100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    await queryRunner.query(
      isSqlite
        ? `ALTER TABLE "reviews" ADD COLUMN "client_event_id" varchar(64)`
        : `ALTER TABLE "reviews" ADD COLUMN "client_event_id" character varying(64)`,
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_reviews_client_event_id" ON "reviews" ("client_event_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "UQ_reviews_client_event_id"`);
    await queryRunner.query(`ALTER TABLE "reviews" DROP COLUMN "client_event_id"`);
  }
}
