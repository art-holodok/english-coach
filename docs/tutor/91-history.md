# 91 · История состояния (архив «До этого»)

Вынесено из `90-state.md` (было > 300 строк): здесь прежние блоки «Обновлён / До этого»,
чтобы «эстафетная палочка» оставалась короткой. Свежие записи — в начале `90-state.md`,
подробный журнал по датам — `50-risks-and-questions.md`, задачи — `../tasks/done/`.

Читать при раскопках «когда и почему это появилось». Актуальное состояние — только `90-state.md`.

---

> До этого, 2026-12-13 — **контраст плейсхолдеров и «два `Esc`» в подсказках тем**
> (`01_placeholders_contrast_and_esc`): плейсхолдеры полей давали 2.63:1 в светлой теме и
> 3.74:1 в тёмной (норма `DESIGN.md` §2 — 4.5:1). Правка — слой роли, а не компонентов: токен
> `--ui-text-dimmed` в `main.css` теперь `slate-600` (светлая, 7.58:1 на панели, ≥ 6.78:1 на
> остальных светлых поверхностях) и `slate-400` (тёмная, 6.79:1 на своём фоне поля, минимум
> 5.52:1 на `surface-row`); на наборах `fill-pine`/`fill-plum` роль поднята до `slate-300`
> (там же, где `--ui-text-muted`). Основной текст и `--ui-text-muted` не тронуты —
> плейсхолдер остался приглушённым. В форме профиля (`ProfileForm.vue`) добавлена `Esc`-ловушка:
> при открытом списке тем `Esc` гасится на поле (`preventDefault` + `stopPropagation`) и
> закрывает только список, панель — вторым нажатием; стрелки/`Enter` не затронуты.
> e2e: `settings.spec.ts` +1 кейс (контраст плейсхолдера в двух темах — палитра команд и пустое
> поле витрины `/design`, через `getComputedStyle(el, '::placeholder')`, плюс контроль, что
> значение поля и `text-muted` остались AA), `chat-sessions-profile.spec.ts` +1 кейс («два `Esc`»);
> итого в спеках 9 и 13 кейсов.
> Доки: `DESIGN.md` §2/§3/§6.1/§8, `areas/frontend-structure.md`, `areas/chat.md`, `testing.md`.
> Код: `apps/frontend/app/assets/css/main.css`, `apps/frontend/app/components/chat/ProfileForm.vue`,
> `e2e/tests/{settings,chat-sessions-profile}.spec.ts`.

> До этого, 2026-12-13 — **на прод выложены все правки 12 декабря, модель общения на проде
> переключена, список моделей почищен**. Выложено по процедуре `70-runbook.md` §8
> (`rsync` + `docker compose up -d --build`, без git на сервере): в проде теперь быстрый уход
> с `429`, кулдаун модели 60 с, чистый каталог, а также настройки (модель общения в «Занятиях»,
> типографика, сводка вида), шапка с названием 16px и форма частых ошибок без обязательного
> примера. В `docker/env` на сервере (копия `env.bak.20261213-090227`) `LLM_MODELS` приведён
> к рабочим моделям: `nvidia/nemotron-3.5-super-vl:free`, `nemotron-3.5-lightning`, `nemotron-3-ultra-550b-a55b`,
> затем gemma запасом; `meta/muse-ember-1.1:free` убран. В `/settings` на проде модель общения
> была `google/gemma-4-31b-it:free` (429 у провайдера) — переключена на
> `nvidia/nemotron-3.5-super-vl:free` (`brain` уже был такой). Живая проверка после выкладки:
> `GET /api/llm/health` — `ok: true` (super-vl 2417 мс, lightning 371 мс, ultra 698 мс; обе gemma — `ok: false`/429),
> реплика в занятии — `model=nvidia/nemotron-3.5-super-vl:free status=ok ms=1368` против 5,4–6,4 с
> до выкладки; домен `/healthz` и `/login` — 200, контейнеры `healthy`, миграции 13/13,
> `ui:check:prod` — 2/2 без ошибок, `design:check:prod` — 0 критичных a11y (18 конфигураций;
> 6 «проблем» — известные замечания витрины `/design` и декоративные круги за экраном).
> Побочно: локальный стенд разработки живёт без ключа OpenRouter (`apps/backend/.env`,
> `OPENROUTER_API_KEY=`), поэтому занятия на нём падают сразу — это конфигурация стенда, не код;
> старый `LLM_MODELS` в этом файле (llama-3.3-70b/gemma-2-9b/qwen-2.5-72b) — все три `404` у провайдера.
> Следующая пачка задач заведена в `tasks/index.md` (этапы 4–6: продуктивное повторение,
> офлайн-повторения, сочинения). Контраст плейсхолдеров и `Esc` в подсказках тем
> (`01_placeholders_contrast_and_esc`) — сделаны, см. блок выше.

> До этого, 2026-12-12 — **пример частой ошибки стал необязательным, тема
> подсказывается из журнала** (`profile_error_examples_optional`): в форме профиля строка
> «Частые ошибки» больше не требует и тему, и пример — достаточно темы (`example` пустой).
> Бэкенд: `ProfileErrorDto.example` — `@IsOptional` + `@MaxLength(200)` без `@MinLength`
> (`kind` по-прежнему 1..40 и обязателен), `ProfileService.update()` фильтрует строки только
> по `kind`, `readErrors()` хранит запись с пустым примером; `PromptService` пишет тему без
> примера строкой `• артикли (замечено 02.01.2026)` — без пустых кавычек. Фронт
> (`components/chat/ProfileForm.vue`): поле «Тема» — `UInputMenu mode="autocomplete"` с
> подсказками из `GET /api/progress` (один запрос на открытие формы: темы с `events > 0`
> и не `closed`, порядок фокус → `problem` → `improving`, русские `labelRu`, до 12 пунктов,
> занятые в других строках исключены; сбой или пустой журнал — пустой список, форма
> работает как ручной ввод), поле «Пример (необязательно)», вместо «нужны и тема, и
> пример» — «есть пример без темы — впишите тему» (отбор — `utils/chat.ts`,
> `profileTopicSuggestions`).
> e2e `chat-sessions-profile.spec.ts` — 12 кейсов (9 API + 3 UI): API-кейс темы без примера
> (`example` нет/пустой/trim, границы 200/201, `400` без темы) и два детерминированных
> UI-кейса подсказок через `page.route`-стабы `/api/profile`/`/api/progress` (подсказки,
> выбор, своя тема и 390); попутно починен хелпер `waitForHydration` — он ждал
> `#__vue_app__` до гидрации, и первый клик молча проглатывался (теперь ждёт
> `isHydrating === false`). Прогоны: 12/12, repeat-each=2 — 24/24, `progress-drills` +
> `error-tracking` — 13/13. Доки: `areas/{chat,errors,frontend-structure}.md`, `testing.md`. Код: `apps/backend/src/profile/{dto/update-profile.dto.ts,profile.service.ts}`,
> `apps/backend/src/chat/prompt.service.ts`, `apps/frontend/app/components/chat/ProfileForm.vue`,
> `apps/frontend/app/utils/chat.ts`, `e2e/tests/chat-sessions-profile.spec.ts`.
>
> До этого, 2026-12-12 — **название раздела в шапке крупнее**
> (`header_section_title_size`, только фронтенд): название текущего раздела в шапке-панели
> было `text-sm` (14px), и шапка читалась как служебная строка, а не как заголовок экрана.
> Теперь `text-base font-medium leading-5` (16px при строке 20px) в обеих ветках рендера
> `layouts/app.vue` (`UTooltip` с описанием раздела и без него). Межстрочный интервал
> задан **вместе** с размером: у `text-base` по умолчанию `leading-6` (24px), и шапка
> выросла бы до 58px — с `leading-5` строка остаётся 20px и инвариант **54px** держится
> (название 20px + дата `text-xs` 16px = 36px контента). Дата не увеличивалась и на `<sm`
> по-прежнему скрыта, `truncate` и `tabindex="0"` у триггера подсказки не тронуты,
> `h1` остаётся один и в контенте. e2e `shell-rail.spec.ts`: ассерты `getComputedStyle`
> (`font-size` ≥ 16, `line-height` ровно 20, `font-weight` ≤ 600) по всем шести разделам
> вместо проверки по классам + хелпер «одна строка и не обрезано, внутри шапки»
> (`Range.getClientRects` для числа строк, `scrollWidth`/`clientWidth` против многоточия,
> прямоугольник внутри шапки) на 1440 и отдельный кейс на 390. Попутно test-fixer нашёл
> предсуществующий артефакт стенда: dev-бейдж `nuxt-error-overlay-badge` (плагин `my-bad`)
> добавляет ровно +1px к `documentElement.scrollHeight` на любой странице (и на `/login`
> то есть — это стенд, не раскладка); `hideDevOverlay` теперь прячет и его, тот же фикс
> внутри `expectPageFitsViewport` в `today-home.spec.ts`, инварианты остались строгими
> (`scrollHeight === innerHeight`, без допуска в 1px). Прогон `shell-rail` +
> `page-titles` + `today-home` — 25 тестов зелёные. Доки: `DESIGN.md` §«Оболочка»,
> `testing.md`, `areas/frontend-structure.md` §«Шапка». Код — фронтенд:
> `layouts/app.vue`, `e2e/tests/shell-rail.spec.ts`, `e2e/tests/today-home.spec.ts`.

> До этого, 2026-12-11 — **сводка текущего вида в «Настройках»**
> (`settings_appearance_summary`, только фронтенд): блок «Внешний вид» на `/settings`
> занимал полэкрана, а внутри были только заголовок, описание и одна кнопка. Теперь
> под описанием — `components/settings/AppearanceSummary.vue`: компактная живая сводка
> чипами «профиль (имя активного или «Чистые темы») · тема (Светлая/Тёмная) · акцент ·
> заливка + плотность % · фон (режим и, если выбран, узор/цвет/фото) · шрифт» и бейдж
> «черновик» (`warning`/`subtle`, подпись словами) при несохранённых правках. Компонент
> только читает `useThemeProfile()`/`useThemeMode()` (состояние в `useState`, заполнено
> SSR), поэтому сводка обновляется сама после закрытия панели — без запросов; контролы
> вида не дублируются, кнопка «Открыть настройки вида» по-прежнему открывает штатную
> `ThemePanel` (D30), все подписи — из `utils/theme-tune.ts` (плотность — `fillDensityOf`).
> У секции `self-start` (не растягивается по высоте соседнего «Аккаунта»), чипы —
> `UBadge size="lg"` (14px), потому что несут значение: глобальный `ui.badge` остаётся
> 12px для меток (`DESIGN.md` §3). Приёмка вида PASS после одной итерации (первый FAIL —
> чипы 12px): 390/768/1440 × light/dark, axe 0 critical/serious, скролла нет; высота
> секции 167–201px на 1440, 224–258px на 390. e2e `settings.spec.ts` +2 UI-кейса: сводка
> и «черновик» живьём из панели, компактность и 390; активный профиль через API + cookie
> `theme_profile` и «Вернуть чистые темы» (при полном лимите — `test.skip`, профиль
> удаляется в `finally`); прогон `settings` + `theme-profiles` — 25 тестов зелёные.
> Доки: `areas/frontend-structure.md`, `testing.md`, `DESIGN.md` §3/§4. Код:
> `pages/settings.vue`, `components/settings/AppearanceSummary.vue`,
> `e2e/tests/settings.spec.ts`.
>
> До этого, 2026-12-11 — **типографика экрана «Настройки»**
> (`settings_typography_readability`, только фронтенд): `/settings` читался как
> «мелкий служебный текст» — заголовки блоков были 14px, почти все пояснения 12px.
> Теперь `h2` пяти блоков — `text-base` (16px, вес остаётся `font-medium`), описания
> под ними — `text-sm` (14px), пояснения в `components/settings/`
> (`CardsLimit`, `LlmModels`, `ChatMode`, `PasswordForm`) — `text-sm`, строки аккаунта
> «Логин»/«Роль» — `text-base` (значение `font-medium`). `UAlert` не тронут (размеры
> штатные), произвольных `text-[13px]` и локальных `font-size` нет: только ступени
> `DESIGN.md` §3, где теперь зафиксирована граница — заголовок блока 16px, ничего
> мельче 14px в основном тексте. Сетка не поехала: на 1440 по-прежнему две колонки,
> на 390 текст переносится, горизонтального скролла нет. e2e `settings.spec.ts`
> расширен двумя UI-кейсами: вычисленный `font-size` `h2`/описаний по пяти блокам
> (`#<id> + p`) и «ничего мельче 14px внутри `main`» + пояснения компонентов и строки
> аккаунта 16px — по `getComputedStyle`, не по классам; прогон
> `settings` + `design-surfaces` — 11 тестов зелёные. Доки: `DESIGN.md` §3,
> `testing.md`. Код — фронтенд: `pages/settings.vue`,
> `components/settings/{CardsLimit,LlmModels,ChatMode,PasswordForm}.vue`,
> `e2e/tests/settings.spec.ts`.
>
> До этого, 2026-12-11 — **модель общения переехала в блок «Занятия»**
> (`settings_chat_model_in_lessons`, только фронтенд): на `/settings` селект
> «Модель для общения и заданий» (`settings.llm.chat`) теперь стоит рядом с
> кнопками режима «Разбор»/«Свободный разговор» в компоненте
> `components/settings/ChatMode.vue` (props `chat`, `catalog`) и сохраняется своей
> кнопкой «Сохранить модель общения» — `PATCH { llm: { chat } }`. В блоке «Модели»
> (`LlmModels.vue`) осталась только «Основная модель» (`settings.llm.brain`) с
> кнопкой «Сохранить основную модель» (`PATCH { llm: { brain } }`); второй селект
> общения со страницы убран, чтобы одна настройка не жила в двух местах. Оба
> `PATCH` частичные: смена модели не сбрасывает режим занятий и вторую модель, а
> режим по-прежнему сохраняется сразу кликом. Описания блоков и `accountLinks`
> (меню профиля в `layouts/app.vue`) переписаны: модель общения — часть занятий,
> «Модели» — модель разбора/лексики. e2e `settings.spec.ts` переписан под новую
> раскладку: селекты ищутся каждый в своей секции, контрол общения проверяется на
> единственность, имена кнопок различимы, тела PATCH снимаются с запросов и равны
> ровно `{ llm: { chat } }` и `{ llm: { brain } }`, значения переживают перезагрузку
> (4 теста зелёные). Доки: `areas/frontend-structure.md` §«Раздел «Настройки»»,
> `testing.md`. Код — фронтенд: `pages/settings.vue`, `components/settings/ChatMode.vue`,
> `components/settings/LlmModels.vue`, `layouts/app.vue`.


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
