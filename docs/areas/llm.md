# Шлюз к LLM (`apps/backend/src/llm/`)

Единая серверная точка выхода в модель: чат с репетитором, перевод абзаца в
читалке, продуктивное повторение, извлечение лексики из занятия. Провайдер — OpenRouter
(OpenAI-совместимый протокол), трафик — только через прокси VPN-gateway (D27).
**UI у шлюза нет** — наружу виден только `GET /api/llm/health`. Первый
потребитель — занятия с репетитором (`ChatModule`): собирает промпт и отдаёт
браузеру поток SSE, сам шлюз ничего не знает про экраны (`docs/areas/chat.md`).

## Ключевые файлы

| Файл | Роль |
|---|---|
| `llm.client.ts` | Транспорт без Nest-зависимостей: `undici.request` + `ProxyAgent`, ретраи, таймауты, SSE-парсер, `json()` с Zod, `maskSecret` |
| `llm.service.ts` | `chat` / `json` / стрим / `health`; явная модель из аргумента (её передают чат и дистилляция из `settings.llm`), запасной перебор `LLM_MODELS`, журнал в `llm_calls`, дневной лимит, кэш health 60 с |
| `llm.config.ts` | `LlmConfig` из `process.env` (`useFactory`, как `files/s3.config.ts`), `isFreeModel()`, строка лога при старте |
| `llm-catalog.ts` | Зашитый каталог 5 бесплатных моделей (`{ id, label, note, supportsJson }`), `DEFAULT_BRAIN_MODEL`, `DEFAULT_CHAT_MODEL`, `catalogModel()`/`isCatalogModel()`/`fallbackModel()` — источник вариантов для `/settings` |
| `llm.types.ts` | Типы сообщений, событий стрима, кодов ошибок |
| `llm.controller.ts` | `GET /api/llm/health` под `JwtAuthGuard` |
| `llm.module.ts` | Провайдер конфига + сервис/контроллер, регистрация в `app.module.ts` |
| `dto/llm-health.dto.ts` | Форма ответа health |
| `entities/llm-call.entity.ts` | `llm_calls` — журнал вызовов (схема — `database-entities-learning.md`) |
| `apps/backend/src/cli/llm-ping.ts` | CLI-проверка связи с сервера, без Nest и БД |

Переменные (`OPENROUTER_API_KEY`, `LLM_PROXY_URL`, `LLM_MODELS`,
`LLM_DAILY_TOKEN_LIMIT`, `LLM_BASE_URL`, `LLM_DEBUG`) — `env-vars.md`. Здесь
только смысл, не дефолты.

## Клиент (`LlmClient`)

- **Прокси.** Все запросы идут через `ProxyAgent(LLM_PROXY_URL)` — `fetch`/undici
  игнорирует `HTTP(S)_PROXY`, поэтому агент ставится явно. Пустой
  `LLM_PROXY_URL` не роняет сервис: пишется предупреждение, запрос делается (на
  проде провайдер ответит `403` — ожидаемое поведение, D27).
- **Ретраи.** `429`, `5xx` и сетевые ошибки — до 3 повторов, паузы 0.5 → 1 → 2 с;
  `Retry-After` уважается (но не больше 30 с). Отмена вызывающим кодом
  (`AbortSignal`) и `4xx` (кроме 429) не ретраятся.
- **Таймауты.** Соединение 15 с, первый токен 30 с, ответ целиком 120 с.
- **Стрим.** `undici` не отдаёт `AsyncIterable` — тело читается потоком, SSE
  парсится по строкам (`data: {...}` / `data: [DONE]`) со склейкой кусков на
  границе строки. Наружу шлюз стрим не отдаёт: это задача чата.
- **`json()`.** Просит JSON, парсит и валидирует **Zod-схемой вызывающего кода**;
  невалидный ответ — `llm_invalid_json`.
- **Секрет.** Ключ не попадает ни в логи, ни в сообщения ошибок: `maskSecret()`
  вырезает значение ключа и всё, что похоже на `sk-or-…`.

## Сервис (`LlmService`)

- `chat({ messages, model?, temperature?, maxTokens?, stream? })` — выбор модели:
  явная из аргумента (только `:free`) либо перебор `LLM_MODELS` по порядку
  приоритета. Отказ всех моделей — `llm_unavailable` с сообщением без стектрейса.
- Пустой `OPENROUTER_API_KEY` — сразу `llm_unavailable`, без соединения и ретраев:
  модель теперь почти всегда приходит из настроек, а запрос без ключа всё равно
  получит `401` (на стенде без VPN это лишние секунды в каждом занятии).
- Модель без суффикса `:free` — `llm_paid_model_forbidden` (платные модели
  сейчас не разрешены). HTTP `404` провайдера — `llm_model_unavailable` (модель
  сняли с производства), `4xx` не ретраятся.
- **Дневной лимит.** Перед вызовом считается сумма `tokensIn + tokensOut` за
  календарный день сервера (`llm_calls`, SQLite `date(..., 'localtime')`);
  превышение — `llm_budget_exceeded` **без** обращения к провайдеру. `0` в
  `LLM_DAILY_TOKEN_LIMIT` = без лимита.
- **Журнал.** Строка в `llm_calls` пишется на каждый вызов, включая неуспешный
  (429/5xx и невалидный JSON тоже расходуют квоту); в стриме — ровно одна
  строка, на `done` или `error`. `purpose` — `chat` | `distill` | `extract`
  (извлечение лексики из занятия — `POST /api/sessions/:id/lexeme-candidates`).
  Ошибка записи в БД вызов не ломает.
- **Логи.** Одна строка на вызов: `model`, `purpose`, `tokens`, `ms`, `status`.
  Тело промптов на `info` не пишется (там профиль и текст книг); `LLM_DEBUG=true`
  добавляет усечённое тело в `debug`.
- При старте — одна строка: `LLM: proxy=<есть/нет>, models=<список>, budget=<лимит>/день`.

## Эндпоинт

| Method | Endpoint | Auth | Ответ |
|--------|----------|------|-------|
| GET | `/api/llm/health` | JWT | `{ ok, proxyConfigured, models: [{ id, ok, ms, error? }], budget: { used, limit } }`, при отказе — ещё `error` (например `OPENROUTER_API_KEY не задан`) |

- Проверка — реальный короткий запрос (`max_tokens: 1`, `temperature: 0`, «ping»)
  к моделям из `LLM_MODELS` по порядку; останавливается на первом успехе
  (429 у бесплатной модели — это лимит провайдера, а не «шлюз лежит»).
- Кэш ответа в сервисе — 60 с: частый healthcheck не жжёт дневной лимит.
- `budget` — расход за календарный день сервера и `LLM_DAILY_TOKEN_LIMIT`.
- Имя переменной в тексте ошибки (`OPENROUTER_API_KEY не задан`) секретом не
  является и наружу отдаваться может — значения ключа там нет никогда.

Коды ошибок шлюза (в ответах сервиса, **не** HTTP-статусы): `llm_paid_model_forbidden`,
`llm_model_unavailable`, `llm_unavailable`, `llm_budget_exceeded`,
`llm_invalid_json`, `llm_aborted`.

Маппинг кодов в HTTP — забота **вызывающего модуля**, не шлюза: чат отдаёт их
событием `error` в SSE (`docs/areas/chat.md`), извлечение лексики — JSON-ответом
`{ code, message, details }`: `llm_unavailable` / `llm_model_unavailable` → `503`,
`llm_budget_exceeded` → `429`, `llm_invalid_json` → `502` (`message` — готовый
русский текст для диалога, `details` — до 200 символов технической причины).

## Каталог моделей и выбор владельца

Модель по умолчанию — **продуктовый выбор владельца**, а не настройка стенда
(`llm-catalog.ts`, задача `settings_page_llm_model`):

- **Каталог в коде.** `LLM_CATALOG` — пять самых сильных бесплатных моделей с
  подписью, короткой заметкой и флагом `supportsJson`. Правится здесь, при
  обновлении списка у провайдера. `LLM_MODELS` из env остаётся **запасным**
  путём: он работает, когда модель не передана явно (health, будущие вызовы без
  настроек).
- **Выбор → `settings.llm`.** Владелец выбирает две независимые модели на
  `/settings`: `brain` («мозг программы»: разбор ошибок и извлечение лексики) и
  `chat` (общение и задания). Читает их `SettingsService.getLlm()`,
  `GET /api/settings` отдаёт ещё `llm.catalog` (только чтение). Валидация
  **до записи**: платная модель → `llm_paid_model_forbidden`, id вне каталога →
  `llm_model_unknown`, `supportsJson: false` в роли `brain` → `llm_model_no_json`
  (дистилляция просит `response_format`). Чужое/битое значение в БД читается
  дефолтом каталога — ручная правка БД занятие не ломает.
- **Потребители.** `ChatService` вызывает `settings.llm.chat` (`purpose: 'chat'`),
  `DistillService` и `ChatLexemeExtractionService` (лексика из занятия) —
  `settings.llm.brain` (`purpose: 'distill'` / `'extract'`).
- **Повтор при 404.** Если выбранную модель сняли с производства, все потребители
  пишут `logger.warn` и делают **один** повтор на дефолтной модели каталога
  (`fallbackModel(role, failed)`; для `brain` — обязательно с JSON). Это не
  ошибка разбора: занятие/дистилляция/извлечение не должны упираться в снятый free-вариант.

## Проверка связи

```bash
npm run llm:ping --workspace=apps/backend   # печатает ok/err, модель, ms; ключ не печатает
```

CLI использует тот же `LlmClient` и конфиг, Nest и SQLite ему не нужны — это
самый быстрый способ проверить прокси/ключ/модель на стенде разработки или
с машины с теми же env. **В prod-образе его нет:** в контейнер едут только
`dist/` и prod-зависимости (`docker/Dockerfile.backend`), ни `src/`, ни `ts-node`
там нет — на сервере проверка только через `GET /api/llm/health` под JWT. Эксплуатация и типовые проблемы (`403`, `llm_unavailable`) —
`docs/tutor/70-runbook.md`.

## Тесты

`e2e/tests/llm-health.spec.ts` — 5 API-кейсов, живого провайдера не требуют:
`401` без JWT и с мусорным токеном, форма ответа и суффикс `:free`, одинаковое
тело при повторном вызове (кэш 60 с), отсутствие значения ключа в ответе.
Каталог моделей и его валидация — `e2e/tests/settings.spec.ts` (5 бесплатных
моделей в `llm.catalog`, `403/400` на чужой/платной/без-JSON модели). Детали
запуска — `docs/testing.md`.

## Чего здесь нет (осознанно)

UI настроек **провайдера** (ключ и прокси — только env; на `/settings`
выбирается лишь модель из каталога, `docs/areas/frontend-structure.md`), ключи в
БД (шифрование `APP_ENCRYPTION_KEY`), платные модели, кэш ответов модели. Стрим отдаёт вызывающий модуль (`ChatModule` — через
`res` Express, см. `docs/areas/chat.md`), а не сам шлюз.
