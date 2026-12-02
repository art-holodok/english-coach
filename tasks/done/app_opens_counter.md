# Счётчик открытий приложения (`app_opens`) — этап 1

Последняя техническая часть пункта «UI-оболочка» этапа 1: метрика D25 («ежедневные
открытия; через месяц после этапа 3 смотрим, открываю ли каждый день»). Виджет
«открытия за неделю» появится вместе с оболочкой (`shell_rail_and_command_palette.md`),
здесь — данные: таблица, запись открытия, статистика.

## Контекст (анализ кода)

- Таблица уже описана в архитектуре: `app_opens` (`id`, `occurred_at`) —
  `docs/tutor/20-architecture.md` §данные. Кода счётчика нет нигде (`grep app_opens` → только доки).
- Backend: NestJS + TypeORM, SQLite. Сущности регистрируются в одном месте —
  `apps/backend/src/database/entities.ts` (`ENTITIES`), модули — в `apps/backend/src/app.module.ts`.
- Миграции: `apps/backend/src/migrations/`, последняя `1787755508525-AddFileEntity.ts`.
  В проде `DB_SYNCHRONIZE=false` → **без миграции таблица не появится**. Образец — `files`:
  `entities/file.entity.ts`, `files/files.module.ts`, `files/files.controller.ts`.
- Авторизация: глобального guard'а нет, `@UseGuards(JwtAuthGuard)` ставится точечно,
  публичные роуты — `@Public()` (`users/count` — образец публичного эндпоинта).
- Frontend: `app/plugins/*.client.ts` (образец — `pwa.client.ts`), API-хелпер —
  `app/composables/useApi.ts` (`request()`), SSR-фетч — `useAsyncData`.
- Проверки проекта: `npm run typecheck` (`vue-tsc` + `tsc`), `npm run build:backend`.

## Acceptance criteria

1. **Сущность и миграция.** `apps/backend/src/app-opens/entities/app-open.entity.ts` —
   `@Entity('app_opens')`, поля: `id` (PK), `occurredAt` (`CreateDateColumn`, `occurred_at`),
   `source` (`varchar(16)`, default `web`). Сущность добавлена в `ENTITIES`.
   Миграция `apps/backend/src/migrations/<timestamp>-AddAppOpens.ts` создаёт таблицу и индекс
   по `occurred_at`; `up`/`down` парные. Имя файла — позже `1787755508525`.
2. **Запись открытия.** `POST /api/app-opens` (`@Public()`, без тела) → `201` и `{ ok: true }`.
   Пишет строку с текущим временем. Пустой/битый запрос не должен валить сервис.
3. **Статистика.** `GET /api/app-opens/stats` (`@Public()`) → `{ total, week, today, days: [{ date, count }] }`,
   где `week` — сумма за последние 7 календарных дней **включая сегодня**, `today` — за сегодня,
   `days` — ровно 7 элементов от 6 дней назад до сегодня (дни без открытий — `count: 0`),
   `date` — `YYYY-MM-DD` в локальной зоне сервера. Время считает SQL/TypeORM, не JS-цикл по строкам.
4. **Frontend-запись.** `app/plugins/app-opens.client.ts`: один `POST /api/app-opens` за сессию браузера
   (`sessionStorage`, ключ вида `app-opens:session`), только на клиенте (SSR не пишет),
   ошибки сети/`4xx` глотаются (`try/catch`), приложение не падает и не показывает их пользователю.
   Двойной вызов при гидрации не создаёт лишнюю строку (плагин идемпотентен в рамках сессии).
5. **Контракт наружу.** Ничего не ломается: `GET /api/users/count`, `/api/health`, `/api/version`,
   `/api/branding` отвечают как раньше; SSR-страницы `/`, `/login`, `/preview`, `/design` — `200`.
6. **Тест.** API-спека `e2e/tests/app-opens.spec.ts` (axios, `proxy: false`, стиль `basic.spec.ts`):
   `POST` → `201`; после него `GET stats` содержит `total >= 1`, `today >= 1`, `days.length === 7`.
   Spec не зависит от порядка других тестов и не требует браузера.
7. **Документация.** `docs/areas/backend-api-structure.md` — новый модуль и два эндпоинта (публичные);
   `docs/areas/frontend-structure.md` — плагин записи открытия. Ссылок на «счётчик в планировщике»
   (виджет) здесь не обещаем — это `shell_rail_and_command_palette.md`.

## Подсказки по реализации

- Модуль `app-opens`: `app-opens.module.ts` (imports `TypeOrmModule.forFeature([AppOpenEntity])`),
  `app-opens.service.ts` (insert + агрегаты), `app-opens.controller.ts`, `entities/app-open.entity.ts`.
- SQLite + TypeORM: `COUNT(*)` с `GROUP BY date(occurred_at)`, либо 2 запроса (today / week) —
  не тянуть все строки в память. Для `days` удобно `strftime('%Y-%m-%d', occurred_at)`.
- `@CreateDateColumn({ type: 'datetime' })` в SQLite хранит UTC-строку; для «сегодня» и группировки
  использовать одно и то же представление времени (не смешивать `new Date()` и `datetime('now')`).
  Проще: писать `occurredAt: () => "datetime('now')"` и считать тоже через SQLite.
- Плагин: `export default defineNuxtPlugin(() => { if (import.meta.server) return; ... })`,
  `sessionStorage` оборачивать в `try/catch` (в приватном режиме бывает недоступен).
- e2e-спека — по образцу `e2e/tests/basic.spec.ts` (axios + `E2E_API_URL`), без `page`.

## Проверка

- `npm run typecheck` — без ошибок.
- `npm run build:backend` — собирается.
- `npm run test:e2e -- app-opens` — спека зелёная (запускает владелец/`test-runner`, не агент-реализатор).
- После старта backend: `curl -s --noproxy '*' -X POST http://localhost:3001/api/app-opens` → `{"ok":true}`;
  `curl -s --noproxy '*' http://localhost:3001/api/app-opens/stats` → 7 дней в `days`.

---

## Реализация (2026-12-02)

- **Что сделано**: backend-модуль `app-opens` — сущность `@Entity('app_opens')` (`id`, `occurred_at` с индексом, `source`), миграция `1796192077384-AddAppOpens.ts` (парные `up`/`down`, ветки sqlite/postgres по образцу `AddFileEntity`), публичные `POST /api/app-opens` → `{ok:true}` и `GET /api/app-opens/stats` → `{total, week, today, days[7]}`; агрегаты целиком в SQL (один `SUM(CASE …)` + рекурсивный CTE для 7 дней), время записи и агрегатов — одно представление (`datetime('now')` / `date(…, 'localtime')`), JS-цикла по строкам нет. Ошибка записи логируется warn и не пробрасывается. Frontend — `app/plugins/app-opens.client.ts`: client-only, один POST за сессию (`sessionStorage`-флаг ставится до запроса), всё в `try/catch`. Тест — `e2e/tests/app-opens.spec.ts` (axios, `proxy: false`, без браузера).
- **Файлы**: `apps/backend/src/app-opens/{app-opens.module,app-opens.service,app-opens.controller,entities/app-open.entity}.ts`, `apps/backend/src/migrations/1796192077384-AddAppOpens.ts`, `apps/backend/src/database/entities.ts`, `apps/backend/src/app.module.ts`, `apps/frontend/app/plugins/app-opens.client.ts`, `e2e/tests/app-opens.spec.ts`, `docs/areas/backend-api-structure.md`, `docs/areas/frontend-structure.md`.
- **Проверка**: `npm run typecheck` — 0 ошибок (`tsc` backend чистый; `nuxt typecheck` завершается `EXIT=0`, но печатает известное предупреждение `Load plugin failed: vue-router/volar/sfc-route-blocks` — оно было и до задачи). Живьём на dev-стеке: `POST` → `201 {"ok":true}`, `POST` повторно → `201`, `GET stats` → `total/week/today` сходятся, `days` — ровно 7 дат `2026-11-26…2026-12-02`, через прокси фронта (`:3000/api/app-opens/stats`) тот же ответ. Браузер: загрузка страницы → `total` +1; вторая загрузка в той же сессии → без приращения, флаг `app-opens:session=1`; SSR-загрузки строк не создают. Миграция прогнана `migration:run` / `migration:revert` на временной БД исполнителем.
- **Остаточные риски**: (1) SQL статистики SQLite-специфичен (проект — D7 SQLite; при переезде на postgres нужна ветка, в миграции она уже есть, отмечено комментарием в сервисе); (2) «сегодня» и дни — в локальной зоне сервера (`localtime`), при смене TZ контейнера границы суток сдвинутся; (3) e2e-спека не запускалась — прогон за владельцем/`test-runner` (`npm run test:e2e -- app-opens`); (4) виджет «открытия за неделю» не сделан — он в `shell_rail_and_command_palette.md`.
