# Ссылка «Компоненты» в шапке: высота 32px при пороге 36×36

Baseline-нарушение, найденное `design-tester` при приёмке задачи `theme_toggle_tap_target`
(2026-12-02). Правка не вносилась — вынесено отдельной задачей.

## Проблема

На `/` при ширине 768px (гость, `layouts/default.vue`) навигационная кнопка «Компоненты» —
**138×32**, высота ниже порога `DESIGN.md` §5 (кликабельная зона на телефоне ≥ 36×36).
`design-check` фиксирует её в списке `клик <36px` только при ширине ≤ 768 — на 1440 её
не видно, потому что проверка порога там отключена.

Причина: в `apps/frontend/app/layouts/default.vue:41–51` навигационные `UButton` без `size`
→ дефолтный `md` (h-8 = 32px). На 390px навигация скрыта (`hidden sm:inline-flex`),
поэтому в мобильном прогоне не всплывает; появляется с 640px и «ловится» на 768.

## Что сделать

В `apps/frontend/app/layouts/default.vue` задать навигационным кнопкам размер, который
даёт высоту ≥ 36px в Nuxt UI: `size="lg"` (h-9 = 36px). Оставить `color="neutral"`
`variant="ghost"` и `class="hidden sm:inline-flex"`.

- Не менять высоту шапки: её задаёт логотип 40px, кнопки на неё не влияют.
- Не трогать `ThemeToggle` (уже 36×36) и кнопку «Выйти» (в этом лейауте практически
  недостижима для авторизованного: `/` вошедшему отдаёт `layouts/app.vue`).
- Не вводить глобальный дефолт размера в `app.config.ts` — это увеличит все кнопки.
- Проверить оба состояния навигации: гость (только «Компоненты») и админ
  («Админ-панель» + «Компоненты»); второй — по коду/при наличии кредов.

## Объём для выбора маршрута

Факты, по которым solver сам выбирает маршрут (это не указание, а признаки):

- один файл `layouts/default.vue`, правка размера у существующих кнопок;
- токены/роли/тема/сетка/шрифт не меняются, новый компонент/страница не появляются,
  вход/админка не затрагиваются;
- проверка — одна страница `/`, причём 768 обязательна: порог 36×36 в `design-check`
  считается только при ширине ≤ 768.

Если по этим признакам это fast lane — узкий бриф `code-solver` + `toolBudget` и
приёмка: одна страница, 390/768/1440, 2 снимка. Если solver решит иначе — полный
маршрут; критерии ниже от маршрута не зависят.

## Критерии приёмки

- На 768 (и на 640, если удобно) навигационная кнопка ≥ 36×36; на 390 навигация скрыта,
  как и раньше; на 1440 размер не меньше 36 по высоте.
- Шапка не переполняется и не переносится на 640/768: `scrollWidth == clientWidth`,
  правый край в пределах окна, логотип и кнопки в одну строку.
- Ссылка ведёт на `/design`; `aria-label`/текст не менялись.
- console 0, requestfailed 0, axe 0 critical/serious, горизонтального скролла нет.
- `apps/frontend`: `npx vue-tsc --noEmit` — чисто.
- Снимки: 390 и 1440 (light) в `screenshots/test/`; 768 — числами (+снимок, если спорно).

## Как проверить

```bash
# числа на всех трёх ширинах (снимки создаются, читаем 390/1440; 768 — по необходимости)
node scripts/design-check.mjs --label fast --out screenshots/test \
  --widths 390,768,1440 --themes light --url http://localhost:3000/

# точечный замер навигации на 768
node - <<'NODE'
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const width of [390, 640, 768]) {
    const p = await b.newPage({ viewport: { width, height: 900 } });
    await p.goto('http://localhost:3000/');
    const info = await p.evaluate(() => {
      const link = [...document.querySelectorAll('header a, header button')]
        .find((el) => el.textContent.includes('Компоненты'));
      if (!link) return { visible: false };
      const r = link.getBoundingClientRect();
      return {
        visible: r.width > 0,
        w: Math.round(r.width),
        h: Math.round(r.height),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    console.log(width, info);
    await p.close();
  }
  await b.close();
})();
NODE
```

`design-check` запускать с `NO_PROXY='localhost,127.0.0.1,::1'` (иначе прокси → 503).
E2E не требуется: правка визуальная, покрывается замером и `design-check`.

## Вне задачи

- Демо-кнопки на витрине `/design` (32/28/24) — намеренно показывают все размеры Nuxt UI.
- Кнопки макета `/preview` — исключение `DESIGN.md` §1, живут в `mock.css`.
- Закрытый drawer `/preview` за экраном — так задумано.

---

## Реализация (2026-12-02)

- **Маршрут**: fast lane — один файл (`app/layouts/default.vue`), правка размера у существующих кнопок; токены/тема/сетка/шрифт не менялись, новых компонентов/страниц нет, вход/админка не затронуты. Маршрут совпал с признаками в файле задачи, расхождений нет.
- **Что сделано**: навигационному `UButton` в `v-for="item in navItems"` (`apps/frontend/app/layouts/default.vue:48`) добавлен `size="lg"` → h-9 = 36px вместо дефолтного `md` (32px). `color="neutral"`, `variant="ghost"`, `class="hidden sm:inline-flex"`, `:key`/`:to`/`:icon`/текст не тронуты. `ThemeToggle`, «Выйти», высота шапки, логотип, отступы и `app.config.ts` — без изменений.
- **Проверено**: `cd apps/frontend && npx vue-tsc --noEmit` — exit 0, ошибок типов 0 (варнинг volar-плагина `vue-router/volar/sfc-route-blocks` — окружение). `design-tester` fast lane — **PASS**: кнопка 144×36 на 640/768/1440 (было 138×32 на 768), на 390 навигация скрыта (`display: none`, 0×0); шапка `scrollWidth == clientWidth` на всех ширинах, высота 65px не изменилась, лого и контролы в одной строке; гориз. скролл 0; console 0, requestfailed 0, axe 0 critical/serious, клик <36px 0; `href="/design"`, текст и отсутствие `aria-label` сохранены. Снимков прочитано 3: `screenshots/test/test-home-390-light.png`, `test-home-1440-light.png`, `test-home-768-light-navfocus.png`. Отчёт приёмки: `logs/design/accept-nav-link-tap-target-20261202-1730.md`.
- **e2e**: н/у — правка визуальная (размер цели клика), поведение и роутинг не менялись; покрыто замером и `design-check`.
- **docs не тронуты**: правила `DESIGN.md` §5 не менялись — правка приводит элемент к уже описанному порогу.
- **Остаточные риски / TODO**: «Админ-панель» во втором состоянии навигации проверена по коду (та же `v-for`-кнопка, тот же `size="lg"`), живьём с админ-кредами не прогонялась. Ширина кнопки выросла до 144px — запаса в шапке на 640 хватает (`sw == cw`), но при добавлении новых пунктов навигации на 640 стоит перепроверить.
