Добавить раздел настроек в профиле пользователя: повторение, занятия, аккаунт, внешний вид —
и выбор моделей LLM из интерфейса. Две независимые настройки: **основная модель («мозг
программы»)**, на которой работает разбор ошибок и будущее извлечение лексики, и **модель для
общения и заданий** (занятия с репетитором). Пока — пять самых сильных бесплатных моделей
OpenRouter из зашитого каталога.

---

## Контекст (анализ кода)

**Бэкенд — настройки уже есть, не хватает раздела `llm`:**

- `apps/backend/src/settings/entities/setting.entity.ts` — таблица `settings` парами «ключ → JSON»
  (`UQ_settings_key`), значения валидируются при чтении, а не в БД.
- `apps/backend/src/settings/settings.service.ts` — `AppSettings { cards, chat, drills }`,
  `DEFAULT_SETTINGS`, `fromRows()` (битое/неизвестное → дефолт), `update()` пишет только
  присланные секции через `writeSection`, короткие пути `getCards/getChat/getDrills`.
- `apps/backend/src/settings/dto/update-settings.dto.ts` — вложенные `CardsSettingsDto`
  (`newPerDay` 1..200) и `ChatSettingsDto` (`coaching`), `ValidationPipe` с `whitelist`.
- `apps/backend/src/settings/settings.controller.ts` — `GET/PATCH /api/settings` под `JwtAuthGuard`.

**LLM-шлюз уже умеет явную модель — её просто никто не передаёт:**

- `apps/backend/src/llm/llm.config.ts` — модели только из env `LLM_MODELS`, фильтр `isFreeModel()`
  (`:free`), `DEFAULT_LLM_BASE_URL`, `DEFAULT_LLM_DAILY_TOKEN_LIMIT`.
- `apps/backend/src/llm/llm.client.ts:322` — `resolveModels(requested?: string)`: **явная модель
  поддерживается**, платная → `llm_paid_model_forbidden`; 404 → `Модель недоступна (404) — обнови
  LLM_MODELS`; `:613` — JSON-вызов идёт как `response_format: { type: 'json_object' }`.
- Точки вызова: `apps/backend/src/chat/chat.service.ts:330` (`purpose: 'chat'`),
  `apps/backend/src/errors/distill.service.ts:396` (`purpose: 'distill'`, JSON+Zod).
- На стенде `LLM_MODELS` **пуст**, а список в `docker/env.tutor.example` устарел (тех моделей у
  провайдера больше нет) — зашитый каталог станет основным источником, env — запасным.

**Фронтенд — страницы нет, но все образцы есть:**

- Вход: `apps/frontend/app/layouts/app.vue:94` — `accountLinks` (сейчас только «Прогресс»);
  `accountMenu` (`:122`) и `currentSection` (`:143`) автоматически тянут название и описание в
  шапку и палитру `Cmd+K`.
- Готовые образцы контролов: `components/cards/SettingsPanel.vue` (`USlideover`, поля с границами
  1..200, `PATCH /settings`, событие `saved`) и `components/chat/CoachingToggle.vue`
  (оптимистичный тумблер, откат при ошибке).
- Внешний вид — отдельная панель `components/ThemePanel.vue` в шапке: дублировать контролы не надо.
- Типы размазаны: `utils/cards.ts:85` (`AppSettings`) и `utils/progress.ts:189` (`TutorSettings`) —
  третий дубль не заводим.
- Паттерн страницы: `definePageMeta({ middleware: ['auth', 'shell'] })`, `useHead({ title: '<Раздел> · <бренд>' })`,
  `useBranding`, `useApi`, `useAsyncData`; разметка — `.surface-panel`/`.surface-row`, `sr-only h1`
  (DESIGN §4/§5, e2e `page-titles`).
- Аккаунт: `GET /api/auth/me`, `PATCH /api/auth/password` +
  `apps/backend/src/auth/dto/change-password.dto.ts` (минимум 4 символа) — API готов, UI нет.

**Каталог моделей (снято с живого `GET /api/v1/models` 2026-12-11, через прокси D27):**

| id | Подпись | Роль по умолчанию | JSON |
|---|---|---|---|
| `nvidia/nemotron-3.5-super-vl:free` | Nemotron 3.5 Super — 120B MoE / 12B active, 1M | «мозг программы» | ✅ |
| `google/gemma-4-31b-it:free` | Gemma 4 31B — dense 30.7B, thinking | «общение и задания» | ✅ |
| `meta/muse-ember-1.1:free` | Muse Ember 1.1 — 1M ctx, агентика | альтернатива | ✅ |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | Nemotron 3 Ultra — 550B MoE / 55B active | альтернатива для общения | ❌ |
| `google/gemma-4-26b-a4b-it:free` | Gemma 4 26B A4B — быстрый MoE | альтернатива | ✅ |

Ultra нельзя ставить «мозгом»: у неё нет `response_format`, а JSON-вызовы шлюза просят именно его.

## Acceptance criteria

- В меню профиля есть пункт «Настройки» (иконка `i-lucide-settings`) → `/settings`; название и
  описание раздела видны в шапке и в палитре `Cmd+K`, как у «Прогресса».
- `/settings` — одна страница с блоками: **Повторение** (новых карточек в день, 1..200),
  **Занятия** («Разбор» / «Свободный разговор»), **Модели** (два селекта), **Аккаунт** (логин, роль,
  смена пароля), **Внешний вид** (кнопка, открывающая существующую панель вида).
- Значения «Повторения» и «Занятий» — те же, что правятся на `/cards` и в чате: смена на любой из
  двух сторон видна после обновления. Дублей в БД нет (ключи `cards`, `chat`).
- Два независимых селекта моделей: «Основная модель» (дефолт `nvidia/nemotron-3.5-super-vl:free`) и
  «Модель для общения и заданий» (дефолт `google/gemma-4-31b-it:free`); в списке ровно 5 моделей
  каталога с подписями и пометкой, что все — бесплатные.
- Выбор сохраняется в `settings` (`llm.brain`, `llm.chat`), переживает перезагрузку и одинаков на всех
  устройствах. `GET/PATCH /api/settings` отдают секцию `llm` (с каталогом — только чтение).
- Сервер валидирует выбор: id вне каталога → `400`; платная модель → тот же отказ
  `llm_paid_model_forbidden`, что у шлюза. Битое/чужое значение в БД → дефолт при чтении.
- Чат зовёт модель из `settings.llm.chat`, разбор ошибок (дистилляция) — из `settings.llm.brain`.
  Если выбранная модель перестала существовать (404), вызов не падает «в пустоту»: понятная ошибка в
  UI по-русски, в лог `warn`, и повтор на дефолтной модели каталога.
- Смена пароля работает: неверный текущий → понятная ошибка, успех → тост и очистка полей;
  новый короче 4 символов → ошибка валидации до отправки.
- Гость и незалогиненный не видят пункт и страницу (`middleware: ['auth', 'shell']`).
- Вид — по `DESIGN.md`: `sr-only h1`, панели/строки существующими классами, кнопки-пилюли без
  локальных радиусов, зоны нажатия ≥36×36, светлая и тёмная тема, ширины 390/768/1440.

## Подсказки по реализации

- Правки **фронт + бэк**; новых таблиц и миграций не нужно (используем существующую `settings`).
- Каталог — новая константа `apps/backend/src/llm/llm-catalog.ts`: `{ id, label, note, supportsJson }[]`
  и `DEFAULT_BRAIN_MODEL` / `DEFAULT_CHAT_MODEL`. Её используют DTO (`@IsIn` по id), `fromRows`
  (санитизация) и `SettingsService`. Не импортировать каталог во фронтенд копией — отдавать в
  `GET /api/settings` (`llm.catalog`).
- Модель передаётся уже поддержанным полем `model` в `LlmChatOptions`/`LlmJsonOptions`
  (`llm.client.ts:322`), проверку `:free` оставить как есть — она вторым рубежом.
- Fallback при 404: `chat.service.ts` и `distill.service.ts` читают настройку через
  `SettingsService` (короткий путь вида `getLlm()`), при ошибке `llm_model_unavailable` повторяют
  вызов без `model` (+`logger.warn`), чтобы чат не ломался из-за снятой с продакшена free-модели.
- Фронт: `app/pages/settings.vue` + `app/components/settings/*` по образцу `SettingsPanel`/
  `CoachingToggle`; типы — расширить существующий `AppSettings` в `app/utils/cards.ts` секцией `llm`
  и переиспользовать его в настройках (третий тип не заводить).
- Смена пароля — форма на той же странице: `PATCH /api/auth/password` с `{ currentPassword, newPassword }`,
  `autocomplete="current-password"` / `"new-password"`, после успеха — `useToast` и пустые поля.
- Не дублировать панель вида: в блоке «Внешний вид» — кнопка «Открыть настройки вида», которая
  программно открывает `ThemePanel` (или ведёт в шапку; выбрать вариант по месту, но контролы не копировать).
- e2e: новый `e2e/tests/settings.spec.ts` — 1 кейс API (`GET` содержит `llm.catalog` из 5,
  `PATCH` платной модели → отказ, битое значение → дефолт), 2 UI-кейса (пункт в меню профиля и
  сохранение моделей; смена лимита и тумблера через новую страницу). Регрессия —
  `cards-srs`, `chat-sessions-profile`, `error-tracking`, `llm-health`, `page-titles`, `shell-rail`.
- Доки к обновлению: `docs/areas/env-vars.md` и `docs/areas/llm.md` (каталог vs `LLM_MODELS`),
  `docs/areas/frontend-structure.md` (новый раздел), `docs/tutor/90-state.md`.

## Проверка

- `npx vue-tsc --noEmit` в `apps/frontend`, `npx tsc --noEmit` в `apps/backend` — без ошибок.
- e2e и `design:check` — по правилам проекта (запускает оркестратор/владелец, `agents.md`).
- Вручную после деплоя: `/settings` → выбрать обе модели → новый чат отвечает выбранной моделью
  (`/api/llm/health` показывает её id), в `llm_calls` пишется эта модель; смена пароля → релогин новым.

---

## Реализация (batch, 2026-12-11)

- **Что сделано**: каталог 5 free-моделей OpenRouter в `apps/backend/src/llm/llm-catalog.ts` (id/подпись/заметка/поддержка JSON, дефолты brain/chat); секция `llm { brain, chat }` в `settings` с валидацией (`llm_paid_model_forbidden` 403, `llm_model_unknown` 400, `llm_model_no_json` 400) и санитизацией при чтении; `GET/PATCH /api/settings` отдают `llm` + серверный каталог (только чтение); чат отвечает моделью `llm.chat`, дистилляция ошибок — `llm.brain`, при 404 — `warn` и один повтор на дефолтной модели каталога; новый код `llm_model_unavailable`; страница `/settings` (повторение, занятия, модели, аккаунт со сменой пароля, внешний вид через существующую панель) и пункт «Настройки» в меню профиля/палитре.
- **Файлы**: `apps/backend/src/llm/{llm-catalog,llm.client,llm.types}.ts`, `apps/backend/src/settings/*`, `apps/backend/src/chat/chat.service.ts`, `apps/backend/src/errors/distill.service.ts`, `apps/frontend/app/pages/settings.vue`, `apps/frontend/app/components/settings/*`, `apps/frontend/app/layouts/app.vue`, `apps/frontend/app/components/ThemePanel.vue`, `apps/frontend/app/utils/{cards,chat}.ts`, `e2e/tests/settings.spec.ts`.
- **E2E**: `e2e/tests/settings.spec.ts` — 4 теста зелёно (каталог и отказы PATCH, санитизация битого значения в БД, гость/меню профиля, сохранение двух моделей и лимита карточек); регрессия `page-titles`, `shell-rail`, `cards-srs`, `llm-health`, `chat-sessions-profile`, `error-tracking` — 40 тестов зелёно.
- **Вид**: PASS (уровень средний, 390/768/1440 × обе темы). После первой приёмки починено: горизонтальный скролл на 390 (`min-w-0` на grid-секциях, 449→362), контраст алертов в тёмной теме (`variant="outline"`), `label-content-name-mismatch` в селекте, шкала отступов, один акцент на экране. Плюс мягкий фолбэк вместо 500, если ответ без секции `llm`.
- **Docs**: обновлены `docs/areas/{llm,env-vars,frontend-structure,cards,chat,errors,backend-api-structure,database-entities-learning}.md`, `docs/testing.md`, `docs/context-index.md`, `docs/tutor/{90-state,50-risks-and-questions,70-runbook}.md`.
- **Коммит**: `05d1620`.
- **Проверка**: `tsc --noEmit` (backend), `vue-tsc --noEmit` + `nuxt typecheck` (frontend), сборки backend/frontend, e2e зелёно.
