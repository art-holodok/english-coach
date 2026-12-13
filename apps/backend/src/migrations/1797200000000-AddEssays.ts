import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Сочинения (этап 6, `docs/areas/essays.md`).
 *
 * Что появляется: таблица `essays` — сама история владельца, а не производная
 * витрина. До неё `POST /api/progress/essay` отдавал текст только модели
 * (текст лежал в `distill_jobs.text` и после разбора нигде не показывался),
 * поэтому нельзя было ни перечитать сочинение, ни взять из него лексику, ни
 * разобрать повторно.
 *
 * Колонки:
 *   - `topic` (≤200) и `topic_source` (`llm` — тему придумал репетитор, `manual` —
 *     вписал владелец). Пустая тема допустима только у легаси-сочинений из
 *     `POST /api/progress/essay` (там темы не было); новый экран требует тему;
 *   - `text` — сочинение целиком (≤8000 символов, столько же уходит в разбор) и
 *     `word_count` — счётчик слов: порог «≥30 слов» и знаменатель «на 100 слов»;
 *   - `status` — `draft` (правится) | `submitted` (ждёт воркера) | `reviewed`
 *     (разобрано) | `failed` (3 попытки модели). Это **кэш** для списка: правду
 *     о разборе знает задача `distill_jobs`, `GET /api/essays/:id` вычисляет
 *     статус из неё, а колонку обновляет `DistillService` по итогу;
 *   - `distill_job_id` — ссылка на задачу разбора (`source = 'essay'`,
 *     `source_id = essays.id`). Ошибки живут в append-only `error_events`, поэтому
 *     прогресс и «темы в фокусе» видят сочинение без отдельной связки, а
 *     уникальный ключ журнала не даёт дублей при повторном разборе;
 *   - `hint` (подсказка репетитора к теме) и `target_words` (80–150) — контекст
 *     задания для экрана, модель его не разбирает;
 *   - `feedback` — общий отзыв модели (1–2 фразы по-русски), если она его дала.
 *     Отдельная колонка, а не строка журнала: отзыв — свойство сочинения, а
 *     `error_events` хранит отдельные ошибки с темой и `excerpt_hash`;
 *   - `created_at`/`updated_at` — когда создано и когда правилось.
 *
 * Индексы: `created_at` (список свежих сверху) и `status` (кэш статуса).
 * Отдельный уникальный ключ не нужен: сочинений может быть сколько угодно.
 *
 * Диалект-агностик (по образцу AddThemeProfiles / AddErrorTracking):
 *   - postgres: SERIAL / character varying / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / datetime / datetime('now')
 */
export class AddEssays1797200000000 implements MigrationInterface {
  name = 'AddEssays1797200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "essays" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "topic" varchar(200) NOT NULL DEFAULT (''),
          "topic_source" varchar(16) NOT NULL DEFAULT ('manual'),
          "text" text NOT NULL DEFAULT (''),
          "word_count" integer NOT NULL DEFAULT (0),
          "status" varchar(16) NOT NULL DEFAULT ('draft'),
          "distill_job_id" integer,
          "hint" varchar(400),
          "target_words" integer,
          "feedback" text,
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now'))
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_essays_created_at" ON "essays" ("created_at")`,
      );
      await queryRunner.query(`CREATE INDEX "IDX_essays_status" ON "essays" ("status")`);
    } else {
      await queryRunner.query(`
        CREATE TABLE "essays" (
          "id" SERIAL NOT NULL,
          "topic" character varying(200) NOT NULL DEFAULT '',
          "topic_source" character varying(16) NOT NULL DEFAULT 'manual',
          "text" text NOT NULL DEFAULT '',
          "word_count" integer NOT NULL DEFAULT 0,
          "status" character varying(16) NOT NULL DEFAULT 'draft',
          "distill_job_id" integer,
          "hint" character varying(400),
          "target_words" integer,
          "feedback" text,
          "created_at" TIMESTAMP NOT NULL DEFAULT now(),
          "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
          CONSTRAINT "PK_essays_id" PRIMARY KEY ("id")
        )
      `);
      await queryRunner.query(`CREATE INDEX "IDX_essays_created_at" ON "essays" ("created_at")`);
      await queryRunner.query(`CREATE INDEX "IDX_essays_status" ON "essays" ("status")`);
    }

    await this.moveLegacyEssayJobs(queryRunner, isSqlite);
  }

  /**
   * Перенос легаси-сочинений из журнала задач в `essays`.
   *
   * До этой таблицы `POST /api/progress/essay` сохранял текст только в
   * `distill_jobs.text`, а `source_id` выдавал сам журнал. Без переноса такие
   * тексты было бы не открыть на новом экране, а новые сочинения могли бы
   * получить те же id — и ошибки старого сочинения оказались бы в чужой карточке
   * (уникальный ключ `error_events` схлопнул бы разные ошибки).
   *
   * Id сохраняем как есть (это `source_id` уже записанных ошибок): в SQLite
   * `AUTOINCREMENT` учитывает явные вставки сам, в postgres последовательность
   * двигаем `setval` — иначе первое же новое сочинение упрётся в `duplicate key`.
   */
  private async moveLegacyEssayJobs(queryRunner: QueryRunner, isSqlite: boolean): Promise<void> {
    await queryRunner.query(`
      INSERT INTO "essays" (
        "id", "topic", "topic_source", "text", "word_count", "status",
        "distill_job_id", "created_at", "updated_at"
      )
      SELECT
        j."source_id",
        'Сочинение без темы',
        'manual',
        j."text",
        j."word_count",
        CASE j."status" WHEN 'done' THEN 'reviewed' WHEN 'failed' THEN 'failed' ELSE 'submitted' END,
        j."id",
        j."created_at",
        COALESCE(j."updated_at", j."created_at")
      FROM "distill_jobs" j
      WHERE j."source" = 'essay'
        AND NOT EXISTS (SELECT 1 FROM "essays" e WHERE e."id" = j."source_id")
    `);

    if (isSqlite) return;

    await queryRunner.query(
      `SELECT setval(
         pg_get_serial_sequence('essays', 'id'),
         GREATEST((SELECT COALESCE(MAX("id"), 1) FROM "essays"), 1)
       )`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_essays_status"`);
    await queryRunner.query(`DROP INDEX "IDX_essays_created_at"`);
    await queryRunner.dropTable('essays');
  }
}
