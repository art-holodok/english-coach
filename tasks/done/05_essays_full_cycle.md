Этап 6 (D21/D26/D29): полный цикл сочинения — репетитор даёт тему, владелец пишет текст,
разбор ошибок уходит в профиль и прогресс, а лексика из сочинения превращается в карточки.
Сейчас есть только «бэкенд-половинка»: `POST /api/progress/essay` (202) ставит текст в журнал
дистилляции и забывает о нём — сам текст нигде не хранится, экрана нет, лексику из сочинения
получить нельзя.

---

## Контекст (анализ кода, 2026-12-13)

- `apps/backend/src/errors/progress.controller.ts` — `POST /api/progress/essay` (202) вызывает
  `DistillService.enqueueEssay(text)`: создаёт задачу `distill_jobs` (`source='essay'`),
  `sourceId` берётся из журнала задач («таблицы сочинений ещё нет» — комментарий в коде).
  Дальше воркер `DistillService` через `LLM.json` + Zod-схему `distillResponseSchema` пишет
  `error_events` (`source='essay'`, `sourceId=<id>`) — прогресс и «темы в фокусе» уже это видят.
- **Текста сочинения в БД нет**: разобранный текст уходит только в модель. Значит нельзя ни
  показать сочинение, ни взять из него лексику, ни переразобрать.
- **Лексика из занятия уже реализована** (`chat_lexeme_extraction`): `POST /api/sessions/:id/lexeme-candidates`
  + `llm/prompts/lexemes/extraction.prompt.ts` (слова/чанки ≤10, усечение входа 12 000 символов,
  `exists`/`deleted` по ручным словам, `emptyReason`), на фронте — диалог предпросмотра с
  чекбоксами и правкой, сохранение по одному `POST /api/lexemes`. Для сочинения нужен тот же
  промпт и тот же диалог, с другим источником.
- **Темы/промпты репетитора:** `apps/backend/src/chat/prompts/*` и `PromptService` собирают
  системный промпт из `learner_profile` (уровень, цели, частые ошибки, методика) — тема сочинения
  должна учитывать профиль (уровень CEFR и «темы в фокусе» из `GET /api/progress`).
- Фронт: разделы — `app/pages/*`, навигация — `app/utils/app-nav.ts` (`navItems`/`accountLinks`),
  `/progress` уже показывает темы и тренды. Витрина `/design` показывает компоненты.

## Acceptance criteria

- **Таблица сочинений** `essays` + миграция: `id`, `topic` (тема, ≤200), `topicSource`
  (`llm` | `manual`), `text` (сочинение, ≤8000), `wordCount`, `status`
  (`draft` | `submitted` | `reviewed` | `failed`), `distillJobId` (nullable), `createdAt`,
  `updatedAt`. Текст хранится целиком (это история владельца), мягкого удаления не нужно —
  удаление физическое по `DELETE /api/essays/:id`.
- **Тема от репетитора:** `POST /api/essays/topic` (JWT) → `{ topic, hint, targetWords }`,
  тема строится по профилю (уровень, цели, «темы в фокусе») через `LLM.json` с Zod-схемой;
  `hint` — одно-два предложения по-русски, что покрыть (без спойлера самого текста);
  `targetWords` — 80–150. Без LLM (нет ключа/прокси) ручка деградирует: `503` и на фронте
  остаётся ручной ввод темы.
- **CRUD и разбор:** `POST /api/essays` (создать черновик с темой и текстом),
  `PATCH /api/essays/:id` (правка черновика), `POST /api/essays/:id/submit` (заморозить текст,
  поставить разбор — переиспользовать `DistillService`, теперь с `sourceId = essay.id`),
  `GET /api/essays` (список: тема, дата, статус, ошибок найдено), `GET /api/essays/:id`
  (сочинение + разбор: ошибки `error_events` по `source='essay'` с подписями тем, `feedback` —
  если модель его дала, счётчик слов).
  `POST /api/progress/essay` остаётся для совместимости и работает как раньше (старые клиенты),
  но новый экран ходит через `essays`.
- **Разбор связан с профилем:** ошибки сочинения попадают в `error_events` (как сейчас) и,
  значит, в `GET /api/progress` и в «темы в фокусе» следующего занятия — специальной связки с
  `learner_profile` не требуется, но проверить, что `source='essay'` и `sourceId=essay.id`
  уникальны (повторный разбор не плодит дубли — уникальный индекс `error_events` уже это даёт).
- **Лексика сочинения → карточки:** `POST /api/essays/:id/lexeme-candidates` — тот же контракт и
  тот же промпт, что у занятия (`{ candidates: [{ word, translation?, context }], emptyReason? }`,
  контекст — реальное предложение из сочинения); на фронте — тот же диалог предпросмотра,
  сохранение по одному `POST /api/lexemes` (карточки создаются сами через `ensureForLexeme`).
- **Экран `/essays`:** список сочинений (тема, дата, статус, число ошибок), кнопка «Новое
  сочинение»; экран `/essays/:id`: тема и подсказка, поле текста со счётчиком слов и лимитом
  8000, «Отправить на разбор», после отправки — живой статус (`submitted` → `reviewed`, обновление
  опросом раз в 3–5 с, без «вечного спиннера»: при `failed` понятное сообщение и кнопка
  «Попробовать снова»), блок разбора (ошибки: тема · как было → как надо), кнопка «Слова из
  сочинения» → диалог кандидатов.
- **Навигация и вид:** `/essays` в рейле рядом с «Занятиями»; `h1` + одно описание (правило
  `pages_single_title`), состояния: пустой список, черновик, отправлено, разобрано, ошибка разбора;
  390/768/1440, светлая/тёмная, зоны ≥36×36, контраст по `DESIGN.md`; клавиатура: `Cmd/Ctrl+Enter`
  — «Отправить на разбор» (с подтверждением, если текста мало), `Esc` — закрыть диалог кандидатов.
- **Ошибки и деградация:** нет LLM → тема вручную, разбор в статусе `failed` с понятным русским
  текстом (не код провайдера); слишком короткое сочинение (<30 слов) → `400` с подсказкой;
  повторная отправка уже разобранного сочинения — `409` (или явная кнопка «Разобрать снова»,
  которая создаёт новую задачу разбора).
- e2e (`e2e/tests/essays.spec.ts`): API — создание/правка/отправка/статус/409/400, разбор с
  мок-LLM (фейковый провайдер или `page.route` для UI), `lexeme-candidates` (пустое сочинение →
  `emptyReason`, кандидат с контекстом-предложением, сохранение в `/api/lexemes`); UI — цикл
  «тема → текст → отправка → разбор → слова из сочинения».
- Документация: новый `docs/areas/essays.md` (модель, ручки, статусы, связь с `error_events` и
  лексикой), правки в `docs/areas/backend-api-structure.md`, `docs/areas/errors.md` (сочинение —
  один из источников журнала), `docs/testing.md`.

## Подсказки по реализации

- Файлы (бэк): новый модуль `apps/backend/src/essays/` (`essays.module.ts`, `essays.service.ts`,
  `essays.controller.ts`, `entities/essay.entity.ts`, `dto/*`, `prompts/topic.prompt.ts`),
  миграция `...-AddEssays.ts`, правка `errors/distill.service.ts` (`enqueueEssay` принимает
  `essayId`, `enqueue(..., source='essay', sourceId=essayId)`).
- Файлы (фронт): `app/pages/essays/index.vue`, `app/pages/essays/[id].vue`,
  `app/components/essays/*` (список, редактор, блок разбора, диалог кандидатов — диалог
  переиспользовать из `chat_lexeme_extraction`, вынеся в общий компонент),
  `app/utils/app-nav.ts`, `app/utils/essays.ts` (типы).
- Не дублируйте промпты: извлечение лексики и разбор ошибок уже есть — расширьте их источником
  `essay` (промпт просит контекст «предложение из текста»), а не копируйте.
- Статус разбора: задача дистилляции уже хранит `status`/`attempts` — `GET /api/essays/:id`
  читает задачу по `distillJobId`, отдельный статус в `essays` обновляется по завершении
  (проще: `GET` вычисляет статус из задачи, колонка — кэш для списка).
- Опрос статуса: не чаще раза в 3 с, останавливать при `reviewed`/`failed` и при уходе со
  страницы (иначе бесплатные модели тратятся зря — опрос ничего не вызывает, но трафик растёт).
- Черновик сохраняйте локально при вводе (debounce 1–2 с) через `PATCH`, чтобы текст не терялся
  при случайном закрытии.

## Проверка

- `npx tsc --noEmit` (backend), `npx vue-tsc --noEmit` (frontend); миграция на копии прод-базы.
- `npm run test:e2e -- e2e/tests/essays.spec.ts` и регресс `progress-drills` + `error-tracking`
  (сочинение пишет в тот же журнал).
- Ручной сценарий на стенде с ключом: тема от репетитора по профилю → сочинение 120 слов →
  отправка → через ~10–20 с разбор с ошибками → «Слова из сочинения» → 5 кандидатов с
  контекстом → сохранение → карточки появились в `/cards`.

---

## Реализация (batch, 2026-12-13)

- **Что сделано**: сущность `essays` + миграция `1797200000000-AddEssays` (`topic`, `topicSource`, `text`, `wordCount`, `status`, `distillJobId`, `hint`, `targetWords`, `feedback`, timestamps; миграция переносит легаси-сочинения из `distill_jobs` с сохранением `id = source_id`). Новый модуль `apps/backend/src/essays/`: `POST /api/essays/topic` (тема по профилю и «темам в фокусе», LLM+Zod, 503 без модели), `POST /api/essays`, `PATCH /api/essays/:id` (только `draft` → 409), `POST /api/essays/:id/submit` (`<30` слов → 400 `essay_too_short`, разобрано → 409 `essay_already_reviewed`, `{force:true}` — «Разобрать снова», `failed` — «Попробовать снова», `pending` идемпотентен), `GET /api/essays` (список с `errorCount`), `GET /api/essays/:id` (текст, ошибки `error_events` с подписями тем, `feedback`, `failure` русским текстом, `canRetry`), `DELETE`, `POST /api/essays/:id/lexeme-candidates`; статус — из `distill_jobs` (истина), колонка — кэш; `DistillService.enqueueEssay/reenqueueEssay` и обновление `feedback`; `POST /api/progress/essay` оставлен для совместимости; извлечение лексики вынесено в общий `LexemeCandidatesService` (источник `session|essay`) без дублирования промптов. Фронт: `/essays` (список, статусы, пустота), `/essays/:id` (тема + подсказка + `targetWords`, `UTextarea` ≤8000 со счётчиком слов, автосохранение черновика debounce 1,5 с, «Отправить на разбор» + `Cmd/Ctrl+Enter` + подтверждение при <30 словах, опрос статуса 4 с до `reviewed`/`failed` со стопом при уходе и лимитом 30 попыток, блок разбора «тема · было → надо», `feedback`, «Попробовать снова»/«Разобрать снова», удаление), общий диалог лексики `components/lexemes/ExtractionDialog.vue` (занятие — тонкая обёртка), пункт «Сочинения» в рейле сразу после «Занятий», деградация без LLM — тема вручную; исправлен SSR-баг `setInterval` при `immediate`-вотче статуса и коллизия экспорта `TRANSLATION_MAX_CHARS`/`DICT_TRANSLATION_MAX_CHARS`.
- **Файлы**: `apps/backend/src/essays/**`, `apps/backend/src/lexemes/{lexeme-candidates.service.ts,extraction.prompt.ts,lexemes.module.ts}`, `apps/backend/src/errors/{distill.service.ts,distill.prompt.ts,progress.controller.ts,errors.module.ts,dto/progress.dto.ts}`, `apps/backend/src/database/entities.ts`, `apps/backend/src/app.module.ts`, `apps/backend/src/chat/{chat.module.ts,lexeme-extraction.service.ts}`, `apps/backend/src/migrations/1797200000000-AddEssays.ts`, `apps/frontend/app/pages/essays/*`, `apps/frontend/app/components/{essays,lexemes,chat}/*`, `apps/frontend/app/utils/{app-nav,essays,stardict,translation}.ts`, `e2e/tests/essays.spec.ts`, `e2e/tests/helpers/fake-llm.ts`, `agents.md`, `docs/**`.
- **Вид**: PASS (средний уровень: `/essays`, `/essays/:id` в статусах draft/submitted/reviewed/failed, диалоги темы и лексики, 390/768/1440 light+dark: axe 0 critical/serious, скролл 0, зоны ≥36×36, ровно один `h1`, длинные текст/feedback/ошибки переносятся).
- **E2E**: `e2e/tests/essays.spec.ts` — 14 тестов (11 API + 3 UI; 2 скипа без фейкового LLM); итоговый прогон `essays + progress-drills + cards-srs`: 22 passed, 0 failed, 2 skipped. Падение UI-кейса оказалось `waitForLoadState('networkidle')` (Vite HMR держит websocket) + два замаскированных strict-mode нарушения — исправлены в тесте.
- **Не проверено на стенде**: сценарии с живого/фейкового LLM (тема от репетитора, разбор с отзывом, кандидаты лексики из сочинения) — `OPENROUTER_API_KEY` пуст; команда запуска с фейком — в `docs/testing.md`.
- **Docs**: обновлены (новый `docs/areas/essays.md`, `docs/areas/{backend-api-structure,backend-modules,database-structure,database-entities-learning,errors,lexemes,llm,frontend-structure,chat}.md`, `docs/testing.md`, `docs/tutor/*`, `agents.md`).
- **Коммит**: `c97ed35`.
- **Проверка**: `tsc`/`vue-tsc` — 0 ошибок; миграция накатывается; curl-проверки (список, создание, PATCH, 400 на коротком, submit → submitted, 503 темы и лексики без модели); e2e 22 passed.
