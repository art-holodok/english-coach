import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Профили вида — кастомизация темы на сервере (D30, `03_theme_profiles_server`).
 *
 * Что появляется: таблица `theme_profiles` — сохранённые наборы настроек вида.
 * Зачем именно таблица, а не cookie:
 *   - режим «кастомизация переезжает между устройствами, но выбирается на
 *     каждом отдельно» (решение владельца 2026-12-05): профили живут на
 *     сервере, устройство помнит только id активного (cookie `theme_profile`);
 *   - ограничение «не больше 3 профилей» проверяется счётом в этой таблице;
 *   - профили принадлежат пользователю (`user_id` + `ON DELETE CASCADE`):
 *     удалили пользователя — ушли и его профили.
 *
 * Колонки:
 *   - `user_id` — владелец, индекс под список (`GET /api/theme-profiles`);
 *   - `name` — название, 1–40 символов после `trim`;
 *   - `settings_json` — `ThemeTune` текстом (как `settings.value_json` и
 *     `sessions.summary_json`): состав свободный, корректность обеспечивает
 *     `ThemeProfilesService` при чтении (битое → чистые темы, не `500`);
 *   - `created_at`/`updated_at` — когда создан и когда правился в последний раз.
 *
 * Фото фона (`settings.photo`) — это `{ fileId, url }` на файл в S3: сам файл
 * здесь не хранится и при удалении профиля не удаляется (на него может
 * ссылаться другой профиль).
 *
 * Диалект-агностик (по образцу AddBooks / AddChatSessionsProfile):
 *   - postgres: SERIAL / character varying / TIMESTAMP / now()
 *   - sqlite:   AUTOINCREMENT / varchar / datetime / datetime('now')
 */
export class AddThemeProfiles1796800000000 implements MigrationInterface {
  name = 'AddThemeProfiles1796800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const isSqlite = queryRunner.connection.options.type === 'sqlite';

    if (isSqlite) {
      await queryRunner.query(`
        CREATE TABLE "theme_profiles" (
          "id" integer PRIMARY KEY AUTOINCREMENT NOT NULL,
          "user_id" integer NOT NULL,
          "name" varchar(40) NOT NULL,
          "settings_json" text NOT NULL DEFAULT ('{}'),
          "created_at" datetime NOT NULL DEFAULT (datetime('now')),
          "updated_at" datetime NOT NULL DEFAULT (datetime('now')),
          CONSTRAINT "FK_theme_profiles_user_id" FOREIGN KEY ("user_id")
            REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
        )
      `);
      await queryRunner.query(
        `CREATE INDEX "IDX_theme_profiles_user_id" ON "theme_profiles" ("user_id")`,
      );
      return;
    }

    await queryRunner.query(`
      CREATE TABLE "theme_profiles" (
        "id" SERIAL NOT NULL,
        "user_id" integer NOT NULL,
        "name" character varying(40) NOT NULL,
        "settings_json" text NOT NULL DEFAULT '{}',
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_theme_profiles_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_theme_profiles_user_id" FOREIGN KEY ("user_id")
          REFERENCES "user" ("id") ON DELETE CASCADE ON UPDATE NO ACTION
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_theme_profiles_user_id" ON "theme_profiles" ("user_id")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "IDX_theme_profiles_user_id"`);
    await queryRunner.dropTable('theme_profiles');
  }
}
