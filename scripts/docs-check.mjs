#!/usr/bin/env node
/**
 * docs:check — актуальность документации english-coach (без сети и зависимостей).
 *
 * Проверки:
 *  1. ссылки на .md-файлы в доках резолвятся (docs/**, DESIGN.md, agents.md, README.md);
 *  2. все docs/areas/*.md и docs/testing/*.md перечислены в docs/context-index.md;
 *  3. каждый e2e/tests/*.spec.ts упомянут в docs/testing/e2e-specs.md;
 *  4. модуль бэкенда с контроллером упомянут хотя бы в одном доке;
 *  5. каждая страница фронта упомянута в docs/areas/*.md;
 *  6. предупреждение: большой док с 4+ разделами должен иметь оглавление.
 *
 * Запуск: npm run docs:check
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];

const walk = (dir, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === '.nuxt' || e.name === 'dist') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const read = (p) => fs.readFileSync(p, 'utf8');

// ---------- 1. ссылки на .md ----------
const docFiles = [
  ...walk(path.join(ROOT, 'docs')).filter((p) => p.endsWith('.md')),
  path.join(ROOT, 'DESIGN.md'),
  path.join(ROOT, 'agents.md'),
  path.join(ROOT, 'README.md'),
].filter((p) => fs.existsSync(p));

const bareDirs = ['docs', 'docs/areas', 'docs/tutor', 'docs/testing', 'tasks', 'tasks/done', 'tasks/todo', 'archive', '.'];

function resolves(fromFile, token) {
  const t = token.replace(/^\.\//, '');
  const bases = [path.dirname(fromFile), ROOT, ...bareDirs.map((d) => path.join(ROOT, d))];
  return bases.some((b) => fs.existsSync(path.join(b, t)));
}

let linkCount = 0;
for (const file of docFiles) {
  const text = read(file);
  // только строки вне блоков кода
  let fenced = false;
  text.split('\n').forEach((line, i) => {
    if (line.trimStart().startsWith('```')) { fenced = !fenced; return; }
    if (fenced) return;
    for (const m of line.matchAll(/`([^`\n]+\.md)`/g)) {
      const token = m[1].trim();
      if (/[*<>{}…]/.test(token) || token.startsWith('http') || token.includes(' ')) continue;
      linkCount++;
      if (!resolves(file, token)) {
        errors.push(`${rel(file)}:${i + 1}: ссылка на отсутствующий файл \`${token}\``);
      }
    }
  });
}

// ---------- 2. areas и testing в context-index ----------
const ctxIndexPath = path.join(ROOT, 'docs/context-index.md');
if (!fs.existsSync(ctxIndexPath)) {
  errors.push('нет docs/context-index.md');
} else {
  const idx = read(ctxIndexPath);
  for (const dir of ['docs/areas', 'docs/testing']) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs).filter((f) => f.endsWith('.md')).sort()) {
      const relFromDocs = path.join(dir, f).replace(/^docs\//, '');
      if (!idx.includes(relFromDocs)) errors.push(`docs/context-index.md: не перечислен \`${relFromDocs}\``);
    }
  }
}

// ---------- 3. e2e-спеки в каталоге ----------
const specsDir = path.join(ROOT, 'e2e/tests');
const catalogPath = path.join(ROOT, 'docs/testing/e2e-specs.md');
if (fs.existsSync(specsDir)) {
  const catalog = fs.existsSync(catalogPath) ? read(catalogPath) : '';
  if (!catalog) errors.push('нет docs/testing/e2e-specs.md (каталог e2e-спеков)');
  for (const f of fs.readdirSync(specsDir).filter((f) => f.endsWith('.spec.ts')).sort()) {
    if (!catalog.includes(f)) errors.push(`docs/testing/e2e-specs.md: не упомянут спек \`e2e/tests/${f}\``);
  }
}

// ---------- 4. модули бэкенда ----------
const beSrc = path.join(ROOT, 'apps/backend/src');
const allDocsText = docFiles.map((p) => read(p)).join('\n');
if (fs.existsSync(beSrc)) {
  for (const e of fs.readdirSync(beSrc, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const dir = path.join(beSrc, e.name);
    const hasController = fs.readdirSync(dir, { recursive: true })
      .some((f) => String(f).endsWith('.controller.ts'));
    if (!hasController) continue;
    const re = new RegExp(`(^|[^a-z0-9-])${e.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9-]|$)`);
    if (!re.test(allDocsText)) errors.push(`модуль бэкенда \`${e.name}\` (есть контроллер) не упомянут ни в одном доке`);
  }
}

// ---------- 5. страницы фронта ----------
const pagesDir = path.join(ROOT, 'apps/frontend/app/pages');
const areasText = docFiles.filter((p) => rel(p).startsWith('docs/areas/')).map((p) => read(p)).join('\n');
if (fs.existsSync(pagesDir)) {
  for (const e of fs.readdirSync(pagesDir, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const name = e.isDirectory() ? e.name : e.name.replace(/\.vue$/, '');
    if (name === 'index') continue;
    const re = new RegExp(`(^|[^a-z0-9-])(/?${name})([^a-z0-9-]|$)`);
    if (!re.test(areasText)) errors.push(`страница фронта \`/${name}\` не упомянута в docs/areas/*.md`);
  }
}

// ---------- 6. оглавление больших доков (предупреждение) ----------
for (const file of docFiles) {
  const text = read(file);
  const size = fs.statSync(file).size;
  let fenced = false;
  let h2 = 0;
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('```')) { fenced = !fenced; continue; }
    if (!fenced && /^## /.test(line)) h2++;
  }
  if (size > 40_000 && h2 >= 4 && !text.includes('Оглавление')) {
    warnings.push(`${rel(file)}: ${(size / 1024).toFixed(0)} КБ, ${h2} разделов — нет оглавления в начале`);
  }
}

// ---------- итог ----------
console.log(`docs:check — проверено: ${docFiles.length} доков, ${linkCount} ссылок на .md`);
for (const w of warnings) console.log(`⚠️  ${w}`);
for (const e of errors) console.log(`❌ ${e}`);
if (errors.length) {
  console.log(`\nИтого: ${errors.length} ошибок, ${warnings.length} предупреждений`);
  process.exit(1);
}
console.log(`✅ Итого: 0 ошибок, ${warnings.length} предупреждений`);
