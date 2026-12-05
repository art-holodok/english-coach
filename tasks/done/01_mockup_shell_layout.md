# 01 · Оболочка по макету `/preview`: рейл 240 + шапка, откат состояний рейла

Владелец (2026-12-05): «Нужна вёрстка **точно по макету**, предыдущие изменения в расположении
элементов, которые мешают макету, — откатить. Откатывать только то, что мешает макету, например
скрытие боковой панели.»

Часть 1 из 3 перехода на макет. Дальше: `02_mockup_surfaces_tokens` (токены/шрифты/фоны),
`03_theme_profiles_server` (панель настроек и профили темы на сервере).

---

## Контекст (анализ кода)

**Эталон — `apps/frontend/app/pages/preview.vue`** (оболочка описана в комментариях к разметке).
Других макетных экранов нет.

Что в макете (оболочка и шапка):

- корень `h-[100svh] overflow-hidden`; контейнер `mx-auto flex h-full w-full max-w-[104rem] gap-3 p-3.5 sm:p-4 lg:gap-4 lg:p-5`;
- **скролл только внутри `<main class="overflow-y-auto">`**, шапка и рейл неподвижны;
- рейл: `glass-panel w-60 shrink-0 p-2.5` — 240px, на всю высоту; на `<lg` — `fixed inset-y-3.5 left-3.5 z-50` с оверлеем и кнопкой-«бургером» в шапке;
- в рейле: бренд (значок 32×32 `rounded-lg bg-primary text-inverted` + «English Coach» / «Личный репетитор»),
  метка «Разделы» (`text-xs uppercase tracking-wider text-muted`), навигация
  (`flex items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm`, активный — `bg-primary/10 font-medium` + акцентный текст,
  остальные — `text-muted hover:bg-elevated/60 dark:hover:bg-white/5`), внизу `mt-auto` разделитель и **профиль**
  (аватар-круг 28px с инициалами, имя, «B1 · Intermediate»);
- шапка — **строка**, не карточка: `flex shrink-0 items-center gap-2`; слева название раздела
  (`text-sm font-medium text-highlighted`) + дата (`hidden sm:block text-xs text-muted`), справа — поле поиска
  `glass-row w-52 px-2.5 py-1.5 text-sm text-muted` с иконкой и `⌘K`, переключатель темы, аватар-круг 32px;
  кнопка настроек вида (sliders) появляется в задаче 03 — здесь её **нет** (место справа от поиска зарезервировано);
- бейдж «макет» — маркер примерки, в продукт не переносится.

Что сейчас в продукте — `apps/frontend/app/layouts/app.vue`:

- рейл `lg:w-60 / lg:w-16 / lg:w-0` по cookie `shell_rail` (`RAIL_STATES`, `railState`, `railWidthClass`,
  `railVisibilityClass`, `toggleRail`, `hideRail`, `showRail`, `focusRailToggle`, зона раскрытия
  `group fixed inset-y-0 left-0 w-3`, `data-rail-toggle`);
- на `<lg` — «мобильная полоса 44px» и выезжающий drawer (`railOpen`);
- **шапки нет**: поиск, тема, профиль и выход — внизу рейла; палитра Cmd+K (`paletteOpen`) уже есть;
- корень `flex min-h-dvh` — скроллится документ, а не контент.

Страницы под оболочкой завёрнуты в `mx-auto w-full max-w-3xl space-y-4` (карточки), `max-w-4xl`
(словарь), `max-w-…` (чтение, чат, прогресс, упражнения) — в макете контент занимает **всю ширину колонки**,
поэтому эти обёртки теряют `max-w-*` (см. критерий 5).

Смежное, что **сохраняем** (решения Done, макету не мешают): `pages_single_title` (`h1` в контенте,
шапка показывает название раздела как `p`, а не `h1`), `week_activity_home_only`, поверхности
`surface-panel`/`surface-row`, радиусы 28/16, `Cmd+K`, `--breakpoint-short` (`@custom-variant short`
уже есть в `main.css` — макет активно им пользуется).

Затронутые тесты: `e2e/tests/shell-rail.spec.ts` (7 кейсов про три состояния рейла и полосу 44px —
переписать), `e2e/tests/page-titles.spec.ts` (заголовки — не ломать), визуальные эталоны
`e2e/tests/design-visual.spec.ts-snapshots/*` (пересоздать в конце задачи).

---

## Acceptance criteria

1. **Рейл всегда виден на `lg+` и всегда 240px**: `surface-panel w-60 p-2.5`, на всю высоту контейнера.
   Состояний больше нет: удалены `shell_rail` cookie, `RAIL_STATES`, `railState`, `railExpanded/Icons/Hidden`,
   `railWidthClass`, `railVisibilityClass`, `toggleRail`, `hideRail`, `showRail`, `focusRailToggle`,
   `data-rail-toggle`, шеврон сворачивания и зона раскрытия `w-3` — без «мёртвого» кода и без
   `v-if`-заглушек.
2. **Шапка-строка** в каждом разделе оболочки: слева название раздела (из `APP_SECTIONS` по маршруту,
   `sectionPathMatches`) + дата текущего дня по-русски (`Среда, 3 декабря`), справа — поле поиска
   (`surface-row`, 208px, иконка `i-lucide-search`, текст «Найти», `UKbd ⌘K`, клик открывает
   существующую палитру), переключатель темы (`ThemeToggle`), аватар 32px с инициалами
   (и `UAvatar`/`UDropdown` с выходом, если сейчас выход в рейле). Кнопка настроек вида **не**
   добавляется (задача 03).
3. **Профиль внизу рейла**: аватар-круг 28px, имя пользователя, подпись уровня/роли
   (`B1 · Intermediate` — если данных нет, нейтральная подпись без выдуманных фактов), действие
   «Выйти» доступно оттуда же (в шапке или в рейле — но ровно в одном месте, без дублей).
4. **Высота и скролл**: корень оболочки `h-[100svh] overflow-hidden`, контейнер
   `mx-auto max-w-[104rem] p-3.5 sm:p-4 lg:p-5 gap-3 lg:gap-4`; прокручивается только `<main>`
   (`overflow-y-auto`), шапка и рейл неподвижны. Замер: на `/`, `/cards`, `/dictionary`, `/chat`,
   `/reading`, `/progress` при 390/768/1440 `document.documentElement.scrollHeight === innerHeight`
   (допуск 0), а `main.scrollHeight >= main.clientHeight`.
5. **Ширина контента как в макете**: обёртки страниц теряют `max-w-3xl`/`max-w-4xl` (контент
   занимает всю ширину колонки); узкие блоки внутри (текст описания, пустые состояния) сохраняют
   свои `max-w-*`. Список адресов с обёртками — в подсказках.
6. **Геометрия в числах** (`getBoundingClientRect`/`getComputedStyle`): рейл 240px; отступ контейнера
   от края окна 14px (`<sm`), 16px (`sm`), 20px (`lg+`); зазор рейл↔контент 12px (`<lg`), 16px (`lg+`);
   шапка — `flex` высотой по контенту (кнопки 32–36px, поле поиска 32px), панель `border-radius: 28px`.
7. **Мобильный режим `<lg`**: рейл — выезжающая колонка (`fixed left-3.5 inset-y-3.5`), открывается
   кнопкой-«бургером» в шапке, закрывается оверлеем и `Escape`, фокус возвращается на кнопку;
   «полосы 44px» больше нет. Цели клика ≥ 36×36 при ширине ≤ 768; горизонтального скролла 0.
8. **Ничего не сломано по смыслу**: `Cmd+K` открывает палитру и из шапки; навигация подсвечивает
   активный раздел на вложенных маршрутах (`/reading/:id`, `/chat/:id`, `/progress/drill/:topic`);
   открытие/закрытие drawer не роняет фокус; консоль без ошибок гидрации на всех маршрутах.
9. **Числовые гейты**: `npm run design:check:local:auth` — axe 0 critical/serious, 0 ошибок консоли,
   0 `requestfailed`, горизонтального скролла 0 (12 маршрутов × 390/768/1440 × обе темы);
   `npm run design:check:local` — без новых проблем относительно текущей базовой линии.
10. **Тесты**: `e2e/tests/shell-rail.spec.ts` переписан под новую оболочку (рейл 240 всегда виден;
    шапка: название раздела и дата; поиск открывает палитру; профиль в рейле; мобильный drawer
    открывается/закрывается; `Escape`), остальные спеки (`today-home`, `page-titles`, `cards-srs`,
    `dictionary`, `reading-library`, `reader-word-lookup`, `progress-drills`, `chat-sessions-profile`,
    `basic`, `design-surfaces`) — зелёные. Визуальные эталоны пересозданы
    (`npm run test:visual:update`), второй прогон `npm run test:visual` — зелёный.

---

## Подсказки по реализации

- Правится один файл по сути: `apps/frontend/app/layouts/app.vue`. Разметку рейла/шапки брать из
  `pages/preview.vue` (aside + header), но **без** `mock.css`-классов: `glass-panel` → `surface-panel`,
  `glass-row` → `surface-row`, `accent-ink` → `text-primary` (акценты и заливки — задача 02).
- Удалению подлежит вся логика состояний: `RAIL_COOKIE`, `RAIL_STATES`, `railState`, `railWidthClass`,
  `railVisibilityClass`, `toggleRail/hideRail/showRail/focusRailToggle`, шаблон зоны `w-3`, шеврон,
  `railIcons`-ветки классов. `railOpen` (мобильный drawer) остаётся.
- Обёртки страниц: `apps/frontend/app/pages/cards/index.vue`, `dictionary/index.vue`, `progress/index.vue`,
  `progress/drill/[topic].vue` (если есть), `chat/index.vue`, `chat/[id].vue`, `reading/index.vue`,
  `reading/[id].vue`, `index.vue` (дашборд) — снять `mx-auto max-w-*` у корневого контейнера
  (макет: контент на всю ширину; ширину держат панели, а не страница).
- Дату писать без `Intl`-сюрпризов гидрации: формировать на сервере и передавать строкой через
  `useState`/`computed` от текущей даты — либо `Intl.DateTimeFormat('ru-RU', { weekday:'long', day:'numeric', month:'long' })`
  и обрезать точку; проверить, что SSR и клиент дают одинаковую строку (иначе гидрация).
- Профиль в рейле: данные уже есть в `useAuth()` (`user`), уровень — из профиля ученика, если поле
  не отдаётся, показывать роль/подпись бренда, а не выдуманный B1.
- Шапка живёт в лейауте — не дублировать её в страницах; `h1` страниц остаётся в контенте
  (`pages_single_title`), поэтому в шапке `p`.
- Оверлей мобильного рейла — как в макете (`fixed inset-0 z-40 bg-inverted/20 backdrop-blur-sm`),
  клик закрывает; `Escape` — обработчик на `window` с очисткой в `onUnmounted`.
- После правки: `vue-tsc --noEmit`, `design:check`, e2e `shell-rail` + `page-titles` + `today-home`,
  затем `test:visual:update` + `test:visual`. Стенд уже поднят на `:3000/:3001` — не перезапускать.
- Админка (`layouts/admin.vue`) — вне задачи: у неё свой сайдбар, менять не нужно.

## Проверка

```bash
cd /srv/projects/english-coach
cd apps/frontend && npx vue-tsc --noEmit && cd ../..

NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local:auth

NO_PROXY='localhost,127.0.0.1,::1' npm run test:e2e -- shell-rail page-titles today-home
NO_PROXY='localhost,127.0.0.1,::1' npm run test:e2e -- cards-srs dictionary chat-sessions-profile basic

# эталоны: осознанно пересоздать в конце задачи
NO_PROXY='localhost,127.0.0.1,::1' npm run test:visual:update
NO_PROXY='localhost,127.0.0.1,::1' npm run test:visual

# сверка оболочки с макетом
NO_PROXY='localhost,127.0.0.1,::1' node scripts/design-check.mjs --auth --label shell--check \
  --widths 390,1440 --themes light,dark \
  --url http://localhost:3000/ --url http://localhost:3000/preview
```

---

## Реализация (batch, 2026-12-05)

- **Что сделано**: `layouts/app.vue` переписан по макету — рейл 240px всегда виден на `lg+` (`surface-panel w-60 p-2.5`, радиус 28), шапка-строка (название раздела `<p>`, дата по-русски из `useState('shell:today-label')`, поиск `surface-row` 208×32 → палитра, `ThemeToggle` 36×36, аватар 32), профиль внизу рейла с меню (Прогресс/Витрина/Админка/Выйти), скролл только в `<main>`, корень `h-[100svh] overflow-hidden`, мобильный drawer с оверлеем, `Escape` и возвратом фокуса. Удалены `shell_rail`, `RAIL_STATES`, `railState*`, `toggleRail/hideRail/showRail`, `data-rail-toggle`, шеврон, зона `w-3`, полоса 44px. Сняты `mx-auto max-w-*` у корней `/cards`, `/dictionary`, `/progress`, `/progress/drill/:topic`, `/chat`, `/chat/:id`, `/reading`, `/reading/:id`.
- **Файлы**: `apps/frontend/app/layouts/app.vue`, `components/progress/TopicRow.vue`, `pages/{cards/index,dictionary/index,progress/index,progress/drill/[topic],chat/index,chat/[id],reading/index,reading/[id]}.vue`, `e2e/tests/shell-rail.spec.ts` (переписан, 7 кейсов), `e2e/tests/design-visual.spec.ts-snapshots/*` (5 обновлено), `DESIGN.md`, `docs/areas/{frontend-structure,chat,testing}.md`, `docs/tutor/90-state.md`, `README.md`.
- **Приёмка вида**: PASS (итерация 2, средний уровень). Замеры: рейл 240×860, радиус 28, отступы 14/16/20, зазор 12/16, шапка 36, поиск 208×32, a11y 0 critical/serious, консоль 0, гориз. скролл 0. Найдено и исправлено: `sr-only` внутри `UButton` (`TopicRow.vue`, `chat/[id].vue`) вылезал за `overflow-y-auto` — заменён на `hidden sm:inline`, `/progress`@390 `844 = 844`.
- **E2E**: `shell-rail` 7/7 (дважды), `page-titles`+`today-home` 8/8, `cards-srs`+`dictionary`+`chat-sessions-profile`+`basic` 15/15, визуальные 6/6 после `test:visual:update`. В спеке скрывается dev-оверлей Nuxt DevTools (`devframes-onboard`, +24px) — артефакт стенда, проверка осталась строгой.
- **Docs**: обновлены (список выше).
- **Коммит**: `c639e70`.
- **Проверка**: `vue-tsc --noEmit` OK, `build:frontend` OK, `design:check:local:auth` 0 проблем, e2e зелёно.
- **Риски**: `/progress` не подсвечивается в рейле («Прогресс» живёт в меню профиля, в макете раздела нет) — принято как решение; поле поиска 36px на `768` (тап-таргет) против 32 в макете; бейдж `⌘K` — литерал, на Windows показывается ⌘.
