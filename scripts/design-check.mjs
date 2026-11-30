#!/usr/bin/env node
/**
 * design-check.mjs — автоматическая проверка интерфейса «глазами дизайнера и аудитора».
 *
 * Что делает для каждого URL × ширины экрана × темы:
 *   1) открывает страницу в реальном Chromium и ждёт загрузки;
 *   2) собирает ошибки консоли и упавшие запросы (это ломает вид и поведение);
 *   3) прогоняет axe-core (WCAG 2.0/2.1 A+AA): контраст, подписи полей,
 *      alt-тексты, роли, порядок заголовков;
 *   4) делает полноэкранный скриншот в screenshots/design/.
 *
 * Зачем: «кривые элементы и шрифты» ловятся не на глаз, а прогоном перед сдачей.
 * Скриншоты позволяют сравнивать «до/после» и видеть регресс.
 *
 * Запуск:
 *   node scripts/design-check.mjs --url http://localhost:3000/ --url http://localhost:3000/login
 *   node scripts/design-check.mjs --label prod --url https://en-coach.duckdns.org/ --dark
 *   node scripts/design-check.mjs --url ... --strict   # падать на любом замечании
 *   node scripts/design-check.mjs --url ... --quick    # быстрая: 1440 + светлая, без снимков
 *   node scripts/design-check.mjs --url ... --no-shots # проверка без записи файлов
 *
 * Флаги:
 *   --url <u>        адрес (можно несколько раз)
 *   --label <name>   префикс имени файлов (по умолчанию host)
 *   --widths <list>  ширины через запятую (по умолчанию 390,768,1440)
 *   --themes <list>  light,dark (по умолчанию оба)
 *   --strict         падать и на moderate-нарушениях
 *   --out <dir>      каталог для скриншотов (по умолчанию screenshots/design)
 *   --no-shots       не сохранять скриншоты (только проверки) — для частых прогонов
 *   --quick          = --widths 1440 --themes light --no-shots
 *   --json           вывести отчёт в JSON
 *   --resolve h:i    принудительный резолв домена (LAN/ZT-IP, как в ui-check)
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const opfs = parseArgs(process.argv.slice(2));

function parseArgs(argv) {
  const out = {
    urls: [],
    label: '',
    resolve: [],
    widths: [390, 768, 1440],
    themes: ['light', 'dark'],
    strict: false,
    shots: true,
    out: 'screenshots/design',
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') out.urls.push(argv[++i]);
    else if (a === '--label') out.label = argv[++i];
    else if (a === '--widths') out.widths = argv[++i].split(',').map(Number);
    else if (a === '--themes') out.themes = argv[++i].split(',');
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--strict') out.strict = true;
    else if (a === '--no-shots') out.shots = false;
    else if (a === '--json') out.json = true;
    else if (a === '--quick') {
      out.widths = [1440];
      out.themes = ['light'];
      out.shots = false;
    }
    else if (a === '--resolve') out.resolve.push(argv[++i]);
  }
  if (!out.urls.length) {
    console.error('Укажите хотя бы один --url');
    process.exit(2);
  }
  return out;
}

function slug(url) {
  const u = new URL(url);
  const p = u.pathname === '/' ? 'home' : u.pathname.replace(/^\/|\/$/g, '').replace(/\//g, '-');
  return `${p}`;
}

if (opfs.shots) fs.mkdirSync(opfs.out, { recursive: true });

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

const results = [];

for (const url of opfs.urls) {
  for (const width of opfs.widths) {
    for (const theme of opfs.themes) {
      const name = `${opfs.label ? opfs.label + '-' : ''}${slug(url)}-${width}-${theme}`;
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      const host = new URL(url).hostname;
      await context.addCookies([{ name: 'nuxt-color-mode', value: theme, domain: host, path: '/' }]);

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
      try {
        // 'load' вместо 'networkidle': в dev-режиме HMR держит соединение открытым,
        // и ожидание «тишины в сети» не наступает никогда.
        const response = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
        status = response?.status() ?? 0;
        await page.waitForTimeout(1200);

        const axe = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        violations = axe.violations.map((v) => ({
          id: v.id,
          impact: v.impact,
          help: v.help,
          nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
        }));

        if (opfs.shots) {
          await page.screenshot({
            path: path.join(opfs.out, `${name}.png`),
            fullPage: true,
          });
        }
      } catch (err) {
        consoleErrors.push(`navigation: ${err.message}`);
      }

      await context.close();

      const serious = violations.filter((v) => ['critical', 'serious'].includes(v.impact));
      results.push({ name, url, width, theme, status, consoleErrors, failedRequests, violations, serious: serious.length });
    }
  }
}

await browser.close();

const problems = results.filter(
  (r) => r.status !== 200 || r.consoleErrors.length || r.failedRequests.length || r.serious > 0,
);
const warnings = results.filter((r) => r.violations.length > r.serious);

if (opfs.json) {
  console.log(JSON.stringify({ results, problems: problems.length, warnings: warnings.length }, null, 2));
} else {
  for (const r of results) {
    const ok = r.status === 200 && !r.consoleErrors.length && !r.failedRequests.length && r.serious === 0;
    const mark = ok ? '✅' : '⚠️ ';
    console.log(`${mark} ${r.name} — HTTP ${r.status} · ${r.serious} критичных a11y · ${r.consoleErrors.length} ошибок консоли`);
    for (const e of r.consoleErrors.slice(0, 3)) console.log(`     console: ${e.slice(0, 160)}`);
    for (const v of r.violations.slice(0, 5)) {
      console.log(`     a11y[${v.impact}] ${v.id}: ${v.help} → ${v.nodes.join(' | ')}`);
    }
  }
  console.log(
    `\nИтого: ${results.length} проверок, проблем: ${problems.length}, замечаний (не критичных): ${warnings.length}`,
  );
  console.log(
    opfs.shots
      ? `Скриншоты: ${opfs.out}/ (${results.length} файлов)`
      : 'Скриншоты не сохранялись (--no-shots / --quick)',
  );
}

const fail = opfs.strict ? problems.length + warnings.length > 0 : problems.length > 0;
process.exit(fail ? 1 : 0);
