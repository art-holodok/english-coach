# Кнопка темы: зона клика ≥ 36×36 и русская подпись во всех лейаутах

Найдено при smoke-тесте `design-tester` (2026-12-02), воспроизводится на текущем `main`.

## Проблема

1. На `/` при ширине 390px кнопка переключения темы — **32×32** (порог `DESIGN.md` §5 — ≥ 36×36).
   Гость видит `layouts/default.vue:52`: `<UColorModeButton color="neutral" variant="ghost" />`
   без размера — icon-only `md` даёт 32×32.
2. `UColorModeButton` рендерит английскую подпись **«Switch to dark mode»** на русской странице.
3. В `layouts/app.vue:253` уже есть своя кнопка с русской подписью и `useThemeMode()`, но
   размер не задан → она тоже 32×32 (тестировщик её не измерил: гость видит `default`).
4. В `layouts/admin.vue:112` — `<UColorModeButton … size="xs" />`, то есть ещё меньше 36px.

Итого: три разных реализации одного действия, у двух английская подпись, у всех трёх
недостаточная зона клика.

## Что сделать

Вынести переключатель темы в один компонент и использовать его везде.

- Новый `apps/frontend/app/components/ThemeToggle.vue`:
  - `UButton color="neutral" variant="ghost"` с `size="lg"` (Nuxt UI `lg` = 36×36);
  - иконка `i-lucide-sun` / `i-lucide-moon` по `isDark` из `useThemeMode()`;
  - `:aria-label` и `:title` по-русски: «Включить светлую тему» / «Включить тёмную тему»;
  - `@click="toggle()"`, без собственной логики темы (только composable).
- Заменить кнопки темы на `<ThemeToggle />` в `layouts/app.vue`, `layouts/default.vue`,
  `layouts/admin.vue`; убрать неиспользуемые импорты/деструктуризацию `useThemeMode`
  там, где она нужна была только для кнопки (проверить `rg` по файлу: `isDark`/`toggle`
  могут использоваться ещё где-то, например в палитре команд).
- Не менять размеры остальных кнопок и не вводить глобальный дефолт `size` в `app.config.ts`
  (это увеличит все кнопки приложения).
- Витрина `/design`: если на ней показан переключатель темы — заменить на новый компонент.

## Критерии приёмки

- 390 и 1440, светлая и тёмная: кнопка темы ≥ 36×36 (замер `getBoundingClientRect`).
- `aria-label`/`title` — по-русски и соответствуют текущему состоянию; смена темы работает
  и не даёт hydration-mismatch (тема из cookie, класс на `<html>` в SSR).
- Шапка `default`/`admin` не переполняется на 390 (горизонтального скролла нет).
- axe 0 critical/serious, консоль 0, упавших запросов 0.
- `apps/frontend`: `npx vue-tsc --noEmit` — чисто.

## Как проверить

```bash
node scripts/design-check.mjs --no-shots --label theme-btn --out screenshots/test \
  --widths 390,1440 --themes light,dark --url http://localhost:3000/

# размер и подпись кнопки
node - <<'NODE'
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto('http://localhost:3000/');
  const info = await p.evaluate(() => {
    const btn = [...document.querySelectorAll('button')]
      .find((el) => el.querySelector('.i-lucide-sun, .i-lucide-moon'));
    const r = btn.getBoundingClientRect();
    return { w: r.width, h: r.height, label: btn.getAttribute('aria-label') };
  });
  console.log(info);
  await b.close();
})();
NODE
```

Для админки — вход под `ADMIN_LOGIN`/`ADMIN_PASSWORD` из `e2e/.env` и `/admin` (не печатать креды).

## Заметки

- `design-check` запускается с `NO_PROXY='localhost,127.0.0.1,::1'` (иначе прокси → 503).
- E2E не требуется: правка визуальная, покрывается `design-check` + замером.

---

## Реализация (2026-12-02)

- **Что сделано.** Новый `apps/frontend/app/components/ThemeToggle.vue`: `UButton color="neutral" variant="ghost" size="lg"` (иконочная кнопка Nuxt UI — ровно 36×36), иконка `i-lucide-sun`/`i-lucide-moon` по `isDark` из `useThemeMode()`, русские `aria-label`/`title`, `@click="toggle()"`. Компонент заменил три разные реализации: `layouts/default.vue` и `layouts/admin.vue` (`UColorModeButton`, английская подпись, 32×32 и меньше), `layouts/app.vue` (своя кнопка без размера — тоже 32×32). На витрине `/design` — тоже `ThemeToggle`; из `pages/design.vue` убран неиспользуемый `toggle`.
- **Почему так.** Один вид и одна подпись на всё приложение; размер и русский label гарантированы компонентом, а не местом вызова. Глобальный дефолт размера кнопок в `app.config.ts` не менялся (иначе выросли бы все кнопки).
- **Файлы.** `app/components/ThemeToggle.vue` (новый), `app/layouts/app.vue`, `app/layouts/default.vue`, `app/layouts/admin.vue`, `app/pages/design.vue`, `docs/areas/frontend-structure.md`.
- **Проверка (design-tester, PASS).** 36×36 на `/` (390 и 1440), `/design`, admin-drawer 390; `aria-label`/`title` по-русски и меняются с темой; переключение без hydration-mismatch (SSR отдаёт класс на `<html>`); console 0, requestfailed 0, axe 0 critical/serious (18 конфигураций + админка), горизонтального скролла нет; шапки не поехали (высота задаётся логотипом). `apps/frontend`: `npx vue-tsc --noEmit` — 0 ошибок. Снимки: `screenshots/test/accept-theme-*.png`.
- **Остаточные риски.** `layouts/app.vue` не измерен живьём (нет кредов обычного пользователя) — используется тот же компонент без пропсов. Baseline вне задачи: nav-ссылка «Компоненты» 138×32 на 768, демо-кнопки витрины и кнопки макета — не трогались, вынесены в baseline-заметки приёмки.
