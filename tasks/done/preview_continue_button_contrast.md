# `/preview`: кнопка «Продолжить» сливается с фоном

Замечание владельца (2026-12-02): на макете кнопка «Продолжить» не видна — сливается с панелью.

## Причина (проверена по коду)

`apps/frontend/app/pages/preview.vue:821`:

```vue
<UButton icon="i-lucide-play" class="accent-solid">Продолжить</UButton>
```

`apps/frontend/app/assets/css/mock.css:187`:

```css
.accent-solid { --ui-primary: var(--mock-accent-solid, var(--ui-primary)); }
```

Это **самоссылка** custom property: `--ui-primary` определяется через себя же. По спецификации
CSS-переменных такой цикл делает свойство invalid at computed-value time → на кнопке
`--ui-primary` теряет значение (наследование перекрыто), заливка Nuxt UI не применяется,
кнопка рисуется прозрачной и сливается с панелью. `--mock-accent-solid` при этом наследуется
от `.accent-*` на корне страницы (`preview.vue:345`), то есть источник цвета есть.

## Что сделать

1. Убрать цикл в `.accent-solid`. Достаточно:

   ```css
   .accent-solid { --ui-primary: var(--mock-accent-solid, var(--color-brand-600)); }
   ```

   Fallback не должен ссылаться на `--ui-primary` (это снова цикл). `--mock-accent-solid`
   определён во всех `.accent-*` (индиго/бирюза/зелёный/коричневый/оранжевый, светлая и тёмная),
   поэтому fallback — только страховка.

2. Проверить, что кнопка получает заливку и в светлой, и в тёмной теме при **каждом** из
   пяти акцентов, белый текст читается (контраст ≥ 4.5:1). Если на каком-то акценте
   контраст не проходит — поправить `--mock-accent-solid` этого акцента, а не текст кнопки.

3. Не трогать остальную логику макета и `preview.vue` (кроме случая, если после починки CSS
   всё равно нужен другой класс — тогда объяснить в отчёте).

## Критерии приёмки

- `/preview`, 390 и 1440, светлая и тёмная: у кнопки «Продолжить» `background-color`
  не `rgba(0,0,0,0)` и заметно отличается от фона панели (замер `getComputedStyle`).
- Контраст белого текста на заливке ≥ 4.5:1 для всех пяти акцентов (axe или расчёт).
- axe 0 critical/serious, консоль 0, горизонтального скролла нет.
- Снимки: `screenshots/test/` — кнопка в светлой и тёмной, 390 и 1440 (2–4 шт.).
- `apps/frontend`: `npx vue-tsc --noEmit` — чисто (если менялся `.vue`).

## Как проверить

```bash
node scripts/design-check.mjs --no-shots --label preview-btn --out screenshots/test \
  --widths 390,1440 --themes light,dark --url http://localhost:3000/preview

node - <<'NODE'
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-proxy-server'] });
  for (const width of [390, 1440]) {
    for (const theme of ['light', 'dark']) {
      const p = await b.newPage({ viewport: { width, height: 900 } });
      await p.context().addCookies([{ name: 'nuxt-color-mode', value: theme, domain: 'localhost', path: '/' }]);
      await p.goto('http://localhost:3000/preview');
      await p.waitForTimeout(800);
      const fact = await p.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((el) => el.textContent.includes('Продолжить'));
        const st = getComputedStyle(btn);
        const panel = getComputedStyle(btn.closest('section'));
        return { bg: st.backgroundColor, color: st.color, panel: panel.backgroundColor };
      });
      console.log(width, theme, fact);
      await p.close();
    }
  }
  await b.close();
})();
NODE
```

Акценты переключаются на панели `/preview` (класс `accent-*` на корне); проверить каждый.

## Заметки

- `design-check` запускается с `NO_PROXY='localhost,127.0.0.1,::1'` (иначе прокси → 503).
- `/preview` — исключение `DESIGN.md` §1: макетные классы живут в `mock.css`, в продуктовые
  экраны не копируются. Правка остаётся в слое макета.
- E2E не требуется: правка визуальная, покрывается `design-check` + замером.

---

## Реализация (2026-12-02)

- **Причина.** `.accent-solid` объявлял `--ui-primary: var(--mock-accent-solid, var(--ui-primary))` — custom property через саму себя. По спецификации это invalid at computed-value time: на кнопке `--ui-primary` терял значение, заливка Nuxt UI не применялась, кнопка рисовалась прозрачной.
- **Что сделано.** `.accent-solid { --ui-primary: var(--mock-accent-solid, var(--color-brand-600)); }` — цикл убран, fallback не ссылается на `--ui-primary` (только страховка: `--mock-accent-solid` определён у всех пяти акцентов в обеих темах). Комментарий блока обновлён: в тёмной теме текст кнопки инвертирован (`--ui-text-inverted`), а не белый.
- **Файлы.** `apps/frontend/app/assets/css/mock.css` (только слой макета `/preview`, `DESIGN.md` §1).
- **Проверка (design-tester, PASS).** 5 акцентов × 2 темы × 390/1440: `background-color` непрозрачный (α=1), отличается от панели на 285–561; контраст текста: светлая 6.29 / 5.36 / 5.36 / 8.47 / 7.37, тёмная 5.98 / 9.56 / 9.20 / 5.97 / 7.50 — везде ≥ 4.5:1. axe 0 critical/serious, console 0, горизонтального скролла нет. Снимки: `screenshots/test/accept-theme-preview-*.png`.
- **Остаточные риски.** Нет; остальные замечания `/preview` (кнопки 24–32px, закрытый drawer за экраном) — baseline макета, не связаны с правкой.
