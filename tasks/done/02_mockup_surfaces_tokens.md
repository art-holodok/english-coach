# 02 · Поверхности по макету: заливка, фоны, узоры, 5 акцентов, 4 шрифта

Владелец (2026-12-05): «Нужна вёрстка точно по макету… скругления, шрифты — всё не соответствует».

Часть 2 из 3 перехода на макет. Предыдущая — `01_mockup_shell_layout` (оболочка),
следующая — `03_theme_profiles_server` (панель настроек и профили темы на сервере).

---

## Контекст (анализ кода)

**Эталон — `apps/frontend/app/assets/css/mock.css`** (306 строк). Это единственный источник
«макетного» вида: заливка поверхностей и её плотность, цвет фона и узоры, 5 акцентов, 4 шрифта.
Сейчас файл подключён **только** для `/preview`; продуктовые страницы используют токены из
`main.css` (сплошные поверхности, один шрифт, один акцент).

Что уже совпадает с макетом в `main.css` (перенос вида от 2026-12-04, сохраняем):
`--radius-panel: 1.75rem` (28px), `--radius-row: 1rem` (16px), `--surface-panel-bg/border/ring`,
`--surface-row-bg/border`, `--surface-hover-bg`, `--ui-radius: 0.25rem`, роли тем
(`:where(:root:not(.dark))` / `.dark`), `@custom-variant short` (`max-height: 820px`).

Чего в продукте нет:

| Макет (`mock.css`) | Смысл | Куда переносим |
|---|---|---|
| `--mock-fill` + `--mock-fill-alpha` (+ `--mock-row-alpha` = 72% от плотности) | цвет поверхности × плотность заливки; < 100% = полупрозрачная поверхность + `backdrop-filter: blur(24px)` (строка — `blur(12px)`) | `--surface-fill`, `--surface-fill-alpha`, `--surface-row-alpha` + `surface-panel`/`surface-row` |
| `.fill-theme/mist/sand/mint/lilac` (light), `.fill-graphite/night/pine/plum` (dark) | наборы цвета заливки полей, отдельные для темы | классы `fill-*` в `main.css` (продуктовые, без `mock-` префикса) |
| `.wash-plain/lavender/mint/sand/sky/graphite` (+ тёмные `indigo/pine/amber/berry`) | пары цветов фона (`--wash-a`/`--wash-b`) | `--wash-a`, `--wash-b`, классы `wash-*` |
| `.mock-bg-tint` + `--mock-bg-tint-mix`, `--mock-page-bg` | холст: пара a/b, подмешанная в базовый цвет темы | `--page-bg-tint`, `--page-bg-tint-mix` + класс `.page-bg-tint` |
| `.mock-pattern-dots/grid/diagonal/rings/grain` + `--mock-pattern-opacity` | узоры градиентами/маской, без картинок | `--pattern-opacity` + классы `.pattern-*` |
| `.accent-indigo/teal/green/brown/orange` → `--ui-primary`, `--mock-accent-ink`, `--mock-accent-solid`; `.accent-solid`; `.accent-ink` (unlayered!) | акцент: сам цвет, тёмная/светлая ступень для мелкого текста на `bg-primary/10`, «твёрдая» ступень для залитых кнопок (AA) | `--accent-ink`, `--accent-solid`, классы `accent-*`, `.accent-ink`, `.accent-solid` |
| `.font-manrope/rubik/nunito/jakarta` (`--font-sans`) | 4 кандидата шрифта | `--font-sans`-override классы `font-*` |
| `--color-brown-300…700` | коричневый акцент (нет в Tailwind) | `@theme` в `main.css` |

Дополнительно из `preview.vue`: `Tune` (акцент; заливка и её плотность **раздельно для светлой/тёмной
темы**; режим фона `theme|color|pattern|image`; цвет фона и цвет узора раздельно по темам; насыщенность
фона; тип узора; прозрачность узора; шрифт), `DEFAULT_TUNE` («чистые темы»: плотность 100%, узора нет,
акцент indigo, шрифт rubik), `normalizeTune`/`LEGACY_*` (устойчивость к старым cookie).

Шрифты уже раздаются локально через `@nuxt/fonts` (`nuxt.config.ts`: Manrope, Rubik, Nunito Sans,
Plus Jakarta Sans, JetBrains Mono, subsets latin+cyrillic) — новых зависимостей не нужно.

Ограничения, которые придётся переписать по факту: `DESIGN.md` §1–2 («полупрозрачного стекла
в продукте нет», «чистые темы — дефолт, кастомизации нет»).

**Важно (граница задачи):** профилей и панели настроек здесь ещё нет. Задача делает токены и
классы так, чтобы **без настроек** вид был «чистым» (как сейчас по духу: сплошные поверхности),
а любой набор можно было включить классом на корне (`accent-teal`, `fill-mist`, `wash-lavender`,
`pattern-dots`, `font-manrope`). Панель, хранение и выбор профиля — задача 03.

---

## Acceptance criteria

1. **Наборы перенесены как продуктовые токены/классы** в `main.css` (без префикса `mock-`):
   `--surface-fill`, `--surface-fill-alpha`, `--surface-row-alpha`, `--page-bg-tint`,
   `--page-bg-tint-mix`, `--pattern-opacity`, `--wash-a`, `--wash-b`, `--accent-ink`,
   `--accent-solid`, `--color-brown-*`; классы `fill-*` (5 светлых + 4 тёмных), `wash-*` (5 + 4),
   `pattern-{dots,grid,diagonal,rings,grain}`, `accent-{indigo,teal,green,brown,orange}`,
   `font-{manrope,rubik,nunito,jakarta}`, `.accent-ink`, `.accent-solid`, `.page-bg-tint`.
   Значения совпадают с `mock.css` **число в число** (сверка построчно в отчёте).
2. **`surface-panel`/`surface-row` читают заливку из токенов**: при `--surface-fill-alpha: 100%`
   вид идентичен текущему (сплошной `--ui-bg`/`slate-800`, без `backdrop-filter`); при плотности
   ниже 100% фон — `color-mix` цвета набора и прозрачности, `backdrop-filter: blur(24px)`
   (строка — `blur(12px)`), границы/радиусы/грань как сейчас.
   Blur не включается при 100% (проверка: `getComputedStyle(panel).backdropFilter === 'none'`).
   `@supports not (backdrop-filter: blur(1px))` → сплошная заливка.
3. **Дефолт без настроек = «чистые темы»**: `--surface-fill-alpha: 100%`, `--pattern-opacity: 0`,
   акцент — текущий продуктовый бренд, шрифт — текущий, холст — текущий. Прогон
   `npm run design:check:local:auth` не даёт новых проблем, а `test:visual` (эталоны после задачи 01)
   остаётся зелёным **без** пересоздания — дефолтный вид не изменился.
4. **5 акцентов проходят AA в обеих темах**: для каждого `accent-*` — мелкий текст на подложке
   `bg-primary/10` (`--accent-ink`) и текст на залитой кнопке (`--accent-solid`) ≥ 4.5:1,
   в светлой и тёмной теме. Числа (10 комбинаций × 2 пары) — в отчёте задачи. Проверка
   автоматическая: новый флаг `--accent <id>` у `scripts/design-check.mjs` (ставит класс
   `accent-*` на `<html>` перед замерами) **или** e2e-спека с axe-core; флаг предпочтительнее.
5. **4 шрифта реально применяются**: класс `font-*` на `<html>` меняет `--font-sans`, и
   `getComputedStyle(document.body).fontFamily` содержит нужное семейство (все четыре уже
   раздаются `@nuxt/fonts`, без запросов в Google); переключение без перезагрузки и без
   заметного скачка (fallback-метрики `font-display: swap`).
6. **Фон страницы**: `.page-bg-tint` + `wash-*` дают ровный тон (без градиентов и «разводов» —
   это отдельно зафиксировано владельцем), узор лежит поверх и **не перехватывает клики**
   (`pointer-events-none`), не перекрывает контент и не создаёт горизонтального скролла;
   при `--pattern-opacity: 0` слой не рисуется вообще (`display: none`/`v-if` по значению).
7. **Витрина `/design`** показывает новые элементы по правилу `DESIGN.md` §1: секция «Поверхности»
   дополняется строкой «плотность заливки: 100% / 72% / 18%», образцом узора и рядом кружков-акцентов
   (5) и шрифтов (4) с названиями; ничего не «включается» глобально — только в рамках витрины.
8. **`mock.css` и `/preview` не ломаются**: страница примерки выглядит как раньше (её собственные
   классы не тронуты), служит эталоном для сверки; дублирования значений между `mock.css` и
   `main.css` быть не должно в продукте (продукт не импортирует `mock.css`).
9. **Числовые гейты**: `npm run design:check:local` и `design:check:local:auth` (включая новый
   `--accent` для всех 5) — axe 0 critical/serious, консоль 0, `requestfailed` 0, горизонтального
   скролла 0; `npm run typecheck` — 0 ошибок.
10. **Тесты**: новый `e2e/tests/theme-tokens.spec.ts` (на `/design`: токены разрешаются как в макете;
    `surface-panel` при плотности 100% — сплошной и без blur, при 18% — полупрозрачный и с blur;
    `--accent-ink`/`--accent-solid` заданы для всех 5 акцентов; 4 шрифта меняют `--font-sans`;
    узор не перехватывает клики) и зелёные `design-surfaces`, `today-home`, `shell-rail`;
    `npm run test:visual` — зелёный (эталоны дефолтного вида не меняются; если изменились —
    пересоздать осознанно и указать причину в отчёте).

---

## Подсказки по реализации

- Работа — почти целиком `apps/frontend/app/assets/css/main.css`; `app.config.ts` не должен
  задавать `colors.primary` жёстко: Nuxt UI читает `--ui-primary`, поэтому акцент переключается
  классом на `<html>`, а `brand` остаётся дефолтом.
- `.accent-ink` и `.accent-solid` держать **вне `@layer components`** (как в `mock.css`): утилита
  `text-primary` лежит в слое, unlayered-класс сильнее; иначе акцентный текст перебьётся.
- `--surface-fill` дефолт — `var(--ui-bg)` для светлой темы и `var(--color-slate-800)` для `.dark`
  (как сейчас `--surface-panel-bg`), чтобы «чистый» вид не поменялся.
- `color-mix(in oklab, var(--surface-fill) var(--surface-fill-alpha), transparent)` — ровно формула
  макета; `--surface-row-alpha` считать как `calc(var(--surface-fill-alpha) * 0.72)` (в макете 72% —
  лучше `calc`, чем дублировать ползунок).
- Blur: `backdrop-filter` включать только когда `--surface-fill-alpha` < 100%; CSS не умеет
  сравнивать проценты — либо продублировать переключатель классом `.surface-glass` (ставит тот, кто
  управляет плотностью; в задаче 03 — панель/профиль), либо `@container style(--surface-fill-alpha: …)`
  не использовать (поддержка неполная). Рекомендуется класс `.surface-glass` на корне.
- Узоры: `mask-image` для `grain` — с `-webkit-mask-image`; данные-URL держать как в макете.
- Коричневый акцент: `--color-brown-300…700` в `@theme` (в стандартной палитре Tailwind его нет).
- Проверка контраста: удобнее всего расширить `scripts/design-check.mjs` флагом `--accent <id>`
  (ставит класс на `<html>` через `page.evaluate`/`addInitScript` до замеров) и прогнать 5 значений;
  цифры из вывода — в отчёт задачи. Заодно это пригодится `design-tester` в задаче 03.
- `<html>`-классы: ставить/снимать их в задаче будет панель настроек (03); здесь достаточно, чтобы
  любой класс работал при установке вручную (`document.documentElement.classList.add('accent-teal')`).
- `DESIGN.md` §1–2 править **в задаче 03** (там же кастомизация как фича и новое решение D30);
  здесь — только `docs/areas/frontend-structure.md` (карта токенов) и витрина.
- Не переносить `mock-*`-имена в продукт: иначе `/preview` перестанет быть независимым эталоном.

## Проверка

```bash
cd /srv/projects/english-coach
cd apps/frontend && npx vue-tsc --noEmit && cd ../..

NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local:auth
# контраст всех пяти акцентов (флаг добавляется этой задачей)
for a in indigo teal green brown orange; do
  NO_PROXY='localhost,127.0.0.1,::1' node scripts/design-check.mjs --auth --no-shots --accent "$a" \
    --widths 1440 --themes light,dark --url http://localhost:3000/design
done

NO_PROXY='localhost,127.0.0.1,::1' npm run test:e2e -- theme-tokens design-surfaces shell-rail today-home
NO_PROXY='localhost,127.0.0.1,::1' npm run test:visual
```

---

## Реализация (batch, 2026-12-05)

- **Что сделано**: `mock.css` перенесён в продуктовые токены/классы `main.css` без префикса — `--surface-fill`, `--surface-fill-alpha` (100%), `--surface-row-alpha` (calc 72%), `--page-bg-tint/-mix`, `--pattern-opacity` (0), `--wash-a/b`, `--accent-ink`, `--accent-solid`, `--accent-on-soft`, `--ui-primary-soft`; классы `fill-*` (5 светлых + 4 тёмных), `wash-*` (5 + 4), `.page-bg-tint`, `.pattern` + 5 `pattern-*`, 5 `accent-*`, `.accent-ink/.accent-solid/.accent-on-soft`, `font-{manrope,rubik,nunito,jakarta}`, `.surface-glass` (blur 24px / строка 12px, `@supports not` → сплошная заливка), `@theme static --color-brown-300…700`. Дефолт «чистые темы» не изменился. `mock.css` подключает только `pages/preview.vue`; его `@layer components` снят (unlayered) — иначе он первым объявлял порядок слоёв `theme → components → base` и preflight гасил все `border` продукта. Витрина `/design`: плотность 100/72/18%, узор, 5 акцентов, 4 шрифта (маркеры `data-*`). `scripts/design-check.mjs` — флаг `--accent <id>`.
- **Файлы**: `app/assets/css/main.css`, `app/assets/css/mock.css` (снята обёртка `@layer`), `app/pages/design.vue`, `app/pages/preview.vue`, `app/app.config.ts` (solid-primary → `accent-solid`), `app/layouts/app.vue` (`accent-on-soft` на активном пункте), `scripts/design-check.mjs`, `e2e/tests/theme-tokens.spec.ts` (новый, 6 кейсов), `docs/areas/frontend-structure.md`, `docs/testing.md`, `docs/context-index.md`.
- **Приёмка вида**: PASS (итерация 3). Образцы плотности в тёмной теме 5.86–17.84:1, активный пункт рейла 4.92–7.47 (light) / 5.36–11.87 (dark) для дефолта и 5 акцентов, axe 0 critical/serious, `test:visual` 6/6 без пересоздания. Найдено и исправлено по ходу: контраст образцов (`fill-mist` → `fill-theme`), контраст активного пункта (`--accent-on-soft`/`--ui-primary-soft`), и главная регрессия — порядок CSS-слоёв от `mock.css`.
- **E2E**: `theme-tokens` 6/6 (12/12 при `--repeat-each=2`), `design-surfaces`+`shell-rail`+`today-home` 17/17, `test:visual` 6/6 (эталоны задачи 01 не тронуты).
- **Docs**: обновлены (список выше) + зафиксировано правило слоёв.
- **Коммит**: `fa7c302`.
- **Проверка**: `vue-tsc`/`typecheck`/`build:frontend` OK, `design:check:local:auth` 0 проблем, e2e зелёно.
- **Риски/долги**: `--surface-panel-bg` стал мёртвым алиасом; `.pattern-*` без базового `.pattern` рисуется при `--pattern-opacity: 0`; в тёмной теме без класса `accent-*` `--ui-primary` не объявлен (предсуществующий дефект, чинит задача 03); `DESIGN.md` §1–2 («стекла нет», «кастомизации нет») намеренно не тронут — задача 03.
