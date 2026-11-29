# Testing Guide

## Обзор

Проект использует только **E2E-тесты** (Playwright). Unit- и integration-тестов нет.

| Тип | Фреймворк | Расположение | Статус |
|-----|-----------|-------------|--------|
| E2E | Playwright | `e2e/tests/` | ✅ Работает |
| Unit | — | — | ❌ Нет |
| Integration | — | — | ❌ Нет |

## Запуск тестов

Все E2E-тесты запускаются последовательно: `workers=1`. Тесты используют общую БД.

```bash
# 1. Убедитесь что приложение запущено
npm run dev:backend:log    # :3000
npm run dev:frontend:log   # :5173

# 2. Запустите тесты (headless режим)
npm run test:e2e

# Один файл
npm run test:e2e -- e2e/tests/basic.spec.ts
```

> **Примечание**: для headless-режима Chrome не нужен. Playwright запускает браузер автоматически.

## Структура тестов

```
e2e/
├── playwright.config.ts      # E2E config: workers=1, headless chromium
├── global-setup.ts           # Backend check + admin password normalization
└── tests/
    └── basic.spec.ts         # Вход → создание пользователя → проверка статистики
```

## Как писать новые тесты

```typescript
// e2e/tests/my-feature.spec.ts
import { test, expect } from '@playwright/test';
import axios from 'axios';

const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:5173';
const API_URL = process.env.E2E_API_URL || 'http://localhost:3000/api';

test.describe('My Feature', () => {
  test('does something', async ({ page }) => {
    await page.goto(`${BASE_URL}/#/`);
    await expect(page.locator('h1').first()).toBeVisible({ timeout: 10_000 });
  });
});
```

### Правила

1. Импортируйте `{ test, expect }` из `@playwright/test` напрямую
2. Используйте `{ page }` fixture — Playwright управляет браузером автоматически
3. Используйте полные URL (не относительные пути)
4. Не используйте `waitForTimeout()` — используйте `expect().toBeVisible()`
5. Для API-вызовов используйте `axios` напрямую (не через `page.evaluate()`)

## Браузер для UI-проверок — два инструмента

### 1. Скрипт `scripts/ui-check.mjs` — локально **и** прод (детерминированно)

Главный способ: открывает страницы headless-Chromium, снимает скриншоты в `screenshots/`,
собирает ошибки консоли/исключения/упавшие запросы/HTTP>=400, отдаёт exit code.

```bash
npm run ui:check:local     # http://localhost:3000/ + /login
npm run ui:check:prod      # https://en-coach.duckdns.org/ + /login (через LAN-IP сервера)
node scripts/ui-check.mjs --url http://localhost:3000/admin --expect "h1\" --full --strict
```

Почему для прода нужен скрипт, а не MCP-браузер: у агента **нет публичного DNS**
(`en-coach.duckdns.org` не резолвится), а A-запись домена указывает на ZeroTier-IP `10.36.28.40`.
Скрипт запускает Chromium с `--host-resolver-rules=MAP en-coach.duckdns.org 192.168.9.165`
(LAN-IP того же сервера/Caddy/сертификата) и `--no-proxy-server` (иначе запрос уйдёт в HTTP-прокси).

Важно про окружение агента:
- dev-frontend слушает только `::1` → `http://localhost:3000`, а не `127.0.0.1`;
- в шелле заданы `http_proxy`/`https_proxy` (`192.168.9.50:10809`). Chromium и axios из-за этого
  уводят **даже localhost** в прокси → 503/таймауты. Поэтому в `scripts/ui-check.mjs` и
  `e2e/global-setup.ts` прокси отключён явно (`--no-proxy-server`, `axios.defaults.proxy = false`),
  а браузеру прода дополнительно подменяется DNS (`--host-resolver-rules`).

### 2. MCP-браузер `chrome-devtools` — интерактивные проверки локального стенда

| Что есть | Как |
|---|---|
| Навигация | `chrome-devtools_navigate { url }` |
| Скриншот | `chrome-devtools_screenshot { filePath }` |
| DOM / клики / сеть | `chrome-devtools_evaluate { script }` |
| Запуск субагента | **только `async: true`** — в foreground-детях MCP-тулы не подгружаются |

Slim-набор: нет `take_snapshot`/`click`/`fill`, нет эмуляции viewport (мобильная вёрстка — только приближённо),
консоль не читается ретроспективно. Подробно — `.pi/agents/browser-checker.md`. Внешние домены MCP-браузеру
недоступны (см. п.1) — для прода скриншоты снимает скрипт, их можно прочитать как изображения.

## Дизайн и доступность — `scripts/design-check.mjs`

Отдельный инструмент (не тесты): проверяет вид и доступность страниц.

```bash
npm run design:check:local     # 3 страницы × 390/768/1440 × light/dark
npm run design:check:prod      # то же на проде
node scripts/design-check.mjs --url http://localhost:3000/admin --label admin --strict
```

Что проверяет: ошибки консоли, упавшие запросы, **axe-core** (WCAG 2.0/2.1 A+AA:
контраст, подписи полей, alt, роли, заголовки), делает полноэкранные скриншоты в
`screenshots/design/`. Код выхода 1 при проблемах — можно ставить в CI.

Правила (из `DESIGN.md`): контраст ≥ 4.5:1, ноль critical/serious у axe, нет
горизонтального скролла на 390px, все состояния (hover/focus/disabled/loading/empty/error).
Скилл-напоминание: `.pi/skills/design-review/SKILL.md` — прогонять перед сдачей UI-правок.

## CDP режим (опционально)

Для запуска тестов в реальном браузере (не headless):

```bash
# 1. Запустите Chrome с CDP
chrome.exe --remote-debugging-port=9222    # Windows
google-chrome --remote-debugging-port=9222 # Linux

# 2. Запустите тесты в CDP-режиме
E2E_BROWSER_MODE=cdp npm run test:e2e
```

## Docker E2E

```bash
# 1. Запустите приложение
cd docker && docker compose up -d

# 2. Запустите Chrome на хосте с CDP
chrome.exe --remote-debugging-port=9222

# 3. Запустите тесты в Docker
cd docker && docker compose -f docker-compose.e2e.yml up e2e
# Playwright UI: http://localhost:8080
```

## Чек-лист перед коммитом

- [ ] Все тесты проходят: `npm run test:e2e`
- [ ] Новые функции покрыты тестами
- [ ] Тесты используют `@playwright/test` напрямую
- [ ] Тесты используют полные URL
- [ ] Нет `waitForTimeout()` — только `expect().toBeVisible()`
