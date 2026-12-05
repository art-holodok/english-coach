# Визуальный эталон: скриншот-тесты вида (Playwright toHaveScreenshot)

Владелец (2026-12-04): вид макета принят как основной; после переноса нужен механизм,
который не даёт интерфейсу молча «съехать» (радиусы, поверхности, отступы) при следующих
правках.

---

## Контекст (анализ кода)

- В проекте есть только **числовые** проверки вида: `scripts/design-check.mjs`
  (axe, консоль, раскладка) и e2e по ролям/тексту. Пиксельного эталона нет: правка
  `main.css`/`app.vue` может изменить отступ на 4px или радиус на 12px и все проверки
  останутся зелёными.
- Playwright 1.60 уже стоит (`@playwright/test`), у него есть встроенное сравнение
  скриншотов: `await expect(page).toHaveScreenshot(name, { maxDiffPixelRatio, mask, animations: 'disabled' })`.
  Оно само хранит baseline рядом со спекой (`e2e/tests/design-visual.spec.ts-snapshots/`),
  сравнивает попиксельно и в отчёте показывает diff — сторонние зависимости не нужны.
- Данные на экранах живые (dev-БД владельца): числа, даты, названия занятий, слово дня,
  активность меняются. Без маскирования таких блоков тест будет «мигать». Маскировать
  нужно **динамический контент**, а не раскладку: оболочку (рейл, отступы, панели,
  кнопки, заголовки) — не маскировать.
- Тема — cookie `nuxt-color-mode` (`light`/`dark`), авторизация — httpOnly `auth_token`
  + `auth_logged_in`; логин выполняется через `POST /api/auth/login` (см. e2e
  `fixtures.ts` / `global-setup.ts`), поэтому в тесте можно логиниться
  `page.context().request` и не трогать UI-форму.
- Шрифты Rubik самохостятся через `@nuxt/fonts`: перед снимком нужно дождаться
  `document.fonts.ready`, иначе первый прогон даст другой рендер.
- Стенд для теста — `http://localhost:3000` (baseURL из `playwright.config.mts`), SSR
  требует `NO_PROXY='localhost,127.0.0.1,::1'` в окружении.

## Acceptance criteria

- Новый спек `e2e/tests/design-visual.spec.ts` (отдельный файл, `E2E_USE_BROWSER` не
  требуется — это не UI-сценарий, а сравнение вида; но логин нужен).
- Проверяются **минимум 4 конфигурации** на трёх страницах:
  - `/` (авторизован) — 390 и 1440, светлая и тёмная;
  - `/cards` (авторизован) — 1440, светлая;
  - `/design` (гость) — 1440, светлая.
  Каждая — отдельный `toHaveScreenshot('home-1440-light.png', …)`.
- Маски (через `mask`) закрывают только динамические области: значения показателей,
  приветствие/подзаголовок со счётчиками, список плана и занятий, слово дня, «что
  подтянуть», столбики активности, дата в шапке. Маски заданы локаторами по ролям/тексту
  (`getByRole`/`getByText`), не по CSS-классам, и перечислены в комментарии.
- Ожидание: `animations: 'disabled'`, `caret: 'hide'`, `maxDiffPixelRatio: 0.01`
  (допуск на сглаживание шрифтов), `fullPage: true` для 390 (длинная страница) и
  `fullPage: false` для 1440.
- Первый прогон создаёт эталоны: `npx playwright test --config=playwright.config.mts
  e2e/tests/design-visual.spec.ts --update-snapshots`; второй прогон — зелёный без
  обновления. Файлы эталонов коммитятся (в `.gitignore` их не добавлять).
- Регрессия ловится: если поменять `--radius-panel` (например, 1.75rem → 1rem) и не
  обновлять эталон — тест падает с diff; после возврата значения — снова зелёный.
  Это проверяется в задаче и описывается в отчёте.
- npm-скрипты: `test:visual` (сравнение) и `test:visual:update` (обновление эталонов,
  с предупреждением в выводе, что менять эталон можно только осознанно).
- `docs/testing.md` — короткий раздел: что покрывает визуальный тест, как обновлять
  эталоны, почему маскируются динамические блоки, что тест не заменяет
  `design-check`/e2e.
- Остальные проверки не сломаны: `npm run design:check:local` и `today-home`/`shell-rail`
  e2e зелёные.

## Подсказки по реализации

- Логин в `test.beforeAll`/`beforeEach`: `const ctx = page.context(); const res = await
  ctx.request.post('/api/auth/login', { data: { login, password } });` — креды из
  `process.env.ADMIN_LOGIN || 'admin'` / `ADMIN_PASSWORD || 'admin123'`, как в
  `shell-rail.spec.ts`.
- Тема: `context.addCookies([{ name: 'nuxt-color-mode', value: 'dark', url: baseURL }])`
  до `goto`; для светлой — `light`. Не переключать кнопкой (лишний клик и анимация).
- Ждать готовности: `await page.goto(url, { waitUntil: 'domcontentloaded' })`,
  `await page.waitForLoadState('networkidle')` может не сработать в dev из-за HMR — надёжнее
  дождаться ключевого элемента (`getByRole('heading', { level: 1 })`) и
  `await page.evaluate(() => document.fonts.ready)` + `page.waitForTimeout(300)`.
- Маски: `mask: [page.getByRole('list', { name: /Карточек к повторению/ }), ...]`.
  Если элемент ещё не отрисован (скелетон) — маска по контейнеру.
- Имена снимков включают страницу/ширину/тему: `home-390-light.png` — так diff понятен
  без отчёта.
- Не делать эталоны для всех 18 конфигураций `design-check`: дорого и хрупко.
- `toHaveScreenshot` по умолчанию падает, если эталона нет — в задаче первый прогон
  делается с `--update-snapshots` и коммитится.
- Если разница из-за подгрузки шрифта/иконок — увеличить ожидание, а не `maxDiffPixelRatio`.

## Проверка

```bash
cd /srv/projects/english-coach
NO_PROXY='localhost,127.0.0.1,::1' npx playwright test --config=playwright.config.mts \
  e2e/tests/design-visual.spec.ts --update-snapshots   # 1-й раз: создать эталоны
NO_PROXY='localhost,127.0.0.1,::1' npx playwright test --config=playwright.config.mts \
  e2e/tests/design-visual.spec.ts                      # 2-й раз: должно быть зелёным
# регрессия: временно поменять --radius-panel в main.css → тест должен упасть → вернуть
```

Стенд не перезапускать, если поднят; после себя — погасить, если поднимали.

## Вне задачи

- Подключение визуальных тестов в CI (workflow нет; сначала стабилизировать локально).
- Эталоны для вложенных экранов (`/chat/:id`, `/reading/:id`) и админки — после
  стабилизации вида.
- Замена `design-check` визуальным тестом: они дополняют друг друга (числа vs пиксели).

---

## Реализация (batch, 2026-12-04)

- **Что сделано**: новый спек `e2e/tests/design-visual.spec.ts` — 6 эталонов
  `toHaveScreenshot`: `/` вошедшим 390+1440 × light/dark (на 390 `fullPage: true`),
  `/cards` 1440 light, `/design` гостем 1440 light. Маски — только динамика, локаторами
  по ролям/тексту (приветствие и счётчики, показатели дня, план и занятия, слово дня,
  «что подтянуть», активность за неделю; на `/cards` — счётчики, прогресс дня, карточка,
  группы оценки/вариантов). `animations: 'disabled'`, `caret: 'hide'`,
  `maxDiffPixelRatio: 0.01`; дополнительно `maxDiffPixels: 100` и `threshold: 0.05` —
  иначе регрессия радиуса (1% от 1440×900 = 12 960 px) оставалась незамеченной.
  Dev-only кнопка DevTools исключена из кадров блокировкой `/__devtools/**`.
  npm-скрипты `test:visual` / `test:visual:update` + `scripts/visual-update-warning.mjs`.
- **Файлы**: `e2e/tests/design-visual.spec.ts`,
  `e2e/tests/design-visual.spec.ts-snapshots/` (6 PNG, коммитятся),
  `scripts/visual-update-warning.mjs`, `package.json`, `docs/testing.md`, `DESIGN.md`,
  `agents.md`, `README.md`, `docs/areas/frontend-structure.md`, `docs/context-index.md`,
  `docs/tutor/90-state.md`.
- **E2E**: `design-visual.spec.ts` — 6 тестов зелёно (test-runner, без diff-пикселей);
  регрессионная проверка `--radius-panel: 1rem` — 5 из 6 упали с diff (309/1073/224/782/112 px),
  после возврата `1.75rem` — снова 6 passed. `today-home` + `shell-rail` — 13 passed.
- **Docs**: обновлены (см. файлы выше).
- **Коммит**: `4a020c6`.
- **Проверка**: `vue-tsc --noEmit` — 0 ошибок; `design:check:local` — базовая линия
  18/6/8 без новых проблем.
- **Остаток**: эталоны платформозависимы (`-linux`); живые данные dev-БД могут менять
  высоту блоков; ветка `/cards` с открытой карточкой масками не прогонялась.
