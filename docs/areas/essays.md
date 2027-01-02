# Сочинения (`apps/backend/src/essays/`, `/essays`)

Тема от репетитора → текст владельца → фоновый разбор → слова из сочинения в
словарь. Сочинение — **история владельца**: тема и текст хранятся целиком и
переживают разбор, а разбор — производная (журнал `error_events`), поэтому
прогресс и «темы в фокусе» видят сочинение без отдельной связки.

Задача — `tasks/done/05_essays_full_cycle.md` (этап 6). Решения: D21 (профиль),
D26 (продукция), D29 (журнал ошибок) — `docs/tutor/10-decisions.md`.
Учёт ошибок и витрины — `docs/areas/errors.md`, словарь — `docs/areas/lexemes.md`,
экраны — `docs/areas/frontend-structure.md`, тесты — `docs/testing.md`.

## Ключевые файлы

| Файл | Роль |
|---|---|
| `essays/entities/essay.entity.ts` | `essays`: тема, `topic_source`, текст, `word_count`, `status`, `distill_job_id`, `hint`, `target_words`, `feedback` |
| `essays/essay.limits.ts` | Пределы в одном месте: `ESSAY_TEXT_MAX` (= `DISTILL_TEXT_MAX`, 8000), `ESSAY_TOPIC_MAX` 200, `ESSAY_HINT_MAX` 400, `ESSAY_MIN_WORDS` 30, объём задания 80–150 (дефолт 120), `ESSAY_RECENT_TOPICS` 5, `LEGACY_ESSAY_TOPIC` |
| `essays/essays.controller.ts` | `/api/essays*` под `JwtAuthGuard` |
| `essays/essays.service.ts` | Весь сценарий: тема (LLM + Zod), черновик, отправка, деталь с разбором, удаление, кандидаты в словарь |
| `essays/prompts/topic.prompt.ts` | Промпт темы (`temperature` 0.8, `TOPIC_MAX_TOKENS` 500), `trimHint()`, `normalizeTargetWords()` |
| `essays/dto/essay.dto.ts` | `CreateEssayDto`, `UpdateEssayDto`, `SubmitEssayDto` (`force`), `ListEssaysQueryDto` (limit 1..100, дефолт 30; offset ≥ 0) |
| `essays/essays.module.ts` | `EssaysModule`: `ErrorsModule` (очередь разбора, фокус, подписи тем), `LexemesModule` (кандидаты), `LlmModule`/`ProfileModule`/`SettingsModule` |
| `errors/distill.service.ts` | `enqueueEssay(essayId, text)`, `reenqueueEssay()` (снять прежнюю задачу + новая), `applyEssayOutcome()` (статус/`feedback`), `resetFailedEssays()` на старте |
| `lexemes/lexeme-candidates.service.ts` | Общее извлечение лексики: `source: 'session' \| 'essay'`, промпт и пост-обработка одни |
| `migrations/1797200000000-AddEssays.ts` | Таблица `essays` + перенос легаси-сочинений из `distill_jobs` |

## Модель

Таблица `essays` (колонки и индексы — `docs/areas/database-entities-learning.md`):

| Колонка | Смысл |
|---|---|
| `topic` varchar(200) | Тема сочинения; пустая — только у легаси-сочинений |
| `topic_source` varchar(16) | `llm` — тему придумал репетитор, `manual` — вписал владелец |
| `text` text | **Текст целиком** (≤8000: столько же уходит в разбор) |
| `word_count` integer | Слова: счётчик экрана и порог «≥30 слов» |
| `status` varchar(16) | `draft` \| `submitted` \| `reviewed` \| `failed` — **кэш** для списка |
| `distill_job_id` integer | Задача разбора (`distill_jobs.id`); `null` — не отправляли |
| `hint` varchar(400) | Подсказка к теме (1–2 фразы по-русски) — контекст задания, модель её не разбирает |
| `target_words` integer | Сколько слов просил репетитор (80–150); `null` — тема ручная |
| `feedback` text | Общий отзыв модели (1–2 фразы), только у успешного разбора |
| `created_at` / `updated_at` | Индексы: `IDX_essays_created_at`, `IDX_essays_status` |

Почему `feedback` — колонка, а не событие: отзыв — свойство сочинения, его нельзя
привязать к теме и `excerpt_hash`, как отдельную ошибку. Промпт дистилляции просит
`feedback` **только** для `source = 'essay'` (`DISTILL_FEEDBACK_MAX` = 600): чату и
повторениям он не нужен.

### Статусы

| Статус | Что значит | Что можно |
|---|---|---|
| `draft` | Черновик: разбора нет | править `PATCH`, отправлять |
| `submitted` | Текст заморожен, задача в `distill_jobs` ждёт воркера | ждать (экран опрашивает) |
| `reviewed` | Разбор записан в `error_events` | читать, «Разобрать снова» (`force`) |
| `failed` | 3 попытки модели исчерпаны, текст цел | «Попробовать снова» |

**Правду о разборе знает задача**, `essays.status` — кэш: `GET /api/essays/:id`
вычисляет статус из `distill_jobs` (`resolveEssayStatus()`: `pending → submitted`,
`done → reviewed`, `failed → failed`), а колонку обновляет `DistillService` по итогу
(`applyEssayOutcome`). Так список не делает N запросов в очередь и не «зависает» в
неверном статусе. На старте сервера `resetFailedEssays()` возвращает `failed` →
`submitted` тем сочинениям, чьи задачи `requeueFailed()` вернул в `pending`.

Своя задача проверяется по `distillJobId`: у легаси-сочинений id совпадают с
пространством задач, и «чужая» задача с тем же `source_id` дала бы неверный статус.

## API

Все ручки под JWT: текст сочинения — личные данные и он же уходит в модель.

| Method | Endpoint | Ответ |
|---|---|---|
| POST | `/api/essays/topic` | `{ topic, hint, targetWords }` — тема по профилю, «темам в фокусе» (≤2) и последним 5 темам; модель `settings.llm.brain`, `purpose: 'essay_topic'`, строгий JSON + Zod, один повтор на дефолтной модели при `llm_model_unavailable` |
| GET | `/api/essays?limit=&offset=` | `{ items: [{ id, topic, topicSource, status, wordCount, errorCount, createdAt, updatedAt }], total, limit, offset }` — два агрегата на страницу (задачи + `COUNT` ошибок), без N+1 |
| POST | `/api/essays` | `{ topic, text?, topicSource?, hint?, targetWords? }` → `EssayDetail` (`draft`) |
| GET | `/api/essays/:id` | `EssayDetail`: `text`, `hint`, `targetWords`, `feedback`, `errors[]` (с `topicLabelRu`), `failure`, `canRetry` |
| PATCH | `/api/essays/:id` | `{ topic?, text?, topicSource? }` — только `draft`, иначе `409 essay_not_draft` |
| POST | `/api/essays/:id/submit` | `{ force? }` → `EssayDetail` (200), разбор идёт фоном |
| DELETE | `/api/essays/:id` | `{ ok: true, id }` — **физическое** удаление вместе с задачей и событиями |
| POST | `/api/essays/:id/lexeme-candidates` | `{ candidates, emptyReason }` — как у занятия |

`errors[]` — события журнала `source = 'essay'`, `source_id = essays.id`, свежие
сверху: `{ id, topic, topicLabelRu, excerpt, correction, confidence, createdAt }`.
Подписи тем — `ErrorTopicsService.labels()`.

### Отправка на разбор (`submit`)

- пустой текст → `400 essay_empty`; меньше 30 слов → `400 essay_too_short` с
  цифрами («N слов из 30, добавьте ещё M»);
- задача уже `pending` → ответ = текущая деталь (двойной клик не плодит задачи и
  не тратит токены);
- `reviewed` без `force` → `409 essay_already_reviewed`; с `force: true` —
  `reenqueueEssay()` (прежняя задача снимается: уникальный ключ `(source, sourceId)`
  иначе не дал бы поставить новую; ошибки журнала остаются, дубли отсекает
  `excerptHash`);
- `failed` → новая задача («Попробовать снова»), `feedback` сбрасывается;
- ответ `200`, а не `202`: клиент сразу получает ту же деталь, что и `GET`, —
  второй запрос за `distillJobId`/статусом не нужен.

### Тема (`topic`)

Профиль берётся из `ProfileService`, фокус — из `ProgressService.focus()` (ошибка
расчёта не ломает тему: пишется `warn`, фокус пустой). Отказ шлюза → HTTP и русский
текст: `llm_unavailable`/`llm_model_unavailable`/`llm_paid_model_forbidden` → `503`,
`llm_budget_exceeded` → `429`, `llm_invalid_json` (в т.ч. пустая тема) → `502`.
Это **не тупик**: экран оставляет ручной ввод темы. Профиль и темы владельца в логи
не попадают (D27) — только код отказа.

### Лексика из сочинения

`POST /api/essays/:id/lexeme-candidates` → общий `LexemeCandidatesService.extract({
source: 'essay', text, sentences })`: тот же промпт, тот же ответ, различие — источник
(подписи `source` в диалоге) и предложения для контекста берутся из текста
сочинения. Пустое сочинение — не ошибка: `200` + `emptyReason = 'no_messages'`.
Ничего не пишется: клиент сохраняет выбранное по одному `POST /api/lexemes`
(карточки создаются сами, D20). У занятия — тонкая обёртка
`chat/lexeme-extraction.service.ts` с `source: 'session'`.

### Легаси

`POST /api/progress/essay` остаётся для совместимости: теперь он **создаёт строку в
`essays`** (`topic = 'Сочинение без темы'`, `topicSource = 'manual'`), ставит задачу
через `enqueueEssay()` и отвечает `202 { ok, source, sourceId }` (см.
`docs/areas/errors.md`). Новый экран ходит только в `/api/essays*`.

## Удаление

`DELETE /api/essays/:id` физическое: уходят строка сочинения, его задача разбора и
события журнала (`excerpt` — дословные фрагменты удалённого текста). Мягкое удаление
не нужно: сочинение не влияет на расписание повторений, а витрины пересчитываются из
журнала. Задачи сочинений, которых уже нет, не воскрешаются при рестарте
(`requeueFailed()` фильтрует по `EXISTS` в `essays`).

## Frontend

Кратко (подробности — `docs/areas/frontend-structure.md`):

- `/essays` — список: тема, дата, статус (бейдж со словом и иконкой), число слов,
  «Ошибок: N» только когда они есть; строка целиком — ссылка; пустое состояние с
  действием. Создание — диалог «Новое сочинение» (тема от репетитора или своя).
- `/essays/:id` — тема, подсказка, объём задания, `UTextarea` ≤8000 со счётчиком,
  автосохранение черновика (debounce 1,5 с, только `draft`), «Отправить на разбор»
  (`Cmd/Ctrl+Enter`, подтверждение при <30 словах), опрос статуса раз в 4 с до
  `reviewed`/`failed` (стоп при уходе и после 30 попыток → «Проверить»), блок разбора
  «тема · было → надо» + `feedback`, `failed` → «Попробовать снова», `reviewed` →
  «Разобрать снова» (`force`), «Слова из сочинения», удаление с подтверждением.
- Общий диалог лексики — `components/lexemes/ExtractionDialog.vue`; обёртки
  `components/chat/LexemeExtractionDialog.vue` и `components/essays/LexemeDialog.vue`
  задают только ручку и подписи.
- Пункт «Сочинения» в рейле — сразу после «Занятий» (`utils/app-nav.ts`).

## Грабли

- `setInterval` для опроса нельзя запускать в SSR (Nuxt ругается на глобальные
  таймеры): `immediate`-вотчер статуса стартует опрос только при
  `import.meta.client`.
- e2e: `waitForLoadState('networkidle')` в dev не наступает никогда из-за
  HMR-websocket Vite — ждать гидрацию (`waitForHydration`, см. `docs/testing.md`).
- Счётчик слов на клиенте считает по пробельным промежуткам — как `countWords()` на
  сервере, иначе кнопка «Отправить» спорила бы с ответом `400`.

## Проверка

- `npx tsc --noEmit` (backend) / `npm run typecheck`.
- `npm run test:e2e -- essays` — 14 кейсов (API + UI): закрытость, тема (или честная
  деградация), CRUD черновика и `409` после отправки, `submit` (`400`/`409`/`force`),
  список и удаление, `lexeme-candidates` (пустое сочинение, модель), UI-сценарии
  `/essays` → `/essays/:id`. Два кейса требуют фейкового провайдера
  (`helpers/fake-llm.ts`: сценарии `essay-topic`, `extraction`, `essay-distill`) и
  пропускаются без него.
