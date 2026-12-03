Шлюз к LLM: единый серверный клиент к OpenRouter через прокси VPN-gateway (D27), только бесплатные модели, без UI. Фундамент для чата с репетитором, перевода абзаца в читалке, продуктивного повторения и извлечения чанков.

---

## Контекст (анализ кода)

Проверено на стенде `tutor` 2026-12-02:

| Проверка | Результат |
|---|---|
| `OPENROUTER_API_KEY` в `/srv/tutor/docker/env` (строка 8) | есть; бэкенд её видит после рестарта |
| `LLM_PROXY_URL=http://192.168.9.50:10809` | проброшен в контейнер backend |
| запрос из контейнера **напрямую** | `403` (геоблок, D27) |
| запрос из контейнера **через прокси** (сеть `english-tutor_agent-net`) | `200` — список моделей, 908 КБ |
| `GET https://openrouter.ai/api/v1/key` через прокси | `200` — ключ валидный |
| бесплатные модели | есть (`<...>:free`, напр. `google/gemma-4-31b-it:free`, `nvidia/nemotron-3-*:free`) |

- В контейнере backend **нет `curl`** (только busybox `wget`, и он ломается на CONNECT-прокси: 400/503) — проверки связи делать на `undici` из Node, не шеллом.
- `undici` в зависимостях нет; Node 20+ даёт глобальный `fetch`, но он **игнорирует** `HTTP(S)_PROXY` — значит нужен явный `ProxyAgent` из пакета `undici`.
- Шаблон env уже содержит `OPENROUTER_API_KEY`, `LLM_PROXY_URL`, `APP_ENCRYPTION_KEY` (`docker/env.tutor.example`). `APP_ENCRYPTION_KEY` сейчас не нужен: ключ живёт в env, экрана настроек провайдера нет.
- Образцы модулей: `apps/backend/src/app-opens/` (сущность/DTO/сервис/контроллер), `apps/backend/src/files/` (провайдер-фабрика из `process.env`, без `@nestjs/config` — его в проекте нет).
- Реестр сущностей — `apps/backend/src/database/entities.ts`; миграции — `apps/backend/src/migrations/` (dev: `DB_SYNCHRONIZE=true`, prod: `migrationsRun`).
- Правила проекта (`30-ai-and-agents.md`): ключ только на сервере, наружу маска; модель — настройка, не константа; free-модели могут логировать промпты → личные данные им не отправляем; любой структурированный ответ валидируется Zod-схемой.

## Acceptance criteria

**Клиент (`apps/backend/src/llm/`)**
- `LlmService.chat({ messages, model?, temperature?, maxTokens?, stream })` — OpenAI-совместимый вызов `POST https://openrouter.ai/api/v1/chat/completions`; при `stream: true` возвращает `AsyncIterable<Chunk>` (дельты текста), иначе — полный ответ.
- Запросы идут **только** через `ProxyAgent(LLM_PROXY_URL)`; если `LLM_PROXY_URL` пуст — сервис логирует предупреждение, но запрос делает (на проде это заведомо 403 — это ожидаемое поведение, не падение).
- Список моделей — env `LLM_MODELS` (через запятую, порядок = приоритет); по умолчанию в примере env — 2–3 бесплатные модели. Модель можно передать в вызове, но **если её id не заканчивается на `:free`, сервис отказывает** (`{ code: 'llm_paid_model_forbidden' }`): сейчас разрешены только бесплатные модели.
- Ретраи: `429` и `5xx` — до 3 попыток с экспоненциальной паузой (0.5s → 1s → 2s) и уважением `Retry-After`; таймаут на соединение 15 с, на первый токен 30 с, на ответ целиком 120 с; отмена по `AbortSignal` при закрытии соединения клиентом.
- При отказе всех моделей сервис возвращает `{ code: 'llm_unavailable', message }` — без стектрейса наружу.
- `LlmService.json({ schema, messages, model? })` — просит JSON, парсит и **валидирует Zod-схемой**; невалидный ответ = ошибка `llm_invalid_json` (без записи в БД). Схема передаётся вызывающим кодом.
- Ключ не попадает ни в логи, ни в ответы API: в логах только `model`, `purpose`, `tokens`, `ms`, `status`; секрет маскируется, если вдруг оказался в строке ошибки.

**Учёт расхода и лимит**
- Сущность `LlmCallEntity` (`llm_calls`): `id`, `model`, `purpose` (например `chat`, `translate`, `grade`, `extract`), `tokensIn`, `tokensOut`, `durationMs`, `status` (`ok`/`error`), `errorCode`, `createdAt`. Пишется на каждый вызов, включая неуспешные.
- Дневной лимит токенов: env `LLM_DAILY_TOKEN_LIMIT` (по умолчанию 200000) — перед вызовом сервис считает сумму `tokensIn + tokensOut` за календарный день сервера (SQLite `date(..., 'localtime')`, как в `app-opens`); при превышении — `{ code: 'llm_budget_exceeded' }` без обращения к провайдеру.
- Миграция для `llm_calls` сгенерирована, `ENTITIES` дополнен.

**Проверка связи**
- `GET /api/llm/health` (под JWT): `{ ok, proxyConfigured, models: [{ id, ok, ms, error? }], budget: { used, limit } }`. Проверка — реальный короткий запрос (1 токен, «ping») к первой доступной модели из `LLM_MODELS` через прокси; результат кэшируется 60 с, чтобы healthcheck не жёг лимит.
- `npm run llm:ping --workspace=apps/backend` — маленький скрипт (ts-node) для запуска на стенде: печатает `ok/err`, модель и `ms`, **не печатает ключ**.
- В логах бэкенда при старте — одна строка: `LLM: proxy=<есть/нет>, models=<список>, budget=<лимит>/день` (без ключа).

## Подсказки по реализации

- Новый модуль `apps/backend/src/llm/` (`llm.module.ts`, `llm.service.ts`, `llm.controller.ts`, `entities/llm-call.entity.ts`, `dto/`), строка в `app.module.ts`, сущность в `ENTITIES`.
- Конфиг — по образцу `files/s3.config.ts`: провайдер `useFactory` читает `process.env` (в проекте нет `@nestjs/config`). `undici` добавить в `dependencies` бэкенда.
- Стриминг: `undici` не отдаёт `AsyncIterable` «из коробки» — читать `response.body` как поток (`for await` по `body`) и парсить SSE-строки `data: {...}` / `data: [DONE]`; аккуратно склеивать куски, если чанк разрезан по границе строки.
- Не логировать тело промптов на уровне `info` (там профиль и текст книг); при отладке — отдельный флаг `LLM_DEBUG=true`, который пишет усечённое тело в `debug`-уровень.
- Health-проверка должна быть дешёвой: `max_tokens: 1`, `temperature: 0`, таймаут 10 с на модель; при `429` от бесплатной модели помечать `ok: false` и переходить к следующей — иначе health будет «красным» просто из-за лимита.
- Free-модели депрекейтятся: не хардкодить выбор в коде, только `LLM_MODELS` из env; при `404 model not found` — писать в лог явное сообщение «модель X недоступна, обнови LLM_MODELS».
- Не делать: UI настроек провайдера, ключи в БД (AES-GCM), платные модели, стриминг наружу (это в задаче чата), агент/pi-worker, кэш ответов.

## Проверка

- `npx tsc --noEmit` (backend) — без ошибок.
- На стенде: `docker compose up -d backend` → в логах строка `LLM: proxy=есть, models=..., budget=...`; `npm run llm:ping --workspace=apps/backend` внутри контейнера/локально — `ok=true`, < 30 с; `GET /api/llm/health` под JWT — `ok: true`, те же модели.
- Отрицательные проверки: `LLM_PROXY_URL` пустой → health `ok:false` с понятной причиной (403), вызов возвращает `llm_unavailable`; запрос модели без `:free` → `llm_paid_model_forbidden`; исчерпанный лимит (временно `LLM_DAILY_TOKEN_LIMIT=1`) → `llm_budget_exceeded`.
- Утечка: `grep -r "sk-or" apps/` и `docker compose logs backend | grep -c sk-or` → `0`.

---

## Реализация (batch, 2026-12-03)

- **Что сделано**: шлюз к OpenRouter. `LlmClient` (undici + явный `ProxyAgent(LLM_PROXY_URL)`, ретраи 429/5xx 0.5→1→2 с с `Retry-After` ≤30 с, таймауты 15/30/120 с, отмена по `AbortSignal`, SSE-парсер стрима, `json()` с Zod-валидацией, `maskSecret`), `LlmService` (перебор `LLM_MODELS`, `llm_paid_model_forbidden` для моделей без `:free`, `llm_unavailable`, `llm_budget_exceeded`, `llm_invalid_json`, журнал каждого вызова в `llm_calls`, дневной лимит по `date(..., 'localtime')`, кэш health 60 с, строка лога при старте без ключа), `GET /api/llm/health` под JWT, CLI `npm run llm:ping`, env `LLM_PROXY_URL`/`LLM_MODELS`/`LLM_DAILY_TOKEN_LIMIT`.
- **Файлы**: `apps/backend/src/llm/**`, `apps/backend/src/cli/llm-ping.ts`, `apps/backend/src/migrations/1796321838373-AddLlmCalls.ts`, `apps/backend/src/database/entities.ts`, `apps/backend/src/app.module.ts`, `apps/backend/package.json`, `docker/env.tutor.example`, `apps/backend/.env`.
- **E2E**: `e2e/tests/llm-health.spec.ts` — 5 API-тестов зелёно (401 без JWT и с мусорным токеном, форма ответа + суффикс `:free`, кэш 60 с по идентичному телу, отсутствие утечки ключа).
- **Docs**: обновлены (`docs/areas/llm.md` — новый, `backend-api-structure.md`, `database-structure.md`, `env-vars.md`, `docs/testing.md`, `docs/context-index.md`, `agents.md`, `docs/tutor/{10-decisions,70-runbook,90-state}.md`).
- **Коммит**: `2c71736`.
- **Проверка**: `npx tsc --noEmit` + `npx nest build` — OK; миграция накатана на временной SQLite с нуля, повторный прогон — 0 pending; ретраи/перебор моделей/SSE на разрезанных чанках/`AbortSignal`/`json()`-ошибки/бюджет/кэш health проверены временными скриптами (удалены); DI-проверка через `NestFactory.createApplicationContext`; `grep -rn "sk-or" apps/` — только регулярка маскирования.
- **Остаточные риски**: живой вызов с реальным ключом локально не проверялся (нет ключа/прокси — на стенде `tutor` нужен деплой + env); `llm:ping` требует `ts-node` (в прод-образе devDependencies вычищены — запускать из чекаута на хосте); `llm_invalid_json` пишется в журнал (токены потрачены — лимит должен их видеть); health-пинги тоже пишутся в `llm_calls` (purpose `health`, единицы токенов в сутки).
