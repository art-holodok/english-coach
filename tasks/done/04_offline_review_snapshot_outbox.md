Офлайн-повторения (этап 5, D23): экран `/cards` продолжает работать без сети — узнавание
(`self`/`choice`) идёт по снимку due-карточек в браузере, оценки копятся в очереди (outbox) и
сами доливаются на сервер при появлении связи, без дублей. Продуктивное повторение (`production`)
остаётся онлайн-сценарием (D26) и офлайн честно недоступно.

---

## Контекст (анализ кода, 2026-12-13)

- **PWA сейчас без сервис-воркера:** есть только манифест (`server/routes/manifest.webmanifest.ts`
  + `link rel=manifest` в `nuxt.config.ts`) и `Cache-Control: no-cache` для `/sw.js` в
  `docker/caddy/Caddyfile` (правило заготовлено). Офлайн-оболочки нет — при отсутствии сети
  страница не открывается.
- **Сервер знает всё нужное для снимка:** `GET /api/cards/queue` (`CardsService.queue()`) отдаёт
  до 50 карточек с `front`/`back`/вариантами и счётчики дня; `preview()` в `srs.ts` считает сроки
  четырёх оценок — для офлайна это не нужно (оценка уходит append-only, срок пересчитает сервер).
- **Оценки append-only** (`reviews`, D20/D23): FSRS-состояние карточки меняется только сервером,
  поэтому слияние «офлайн-оценки + онлайн-оценки» не конфликтует. Идемпотентность сейчас
  обеспечивается окном двойного клика в `createReview()`; для пачек нужен явный `clientEventId`.
- **Клиент:** `pages/cards/index.vue` (`useAsyncData('cards-queue')`, оптимистичная запись,
  `failure` с откатом), `components/cards/*`, cookie-режим `useCardsMode`, `utils/cards.ts`.
  IndexedDB в проекте ещё не используется (есть только `localStorage`/cookie) — нужен маленький
  слой без библиотек (или `idb-keyval`, обосновать в задаче).

## Acceptance criteria

- **Снимок due-карточек:** `GET /api/cards/snapshot` (JWT) — компактный ответ
  `{ generatedAt, newPerDay, cards: [{ id, direction, front, back, choices? }] }` **только для
  узнавания** (никакой продукции, D26), ≤ `QUEUE_LIMIT` карточек, без `srsJson` и без служебных
  полей. Фронт кладёт снимок в IndexedDB при каждом успешном онлайн-запросе очереди
  (перезапись, не накопление).
- **Экран работает офлайн:** без сети `/cards` открывается (оболочка из кэша), читает снимок из
  IndexedDB, показывает карточки и оценки. В шапке экрана — понятная пометка «Офлайн: оценки
  сохранятся и отправятся, когда появится связь». Продуктивный режим в офлайне недоступен с
  объяснением, самооценка и выбор — работают.
- **Outbox:** каждая офлайн-оценка пишется в IndexedDB
  `{ clientEventId (uuid), cardId, rating, mode, answeredAt }`. `clientEventId` уникален и
  генерируется на клиенте; повторная отправка того же события не создаёт второй `reviews`.
- **Отправка пачкой:** `POST /api/reviews/batch` (JWT) принимает массив событий (≤50),
  применяет их по порядку в одной транзакции, возвращает
  `{ applied: [{ clientEventId, reviewId, card, counters }], skipped: [{ clientEventId, reason }] }`.
  Повтор уже применённого `clientEventId` → `skipped: 'duplicate'` (не ошибка). Отправка
  запускается при `online`-событии, при открытии экрана и после каждой новой офлайн-оценки, если
  сеть есть; пачка ретраится с backoff, при `5xx` события не теряются.
- **Идемпотентность на сервере:** новая колонка `reviews.client_event_id` (nullable, уникальный
  индекс) + миграция; `createReview()` тоже принимает `clientEventId` (обычный `POST /api/reviews`
  с ним становится идемпотентным — используется повторной отправкой одиночной оценки).
  Дубли не меняют FSRS.
- **Счётчики и слияние:** после отправки пачки экран обновляет очередь и счётчики дня с сервера
  (одним `GET /api/cards/queue`), локальные «отправленные» события помечаются и убираются из
  outbox; если сервер вернул `skipped: duplicate` — событие тоже убирается.
- **Оболочка:** сервис-воркер отдаёт `/cards` (и минимальный app-shell: сам HTML, стили, шрифты,
  иконки) из кэша при отсутствии сети; версия кэша инвалидируется по хешу сборки; `/sw.js` и
  `/manifest.webmanifest` отдаются с `no-cache` (правило в Caddy уже есть). Данные API не
  кэшируются сервис-воркером — только через IndexedDB (иначе появятся «протухшие» ответы).
- **Честные состояния:** нет снимка (первый заход офлайн) → сообщение «Сначала откройте повторение
  с интернетом — офлайн-снимка ещё нет»; снимок пуст → «На сегодня всё повторено»; отправка
  пачки упала → «N оценок ждут связи», без потери данных.
- e2e (`e2e/tests/cards-offline.spec.ts`): API-кейсы `snapshot` (401, форма, только узнавание),
  `batch` (идемпотентность: два одинаковых `clientEventId` → один `reviews`; порядок применения;
  неизвестная карточка → `skipped`), UI-кейс офлайна через `context.setOffline(true)` — карточки
  из снимка, оценка, возврат онлайна, outbox опустел, оценка видна на сервере.
- `docs/areas/cards.md` + `docs/testing.md` обновлены: снимок, outbox, ручка пачки, границы
  офлайн-зоны (продукция — онлайн), как прогнать офлайн-кейс.

## Подсказки по реализации

- Файлы: `apps/backend/src/cards/cards.controller.ts` (`snapshot`, `reviews/batch`),
  `cards.service.ts` (`snapshot()`, `applyBatch()`), `entities/review.entity.ts` + миграция,
  `dto/create-review.dto.ts` (`clientEventId`), фронт: `app/utils/offline-cards.ts` (IndexedDB:
  снимок + outbox), `pages/cards/index.vue` (чтение снимка, отправка), `plugins/` или
  `composables/useOnline.ts` (события `online`/`offline`, `navigator.onLine`), сервис-воркер —
  `apps/frontend/public/sw.js` или `server/routes/sw.js.ts` (выбрать и обосновать; сборка Nuxt 4
  под `docker/Dockerfile.frontend`).
- Снимок строить из уже существующей выборки очереди, а не новым SQL: `queue()` → отфильтровать
  лишние поля и отдать. Хранить `generatedAt` и `version` (хеш сборки) — по ним фронт может
  отбросить несовместимый снимок.
- Не пытайтесь синхронизировать состояние карточек «двумя способами»: сервер — единственный
  источник FSRS, клиент только добавляет факты оценок.
- Порядок применения пачки важен (оценки одной карточки подряд): применять последовательно,
  `dueAt` пересчитывать по каждой.
- Офлайн-оценки, отправленные повторно после перезапуска вкладки, должны опираться на outbox, а не
  на память: чтение outbox — при старте экрана.

## Проверка

- `npx tsc --noEmit` (backend) и `npx vue-tsc --noEmit` (frontend); миграция накатывается на копии
  прод-базы.
- `npm run test:e2e -- e2e/tests/cards-offline.spec.ts` и `e2e/tests/cards-srs.spec.ts` (регресс).
- Ручной сценарий: открыть `/cards` онлайн → DevTools → Offline → пройти 3 карточки → Online →
  оценки на сервере (`GET /api/cards/queue`: `done` вырос, дублей нет) → повторный вход офлайн
  показывает уже новый снимок.

---

## Реализация (batch, 2026-12-13)

- **Что сделано**: `GET /api/cards/snapshot` (JWT) отдаёт `{generatedAt, newPerDay, cards:[{id,direction,front,back,choices?}]}` только для узнавания, ≤`QUEUE_LIMIT`, строится из `queue()` без `srsJson`/служебных полей; `reviews.client_event_id` (nullable, уникальный индекс) + миграция `1797100000000-AddReviewClientEventId`; `createReview()` принимает `clientEventId` и идемпотентен (повтор → `duplicate:true`, тот же `review.id`, FSRS не меняется); `POST /api/reviews/batch` — ≤50 событий, последовательно в одной транзакции, `{applied:[{clientEventId,reviewId,card,counters}], skipped:[{clientEventId,reason}]}`, `duplicate`/`card_not_found` — не ошибки, 51 событие → `400 invalid_batch`. Фронт: `utils/offline-cards.ts` (IndexedDB без библиотек: снимок с `version`=buildId + outbox, мягкая деградация без IndexedDB), `useReviewOutbox` (пачки ≤50 по `answeredAt`, backoff 2→5→15→30→60 с, 5xx не теряет события, после успеха один `GET /api/cards/queue`), `useOnline` + `plugins/online.client.ts`, офлайн-ветки `/cards` (баннер «Офлайн: оценки сохранятся…», «N оценок ждут связи», «Сначала откройте повторение с интернетом…», «На сегодня всё повторено», «Оценки не отправились» + «Отправить снова», продукция офлайн недоступна с кнопками возврата); снимок пишется при каждом успешном онлайн-ответе очереди, включая холодную SSR-загрузку (баг найден приёмкой и исправлен); `public/sw.js` — app-shell и `/cards`, версия кэша из `?v=buildId`, `/api/**` не кэшируется, регистрация только в проде; `/sw.js` и манифест — `no-cache`.
- **Файлы**: `apps/backend/src/cards/{cards.controller,cards.service}.ts`, `apps/backend/src/cards/dto/{create-review,review-batch}.dto.ts`, `apps/backend/src/cards/entities/review.entity.ts`, `apps/backend/src/migrations/1797100000000-AddReviewClientEventId.ts`, `apps/frontend/app/pages/cards/index.vue`, `apps/frontend/app/utils/{offline-cards,cards}.ts`, `apps/frontend/app/composables/{useOnline,useReviewOutbox}.ts`, `apps/frontend/app/plugins/{online.client,pwa.client}.ts`, `apps/frontend/public/sw.js`, `apps/frontend/server/routes/manifest.webmanifest.ts`, `e2e/tests/cards-offline.spec.ts`, `agents.md`, `docs/**`.
- **Вид**: PASS (5 офлайн-состояний, 390/1440, light+dark: axe 0 critical/serious, скролл/перекрытия/обрезка 0, зоны ≥36×36; SSR-тема и снимок на холодной загрузке подтверждены). Приёмка нашла дефект «снимок не пишется на SSR-загрузке» — исправлен.
- **E2E**: `cards-offline.spec.ts` (5 тестов: 3 API + 2 UI; кейс SW-оболочки честно скипается в dev — `pwa.client.ts` не регистрирует воркер в dev); итоговый прогон `cards-offline + cards-srs + cards-production-ui + cards-production`: 18 passed, 0 failed, 4 skipped (1 SW-dev + 3 модельных без фейкового LLM).
- **Docs**: обновлены (новый `docs/areas/cards-offline.md`, `docs/areas/{cards,backend-api-structure,backend-modules,database-entities,database-structure,frontend-structure}.md`, `docs/testing.md`, `docs/tutor/*`, `agents.md`).
- **Коммит**: `4ad1b62`.
- **Проверка**: `tsc`/`vue-tsc` — 0 ошибок; миграция накатывается; ручные curl-проверки snapshot/batch (401, форма, идемпотентность, 400 на 51 событие, `card_not_found`); e2e 18 passed. Настройки стенда возвращены к дефолтам.
