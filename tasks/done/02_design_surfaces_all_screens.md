# Перенос поверхностей макета на все рабочие разделы

Владелец (2026-12-04): «мне нравится дизайн макета и я хочу его сохранить… сделай
полностью по макету», предыдущие решения по оболочке (нет шапки, три состояния рейла)
пока оставляем и вернёмся к ним после перехода.

---

## Контекст (анализ кода)

**Что уже сделано (коммит `940172f`, от него и работать):**

- `apps/frontend/app/assets/css/main.css` — токены `--radius-panel: 1.75rem`,
  `--radius-row: 1rem`, `--surface-panel-bg/border/ring`, `--surface-row-bg/border`
  и классы `.surface-panel` / `.surface-row` в `@layer components`.
- Оболочка `layouts/app.vue` — рейл-«остров» 240px с отступом 20px, контент с отступом
  20px; три состояния рейла (240 / 64 / 0) сохранены.
- «Сегодня» (`components/today/*`) — панели на `surface-panel`, пример фразы — на
  `surface-row`.
- Витрина `/design` — секция «Поверхности»; `DESIGN.md` §1 и §4 — правило поверхностей.

**Что осталось в старом виде (эта задача):**

| Где | Что сейчас |
|---|---|
| 23 `<UCard>` по приложению | дефолт Nuxt UI: `bg-default`, `ring-1`, радиус 16px (`app.config.ts` → `card.slots.root: 'rounded-2xl'`) |
| `pages/cards/index.vue` (плитки показателей) | `rounded-xl border border-default bg-elevated/60` |
| `pages/dictionary/index.vue` (4 плитки) | то же |
| `components/progress/SummaryPanel.vue` | две панели: `bg-default p-4` и `bg-elevated p-4` |
| `components/progress/TopicDetail.vue` | `rounded-xl border border-default bg-elevated p-4` |
| `pages/chat/index.vue` (шапка профиля) | `rounded-xl border border-default bg-elevated p-4` |
| `components/WeekActivity.vue` (standalone) | `rounded-xl border border-default bg-elevated p-4` |
| `components/dictionary/LexemeRow.vue`, `components/today/Sessions.vue` | строки: `hover:bg-elevated/60` (на белой панели ховер почти не виден — проверить) |
| `layouts/default.vue`, `pages/login.vue`, `layouts/admin.vue`, `pages/admin/*` | дефолтные заголовки/карточки; админка — вне макета, но должна не выбиваться |

Правило, которое вводит задача: **панель экрана и карточка — один слой.** В макете нет
серых «карточек на белом»: поверхность отделяется границей и световой гранью, а не
заливкой. Поэтому UCard получает те же токены, что `surface-panel`, а не остаётся
серым островом с радиусом 16px.

## Acceptance criteria

1. **UCard — единый вид панели** во всём приложении (обе темы, SSR): фон =
   `--surface-panel-bg` (светлая `#fff`, тёмная `slate-800`), граница 1px
   `--surface-panel-border`, радиус 28px, внешнего ring/shadow-sm нет, вместо них —
   `--surface-panel-ring` (внутренняя световая грань). Настраивается **в
   `app.config.ts` (слой ролей), не на экранах**; hex/`bg-slate-…` не появляется.
   Замер в браузере: `getComputedStyle(card).borderRadius === '28px'`,
   `backgroundColor` совпадает с панелью «Сегодня», `boxShadow` — только inset.
2. **Ручные панели** (`SummaryPanel`, `TopicDetail`, `chat/index.vue`, `WeekActivity`
   вне «Сегодня») переведены на `surface-panel` с сохранением паддингов и содержимого.
   Плитки-показатели (`bg-elevated/60`, `rounded-xl`) остаются вторым уровнем — их не
   трогать, кроме случаев, когда плитка стоит вплотную к панели и сливается с ней
   (тогда — `surface-row`).
3. **Вложенность читается:** внутри панели нет «панели в панели» без зазора; строки и
   поля — `surface-row` (16px) там, где раньше подложкой служил `bg-default`/`bg-elevated`
   (пример — `components/today/Word.vue`). Ховер строк виден в обеих темах
   (`hover:bg-elevated/60` на белой панели не исчезает).
4. **Ничего не поехало:** `/cards`, `/dictionary`, `/reading`, `/reading/:id`, `/progress`,
   `/progress/drill/:topic`, `/chat`, `/chat/:id`, `/admin`, `/admin/files`, `/login`,
   `/design` — горизонтального скролла 0, элементы не за границей окна, цели клика ≥ 36×36
   на ширине ≤ 768, консоль 0 ошибок, `requestfailed` 0.
5. **axe 0 critical/serious** на всех перечисленных экранах (авторизованные — через
   новый режим `design-check --auth` из задачи 01; если она ещё не выполнена — прогнать
   вручную Playwright-скриптом с логином и приложить цифры к отчёту).
6. **e2e зелёные:** `cards-srs`, `dictionary`, `reading-library`, `reader-word-lookup`,
   `progress-drills`, `chat-sessions-profile`, `page-titles`, `today-home`, `shell-rail`.
7. **Скриншоты** 390/1440 × обе темы для трёх экранов (например, `/cards`, `/dictionary`,
   `/chat`) — `screenshots/test/`, в отчёте задачи перечислены файлы. Тёмная тема: панель
   светлее холста, текст читается.
8. `npm run typecheck` — 0 ошибок; `npm run design:check:local` — без новых проблем.

## Подсказки по реализации

- **Сначала витрина.** Если появляется новый элемент/состояние — показать на `/design`
  (правило `DESIGN.md` §1), потом применять на экранах. Секция «Поверхности» уже есть,
  дополнить образцом UCard в новом виде.
- **UCard через `app.config.ts`.** В `ui.card.slots.root` задать токены, например:
  `rounded-[var(--radius-panel)] border border-[var(--surface-panel-border)] bg-[var(--surface-panel-bg)] shadow-[var(--surface-panel-ring)] ring-0`.
  Проверить, что `tailwind-merge` не режет `border` (границу задаёт Nuxt UI через ring,
  поэтому `ring-0` обязателен). Хедер/футер (`divide-y`, `border-default`) не ломать.
- **Не менять `--ui-radius`** — от него зависят кнопки, поля, диалоги (станут
  «таблетками»). 28px — только панели/карточки.
- **Не копировать `mock.css`** и не тянуть `backdrop-filter`: на непрозрачной панели он
  невидим, но стоит кадров (уже зафиксировано в `DESIGN.md` §1).
- Где панель была `UCard` с `variant="subtle"` (акцентная карточка на витрине,
  `progress` empty state) — сохранить смысл: мягкая подложка остаётся, но радиус/граница
  как у панели.
- `components/chat/Message.vue`, `Markdown.vue` — это вложенные пузыри/код, их
  `bg-elevated` не трогать (второй уровень).
- Админку **не перестраивать** (сайдбар, шапка, таблицы): она получит новые UCard
  автоматически; проверить, что таблицы/формы не поехали.
- Порядок: 1) `app.config.ts` → 2) прогнать `/design` и один экран, убедиться в числах →
  3) ручные панели → 4) скриншоты и axe.

## Проверка

```bash
cd /srv/projects/english-coach
cd apps/frontend && npx vue-tsc --noEmit && cd ../..
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local        # гость: /, /login, /design
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local:auth   # после задачи 01
NO_PROXY='localhost,127.0.0.1,::1' npx playwright test --config=playwright.config.mts \
  e2e/tests/cards-srs.spec.ts e2e/tests/dictionary.spec.ts e2e/tests/chat-sessions-profile.spec.ts
```

Стенд: если уже поднят — не перезапускать. `NO_PROXY` обязателен, иначе SSR → 502.

## Вне задачи

- Композиция оболочки (возврат шапки, число пунктов рейла) — отдельное решение владельца
  после перехода (см. `tasks/done/shell_rail_states.md`, `design_remarks_raw.md`).
- Содержательные расхождения с макетом: 3 темы в «Что подтянуть» (нужна метрика),
  часть речи у слова дня, оценки времени в плане, переключатель языка — данных нет.
- Перестройка админки под макет (у неё свой сайдбар и таблицы).
- Скриншот-эталоны и визуальные диффы — задача 03.

---

## Реализация (batch, 2026-12-04)

- **Что сделано**: UCard переведён на слой панели в `app.config.ts` (`ui.card.slots.root`:
  радиус `--radius-panel` 28px, фон `--surface-panel-bg`, граница 1px
  `--surface-panel-border`, внешний ring/shadow заменён inset-гранью
  `--surface-panel-ring`, `ring-0`; `subtle` сохраняет мягкую подложку). Ручные панели
  (`progress/SummaryPanel`, `progress/TopicDetail`, `pages/chat/index.vue` — элементы
  списка занятий, `components/WeekActivity.vue`) переведены на `.surface-panel`; строки
  (`TopicRow`, `ErrorEventRow`, `DrillResultItem`, `LexemeRow`) — на `.surface-row`;
  добавлен класс `.surface-hover` и токен `--surface-hover-bg` (slate-100 / slate-700),
  чтобы ховер был виден в обеих темах. Витрина `/design` дополнена образцами строки,
  карточки и «карточки со строкой». Попутно по гейтам axe: бейджи с alpha-подложкой
  (`SummaryPanel`, admin «роль») переведены на `outline`, таблицам админки добавлен
  `tabindex="0"`.
- **Файлы**: `apps/frontend/app/app.config.ts`, `app/assets/css/main.css`, `pages/design.vue`,
  `pages/chat/index.vue`, `pages/admin/{index,files}.vue`, `components/WeekActivity.vue`,
  `components/dictionary/LexemeRow.vue`, `components/today/Sessions.vue`,
  `components/progress/{SummaryPanel,TopicDetail,TopicRow,ErrorEventRow,DrillResultItem}.vue`,
  `DESIGN.md`, `docs/testing.md`, `docs/areas/frontend-structure.md`, `docs/tutor/90-state.md`.
- **E2E**: `e2e/tests/design-surfaces.spec.ts` — 4 теста зелёно (токены 28/16, UCard =
  панель, ховер строки в обеих темах, обход 7 рабочих экранов без вложенных панелей и
  горизонтального скролла).
- **Docs**: обновлены (`DESIGN.md` §1/§4/§8, `docs/testing.md`,
  `docs/areas/frontend-structure.md`, `docs/tutor/90-state.md`).
- **Коммит**: `b91b142`.
- **Проверка**: `vue-tsc --noEmit` — 0 ошибок; приёмка вида `design-tester` — **PASS**
  (24 конфигурации, 12 снимков, a11y critical/serious 0, консоль 0, requestfailed 0,
  гориз. скролл 0; UCard `borderRadius` 28px, фон = панель «Сегодня», `boxShadow` только
  inset); `design:check:local` — базовая линия 18/6/8 без новых проблем;
  e2e `cards-srs`, `dictionary`, `progress-drills`, `chat-sessions-profile`, `page-titles`,
  `today-home`, `shell-rail`, `reading-library`, `reader-word-lookup` — зелёно.
- **Снимки**: `screenshots/test/test02-{cards,dictionary,chat}-{390,1440}-{light,dark}.png`.
- **Остаток**: бейджи с alpha-подложкой внутри панелей (`components/today/Plan.vue`) —
  потенциальный риск контраста 4.2:1 в тёмной теме, вынесено в `DESIGN.md` §8.
