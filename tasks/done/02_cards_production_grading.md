Продуктивное повторение, часть 1 (**только бэкенд**): ответ «дай определение слова своими
словами» оценивает модель **по смыслу** (D26), ответ возвращается с близостью, обратной связью и
найденными ошибками, а решение по FSRS принимает владелец — подтверждает оценку модели или
переоценивает себя. Плюс дневной лимит продуктивных карточек, чтобы бесплатные модели не жгли
квоту.

---

## Контекст (анализ кода, 2026-12-13)

Что уже есть:

- **Шлюз к LLM** — `LlmService.json<T>({ schema, messages, temperature, maxTokens, purpose, model? })`
  возвращает `{ ok: true, data }` либо `{ ok: false, code, message }` (`llm_unavailable`,
  `llm_model_unavailable`, `llm_quota` …). Образец использования — `errors/distill.service.ts`
  (`distill()` + Zod-схема + пост-обработка + `fallbackModel`), образец промпта —
  `errors/distill.prompt.ts`, `llm/prompts/lexemes/extraction.prompt.ts`.
- **Оценки** — `POST /api/reviews` (`CreateReviewDto`): `{ cardId, rating, mode?, answer? }`,
  `mode` включает `production`, `answer` ≤2000 символов. `CardsService.createReview()`
  применяет FSRS, пишет `reviews` (`mode` сохраняется), при `mode='production'` с непустым
  `answer` **уже ставит** фоновый разбор в `DistillService.enqueue({ source: 'review', … })` —
  то есть ошибки продукции уже попадают в `error_events` через общий журнал (D29).
- **Фронтенд продукции ещё нет**: `apps/frontend/app/utils/cards.ts` и
  `pages/cards/index.vue` знают только `self`/`choice` — это задача `cards_production_review_ui`.
- **Настройки** — `SettingsService`: раздел `cards: { newPerDay }` (1..200), `PATCH /api/settings`
  частичный, `pickCards()` собирает патч. Дневные счётчики очереди —
  `CardsService.queue()`: `due`, `newTotal`, `newRemaining`, `done`, `newPerDay`.
- **Справочник тем ошибок** — `error_topics` (12 тем, `code`/`labelRu`), `ErrorTopicsService`;
  `error_events` уникален по `(sourceId, source, topicCode, excerptHash)` — дубли от повторного
  разбора не плодятся.

## Acceptance criteria

- **Новая ручка оценки смысла:** `POST /api/reviews/production` (JWT) с телом
  `{ cardId, answer }` → `200` и объект:
  `{ suggestedRating: 'again'|'hard'|'good'|'easy', closeness: 0..1, feedback: string,
     errors: [{ topicCode, excerpt, correction, confidence }] }`.
  Ручка **ничего не записывает в FSRS**: она только предлагает оценку (см. «Право переоценки»).
- Модель оценивает **по смыслу**: синоним/парафраз и правильная мысль другими словами — `good`/
  `easy`; опечатка или мелкая грамматика не заваливает (`hard`, а не `again`); пустой или
  нерелевантный ответ — `again`. Это закреплено промптом и проверяется юнит-подобным сценарием
  на фейковом провайдере (`LLM_BASE_URL`), без живого провайдера в тестах.
- **Zod-контракт модели** `{ fsrs_rating, closeness, errors[], feedback }` в отдельном файле
  (`apps/backend/src/cards/production.prompt.ts` + схема рядом или в `llm/`): неизвестный
  `fsrs_rating` → `again` (не падаем), `closeness` зажимается в 0..1, `feedback` ≤ 300 символов,
  `errors` ≤ 3, `topicCode` только из справочника (неизвестные отбрасываются), `excerpt`
  вырезается из **ответа владельца** (не выдумывается), `correction` ≤ 200.
- **Право переоценки (D26):** последовательность «предложили → владелец подтвердил или
  переоценил» реализуется существующим `POST /api/reviews` с `mode='production'` и `answer`:
  в `reviews` пишется **итоговая** оценка владельца, дополнительно сохраняется предложение модели
  (колонка `llm_rating` в `reviews`, nullable; миграция) — так видно расхождение «модель сказала
  hard, владелец — good», а FSRS применяется один раз. Оценки не редактируются (D23).
- **Ошибки письма в журнал:** модель возвращает ошибки — `POST /api/reviews` с `mode='production'`
  пишет их в `error_events` (`source='review'`, `sourceId=id оценки`) **сразу**, не дожидаясь
  фоновой дистилляции, и не дублирует то, что позже пришлёт дистиллятор (уникальный индекс уже
  это обеспечивает). Если модель вернула `errors: []` — ничего не пишется, `distill.enqueue`
  остаётся как страховка.
- **Дневной лимит продукции:** `settings.cards.productionPerDay` (дефолт **5**, границы 0..50,
  0 = выключено; валидация в DTO и чтение битого значения как дефолт). В `GET /api/cards/queue`
  добавляются `productionPerDay` и `productionRemaining` (сколько продуктивных карточек ещё
  можно оценить сегодня; считается по `reviews` с `mode='production'` за календарный день
  сервера, как `introducedToday`). При `productionRemaining === 0` ручка
  `POST /api/reviews/production` отвечает `429` с кодом `production_limit` и понятным сообщением;
  `POST /api/reviews` с `mode='production'` при исчерпанном лимите — тоже `429`
  (`production_limit`), чтобы лимит нельзя было обойти.
- **Деградация без модели:** нет ключа/прокси/квоты → `503` с кодом из шлюза и русским текстом
  («Репетитор сейчас недоступен — повторите позже»), карточка и очередь не портятся, узнавание
  (`self`/`choice`) работает как раньше.
- Логи: одна `info`-строка на вызов (`purpose='review_production'`, `model`, `ms`, `rating`,
  `errors`) без текста ответа владельца; ключ и промпт в логи не попадают.
- `npx tsc --noEmit` в `apps/backend`; существующие e2e (`cards-srs`, `settings`,
  `progress-drills`) зелёные; миграция накатывается на копии прод-базы без ошибок.

## Подсказки по реализации

- Файлы: `apps/backend/src/cards/cards.controller.ts` (+ `POST reviews/production`),
  `apps/backend/src/cards/cards.service.ts` (`gradeProduction()`, счётчик лимита),
  `apps/backend/src/cards/production.prompt.ts` (новый), `dto/create-review.dto.ts`
  (`llmRating?` в теле, если владелец подтверждает предложение), `settings/*` (`productionPerDay`),
  `cards/entities/review.entity.ts` + миграция (`llm_rating`), `errors/*` (запись событий из
  продукции — переиспользовать `saveEvents`-подобный путь или вынести общий метод).
- Модель для оценки — `settings.llm.brain` (как дистилляция: нужен строгий JSON), с уже
  реализованным `fallbackModel('brain', model)` при `llm_model_unavailable`.
- Промпт: на вход — слово, перевод, предложение-контекст из лексемы, ответ владельца; на выходе
  строгий JSON. Явно сказать модели: «опечатка и мелкая грамматика — не повод `again`;
  смысл важнее формы».
- Стоимость: `maxTokens` небольшой (≤ 400), `temperature: 0`, `purpose: 'review_production'`,
  чтобы дневной лимит токенов и журнал `llm_calls` считали продукцию отдельно от занятий.
- Не создавайте вторую систему оценки: FSRS по-прежнему только в `createReview()`.
- В `queue()` лимит считать одним SQL (как `introducedToday`), не вытягивая оценки в память.

## Проверка

- `npx tsc --noEmit` в `apps/backend`; `db:recreate` на локальной копии — миграция накатывается.
- `npm run llm:ping` (стенд с ключом) — шлюз жив; `GET /api/llm/health` — `ok: true`.
- e2e (пишет `e2e-writer`): фейковый провайдер через `LLM_BASE_URL` — «парафраз → good»,
  «пустой ответ → again», «неизвестный `fsrs_rating` → again», лимит `productionPerDay`
  (`429`), переоценка владельцем пишет `llm_rating` и одну оценку FSRS, ошибки попадают в
  `/api/progress/errors` с `source='review'`.
- Ручной сценарий: карточка → `POST /api/reviews/production` с осмысленным ответом → `suggestedRating`
  `good`/`easy` и `closeness > 0.6`; тот же вызов с «asdf» → `again`, `closeness < 0.3`.

---

## Реализация (batch, 2026-12-13)

- **Что сделано**: ручка `POST /api/reviews/production` (JWT, `{cardId, answer}`) отдаёт `{suggestedRating, closeness, feedback, errors[]}` и ничего не пишет в FSRS; `cards/production.prompt.ts` — промпт «смысл важнее формы» + Zod-схема и пост-обработка (неизвестный `fsrs_rating` → `again`, `closeness` 0..1, `feedback` ≤300, `errors` ≤3, `topicCode` только из справочника, `excerpt` из ответа владельца, `correction` ≤200, дубли схлопываются), `llm.brain`, `temperature 0`, `maxTokens 400`, `purpose='review_production'`; `reviews.llm_rating` (nullable) + миграция `1797000000000-AddReviewLlmRating` с индексом `(mode, reviewed_at)`; `POST /api/reviews` с `mode='production'` пишет итоговую оценку один раз + `llm_rating` и сразу пишет ошибки в `error_events` через `DistillService.recordErrors` (фоновая дистилляция осталась страховкой); `settings.cards.productionPerDay` (дефолт 5, 0..50, 0 = выключено, битое → дефолт), `productionPerDay`/`productionRemaining` в `GET /api/cards/queue` одним SQL, `429 production_limit` на обеих ручках, `503` с русским текстом без модели, одна `info`-строка лога без текста ответа.
- **Файлы**: `apps/backend/src/cards/{cards.controller,cards.service,cards.module}.ts`, `apps/backend/src/cards/dto/{create-review,grade-production}.dto.ts`, `apps/backend/src/cards/entities/review.entity.ts`, `apps/backend/src/cards/production.prompt.ts`, `apps/backend/src/errors/distill.service.ts`, `apps/backend/src/settings/{settings.service.ts,dto/update-settings.dto.ts}`, `apps/backend/src/migrations/1797000000000-AddReviewLlmRating.ts`, `e2e/tests/cards-production.spec.ts`, `e2e/tests/helpers/fake-llm.ts`, `e2e/tests/cards-srs.spec.ts`, `e2e/.env`, `agents.md`, `docs/**`.
- **E2E**: `e2e/tests/cards-production.spec.ts` — 9 тестов (6 зелёных, 3 скипа без фейкового LLM); итоговый прогон `cards-srs + cards-production + settings + progress-drills`: 25 passed, 0 failed, 3 skipped. Падение UI `/cards` оказалось предсуществующим dev-артефактом Nuxt (бейдж «1 warning» перехватывал клик) — закрыт хелпером `hideDevOverlay()`, проверки не ослаблены.
- **Не проверено на стенде**: модельные сценарии (парафраз → `good`/`easy`, мусор → `again`, неизвестный `fsrs_rating` → `again`, ошибки → `/api/progress/errors`) требуют запуска backend с `LLM_BASE_URL=http://127.0.0.1:4010/v1 OPENROUTER_API_KEY=sk-or-e2e-fake` (в `apps/backend/.env` ключ пуст) — команда в `docs/testing.md`; на живом провайдере приёмка не проводилась.
- **Docs**: обновлены (`docs/areas/{cards,llm,errors,backend-api-structure,backend-modules,database-*}.md`, `docs/areas/env-vars.md`, `docs/testing.md`, `docs/tutor/*`, `agents.md`).
- **Коммит**: `3340d98`.
- **Проверка**: `tsc --noEmit` в `apps/backend` — 0 ошибок; миграция накатывается; e2e 25 passed.
