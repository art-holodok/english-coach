# Testing — e2e, ui-check, design-check

Один файл про все проверки: как запускать, как писать тесты, чем смотреть страницы.

## Что есть

| Тип | Инструмент | Где | Статус |
|---|---|---|---|
| E2E | Playwright | `e2e/tests/` | ✅ работает |
| Визуальный эталон (скриншоты) | Playwright `toHaveScreenshot` | `e2e/tests/design-visual.spec.ts`, `npm run test:visual` | ✅ |
| UI-проверка страниц | `scripts/ui-check.mjs` | `npm run ui:check:*` | ✅ |
| Вид + доступность | `scripts/design-check.mjs` (axe-core) | `npm run design:check:*` | ✅ |
| Unit / integration | — | — | ❌ нет (осознанно: один пользователь, ценность в сквозных сценариях) |

Правила написания UI-кода, которые проверяет design-check, — в `DESIGN.md`.

## Запуск e2e

Сервисы поднимает владелец (`npm run dev`) **или основной агент**, когда нужна живая проверка (e2e, `design:check`, `ui:check`).
Кто что запускает: прогон e2e — `test-runner` (или основной агент), починка упавших — `test-fixer`, вид — `design-tester`
(аудит UX/UI — `design-reviewer`, стилевой слой — `design-guard`); `code-solver` и `e2e-writer` тесты не запускают и стенд не поднимают.

Запуск стенда агентом:

```bash
ss -ltnp | grep -E ':(3000|3001)'    # уже подняты? используем их, не перезапускаем
export NO_PROXY='localhost,127.0.0.1,::1' no_proxy='localhost,127.0.0.1,::1'
npm run dev:log                       # лог: logs/frontend.log, logs/backend.log
```

За собой — погасить (`npm run kill:*` или по PID из `logs/*.pid`) или явно сказать, что осталось работать.

```bash
npm run dev            # пользователь: backend :3001 + frontend :3000

npm run test:e2e                                                          # все тесты
npm run test:e2e -- e2e/tests/basic.spec.ts                               # один файл
npm run test:e2e -- reading-library                                       # по подстроке пути (библиотека книг/читалка)
npm run test:e2e -- reader-word-lookup                                    # словарь слов и поповер перевода
npm run test:e2e -- cards-srs                                             # карточки: очередь, FSRS-оценки, настройки, экран /cards
npm run test:e2e -- dictionary                                            # словарь: ручное добавление, дедупликация, поиск, правка/удаление, экран /dictionary
npm run test:e2e -- llm-health                                            # шлюз к LLM: GET /api/llm/health (401, форма ответа, кэш, нет утечки ключа)
npm run test:e2e -- chat-sessions-profile                                  # занятия с репетитором: профиль, сессии, SSE-поток, экран /chat
npm run test:e2e -- error-tracking                                         # учёт ошибок: /api/progress*, справочник тем, журнал, фокус, сочинение, read-only уровень
npm run test:e2e -- progress-drills                                        # прогресс и отработки: /api/drills*, тумблер chat.coaching, topics[] витрины, экран /progress
npm run test:e2e -- shell-rail                                             # оболочка: три состояния рейла (256/64/0), cookie `shell_rail` + SSR, hover/Tab-раскрытие, ⌘K, мобильный drawer на 390, виджет недели только на `/`
npm run test:e2e -- page-titles                                            # заголовки: один `h1` + описание в пяти разделах, `title` «<Раздел> · <бренд>»
npm run test:e2e -- today-home                                             # «Сегодня»: приветствие и 4 показателя, план, занятия, слово дня, «что подтянуть», вид гостя
npm run test:e2e -- design-surfaces                                        # поверхности: UCard = панель, строка и её ховер, тёмная тема, рабочие экраны
npx playwright test --config=playwright.config.mts --grep "pattern"        # по имени теста
npm run test:e2e:ui                                                       # UI-режим
npm run test:visual                                                       # визуальный эталон: 6 снимков (раздел «Визуальный эталон»)
```

Конфиг — **корневой** `playwright.config.mts` (`testDir: ./e2e/tests`, `workers: 1`,
`globalSetup: ./e2e/global-setup.ts`, headless chromium, трейсы/скриншоты при падении → `test-results/`).
Файл `e2e/playwright.config.ts` — легаси, `npm run test:e2e` его не использует.

## Структура

```
e2e/
├── .env               # режим браузера, адреса, креды админа (не в git)
├── global-setup.ts    # проверка backend, нормализация пароля админа
├── fixtures.ts        # connectedBrowser/connectedPage: CDP или headless по env
└── tests/
    ├── basic.spec.ts            # 4 кейса: вход в админку → создание пользователя → счётчик на публичной → выход компактной иконкой в строке профиля
    ├── app-opens.spec.ts        # счётчик открытий: запись и статистика
    ├── reading-library.spec.ts  # книги: загрузка EPUB/FB2/битого файла, главы, прогресс, удаление + UI библиотеки и читалки
    ├── reader-word-lookup.spec.ts # словарь слов (lexemes API) + UI «клик по слову → перевод → в словарь»
    ├── cards-srs.spec.ts        # карточки: две карточки на слово, FSRS-оценка и идемпотентность, лимит новых, настройки + UI /cards
    ├── dictionary.spec.ts       # словарь: ручное слово (201/200 + `existing`), поиск/фильтры/сортировка, PATCH без сброса FSRS, удаление, пределы ввода + UI /dictionary
    ├── llm-health.spec.ts       # шлюз к LLM: 401 без JWT/с мусорным токеном, форма ответа health, только `:free`, кэш 60 с, отсутствие ключа в ответе
    ├── chat-sessions-profile.spec.ts # занятия: профиль (идемпотентный GET, частичный PATCH, read-only `level`, 400), сессии (список/переименование/мягкое удаление), SSE-поток реплики, UI `/chat` и `/chat/:id`
    ├── error-tracking.spec.ts   # учёт ошибок и прогресса: 401, справочник тем, витрина и её идемпотентность, фокус, журнал с листанием, `POST /api/progress/essay` (202), read-only `level` в `PATCH /api/profile`
    ├── progress-drills.spec.ts  # прогресс и отработки: 401 на `/api/drills*`, задания без эталона, границы `topic`, проверка попытки с идемпотентностью и событиями `drill`, `/api/drills/today`, `topics[]` в витрине, тумблер `chat.coaching`, экран `/progress`
    ├── shell-rail.spec.ts       # оболочка (7 кейсов): рейл 256/64/0, cookie `shell_rail` и SSR-разметка, кнопка раскрытия (hover + Tab), ⌘K/Ctrl+K, мобильная полоса и drawer на 390, «Активность за неделю» только на `/`
    ├── page-titles.spec.ts      # заголовки разделов: ровно один `h1` + одно описание на пяти страницах, `title` «<Раздел> · <бренд>» (и на клиентском переходе)
    ├── today-home.spec.ts       # «Сегодня» (6 кейсов): приветствие по времени суток + 4 показателя (сверка с API), план, занятия, слово дня (пусто/непусто), «что подтянуть», вид гостя
    ├── design-surfaces.spec.ts  # поверхности (4 кейса): значения токенов, `UCard` = панель на витрине, строка `.surface-row` и её ховер, тёмная тема, обход рабочих экранов
    ├── design-visual.spec.ts    # визуальный эталон (6 снимков): `/` 390+1440 × light/dark, `/cards` 1440 light, `/design` 1440 light; маски только на динамику, diff → падение
    ├── design-visual.spec.ts-snapshots/  # эталоны `.png` — в git, пересоздаются `npm run test:visual:update`
    └── helpers/
        ├── book-fixtures.ts     # генераторы EPUB/FB2/битого архива/.txt в памяти — без файлов на диске
        └── dict-fixtures.ts     # есть ли офлайн-словарь и нужные слова в `.idx`/`.syn`
```

`basic.spec.ts` — 4 кейса, все браузерные: вход в админку → создание пользователя →
счётчик на публичной → выход компактной иконкой в строке профиля (`admin_logout_compact`).
В четвёртом текстовой кнопки «Выйти» нет — имя даёт только `aria-label="Выйти"`, поэтому
локатор — роль + доступное имя (а `textContent` пуст); зона ≥ 36×36, иконка правее логина на
той же линии, клик → `/login`, повторный `/admin` редиректит; проверка на 1280 (ниже `lg` — drawer).

В `reading-library.spec.ts` API-часть (axios) идёт всегда, браузерная — только при
`E2E_USE_BROWSER=true` (иначе `describe.skip`: фикстура `connectedPage` бросает
исключение до проверки условий). Каждый прогон загружает свои книги с уникальным
названием (`RUN_ID`) и удаляет только их — от библиотеки в dev-БД тест не зависит.

`llm-health.spec.ts` — чистый API (axios к backend), браузер не нужен: у шлюза к LLM ещё
нет UI. Спека **не требует живого провайдера**: без `OPENROUTER_API_KEY`/`LLM_PROXY_URL`
health отвечает `ok:false` — не падение. Проверяется детерминированное: `401` без JWT и с
мусорным токеном, форма ответа (`ok`, `proxyConfigured`, `models[].{id,ok,ms,error?}`,
`budget`), суффикс `:free`, идентичное тело при повторном вызове (кэш 60 с), отсутствие
значения ключа (`sk-or-…`). Имя переменной в тексте ошибки (`OPENROUTER_API_KEY не
задан`) утечкой не считается — см. `docs/areas/env-vars.md`. Таймаут группы 80 с: без
прокси первый ping идёт до ~30 с на модель.

`reader-word-lookup.spec.ts` устроен так же, но у него второй артефакт — словарь.
API-часть (`lexemes`: идемпотентность, список, мягкое удаление, авторизация/
валидация) работает всегда; UI-часть требует `npm run dict:fetch` и слово из
фикстуры — иначе группа пропускается с пояснением (`test.skip`, не падение).

`cards-srs.spec.ts` — 3 кейса: API-цикл карточки (слово → две карточки → `good` → дубль
в окне 5 с → `again` → лимит новых → удаление лексемы, 400/401/404), API-настройки
(`newPerDay`, неизвестные ключи, границы) и UI `/cards`. В dev-БД перед своими карточками
стоят чужие новые, поэтому тест поднимает лимит до 200 и возвращает прежний в `finally`;
`RUN_ID` — в словах и книге.

`dictionary.spec.ts` — 5 кейсов (3 API + 2 UI): ручное добавление с дедупликацией по
`LOWER(text)` и двумя карточками, поиск по слову и переводу + фильтры/сортировка, правка
перевода без сброса FSRS, мягкое удаление слова и его карточек (уходят из очереди и
счётчиков), пределы ввода и 401 без JWT. UI-часть (как в `reader-word-lookup` — только при
`E2E_USE_BROWSER=true`): рейл «Словарь» → `/dictionary`, форма, подсветка дубликата, поиск
с debounce, пустой результат фильтра, фильтры/сортировка в query-параметрах URL с
переживанием перезагрузки, деталь, правка, удаление и `Esc`. Раздел и API — `docs/areas/lexemes.md`.

`chat-sessions-profile.spec.ts` — 9 кейсов (8 API + 1 UI): закрытость без JWT, профиль
(идемпотентный `GET`, частичный `PATCH`, история уровней не чистится, 400 на границах),
занятия (создание с заголовком и без, `limit`/`offset`, `PATCH title`, детали с
сообщениями, мягкое удаление → 404), SSE-поток (`event-stream`, порядок `start` → `delta`…
→ `done`/`error`, реплика ученика сохранена, пустая реплика ассистента не пишется,
`content` 1..8000, `retry` без задвоения), UI (рейл «Занятия» → `/chat`, `/chat/:id`) и
read-only `level` (D29: валидное/`null`/мусор в `PATCH` — 200, уровень и история не
меняются, `goals` сохраняются). Один API-кейс идёт через адрес фронтенда (`BASE_URL/api`,
путь Caddy → Nitro → Nest) и вместе с UI пропускается при `E2E_USE_BROWSER=false`.

**Без живого провайдера** (`OPENROUTER_API_KEY`/`LLM_PROXY_URL` пусты) поток штатно
кончается `error { code: 'llm_unavailable' }` — не падение: тесты — инварианты («реплика
ученика сохранена», «пустой ответ не пишется», «порядок событий»), верные и для `done`, и
для `error`; с ключом спека зелёная без правок. Время до первого токена, качество и
`usage` e2e не проверяют — см. `docs/areas/chat.md` §«Проверка». Данные: занятия помечены
`RUN_ID` и удаляются в `finally`, профиль восстанавливается снимком (история уровней
только дописывается).

`error-tracking.spec.ts` — 7 кейсов, чистый API (axios к backend): ручки не зависят от
экрана (UI `/progress` — в `progress-drills.spec.ts`). Спека **не требует живого
провайдера**: без ключа воркер дистилляции уходит в `llm_unavailable` → ретраи → `failed`,
поэтому ни один тест не ждёт событий в журнале (пустой журнал — норма). Проверяется:
401 на всех `/api/progress*` и на постановке сочинения, справочник тем (≥10, snake_case,
русские подписи, вес 1..5), форма и идемпотентность витрины, правило «фокуса» (≤2 темы,
≥3 уверенных события, коды из справочника), листание/фильтр/границы журнала и 400 на
мусорный query, `POST /api/progress/essay` → 202 + `sourceId`, read-only `level` в
`PATCH /api/profile`. Данные: журнал не наполняется (ручки создания нет), сочинение —
один раз (его `word_count` идёт в знаменатель), профиль — снимком. Устройство — `docs/areas/errors.md`.

`progress-drills.spec.ts` — 6 кейсов (5 API + 1 UI): 401 на всех `/api/drills*`,
задания `GET /api/drills` (≤ 5, **без** `correction`, `eventId`/`templateIndex`,
неизвестная тема — 404, пустой `topic` — 400), проверка попытки (часть ответов неверна
→ события `source='drill'` в журнале, повтор с тем же `startedAt` — тот же ответ без
дублей, верная попытка — `success`, `closed` и отметка в `settings.drills.last`),
`GET /api/drills/today` (тема из `focus` или `null`, `date`/`drilledToday`),
`GET /api/progress` (форма `topics[]`: `status` из трёх значений, `sparkline` из восьми
чисел, `totals.lexemes`/`weekEvents` числами) и тумблер `chat.coaching` (сохраняется и
читается обратно, `drills` клиентом не правится). UI-кейс — `/progress`: сводка или
пустое состояние «мало данных», тема ведёт в `/progress/drill/:topic`, карточка на
«Сегодня» совпадает с API. Промпт чата e2e не читает — режим проверяется по `debug`-логу
(`разбор=on|off`). Вход в `/progress` — только через меню профиля в рейле: клик по
«Меню профиля: …» → пункт «Прогресс» (прямой ссылки в навигации нет, D29).
Устройство — `docs/areas/errors.md`, `docs/areas/chat.md`.

`shell-rail.spec.ts` — 7 UI-кейсов (`E2E_USE_BROWSER=true`, иначе `describe.skip`): дефолт
256px, нет `header`, контент от верха, `nav[aria-label="Разделы приложения"]`, «Найти» с
`aria-keyshortcuts`, `ThemeToggle` 36×36; шеврон `[data-rail-toggle]` → 64px и подписи в
`sr-only`; cookie `shell_rail` и SSR-разметка (`aside#app-rail` с `lg:w-16` до гидрации);
«Скрыть» → 0px + `visibility: hidden`, зона 12px у левого края и кнопка «Показать меню» по
hover и по Tab (`focus-visible`), после раскрытия фокус на шевроне; «Найти» и Ctrl+K — одна
палитра; на 390 полоса ≤ 44px без названия раздела, гамбургер — drawer 256px независимо от
cookie. Седьмой кейс — «Активность за неделю» только на главной: на `/` один `h2`, «N откр.»
в одной строке с названием (строки «Сегодня:» нет), шапка ≤ 32px, ровно один `role="img"` с
`aria-label` «Открытий за неделю: N, сегодня: M»; на `/chat`, `/cards`, `/reading`,
`/dictionary`, `/progress` виджета нет ни в контенте, ни в рейле. Правила держат
`layouts/app.vue`, `DESIGN.md` §«Оболочка» и `docs/areas/frontend-structure.md`.

`page-titles.spec.ts` — 2 UI-кейса (`E2E_USE_BROWSER=true`, иначе `describe.skip`) и
один запрос `GET /api/branding`: в пяти разделах ровно один `h1`, единственный `<p>` в
`header` — описание (не «Раздел» и не дубль имени), `title` = «<Раздел> · <бренд>» у
каждого свой, в т.ч. после клика по рейлу (title обновляет страница, не лейаут). Бренд —
из `/api/branding` с дефолтом `useBranding()`; ритм 8/16px и axe — не здесь, а
`design:check`. Вложенные экраны (`/reading/:id`, `/chat/:id`, `/progress/drill/:topic`)
не покрыты: их title требует данных. Правило — `DESIGN.md` §4 и `docs/areas/frontend-structure.md`.

`today-home.spec.ts` — 6 UI-кейсов «Сегодня» (только при `E2E_USE_BROWSER=true`, иначе
`describe.skip`), смешанный стиль: ожидаемые числа — из тех же API, что читает страница
(`queue.due`+`newRemaining`, `totals.lexemes`, `sessions.weekCount`), хардкод запрещён
(в dev-БД живые данные владельца). Покрыто: приветствие по часу суток + 4 показателя;
план (реальное повторение, две заглушки «скоро», «Весь план» выключена); последние
занятия (создано через `POST /api/sessions`, «Все занятия» → `/chat`); слово дня — обе
ветки через `POST`/`GET /api/lexemes/word-of-day` (пусто — заглушка и «Добавить слово»);
«Что подтянуть»; гость видит публичную карточку, а не дашборд. Данные удаляются в `finally`.

`design-surfaces.spec.ts` — 4 UI-кейса (`E2E_USE_BROWSER=true`, иначе `describe.skip`): значения
токенов в браузере (28 / 16px, у панели только `inset`-слои), `UCard` на витрине `/design`
(радиус/фон/граница как у `.surface-panel`, внешней тени нет), строка `.surface-row` + ховер
`.surface-hover` (фон меняется на `--surface-hover-bg` и возвращается), тёмная тема (панель
отличима от холста, ховер виден) и обход рабочих экранов (`/`, `/cards`, `/dictionary`,
`/progress`, `/chat`, `/admin`, `/admin/files`): ни «панели в панели», ни поверхностей мимо
токена, ни горизонтального скролла. Ожидания — не hex, а **разрешённые браузером значения
токенов** (пробник с `var(--…)` + `getComputedStyle`): поменяется токен — тест поедет за ним.
Жёстко зафиксированы только числа макета (28 и 16). Правило поверхностей — `DESIGN.md` §1.

Граница с `design:check`: по умолчанию скрипт ходит гостем (`/`, `/login`, `/design` без cookie) и
состояний рейла не видит — их закрывают e2e `shell-rail` и `today-home`. С `--auth` он
логинится админом и прогоняет
axe и замер раскладки по авторизованным разделам (`npm run design:check:local:auth`), но
поведение оболочки (bootstrap рейла, hover, палитра команд) по-прежнему держит e2e.

## Визуальный эталон (скриншот-тесты)

Числовые проверки вида (`design-check`: axe, консоль, раскладка) и e2e по ролям/текстам не
видят «съехавший на 4px отступ» или «радиус панели 28px → 16px» — DOM и подписи те же.
Этот слой держит **пиксели**: `e2e/tests/design-visual.spec.ts` сравнивает экран с
эталоном (`toHaveScreenshot`) и падает с diff-картинкой в `test-results/`.

Что покрыто — 6 снимков: `/` вошедшим (390 и 1440, светлая и тёмная; на 390 — вся
страница, на 1440 — вьюпорт), `/cards` вошедшим (1440, светлая) и `/design` гостем
(1440, светлая). Имя файла говорит, что на картинке: `home-1440-dark-linux.png`.

```bash
npm run test:visual            # сравнение (так же идёт в общем прогоне e2e)
npm run test:visual:update     # ОСОЗНАННО перезаписать эталоны (после правки вида)
```

**Маски — только на динамику.** В dev-БД живые данные владельца: числа, даты, названия
занятий, слово дня, столбики активности (число открытий растёт при каждом заходе).
Такие блоки закрыты `mask` (по ролям/тексту: `getByRole('region', { name: 'Показатели дня' })`,
списки в `main`, блоки «Слово дня» / «Что подтянуть»), иначе тест «мигал» бы на данных,
а не на виде. Оболочка не маскируется: рейл, панели и их радиусы, отступы, кнопки,
заголовки — это и есть то, что тест защищает.

**Допуск.** `maxDiffPixelRatio: 0.01` (сглаживание шрифтов) + `maxDiffPixels: 100` —
Playwright берёт меньшее, поэтому 1% не «съедает» мелкую, но важную регрессию: углы
панелей — это 0.01–0.08% картинки, и без потолка они бы проходили.
`threshold: 0.05` нужен потому, что граница панели в светлой теме почти белая: при
дефолтных 0.2 сдвиг скругления не виден ни в одном пикселе. Измерено на стенде: между
двумя прогонами расходится 0–1 пиксель, а при `--radius-panel: 1.75rem → 1rem` —
112–1073 (`/` 1440 light/dark — 309/1073, `/` 390 light/dark — 224/782, `/cards` — 112),
тест падает на пяти снимках из шести (витрина `/design` держит панели ниже первого экрана:
снимок вьюпорта её не видит).

**Эталоны платформозависимы** (в имени файла `-linux`): при смене ОС или версии
Chromium их нужно пересоздать (`npm run test:visual:update`) и закоммитить. Маски и
состояние данных тоже влияют: если поменялось количество занятий, появилась карточка
«Отработка дня» — эталон разойдётся по раскладке, это повод пересоздать его осознанно.

**Чего тест не делает.** Он не заменяет `design-check` (axe, консоль, тап-таргеты,
горизонтальный скролл) и e2e (`today-home`, `shell-rail` — поведение, а не картинка):
скриншот не знает, что элемент доступен с клавиатуры или что клик ведёт куда надо.
Три слоя дополняют друг друга: числа → поведение → пиксели.

## Два стиля

| Суть задачи | Стиль |
|---|---|
| UI: форма, редирект, DOM-элемент | браузерный — `{ page }` из `@playwright/test` |
| Чистый API: эндпоинт, бизнес-логика | axios против `E2E_API_URL` |
| UI + проверка состояния | смешанный (эталон — `e2e/tests/basic.spec.ts`) |
| Звук/медиа/чистый визуал, внешний провайдер | e2e неуместен — честно сказать, не писать тест ради теста |

Адреса (history-роутинг, без `#`):

- `E2E_BASE_URL` — фронт, `http://localhost:3000`;
- `E2E_API_URL` — API, `http://localhost:3001/api`.

Аутентификация — httpOnly cookie от `POST /api/auth/login`; Playwright-контекст хранит её сам,
localStorage и Bearer-токены в UI-тестах не нужны.

### Режим браузера (env в `e2e/.env`)

| Переменные | Поведение |
|---|---|
| `E2E_USE_BROWSER=true` + `E2E_HEADLESS=false` | CDP: `connectOverCDP` к внешнему Chrome (`REMOTE_CHROME_HOST:BROWSER_PORT`, можно поднять через `CHROME_PATH`) |
| `E2E_USE_BROWSER=true` + `E2E_HEADLESS=true` | Playwright запускает chromium headless |
| `E2E_USE_BROWSER=false` | браузер не поднимается — только API-тесты |

Фикстуры `connectedBrowser` / `connectedPage` из `e2e/fixtures.ts` нужны только для CDP-режима.

## Правила написания

1. `{ test, expect }` — из `@playwright/test` напрямую; для CDP — из `../fixtures`.
2. Полные URL всегда: `page.goto(`${BASE_URL}/admin`)` (baseURL не применяется к CDP-страницам).
3. Никаких `waitForTimeout()` — `expect().toBeVisible()`, `waitForURL()`. Исключение —
   визуальный эталон: короткая пауза после `document.fonts.ready` нужна, чтобы кадр не снялся
   до подгрузки шрифта (`e2e/tests/design-visual.spec.ts`).
4. API-вызовы — через `axios` с `proxy: false` (см. ниже), не через `page.evaluate()`.
5. Не дублируй сценарии: расширяй существующую спеку, если проверка того же потока.
6. Новый файл — `e2e/tests/<feature>.spec.ts`.
7. Тестовые данные генерируй в памяти (`e2e/tests/helpers/`, образец — `book-fixtures.ts`):
   бинарные фикстуры в git не кладём, файл на диске не нужен — `FormData` собирается из `Buffer`.

## Грабли окружения

- **Прокси.** В шелле агента заданы `http_proxy`/`https_proxy` (`192.168.9.50:10809`) — axios и Chromium
  уводят в него **даже localhost** → 503/таймауты. В `scripts/ui-check.mjs` и `e2e/global-setup.ts` прокси
  отключён явно (`--no-proxy-server`, `proxy: false`); в новых скриптах делай так же.
- **`localhost` vs `127.0.0.1`.** dev-frontend слушает `::1` → используй `http://localhost:3000`.
- **Dev-серверы при заданном прокси.** Из шелла агента `npm run dev:log` наследует `http_proxy`, и
  **SSR-запрос Nuxt к своему же backend** (`localhost:3001`) уходит в прокси → страницы отдают `502`
  (`UND_ERR_SOCKET: other side closed`) при живом backend. Запускать так:
  `NO_PROXY='localhost,127.0.0.1,::1' no_proxy='localhost,127.0.0.1,::1' npm run dev:log`; проверка прокси-пути: `curl -s --noproxy '*' -o /dev/null -w '%{http_code}' http://localhost:3000/api/health` → `200`.
- **Прод.** Домен `en-coach.duckdns.org` резолвится только в ZeroTier; для прода — `npm run ui:check:prod` (скрипт подставляет `--host-resolver-rules=MAP … 192.168.9.165` и `--no-proxy-server`).
- **Chromium в e2e тоже слушает прокси.** `chromium.launch()` наследует `http_proxy` из шелла → `net::ERR_PROXY_CONNECTION_FAILED` на `localhost:3000`: страница приходит без JS, форма логина уходит нативным GET. Поэтому в `playwright.config.mts` (`use.launchOptions`) и `e2e/fixtures.ts` стоит `--no-proxy-server` — не убирайте. `proxy: { server: 'direct://' }` не помогает (проверено 2026-12-02: `ERR_PROXY_CONNECTION_FAILED`).
- **Nuxt DevTools `role="dialog"`.** В dev в DOM всегда висит панель онбординга
  DevTools (`.devframes-onboard-panel`, `role="dialog"`): она прячется через
  `display: block` + `opacity: 0`, поэтому для Playwright она «видима». `getByRole('dialog')`
  без имени ловит её вместо палитры команд — ищем по доступному имени
  (`getByRole('dialog', { name: 'Команды приложения' })`, так же в `dictionary.spec.ts` и `shell-rail.spec.ts`).
- **Ширина и hover в рейле.** У рейла `transition-[width]` (200мс), поэтому ширину
  проверяем `toHaveCSS('width', …)` — он опрашивает до совпадения, `boundingBox()`
  поймает промежуточный кадр. Кнопка раскрытия в скрытом рейле гасится `opacity-0`,
  а `opacity: 0` для Playwright — «видимый» элемент: различает состояния `toHaveCSS('opacity', '0'|'1')` + `mouse.move()`.
- **Гидрация vs клик.** Тест, который сразу после `goto` жмёт кнопку с `@submit.prevent`, может успеть до гидрации: форма уйдёт нативным `GET /login?login=…&password=…` и `waitForURL` упадёт по таймауту (в dev первый рендер компилирует Vite). Перед вводом/кликом — `waitForHydration(page)`, который ждёт `document.querySelector('#__nuxt')?.__vue_app__` (именно `#__nuxt`, а не голый `window.__vue_app__`), как в `basic.spec.ts`.
- **Общая БД.** `workers: 1`, тесты идут по очереди в одной базе; в `basic.spec.ts` логин уникален (`test-user-<timestamp>`).
- **CDP: соединение и адреса.** Потеря соединения — перезапустить Chrome или упавший тест; `baseURL` в CDP-режиме игнорируется — только полные URL.

## Проверка страниц без тестов

```bash
npm run ui:check:local      # / и /login: консоль, упавшие запросы, HTTP >= 400, скриншоты
npm run ui:check:prod       # то же на проде
npm run design:check:local  # ПОЛНЫЙ (гость): /, /login, /design × 390/768/1440 × light/dark + axe-core (WCAG A/AA) + замер раскладки, со снимками
npm run design:check:local:auth  # ПОЛНЫЙ (админ): /, /cards, /dictionary, /reading, /progress, /chat, /design — те же ширины и темы, снимки с меткой local-auth
npm run design:check:quick  # БЫСТРЫЙ: 1440 + светлая, без снимков (после каждой правки вида)
npm run design:check:prod
node scripts/design-check.mjs --url http://localhost:3000/admin --label admin --strict
```

Скриншоты — в `screenshots/` (не в git). Уровни проверки (быстрый / средний / полный) —
`DESIGN.md` §6. Для правки 1–2 файлов без основ — **fast lane**: `design-tester`
проверяет одну страницу на 390, 768 и 1440 (светлая), 2 снимка, изменённые файлы и цели
клика (~2–4 мин); полный прогон — только для основ и сдачи. Перед сдачей UI-правок:
`design:check:local` — 0 ошибок консоли, 0 critical/serious у axe, 0 проблем раскладки
(горизонтальный скролл, элементы за границей окна, клики < 36×36 на ширине ≤ 768);
см. скилл `.pi/skills/design-review/SKILL.md`.

### Авторизованные разделы (`--auth`)

Без cookie `/cards`, `/dictionary`, `/reading`, `/progress`, `/chat`, `/admin` уводят на `/login`
(или показывают гостевой вид), т.е. проверялся бы не тот экран. Режим авторизации
включается только флагами (без них поведение прежнее — гость):

```bash
npm run design:check:local:auth   # 7 разделов × 390/768/1440 × light/dark, 42 снимка, метка local-auth
node scripts/design-check.mjs --auth --no-shots --url http://localhost:3000/cards
node scripts/design-check.mjs --auth --label admin --url http://localhost:3000/admin   # админка
node scripts/design-check.mjs --login <логин> --password <пароль> --quick --url http://localhost:3000/cards   # явные креды (отладка)
```

Как это работает: логин один раз на origin перед обходом — `POST <origin>/api/auth/login`
через `context.request` Playwright (общая cookie-jar с браузерным контекстом), полученная
cookie `auth_token` добавляется в каждый новый контекст. В режиме `--auth` у каждой
конфигурации печатается строка `открыт: <адрес> · title «…»` — доказательство, что открыт
запрошенный раздел, а не `/login`. Если логин прошёл, а страница всё равно ушла на `/login`,
это считается проблемой (код выхода 1).

Креды ищутся по порядку: `--login`/`--password` → `DESIGN_CHECK_LOGIN`/`DESIGN_CHECK_PASSWORD` →
`ADMIN_LOGIN`/`ADMIN_PASSWORD` (окружение) → `apps/backend/.env` → `e2e/.env`
(`e2e/global-setup.ts` нормализует пароль админа на `admin123`, поэтому `.env` бэкенда на
dev-базе часто устарел — источники перебираются, пока логин не ответит 2xx). В выводе —
только имя источника (`креды: e2e/.env`). **Пароль не пишется ни в stdout/stderr, ни в
`--json`, ни в имена снимков**; в репозиторий секреты не коммитим. Если логин не удался —
предупреждение `⚠️ Логин <origin>: … — проверяю как гость`, обход продолжается (публичные
страницы проверяются тем же прогоном), код выхода не меняется.

В очереди задач вид принимает субагент `design-tester`: сначала числа (axe / консоль /
раскладка), затем визуальная сборка — обязательные 2 снимка (390 и 1440), +1–2 на
тёмную тему, потолок 6. Полный прогон остаётся 18 конфигураций: ослаблена не проверка,
а количество картинок в контексте модели — `DESIGN.md` §6.1. При FAIL — `design-guard`
чинит стилевой слой или `code-solver` — структуру, затем повторная приёмка (≤ 2 итерации).
Аудит существующего интерфейса — `design-reviewer` (находки P0–P3 с доказательствами,
ничего не правит). Порядок — `.pi/skills/design-review/SKILL.md`.

## Интерактивная проверка в браузере

Только через субагента `browser-checker` (MCP `chrome-devtools`, slim-набор: навигация, скриншот,
`evaluate`; нет эмуляции viewport и ретроспективной консоли). Подробности и ограничения —
`.pi/agents/browser-checker.md`. Запускать с `async: true`.

## Чек-лист перед сдачей

- [ ] `npm run typecheck` — чисто
- [ ] `npm run test:e2e` — зелёный (для API-правок достаточно соответствующих спек)
- [ ] `npm run design:check:local` — 0 critical a11y, 0 ошибок консоли (для UI-правок)
- [ ] `npm run design:check:local:auth` — то же по авторизованным разделам, если правка их касалась
- [ ] новые проверки не дублируют существующие спеки
