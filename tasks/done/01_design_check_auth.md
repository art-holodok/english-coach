# design-check: проверять авторизованные разделы (логин в скрипте)

Владелец (2026-12-04): после переноса вида макета нужно принимать вид **рабочих
разделов**, а `design-check` ходит гостем и видит только `/`, `/login`, `/design`.

---

## Контекст (анализ кода)

- `scripts/design-check.mjs` — Playwright + axe-core: обходит `--url`, для каждой ширины
  и темы делает скриншот и замеры (axe, консоль, `requestfailed`, горизонтальный скролл,
  элементы за окном, клики < 36×36). Контекст создаётся без cookie:
  `browser.newContext({ viewport, colorScheme })` — поэтому `/cards`, `/dictionary`,
  `/reading`, `/progress`, `/chat`, `/admin` открываются как гость (редирект на `/login`
  или публичный вид) и проверяют не тот экран.
- Авторизация — httpOnly cookie `auth_token` + видимый флаг `auth_logged_in`, их ставит
  `POST /api/auth/login` (`apps/backend/src/auth`). `context.request.post(...)` в Playwright
  делит cookie-jar с контекстом, поэтому после логина `page.goto` получает нужные cookie —
  ни токен, ни пароль в код/URL/логи не попадают.
- Учётные данные локального стенда лежат в `apps/backend/.env`
  (`ADMIN_LOGIN`/`ADMIN_PASSWORD`); e2e нормализует пароль на `admin123`
  (`e2e/global-setup.ts`). В репозиторий секреты не коммитить.
- `docs/testing.md` (§ «Проверка страниц без тестов» и абзац про границу с e2e) прямо
  фиксирует «скрипт ходит гостем» и «axe на авторизованных страницах не прогоняется».
  После этой задачи это утверждение станет неверным — доки надо обновить.
- `package.json`: `design:check:local` = 3 URL без авторизации; рядом нужен вариант с
  авторизацией, чтобы задачи 02/03 принимались числами, а не только глазами.

## Acceptance criteria

- У `scripts/design-check.mjs` появляется режим авторизации:
  - флаг `--auth` — логин/пароль берутся из окружения `DESIGN_CHECK_LOGIN` /
    `DESIGN_CHECK_PASSWORD`, иначе из `ADMIN_LOGIN` / `ADMIN_PASSWORD`, иначе читаются из
    `apps/backend/.env` (тот же разбор `KEY=VALUE`, что в `playwright.config.mts`);
  - флаги `--login <login>` и `--password <pass>` — явные значения (для отладки);
  - логин выполняется один раз на origin перед обходом URL;
  - если логин вернул не 2xx — печатается предупреждение «проверяю как гость», обход
    продолжается (чтобы `/login` и публичные страницы можно было проверять тем же
    прогоном), код выхода — как раньше;
  - пароль не попадает ни в stdout/stderr, ни в `--json`-отчёт, ни в имя скриншота.
- Без `--auth`/`--login` поведение прежнее (гость) — существующие `design:check:local`,
  `design:check:prod`, `design:check:quick` не меняются.
- Новый npm-скрипт `design:check:local:auth` проверяет авторизованные разделы:
  `/`, `/cards`, `/dictionary`, `/reading`, `/progress`, `/chat`, `/design` (и `/admin`,
  если админ доступен) — 390/768/1440 × light/dark, со снимками, `--label local-auth`.
- Прогон на `/cards` и `/chat` даёт HTTP 200 и **не** редиректит на `/login`
  (проверяется в отчёте: `finalUrl`/`title` — можно добавить в вывод строку, что открыт
  именно запрошенный путь; если добавили — не ломать `--json`).
- `docs/testing.md` обновлён: как проверять авторизованные страницы, откуда берутся
  креды, что пароль в артефакты не пишется. `.pi/agents/design-tester.md` — если там
  сказано «только гость», поправить формулировку.
- `npm run typecheck` — без ошибок (скрипт `mjs`, но проверяется, что не сломали сборку),
  `npm run design:check:local` — 12/12 как раньше.

## Подсказки по реализации

- Не изобретать свой HTTP-клиент: `const ctx = await browser.newContext(...)`,
  затем `const res = await ctx.request.post(`${origin}/api/auth/login`, { data: { login, password } })`.
  Проверить, что `res.ok()` и что после `page.goto('/cards')` нет `url.pathname === '/login'`.
- Чтение `.env`: маленькая функция `loadEnvFile` уже есть в `playwright.config.mts` —
  скопировать её логику (без импорта из конфига, чтобы скрипт оставался автономным).
- Вывод — в существующем стиле (`✅/⚠️/❌` + строка «Итого: …»), не менять формат без
  необходимости: на него смотрят `design-tester` и `docs`.
- Origin брать из `new URL(url).origin`; несколько URL на разных origin — логиниться на
  каждый (в наших прогонах origin один).
- Скриншоты: префикс `--label`, по умолчанию host — оставить; имена файлов не должны
  содержать логин.

## Проверка

```bash
cd /srv/projects/english-coach
NO_PROXY='localhost,127.0.0.1,::1' node scripts/design-check.mjs --auth --no-shots \
  --url http://localhost:3000/cards --url http://localhost:3000/chat
NO_PROXY='localhost,127.0.0.1,::1' node scripts/design-check.mjs --auth --label auth \
  --widths 390,1440 --themes light,dark \
  --url http://localhost:3000/ --url http://localhost:3000/cards
NO_PROXY='localhost,127.0.0.1,::1' npm run design:check:local   # гость — как раньше
```

Стенд не перезапускать, если уже поднят (`ss -ltnp | grep -E ':(3000|3001)'`). Если
поднимали — погасить за собой.

## Вне задачи

- Скриншот-эталоны и визуальные диффы (отдельная задача 04).
- Логин через UI-форму и проверка ролей/прав — не нужно, только cookie сессии админа.

---

## Реализация (batch, 2026-12-04)

- **Что сделано**: в `scripts/design-check.mjs` добавлен режим `--auth/--login/--password`:
  логин `POST /api/auth/login` через `request.newContext` (cookie-jar общий с браузерным
  контекстом), креды перебираются по источникам (`--флаги` → `DESIGN_CHECK_*` →
  `ADMIN_*` → `apps/backend/.env` → `e2e/.env`), при не-2xx — предупреждение и гостевой
  обход с прежним кодом выхода. В результат добавлены `finalUrl`/`title`, редирект на
  `/login` при удавшемся логине — проблема. Пароль не попадает в stdout/stderr/`--json`/
  имена снимков. Новый скрипт `design:check:local:auth` (7 URL × 390/768/1440 × light/dark).
- **Файлы**: `scripts/design-check.mjs`, `package.json`, `docs/testing.md`, `DESIGN.md`,
  `agents.md`, `README.md`, `docs/areas/env-vars.md`, `docs/areas/frontend-structure.md`,
  `docs/context-index.md`, `.pi/agents/design-tester.md`, `.pi/agents/design-reviewer.md`.
- **E2E**: н/у — задача меняет инструмент, а не поведение приложения; разделы уже покрыты
  `basic`, `cards-srs`, `dictionary`, `reading-library`, `progress-drills`, `chat-sessions-profile`.
- **Docs**: обновлены (см. файлы выше).
- **Коммит**: `8b9952c`.
- **Проверка**: `vue-tsc --noEmit` и `npm run typecheck` — 0 ошибок; `--auth --no-shots` на
  `/cards` и `/chat` — 12/12 конфигураций HTTP 200, редиректов на `/login` нет;
  `design:check:local` (гость) — те же 18 проверок / 6 проблем, что и до правки;
  `design:check:local:auth` — 42 проверки, 42 снимка `screenshots/design/local-auth-*.png`.
- **Известное ограничение**: замер «элементы за окном» ложно срабатывает на индикаторе
  `UProgress` при 0% (`translateX(-100%)` внутри `overflow-hidden`).
