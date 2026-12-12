# 91 · История состояния (архив «До этого»)

Вынесено из `90-state.md` (было > 300 строк): здесь прежние блоки «Обновлён / До этого»,
чтобы «эстафетная палочка» оставалась короткой. Свежие записи — в начале `90-state.md`,
подробный журнал по датам — `50-risks-and-questions.md`, задачи — `../tasks/done/`.

Читать при раскопках «когда и почему это появилось». Актуальное состояние — только `90-state.md`.

---

> До этого, 2026-12-11 — **устойчивость моделей LLM** (`llm_chat_model_resilience`):
> жалоба «приходит `llm_unavailable`, ответ после долгой паузы» разобрана. `DEFAULT_CHAT_MODEL`
> (и `settings.llm.chat` по дефолту) — `nvidia/nemotron-3.5-super-vl:free` вместо
> `google/gemma-4-31b-it:free` (та отвечала `429 temporarily rate-limited upstream`
> на каждом повторе: каждое сообщение начиналось с 5–6 с ожидания). В каталоге
> `meta/muse-ember-1.1:free` заменён на `nvidia/nemotron-3.5-lightning:free` (с
> `reasoning: { enabled: false }` первый отдавал `400 Reasoning is mandatory`); правило
> каталога — «только совместимые с отключёнными рассуждениями», пять моделей.
> `llm.client.ts`: `429` у первой (явной) модели — максимум один короткий повтор
> (пауза ≤ 0.5 с, `Retry-After` обрезается до 500 мс), затем сразу следующая модель;
> `5xx`/сеть — прежние 3 ретрая. Кулдаун модели после `429` на 60 с (`Map<model, untilMs>`
> в `LlmClient`), фильтруется в `resolveModels()`; если остыли все — перебор по полному
> списку, `llm_unavailable` — только после перебора. `GET /api/llm/health` — прежняя форма
> плюс необязательная `catalog: [{ id, ok, ms, error?, inModels, cooling }]`, пинг точный
> (`exactModel`), кэш 60 с; `npm run llm:ping` печатает строку про модели в кулдауне.
> `docker/env.tutor.example` и `docs/areas/env-vars.md` сверены с рабочими free-моделями.
> e2e — новая `llm-catalog-resilience` (2 API-кейса: снятой модели нет в каталоге и её
> нельзя вернуть через `PATCH /settings`, секция `catalog` health = каталог `/api/settings`);
> прогон 20 зелёных (`llm-catalog-resilience` 2, `llm-health` 5, `settings` 4,
> `chat-sessions-profile` 9). Кулдаун и «один повтор при 429» — ручная живая приёмка.
> Доки: `areas/llm.md`, `areas/env-vars.md`, `areas/backend-api-structure.md`,
> `tutor/70-runbook.md` §8, `tutor/50-risks-and-questions.md` (R20), `testing.md`.
>

> До этого, 2026-12-11 — **этап 2 выложен на прод и принят живьём**
> (`deploy_stage2_acceptance`): rsync + `compose up -d --build`, все три контейнера
> `healthy`, накатились все миграции (13 записей в `migrations`), в `docker/env`
> на сервере заданы `LLM_MODELS` (пять free-моделей каталога, порядок = приоритет)
> и `LLM_DAILY_TOKEN_LIMIT=200000` (`OPENROUTER_API_KEY`, `LLM_PROXY_URL`,
> `docker/volumes` не тронуты). Работает на реальном провайдере: занятия потоком
> (~5,4 с до полного ответа), `/api/translate` — 5,0 с свежий и 77 мс `cached: true`
> на повторе, лексика из занятия (6 кандидатов с реальными предложениями), разбор
> ошибок (`distill_jobs` в `done`, 8 событий, тема `articles` в фокусе), отработки
> (`drilledToday: true`), `/api/progress` с частотой и трендом. Секреты не утекли:
> в логах нет `excerpt` и ключа, в образе frontend ключа нет. Проверки: `healthz` →
> `ok`, `ui:check:prod` — 2 страницы без ошибок консоли, `design:check:prod` —
> 18 конфигураций, 0 критичных a11y.
> **Грабля приёмки (фикс `bf95036`):** free-модели каталога «думающие» — при малом
> `max_tokens` весь лимит уходил в reasoning (`finish_reason=length`, `content`
> пустой), перевод и дистилляция падали; плюс провайдер даёт `429 temporarily
> rate-limited upstream` на gemma. В шлюзе теперь `reasoning: { enabled: false }`
> в каждом запросе и перебор `[явная модель из `/settings`, …`LLM_MODELS`]` с `warn`
> при 429 (R20/R21). **Следующий шаг — этапы 3+ по `40-scope.md`** (упражнения,
> сочинения, планировщик) — блокер «приёмка этапа 2» снят.
> Доки: `areas/llm.md`, `areas/env-vars.md`, `tutor/70-runbook.md` §8.
>
> До этого, 2026-12-11 — перевод предложения и абзаца в читалке
> (`reader_sentence_paragraph_translation`, D31): новый модуль `translation` с
> `POST /api/translate` (JWT, тело `{ kind: 'sentence'|'paragraph', text }`,
> ответ **200** `{ translation, cached, model }`, `text` 1..4000, ошибки DTO — `400`
> по-русски), кэш в БД — миграция `AddTranslations` (таблица `translations`, ключ
> `sha256(kind + text + model)`, попадание — `cached: true` без расхода токенов),
> модель — `settings.llm.chat` (+ один повтор на дефолтной при 404), промпт с
> защитой от инъекций и `temperature: 0`, коды шлюза → `503`/`429`/`502`.
> Фронт: `app/utils/translation.ts` (типы + клиентский кэш сессии), действие
> «Перевести предложение»/«Скрыть» в `WordPopover.vue`, кнопка «Перевести абзац»
> и слот перевода в `TextBody.vue` (hover на десктопе, всегда с клавиатуры и на
> телефоне). Внешние MT-сервисы (DeepL/MyMemory/Google/LibreTranslate) не
> подключаем — записано решением D31. e2e: новая `reader-translation` (4 кейса),
> в `reader-word-lookup` обновлено устаревшее ожидание (кнопка активна).
> Живая приёмка (2026-12-11, после выкладки): 5,0 с свежий перевод и 77 мс
> `cached: true` на повторе — сценарий закрыт.
> Доки: `areas/llm.md`, `areas/books.md`, `areas/lexemes.md`,
> `areas/backend-api-structure.md`, `areas/database-entities-learning.md`,
> `tutor/10-decisions.md`, `testing.md`.
>
> До этого, 2026-12-11 — лексика из занятия (`chat_lexeme_extraction`): новая
> ручка `POST /api/sessions/:id/lexeme-candidates` (JWT) читает занятие, зовёт
> `settings.llm.brain` (`purpose: 'extract'`) и отдаёт до 10 кандидатов — слова и
> чанки 2–4 слова с переводом и **реальным** предложением-контекстом; в `lexemes`
> ничего не пишет (сохранение — по одному `POST /api/lexemes`), `exists`/`deleted`
> считает сервер по ручным словам. Коды шлюза → `503`/`429`/`502`, пустой результат —
> `200` + `emptyReason`. Фронт: кнопка «Лексика из занятия» в шапке `/chat/:id`,
> диалог предпросмотра (`UDrawer`/`UModal`) с чекбоксами, правкой перевода и контекста,
> счётчиком и частичным отказом, тост «Добавлено N, уже было M». e2e
> `chat-lexeme-extraction` (6 кейсов). Живая приёмка (2026-12-11): 6 кандидатов
> с реальными предложениями из диалога — сценарий закрыт.
> Доки: `areas/chat.md`, `areas/lexemes.md`, `areas/llm.md`,
> `areas/backend-api-structure.md`, `testing.md`.
>
> До этого, 2026-12-11 — раздел «Настройки» и выбор моделей LLM
> (`settings_page_llm_model`): новая страница `/settings` (повторение, занятия, модели,
> аккаунт, вход в штатную панель вида), вход — пункт меню профиля; каталог 5
> бесплатных моделей живёт в коде (`llm-catalog.ts`), выбор — в `settings.llm`
> (`brain`/`chat`) с валидацией и санитизацией; чат и дистилляция берут модель из
> настроек, `404` провайдера → `llm_model_unavailable` + повтор на дефолтной модели;
> e2e `settings` (4 кейса); принято живьём 2026-12-11. Доки: `areas/llm.md`,
> `areas/env-vars.md`, `areas/frontend-structure.md`, `testing.md`.
>
> До этого, 2026-12-08 — оболочка и заголовки разделов по решению владельца
> (без очереди задач, правка напрямую): рейл на `lg+` снова живёт в двух состояниях —
> 240px с подписями и 64px только с иконками (`icons`), переключают шеврон на строке
> «Разделы» и `Cmd/Ctrl+B`, состояние в cookie `shell_rail` (`expanded`/`icons`) с
> SSR-применением (чужое/старое значение = `expanded`); в свёрнутом виде подписи —
> `sr-only` + тултипы справа, бейдж «скоро» скрыт, профиль — только аватар, пункты
> центрированы при высоте 36px; третьего состояния («спрятать») нет. Шапка стала
> **панелью** (`surface-panel px-4 py-2`, 54px, одинаковая высота на всех разделах).
> Описание раздела убрано из первого абзаца страниц и живёт подсказкой у названия в
> шапке (`description` в `utils/app-nav.ts` — один источник; наведение и фокус с
> клавиатуры), кнопки действий раздела остались строкой над контентом. e2e обновлены:
> `shell-rail` (10 кейсов: сворачивание, cookie+SSR, тултипы, одинаковая высота шапки),
> `page-titles` (скрытый `h1`, описания в контенте нет, подсказка с текстом из
> `app-nav.ts`), `dictionary` (готовность экрана — по кнопке, не по описанию);
> `DESIGN.md` §4/§5 и `docs/areas/frontend-structure.md` синхронизированы.
>
> До этого (2026-12-03…2026-12-08) — проходы, уже закрытые и лежащие в `tasks/done/`:
> оболочка и заголовки разделов (`01_mockup_shell_layout`, `pages_single_title`, `shell_rail`),
> «Дашборд» по макету (`today_home_mock`, `week_activity_home_only`), 12 правок владельца,
> профили вида на сервере (D30, `03_theme_profiles_server`), визуальные эталоны,
> «Прогресс» и мини-отработки (D29, `progress-drills`). Разбор по датам — `git log`,
> `tasks/done/` и журнал в `50-risks-and-questions.md`.
