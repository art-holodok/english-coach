Авто-извлечение лексики из занятия с репетитором: слова и чанки 2–4 слова из диалога →
предпросмотр с правкой → `lexemes` (карточки создаются автоматически). Это недостающая часть
этапа 3 «Лексика → карточки» (`docs/tutor/40-scope.md`).

---

## Контекст (анализ кода)

**Занятия:**
- `apps/backend/src/chat/chat.controller.ts` — маршруты `/api/sessions` (`POST`, `GET`, `GET :id`,
  `PATCH :id`, `DELETE :id`, `POST :id/messages`), всё под `JwtAuthGuard`.
- `apps/backend/src/chat/chat.service.ts` — `getSession()` собирает занятие с сообщениями
  (`SessionDetail.messages`, по порядку); сервис уже инжектит `LlmService`, `DistillService`,
  `SettingsService` — новый вызов LLM по занятию ложится сюда же естественно.
- Фронт занятия: `apps/frontend/app/pages/chat/[id].vue` (лента + `components/chat/Composer.vue`,
  `Message.vue`, `Markdown.vue`), есть тосты (`UApp` в `app.vue`) и `UDrawer`/`UModal`.

**Словарь — запись готова, менять не нужно:**
- `apps/backend/src/lexemes/lexemes.service.ts:265` — `create()`: режим без `sourceBookId` —
  ручной (`createManual`): обязательны `text` ≤120, `translation` ≤400 (без перевода → 400),
  `context` ≤400.
- Дедупликация ручных слов — `LOWER(text)` среди `source_book_id IS NULL`, поиск `withDeleted`:
  дубль возвращает существующую строку (`created: false` → HTTP 200), мягко удалённая строка
  «оживляется» (`restore` + `restoreForLexeme`).
- `ensureCards()` (`lexemes.service.ts:738`) создаёт две карточки `word_tr`/`tr_word` — новые слова
  сразу попадают в очередь повторения и в дневной лимит `settings.cards.newPerDay`.
- `LEXEME_SOURCES = ['book', 'manual']` (`dto/list-lexemes-query.dto.ts:9`), источник вычисляется
  из `sourceBookId` (`lexemes.service.ts:802`): слово из занятия = `manual` с контекстом-предложением.

**LLM-шлюз и образец структурированного вызова:**
- `LlmService.json({ schema, messages, temperature, maxTokens, purpose })` — Zod-схема, только
  `:free`-модели, `response_format: json_object` (`llm/llm.client.ts:613`); ошибки
  `llm_unavailable` / `llm_budget_exceeded` / `llm_invalid_json`.
- Образец «модель отвечает мусором, а мы чистим»: `apps/backend/src/errors/distill.service.ts`
  (терпимая Zod-схема + `postProcessDistillation`) и промпт-файл `errors/distill.prompt.ts`.
- Выбор модели — задача `settings_page_llm_model` (в очереди первой): извлечение — JSON-вызов,
  значит модель **«мозг программы»** (`settings.llm.brain`); пока настройки нет — env `LLM_MODELS`.

**Решения владельца (2026-12-11):**
- Триггер — **кнопка** на экране занятия (авто-режим отложен: «потом посмотрим»).
- Извлекаем из **всего занятия**, только новое и полезное, **≤10 кандидатов**.
- Лексика — слова и **чанки 2–4 слова**.
- Предпросмотр — диалог на экране занятия, поля перевода и контекста **редактируемые**.
- Дубликаты — вариант (а): строка «уже есть» с неактивным чекбоксом, мягко удалённые —
  «было удалено, вернуть?».
- Перевод — от LLM (контекст диалога), внешние MT-сервисы для этого не подключаем.

## Acceptance criteria

- На экране занятия есть кнопка «Лексика из занятия»; она неактивна, пока в занятии нет реплик.
- `POST /api/sessions/:id/lexeme-candidates` (JWT) читает сообщения занятия, зовёт LLM и возвращает
  `{ candidates: [{ text, translation, context, exists, deleted }] }` — **ничего не пишет в
  `lexemes`** (только журнал `llm_calls`). Чужое/несуществующее занятие → `404`.
- Кандидатов не больше 10; это слова и чанки 2–4 слова; пост-обработка на сервере: `text` ≤120,
  `translation` ≤400, `context` ≤400, дедуп по `lower(text)` внутри ответа, пустые/мусорные
  отбрасываются. Пустой результат — не ошибка: `200` с пустым списком и причиной.
- `exists` / `deleted` считает сервер по `lexemes` (включая мягко удалённые): клиент не угадывает.
- Диалог: список с чекбоксами (новые включены, `exists` — выключены и помечены, `deleted` —
  «было удалено, вернуть»), редактируемые перевод и контекст, счётчик выбранных, кнопки
  «Добавить выбранные (N)» и «Отмена». На телефоне — `UDrawer` снизу, на десктопе — `UModal`.
- Сохранение — по одному `POST /api/lexemes`, пока идёт сохранение кнопка в `loading`; итоговый
  тост: «Добавлено N, уже было M». Добавленные слова сразу получают две карточки и видны в
  `/dictionary` как «Вручную» с контекстом-предложением из диалога.
- Строка с пустым переводом не отправляется (кнопка блокируется, поле подсвечивается).
- Ошибки LLM (`llm_unavailable`, `llm_budget_exceeded`, `llm_invalid_json`) — понятный русский
  текст в диалоге и кнопка «Повторить»; интерфейс не залипает в `loading`.
- Повторное нажатие и повторная отправка не создают дублей (дедуп сервера, ответ `existing`).
- Вид — по `DESIGN.md`: `.surface-panel`, поля/кнопки существующими ролями, зоны ≥36×36,
  обе темы, ширины 390/768/1440.

## Подсказки по реализации

- Правки **фронт + бэк**, новых таблиц и миграций не требуется.
- Бэк: метод `extractLexemeCandidates(sessionId)` в `chat.service.ts` (или отдельный сервис в
  `lexemes/`, но модуль `chat` уже умеет звать `LlmService`) + ручка в `chat.controller.ts`;
  промпт — `apps/backend/src/lexemes/extraction.prompt.ts` по образцу `errors/distill.prompt.ts`
  (системная инструкция: «выбери слова и чанки 2–4 слова, которые ученику уровня B1+ стоит
  выучить; верни JSON»).
- Схема — терпимая (`text`/`translation`/`context` опциональные, всё лишнее отбрасывается), как в
  `distillResponseSchema`; жёсткая пост-обработка: trim, обрезка по пределам, дедуп, обрезка до 10.
- Контекст — **предложение из диалога**, где встретился чанк (проверять `includes` без регистра,
  иначе отбрасывать или подставлять соседнее предложение), а не пример из головы модели.
- Длинные занятия: усечение входа (например, до ~12 000 символов, приоритет репликам `user`),
  иначе free-модель упрётся в контекст/лимит.
- `purpose` для журнала — новый код `extract` (см. как `distill`/`chat` пишутся в `llm_calls`).
- Модель — `settings.llm.brain` (после задачи `settings_page_llm_model`); до неё — без `model`,
  шлюз возьмёт `LLM_MODELS`. На стенде `LLM_MODELS` пуст — локально ручка будет отдавать
  `llm_unavailable`, это штатное поведение (как у чата).
- Фронт: кнопка в шапке занятия (`pages/chat/[id].vue`), диалог — `components/chat/LexemeExtractionDialog.vue`,
  типы — в `app/utils/lexemes.ts` (там уже `Lexeme`/`lexemeKey`), сохранение — существующим
  `api.request('/lexemes', { method: 'POST', body })`.
- e2e `e2e/tests/chat-lexeme-extraction.spec.ts`: 401 без токена; `404` на несуществующее занятие;
  `503 llm_unavailable` без ключа; UI: кнопка → диалог → понятная ошибка → «Повторить»;
  API-кейс: ручное добавление кандидата как слова (201), повтор (200 + `existing`). Кандидатов
  без живого ключа не проверить — как и в `chat-sessions-profile`, это живая приёмка после деплоя.
- Доки: `docs/areas/chat.md` (новая ручка), `docs/areas/lexemes.md` (третий вход в словарь),
  `docs/areas/llm.md` (`purpose: extract`), `docs/tutor/90-state.md`.

## Проверка

- `npx tsc --noEmit` в `apps/backend`, `npx vue-tsc --noEmit` в `apps/frontend`.
- e2e — по правилам проекта (запускает оркестратор; `test-runner`), спека выше + регрессия
  `dictionary`, `chat-sessions-profile`, `llm-health`, `error-tracking`.
- Живая приёмка после деплоя: занятие на 15–20 реплик → кнопка → в предпросмотре 5–10 чанков с
  осмысленными переводами и реальными предложениями-контекстами → добавить 5 → в `/dictionary` они
  «Вручную», в `/cards` появились новые карточки.
