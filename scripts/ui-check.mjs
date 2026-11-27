#!/usr/bin/env node
/**
 * ui-check.mjs — детерминированная браузерная проверка локального стенда и прода.
 *
 * Зачем, если есть chrome-devtools MCP: MCP-браузер видит только то, что резолвится
 * системным DNS. У агента нет публичного DNS, а прод-домен указывает на ZeroTier-IP
 * (10.36.28.40). Поэтому для прода браузер запускается с
 * `--host-resolver-rules=MAP en-coach.duckdns.org 192.168.9.165` (LAN-IP сервера:
 * тот же Caddy, тот же сертификат) и с `--no-proxy-server` (иначе запрос уйдёт в
 * HTTP-прокси и умрёт).
 *
 * Заодно этот скрипт — то, что можно запускать в CI и в batch-пайплайне:
 * скриншоты + ошибки консоли/страницы/сети + ненулевой exit code при ошибках.
 *
 * Использование:
 *   node scripts/ui-check.mjs --url http://localhost:3000/ --label local
 *   node scripts/ui-check.mjs --url https://en-coach.duckdns.org/ --url https://en-coach.duckdns.org/login --label prod
 *
 * Флаги:
 *   --url <url>        адрес для проверки (можно повторять); обязателен
 *   --label <name>     префикс имени файлов скриншотов (по умолчанию host)
 *   --out <dir>        каталог скриншотов (по умолчанию screenshots/)
 *   --wait <ms>        пауза после load перед снимком (по умолчанию 800)
 *   --expect <css>     CSS-селектор, который должен присутствовать на странице
 *   --full             полноэкранный скриншот (по умолчанию — вьюпорт)
 *   --strict           падать и на 404 по ресурсам (по умолчанию падаем только на JS/сетевые ошибки)
 *   --json             вывести машинночитаемый результат
 *
 * Коды выхода: 0 — всё чисто; 1 — есть ошибки; 2 — ошибка запуска.
 */

import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const PROD_DOMAIN = 'en-coach.duckdns.org';
const PROD_LAN_IP = '192.168.9.165';

function parseArgs(argv) {
  const opts = { urls: [], out: 'screenshots', wait: 800, expect: [], full: false, strict: false, json: false, label: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') opts.urls.push(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--label') opts.label = argv[++i];
    else if (a === '--wait') opts.wait = Number(argv[++i]);
    else if (a === '--expect') opts.expect.push(argv[++i]);
    else if (a === '--full') opts.full = true;
    else if (a === '--strict') opts.strict = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') {
      console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0]);
      process.exit(0);
    } else {
      console.error(`Неизвестный аргумент: ${a}`);
      process.exit(2);
    }
  }
  if (!opts.urls.length) {
    console.error('Нужен хотя бы один --url');
    process.exit(2);
  }
  return opts;
}

/**
 * Ищем уже скачанный Chromium Playwright. Версия браузера и версия библиотеки
 * могут не совпадать (в образе агента лежат оба), поэтому вместо обязательного
 * `npx playwright install` берём самый свежий локальный билд, если он есть.
 * Переопределяется через CHROME_PATH.
 */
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

const slug = (s) =>
  s
    .replace(/^https?:\/\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'page';

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  fs.mkdirSync(opts.out, { recursive: true });

  const executablePath = findChromium();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
    args: [
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--no-proxy-server',
      `--host-resolver-rules=MAP ${PROD_DOMAIN} ${PROD_LAN_IP}`,
    ],
  });

  const results = [];

  try {
    for (const url of opts.urls) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();

      const consoleErrors = [];
      const pageErrors = [];
      const failedRequests = [];
      const badResponses = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('requestfailed', (req) =>
        failedRequests.push(`${req.method()} ${req.url()} — ${req.failure()?.errorText ?? 'failed'}`),
      );
      page.on('response', (res) => {
        if (res.status() >= 400) badResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      });

      const started = Date.now();
      let status = 0;
      let navError = null;
      try {
        const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
        status = response?.status() ?? 0;
      } catch (err) {
        navError = err.message;
      }
      const elapsed = Date.now() - started;

      const title = navError ? null : await page.title().catch(() => null);
      const viewport = navError
        ? null
        : await page
            .evaluate(() => ({
              inner: `${window.innerWidth}x${window.innerHeight}`,
              horizontalOverflow:
                document.documentElement.scrollWidth > document.documentElement.clientWidth,
            }))
            .catch(() => null);

      const missing = [];
      if (!navError) {
        for (const sel of opts.expect) {
          const count = await page.locator(sel).count().catch(() => -1);
          if (count <= 0) missing.push(sel);
        }
      }

      const file = path.join(
        opts.out,
        `${slug(opts.label || url)}-${slug(url)}-${stamp()}${opts.full ? '-full' : ''}.png`,
      );
      if (!navError) {
        await page.screenshot({ path: file, fullPage: opts.full });
      }
      await context.close();

      const hardErrors = [];
      if (navError) hardErrors.push(`навигация: ${navError}`);
      if (!navError && status >= 400) hardErrors.push(`HTTP ${status}`);
      if (pageErrors.length) hardErrors.push(`JS-исключения: ${pageErrors.length}`);
      if (failedRequests.length) hardErrors.push(`запросы упали: ${failedRequests.length}`);
      if (opts.strict && badResponses.length) hardErrors.push(`HTTP >= 400: ${badResponses.length}`);
      if (missing.length) hardErrors.push(`нет селекторов: ${missing.join(', ')}`);

      results.push({
        url,
        status,
        ms: elapsed,
        title,
        viewport,
        screenshot: navError ? null : file,
        consoleErrors,
        pageErrors,
        failedRequests,
        badResponses,
        missing,
        ok: hardErrors.length === 0,
        problems: hardErrors,
      });
    }
  } finally {
    await browser.close();
  }

  if (opts.json) {
    console.log(JSON.stringify(results, null, 2));
  } else {
    for (const r of results) {
      console.log(`\n${r.ok ? '✅' : '❌'} ${r.url}`);
      console.log(`   HTTP ${r.status || '—'} · ${r.ms} ms · title: ${JSON.stringify(r.title)}`);
      if (r.viewport) {
        console.log(
          `   viewport ${r.viewport.inner}${r.viewport.horizontalOverflow ? ' · ⚠ горизонтальное переполнение' : ''}`,
        );
      }
      if (r.screenshot) console.log(`   📸 ${r.screenshot}`);
      for (const p of r.problems) console.log(`   ⛔ ${p}`);
      for (const e of r.consoleErrors.slice(0, 5)) console.log(`   console.error: ${e.slice(0, 200)}`);
      for (const e of r.failedRequests.slice(0, 5)) console.log(`   request failed: ${e.slice(0, 200)}`);
      if (r.badResponses.length) {
        console.log(`   HTTP>=400: ${r.badResponses.length} (${r.badResponses.slice(0, 3).join(', ')})`);
      }
    }
  }

  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

main().catch((err) => {
  console.error(`ui-check: ${err.message}`);
  process.exit(2);
});
