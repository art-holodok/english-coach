# Database Structure

## Описание

TypeORM + **SQLite** (и dev, и прод — D7). Два режима работы:
- **Dev**: `DB_SYNCHRONIZE=true` → `synchronize: true` (быстрая итерация, миграции не запускаются).
- **Prod**: `DB_SYNCHRONIZE=false` → `synchronize: false`, `migrationsRun: true` (pending-миграции накатываются при старте Nest).

`DB_TYPE=postgres` — опциональность, унаследованная от шаблона `vibecode-setup` (включая `ensure-database.ts`). В текущем проекте **не используется** (D7: SQLite везде); код ветки оставлен как задел.

Сущности: User (авторизация/управление) и File (мета файлов в файловом сервисе).

## Ключевые файлы

| Файл | Роль |
|------|------|
| `apps/backend/src/database/database.module.ts` | TypeORM config (режимы via `DB_SYNCHRONIZE`; диалект via `DB_TYPE`, дефолт sqlite) |
| `apps/backend/src/database/ensure-database.ts` | Унаследовано из шаблона: автосоздание БД при старте через maintenance-базу `postgres`. Для sqlite — no-op, в проекте не используется |
| `apps/backend/src/database/entities.ts` | Единый `ENTITIES` — общий для Nest-модуля, DataSource и reset-db |
| `apps/backend/src/data-source.ts` | Standalone DataSource для TypeORM CLI (synchronize:false, migrationsRun:false) |
| `apps/backend/src/migrations/` | Папка миграций (`1740613433000-InitSchema.ts`, `1787755508525-AddFileEntity.ts`) |
| `apps/backend/src/database/reset-db.ts` | Dev-утилита: db:reset (drop + synchronize) |
| `apps/backend/src/database/recreate-db.ts` | Prod-prep: db:recreate (drop + накат миграций с нуля) |
| `apps/backend/src/users/entities/user.entity.ts` | User entity |
| `apps/backend/src/files/entities/file.entity.ts` | File entity |

## Сущности

### User

Таблица `user` — авторизация и управление пользователями.

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| login | string | unique, not null |
| passwordHash | string | not null |
| role | varchar | default 'user', values: 'admin', 'user' |
| createdAt | datetime | — |
| updatedAt | datetime | — |

### File

Таблица `file` — метаданные файлов в S3. Создаётся при прямой загрузке (`inStorage=true`) и при запросе presigned-upload (`inStorage=false`, подтверждается через `update-meta`).

| Column | Type | Constraints |
|--------|------|-------------|
| id | int (PK, auto) | — |
| fileKey | varchar(512) | unique, not null |
| originalName | varchar | nullable |
| size | varchar | nullable (строка — байты) |
| contentType | varchar | nullable |
| inStorage | boolean | default false |
| userId | integer | nullable |
| createdAt | datetime | — |
| updatedAt | datetime | — |

## Режимы и миграции

| Режим | `DB_SYNCHRONIZE` | Поведение | Где |
|-------|-------------------|----------|-----|
| Dev | `true` (default) | `synchronize: true`, миграции не запускаются | локально, e2e |
| Prod | `false` | `synchronize: false`, `migrationsRun: true` — pending-миграции накатываются при старте Nest | `docker/env`, `compose.tutor.yml` |

npm-скрипты (зеркальные в корне и в `apps/backend`):

| Скрипт | Что делает |
|---|---|
| `migration:generate -- src/migrations/Name` | сгенерировать миграцию из diff сущностей |
| `migration:create` | пустая миграция |
| `migration:run` / `migration:revert` | накатить / откатить (TypeORM CLI через `data-source.ts`) |
| `db:reset` | dev: drop + `synchronize` |
| `db:recreate` | prod-prep: drop + накат миграций с нуля (отказывается работать на дефолтном dev-SQLite) |

Сборка: `nest build` компилирует `src/migrations/` → `dist/migrations/`; `database.module.ts` резолвит их через
`join(__dirname, '..', 'migrations', '*.{ts,js}')` — работает и в dev, и в prod-образе.

### Как добавить изменение схемы

1. Изменить сущность (`apps/backend/src/users/entities/` и т.п., регистрация — `database/entities.ts`).
2. `npm run migration:generate -- src/migrations/AddX`.
3. Проверить сгенерированный код (Table API, диалект-агностик).
4. Dev — применится сам через `synchronize`; prod — накатится при старте Nest.

Проверка дрейфа схемы: `npm run db:recreate` → `npm run migration:generate -- src/migrations/_check`
должен дать «No changes» (файл `_check` потом удалить).

### Baseline-миграции

- `1740613433000-InitSchema.ts` — вся схема каркаса (таблица `user`).
- `1787755508525-AddFileEntity.ts` — таблица `file` (мета файлов, S3-совместимое хранилище).

## Seeding

При `OnModuleInit` в `AppModule`: если в таблице `user` нет записей — создаётся первый админ (role='admin') из `ADMIN_LOGIN` / `ADMIN_PASSWORD` env vars.

## Утилиты БД

```bash
npm run db:reset      # Dev: drop all tables + recreate via synchronize
npm run db:recreate   # Prod-prep: drop + накат миграций с нуля (отказывает на дефолтном dev-SQLite)
npm run migration:run  # Накатить pending-миграции (через TypeORM CLI)
npm run migration:revert  # Откатить последнюю миграцию
```

## Common issues

1. **SQLite vs PostgreSQL types**: если включить `DB_TYPE=postgres`, типы дат сериализуются иначе
2. **DB not ready**: `synchronize` занимает мгновение — смотри `logs/backend.log`
3. **Миграции не найдены в prod**: убедитесь, что `nest build` компилирует `src/migrations/` → `dist/migrations/` (tsconfig `include: ["src/**/*"]`)