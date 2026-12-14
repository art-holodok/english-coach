#!/usr/bin/env node
/**
 * design-check.mjs — автоматическая проверка интерфейса «глазами дизайнера и аудитора».
 *
 * Что делает для каждого URL × ширины экрана × темы:
 *   1) открывает страницу в реальном Chromium и ждёт загрузки;
 *   2) собирает ошибки консоли и упавшие запросы (это ломает вид и поведение);
 *   3) прогоняет axe-core (WCAG 2.0/2.1 A+AA): контраст, подписи полей,
 *      alt-тексты, роли, порядок заголовков;
 *   4) замеряет раскладку числами: горизонтальный скролл, элементы за границей
 *      экрана, кликабельные зоны меньше 36×36 — то, что раньше искали глазами
 *      по снимкам. Числа дешевле изображений и проверяются на всех конфигурациях;
 *   5) делает полноэкранный скриншот в screenshots/design/ — как артефакт
 *      приёмки для человека, а не для обязательного просмотра моделью.
 *      По умолчанию снимок пишется ТОЛЬКО для проблемной конфигурации
 *      (`--shots problems`): числовой вердикт не требует картинки.
 *
 * Зачем: «кривые элементы и шрифты» ловятся не на глаз, а прогоном перед сдачей.
 * Числа (axe + раскладка) дешевле изображений и проверяются на всех конфигурациях.
 * Скриншоты — точечный артефакт: на разбор проблемы и на сдачу (DESIGN.md §6:
 * 0 снимков на обычную правку, 1 — на разбор числовой проблемы, 2 — на сдачу).
 * Старые PNG в каталоге `--out` подчищаются по возрасту (`--keep-days`), чтобы
 * каталог не пух без ограничения.
 *
 * Запуск:
 *   node scripts/design-check.mjs --url http://localhost:3000/ --url http://localhost:3000/login
 *   node scripts/design-check.mjs --label prod --url https://en-coach.duckdns.org/ --dark
 *   node scripts/design-check.mjs --url ... --strict   # падать на любом замечании
 *   node scripts/design-check.mjs --url ... --quick    # быстрая: 1440 + светлая, без снимков
 *   node scripts/design-check.mjs --url ... --shots all  # снимок на каждую конфигурацию (сдача)
 *   node scripts/design-check.mjs --url ... --no-shots # = --shots none, проверка без записи файлов
 *   node scripts/design-check.mjs --auth --url http://localhost:3000/cards  # залогиненным админом
 *
 * Снимки (`--shots`), по умолчанию `problems`:
 *   problems — PNG только у конфигурации с проблемой: axe critical/serious > 0,
 *              непустые consoleErrors/failedRequests, layout.overflowX > 0,
 *              layout.outside или layout.small непустые. Ноль проблем → файла нет.
 *   all      — PNG на каждую конфигурацию (прежнее поведение; для сдачи)
 *   none     — не писать ничего (то же, что старый `--no-shots`)
 *   В конце прогона stdout: «Снимков: N из M конфигураций (режим …)».
 *
 * Ретенция: в начале прогона из каталога `--out` удаляются `*.png` старше
 * `--keep-days` (по умолчанию 7; `0` — все прежние). Только PNG в самом каталоге,
 * без рекурсии, ошибки удаления — предупреждение (прогон не падает).
 *
 * Флаги:
 *   --url <u>        адрес (можно несколько раз)
 *   --label <name>   префикс имени файлов (по умолчанию host)
 *   --widths <list>  ширины через запятую (по умолчанию 390,768,1440)
 *   --themes <list>  light,dark (по умолчанию оба)
 *   --strict         падать и на moderate-нарушениях
 *   --out <dir>      каталог для скриншотов (по умолчанию screenshots/design)
 *   --shots <mode>   all|problems|none (по умолчанию problems — только проблемные)
 *   --no-shots       алиас --shots none (обратная совместимость)
 *   --keep-days <n>  удалять PNG старше n дней из --out при старте (по умолчанию 7; 0 — все)
 *   --quick          = --widths 1440 --themes light --shots none
 *   --json           вывести отчёт в JSON
 *   --resolve h:i    принудительный резолв домена (LAN/ZT-IP, как в ui-check)
 *   --auth           залогиниться админом перед обходом (иначе гость)
 *   --accent <id>    акцент вида (indigo|teal|green|brown|orange): ставит класс
 *                    `accent-<id>` на `<html>` ДО замеров — axe и раскладка
 *                    проверяются на том же виде, что увидит человек с этим
 *                    акцентом (панель настроек темы ставит класс туда же).
 *                    Снимки получают суффикс `-accent-<id>`, чтобы не затирать
 *                    комплект дефолтного вида.
 *   --login <l>      явный логин (вместе с --password; для отладки)
 *   --password <p>   явный пароль
 *
 * Авторизация (--auth / --login / --password):
 *   Закрытые разделы (`/cards`, `/dictionary`, `/reading`, `/progress`, `/chat`, `/admin`)
 *   без cookie открываются как гость (редирект на `/login`) — проверялся бы не тот экран.
 *   Скрипт делает `POST <origin>/api/auth/login` через `context.request` (общий cookie-jar
 *   с браузерным контекстом) — токен и пароль не попадают ни в URL, ни в код, ни в вывод.
 *   Креды по порядку: `--login/--password` → `DESIGN_CHECK_LOGIN`/`DESIGN_CHECK_PASSWORD` →
 *   `ADMIN_LOGIN`/`ADMIN_PASSWORD` (окружение) → `apps/backend/.env` → `e2e/.env`
 *   (global-setup e2e нормализует пароль админа на `admin123`). Источники перебираются,
 *   пока логин не ответит 2xx: «.env устарел» — обычное дело для dev-базы.
 *   Если логин не удался — предупреждение «проверяю как гость» и обход продолжается
 *   (публичные страницы проверяются тем же прогоном, код выхода не меняется).
 *   В артефакты (stdout/stderr, `--json`, имена снимков) попадает только имя источника кредов.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, request } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const opfs = parseArgs(process.argv.slice(2));

/** Акценты вида (`accent-*` в `main.css`). Флаг `--accent` берёт один из них. */
const ACCENTS = ['indigo', 'teal', 'green', 'brown', 'orange'];

if (opfs.accent && !ACCENTS.includes(opfs.accent)) {
  console.warn(
    `⚠️  --accent ${opfs.accent}: нет в списке (${ACCENTS.join(', ')}) — проверяю как есть`,
  );
}

function parseArgs(argv) {
  const out = {
    urls: [],
    label: '',
    resolve: [],
    widths: [390, 768, 1440],
    themes: ['light', 'dark'],
    strict: false,
    shots: 'problems',
    keepDays: 7,
    out: 'screenshots/design',
    json: false,
    auth: false,
    accent: '',
    login: '',
    password: '',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') out.urls.push(argv[++i]);
    else if (a === '--label') out.label = argv[++i];
    else if (a === '--auth') out.auth = true;
    // Акцент: любое значение, кроме пустого. Неизвестный id не падение — проверяем,
    // что видит человек; список нужен только для предупреждения в выводе.
    else if (a === '--accent') out.accent = argv[++i] ?? '';
    else if (a === '--login') out.login = argv[++i] ?? '';
    else if (a === '--password') out.password = argv[++i] ?? '';
    else if (a === '--widths') out.widths = argv[++i].split(',').map(Number);
    else if (a === '--themes') out.themes = argv[++i].split(',');
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--strict') out.strict = true;
    else if (a === '--shots') out.shots = argv[++i] ?? '';
    // Обратная совместимость: старый флаг = «не писать ничего».
    else if (a === '--no-shots') out.shots = 'none';
    else if (a === '--keep-days') out.keepDays = Number(argv[++i]);
    else if (a === '--json') out.json = true;
    else if (a === '--quick') {
      out.widths = [1440];
      out.themes = ['light'];
      out.shots = 'none';
    }
    else if (a === '--resolve') out.resolve.push(argv[++i]);
  }
  // Опечатка в режиме или в сроке ретенции не должна молча менять поведение.
  if (!['all', 'problems', 'none'].includes(out.shots)) {
    console.warn(`⚠️  --shots ${out.shots}: ожидалось all|problems|none — беру problems`);
    out.shots = 'problems';
  }
  if (!Number.isFinite(out.keepDays) || out.keepDays < 0) {
    console.warn(`⚠️  --keep-days ${out.keepDays}: ожидалось число ≥ 0 — беру 7`);
    out.keepDays = 7;
  }
  if (!out.urls.length) {
    console.error('Укажите хотя бы один --url');
    process.exit(2);
  }
  return out;
}

/**
 * Есть ли у конфигурации хоть одна проблема — условие записи снимка в режиме
 * `problems`. Считается по тем же числам, что и итоговый вердикт.
 */
function hasProblems({ serious, consoleErrors, failedRequests, layout }) {
  return (
    serious > 0 ||
    consoleErrors.length > 0 ||
    failedRequests.length > 0 ||
    layout.overflowX > 0 ||
    layout.outside.length > 0 ||
    layout.small.length > 0
  );
}

/**
 * Ретенция каталога снимков: удалить `*.png` старше `keepDays` дней.
 * Только файлы в самом каталоге (без рекурсии, без каталогов), ошибки —
 * предупреждением: нет прав на файл — не повод ронять прогон проверок.
 */
function pruneOldShots(dir, keepDays) {
  if (!fs.existsSync(dir)) return 0;
  const cutoff = Date.now() - keepDays * 24 * 60 * 60 * 1000;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    console.warn(`⚠️  Очистка ${dir}: ${err.message.slice(0, 120)}`);
    return 0;
  }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile() || !/\.png$/i.test(entry.name)) continue;
    const file = path.join(dir, entry.name);
    try {
      if (fs.statSync(file).mtimeMs >= cutoff) continue;
      fs.unlinkSync(file);
      removed++;
    } catch (err) {
      console.warn(`⚠️  Не удалось удалить ${file}: ${err.message.slice(0, 120)}`);
    }
  }
  return removed;
}

function slug(url) {
  const u = new URL(url);
  const p = u.pathname === '/' ? 'home' : u.pathname.replace(/^\/|\/$/g, '').replace(/\//g, '-');
  return `${p}`;
}

// Путь без хвостового слеша: `/cards/` → `/cards`, `/` → `/`. Нужен, чтобы в отчёте
// показать, что открыт именно запрошенный раздел, а не `/login` после редиректа.
function pathOf(url) {
  try {
    const p = new URL(url).pathname.replace(/\/+$/, '');
    return p || '/';
  } catch {
    return url;
  }
}

/**
 * Разбор env-файла `KEY=VALUE` — та же логика, что в `playwright.config.mts`,
 * продублирована намеренно: скрипт остаётся автономным (без импорта конфига).
 */
function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const env = {};
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    env[key] = val.replace(/^"|"$/g, '').replace(/^'|'$/g, '');
  }
  return env;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Режим авторизации: включается только флагами (--auth / --login / --password),
 * чтобы прогоны без них оставались гостевыми, как раньше.
 */
const authEnabled = opfs.auth || Boolean(opfs.login) || Boolean(opfs.password);

/**
 * Кандидаты в креды по порядку старшинства:
 *   --login/--password → DESIGN_CHECK_LOGIN/PASSWORD → ADMIN_LOGIN/PASSWORD (окружение)
 *   → apps/backend/.env → e2e/.env (global-setup e2e нормализует пароль на admin123).
 * Перебираем по очереди, пока логин не ответит 2xx: dev-базу правит и e2e, и человек
 * (`npm run create-admin`), так что отдельный `.env` может устареть — это не ошибка входа,
 * а повод взять следующий источник.
 */
function credCandidates() {
  const backendEnv = loadEnvFile(path.join(ROOT, 'apps/backend/.env'));
  const e2eEnv = loadEnvFile(path.join(ROOT, 'e2e/.env'));
  const sources = [
    { source: 'DESIGN_CHECK_*', login: process.env.DESIGN_CHECK_LOGIN, password: process.env.DESIGN_CHECK_PASSWORD },
    { source: 'ADMIN_*', login: process.env.ADMIN_LOGIN, password: process.env.ADMIN_PASSWORD },
    { source: 'apps/backend/.env', login: backendEnv.ADMIN_LOGIN, password: backendEnv.ADMIN_PASSWORD },
    { source: 'e2e/.env', login: e2eEnv.ADMIN_LOGIN, password: e2eEnv.ADMIN_PASSWORD },
  ];
  const useFlags = Boolean(opfs.login || opfs.password);
  const seen = new Set();
  return sources
    .map((s) => ({
      source: useFlags ? 'флаги --login/--password' : s.source,
      login: opfs.login || s.login || '',
      password: opfs.password || s.password || '',
    }))
    .filter((c) => {
      if (!c.login || !c.password) return false;
      const key = `${c.login}\u0000${c.password}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * Логин на origin: `POST /api/auth/login` через API-контекст Playwright.
 * Ни логин, ни пароль не попадают в возвращаемое наружу описание ошибки.
 */
async function loginOrigin(origin, candidates) {
  if (!candidates.length) {
    return { ok: false, status: 0, cookies: [], reason: 'креды не найдены (DESIGN_CHECK_*/ADMIN_*/apps/backend/.env)' };
  }
  // Логин — `fetch` внутри самой страницы, а не `request.newContext`/`context.request`:
  // только сетевой стек страницы наследует `--host-resolver-rules` из `--resolve`.
  // На проде домен с машины разработчика не резолвится, и API-контексты падали на
  // `getaddrinfo EAI_AGAIN`, проверка молча шла гостем.
  const ctx = await browser.newContext();
  let failure = '';
  try {
    const page = await ctx.newPage();
    await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    for (const candidate of candidates) {
      // Сам пароль в отчёт/консоль не попадает — только статус и источник кредов.
      const status = await page.evaluate(async (creds) => {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds),
        });
        return res.status;
      }, { login: candidate.login, password: candidate.password });
      if (status >= 200 && status < 300) {
        const cookies = await ctx.cookies();
        return { ok: true, status, source: candidate.source, cookies };
      }
      failure = `HTTP ${status} (${candidate.source})`;
    }
  } catch (err) {
    failure = `ошибка запроса: ${err.message.slice(0, 120)}`;
  } finally {
    await ctx.close();
  }
  return { ok: false, status: 0, cookies: [], reason: failure };
}

// Полноценный Chromium (не headless-shell): с headless-shell TLS-хендшейк
// к нашему Caddy падает, а проверять прод надо тем же браузером, что и ui-check.
function findChromium() {
  if (process.env.CHROME_PATH && fs.existsSync(process.env.CHROME_PATH)) return process.env.CHROME_PATH;
  const root = path.join(process.env.HOME || '/root', '.cache', 'ms-playwright');
  if (!fs.existsSync(root)) return null;
  const builds = fs
    .readdirSync(root)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const b of builds) {
    const bin = path.join(root, b, 'chrome-linux64', 'chrome');
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

// --resolve host:ip — когда домен резолвится не туда (у нас прод виден только по LAN/ZT-IP).
const resolverRule = opfs.resolve.length
  ? [`--host-resolver-rules=${opfs.resolve.map((r) => `MAP ${r.split(':')[0]} ${r.split(':').slice(1).join(':')}`).join(',')}`]
  : [];

const executablePath = findChromium();
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--no-proxy-server', '--no-sandbox', '--disable-dev-shm-usage', ...resolverRule],
});

const authByOrigin = new Map();
const loginLog = [];

if (authEnabled) {
  const candidates = credCandidates();
  for (const origin of [...new Set(opfs.urls.map((u) => new URL(u).origin))]) {
    const login = await loginOrigin(origin, candidates);
    authByOrigin.set(origin, login.cookies);
    loginLog.push({
      origin,
      ok: login.ok,
      status: login.status,
      ...(login.ok ? { source: login.source } : { reason: login.reason }),
    });
    if (!opfs.json) {
      if (login.ok) {
        console.log(`🔑 Логин ${origin}: OK (HTTP ${login.status}, креды: ${login.source})`);
      } else {
        console.log(`⚠️  Логин ${origin}: ${login.reason} — проверяю как гость`);
      }
    }
  }
}

// Origin'ы, где логин действительно удался: только для них редирект на `/login`
// считается проблемой (при гостевом обходе — это ожидаемый вид).
const authedOrigins = new Set(loginLog.filter((l) => l.ok).map((l) => l.origin));
const authLost = (r) =>
  authedOrigins.has(new URL(r.url).origin) && pathOf(r.url) !== '/login' && pathOf(r.finalUrl) === '/login';

// Режим none — не создаём каталог и не трогаем файлы прогоном; ретенция при этом
// всё равно работает: старые снимки чистятся по возрасту независимо от режима.
if (opfs.shots !== 'none') fs.mkdirSync(opfs.out, { recursive: true });
const pruned = pruneOldShots(opfs.out, opfs.keepDays);
if (!opfs.json) console.log(`Удалено старых снимков: ${pruned}`);

const results = [];
let shotsWritten = 0;

for (const url of opfs.urls) {
  for (const width of opfs.widths) {
    for (const theme of opfs.themes) {
      // Имя проверки и снимка: с --accent получает суффикс, чтобы комплект
      // дефолтного вида (и его скриншоты) не затирался прогоном по акцентам.
      const baseName = `${opfs.label ? opfs.label + '-' : ''}${slug(url)}-${width}-${theme}`;
      const name = opfs.accent ? `${baseName}-accent-${opfs.accent}` : baseName;
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const host = new URL(url).hostname;
      await context.addCookies([{ name: 'nuxt-color-mode', value: theme, domain: host, path: '/' }]);

      // Cookie сессии админа (если логин прошёл): та же cookie-jar, что у API-контекста.
      // Фильтр по хосту — на случай прогона по нескольким хостам одного стенда (`localhost`/IP).
      const sessionCookies = (authByOrigin.get(new URL(url).origin) ?? []).filter((c) => {
        const domain = String(c.domain || '').replace(/^\./, '');
        return domain && (host === domain || host.endsWith(`.${domain}`));
      });
      if (sessionCookies.length) {
        await context.addCookies(
          sessionCookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || '/' })),
        );
      }

      const page = await context.newPage();
      const consoleErrors = [];
      const failedRequests = [];
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text());
      });
      page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
      page.on('requestfailed', (r) => failedRequests.push(`${r.url()} — ${r.failure()?.errorText ?? 'failed'}`));

      let status = 0;
      let violations = [];
      let finalUrl = url;
      let title = '';
      let layout = { vw: width, overflowX: 0, outside: [], small: [] };
      try {
        // 'load' вместо 'networkidle': в dev-режиме HMR держит соединение открытым,
        // и ожидание «тишины в сети» не наступает никогда.
        const response = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
        status = response?.status() ?? 0;
        await page.waitForTimeout(1200);

        // --accent: акцент ставится классом на <html> ДО замеров (axe и
        // раскладка) — ровно так же, как это делает панель настроек темы
        // (задача 03). Гидрация уже прошла, класс не снимется.
        if (opfs.accent) {
          await page.evaluate((id) => document.documentElement.classList.add(`accent-${id}`), opfs.accent);
          await page.waitForTimeout(150);
        }
        // Куда фактически попали: `--auth` должен открыть запрошенный раздел, а не `/login`.
        finalUrl = page.url();
        title = await page.title();

        const axe = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        violations = axe.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
        }));

        // Раскладка — числами: это заменяет просмотр снимка в типовых случаях
        // (обрезано, выехало, мелкая кнопка) и работает на всех ширинах.
        layout = await page.evaluate(() => {
          const vw = document.documentElement.clientWidth;
          const overflowX = Math.max(0, document.documentElement.scrollWidth - vw);

          const label = (el) => {
            const id = el.id ? `#${el.id}` : '';
            const cls =
              typeof el.className === 'string' && el.className.trim()
                ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
                : '';
            const text = (el.textContent || '').trim().slice(0, 24);
            return `${el.tagName.toLowerCase()}${id}${cls}${text ? ` «${text}»` : ''}`;
          };
          const visible = (st) =>
            st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity) > 0.01;
          const inScroller = (el) => {
            for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
              if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return true;
            }
            return false;
          };

          const outside = [];
          for (const el of document.querySelectorAll('body *')) {
            const st = getComputedStyle(el);
            if (!visible(st)) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;
            if (inScroller(el)) continue;
            if (r.right > vw + 2 || r.left < -2) {
              outside.push({ el: label(el), left: Math.round(r.left), right: Math.round(r.right) });
              if (outside.length >= 5) break;
            }
          }

          const small = [];
          for (const el of document.querySelectorAll(
            'button, [role="button"], input:not([type="hidden"]), select, textarea, summary, a[href]',
          )) {
            const st = getComputedStyle(el);
            if (!visible(st)) continue;
            if (el.tagName === 'A' && st.display === 'inline') continue; // ссылки внутри текста
            const r = el.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;
            if (r.width < 36 || r.height < 36) {
              small.push({ el: label(el), w: Math.round(r.width), h: Math.round(r.height) });
              if (small.length >= 3) break;
            }
          }

          // «Кликабельная зона на телефоне» (DESIGN.md §5) — проверяем на узких экранах,
          // на десктопе мелкие иконки-кнопки допустимы.
          return { vw, overflowX, outside, small: vw <= 768 ? small : [] };
        });

        // Снимок делается здесь же, в момент конфигурации (после axe и замеров
        // раскладки): в режиме problems уже известно, есть ли что разбирать.
        const seriousCount = violations.filter((v) => ['critical', 'serious'].includes(v.impact)).length;
        const shoot =
          opfs.shots === 'all' ||
          (opfs.shots === 'problems' &&
            hasProblems({ serious: seriousCount, consoleErrors, failedRequests, layout }));
        if (shoot) {
          await page.screenshot({
            path: path.join(opfs.out, `${name}.png`),
            fullPage: true,
          });
          shotsWritten++;
        }
      } catch (err) {
        consoleErrors.push(`navigation: ${err.message}`);
      }

      await context.close();

      const serious = violations.filter((v) => ['critical', 'serious'].includes(v.impact));
      results.push({
        name,
        url,
        width,
        theme,
        status,
        finalUrl,
        title,
        consoleErrors,
        failedRequests,
        violations,
        layout,
        serious: serious.length,
      });
    }
  }
}

await browser.close();

const layoutBroken = (r) => r.layout.overflowX > 1 || r.layout.outside.length > 0;

const problems = results.filter(
  (r) =>
    r.status !== 200 ||
    r.consoleErrors.length ||
    r.failedRequests.length ||
    r.serious > 0 ||
    layoutBroken(r) ||
    // Сессия была, но страница всё равно ушла на /login — значит авторизация не применилась.
    // При гостевом обходе (логин не удался или не просили) — это ожидаемо, код выхода не меняем.
    authLost(r),
);
const warnings = results.filter((r) => r.violations.length > r.serious || r.layout.small.length);

if (opfs.json) {
  console.log(
    JSON.stringify(
      {
        auth: { enabled: authEnabled, logins: loginLog },
        accent: opfs.accent || null,
        results,
        problems: problems.length,
        warnings: warnings.length,
        shots: { mode: opfs.shots, written: shotsWritten, configs: results.length },
        pruned,
      },
      null,
      2,
    ),
  );
} else {
  if (opfs.accent) console.log(`🎨 Акцент: ${opfs.accent} (класс accent-${opfs.accent} на <html>)\n`);
  for (const r of results) {
    const ok =
      r.status === 200 &&
      !r.consoleErrors.length &&
      !r.failedRequests.length &&
      r.serious === 0 &&
      !layoutBroken(r) &&
      !authLost(r);
    const mark = ok ? '✅' : '⚠️ ';
    console.log(`${mark} ${r.name} — HTTP ${r.status} · ${r.serious} критичных a11y · ${r.consoleErrors.length} ошибок консоли`);
    if (authEnabled) {
      // Главное доказательство режима --auth: открыт запрошенный раздел, а не `/login`.
      console.log(`     открыт: ${r.finalUrl} · title «${r.title}»`);
    } else if (r.finalUrl && pathOf(r.finalUrl) !== pathOf(r.url)) {
      console.log(`     редирект: ${r.finalUrl} · title «${r.title}»`);
    }
    for (const e of r.consoleErrors.slice(0, 3)) console.log(`     console: ${e.slice(0, 160)}`);
    for (const v of r.violations.slice(0, 5)) {
      console.log(`     a11y[${v.impact}] ${v.id}: ${v.help} → ${v.nodes.join(' | ')}`);
    }
    if (r.layout.overflowX > 1) {
      console.log(`     layout: горизонтальный скролл +${r.layout.overflowX}px (окно ${r.layout.vw}px)`);
    }
    for (const o of r.layout.outside) {
      console.log(`     layout: за границей экрана ${o.el} [${o.left}…${o.right}]`);
    }
    for (const s of r.layout.small) {
      console.log(`     клик < 36px: ${s.el} ${s.w}×${s.h}`);
    }
  }
  console.log(
    `\nИтого: ${results.length} проверок, проблем: ${problems.length}, замечаний (не критичных): ${warnings.length}`,
  );
  console.log(`Снимков: ${shotsWritten} из ${results.length} конфигураций (режим ${opfs.shots})`);
  if (shotsWritten) console.log(`Каталог снимков: ${opfs.out}/`);
}

const fail = opfs.strict ? problems.length + warnings.length > 0 : problems.length > 0;
process.exit(fail ? 1 : 0);
