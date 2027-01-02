#!/usr/bin/env node
/**
 * fetch-piper-voice.mjs — скачивание голоса Piper `en_US-ryan-high` для озвучки
 * ответов репетитора (задача 12.2, D24).
 *
 * Голос — два файла с HuggingFace `rhasspy/piper-voices`:
 *   en_US-ryan-high.onnx       (~120 МБ, 22.05 кГц mono, датасет RyanSpeech, CC BY-NC-SA 4.0)
 *   en_US-ryan-high.onnx.json  (конфиг модели, ~4 КБ)
 *
 *   node scripts/fetch-piper-voice.mjs [--out <каталог>] [--force]
 *
 * По умолчанию каталог — `apps/backend/data/tts` (в git не попадает:
 * `apps/backend/data/tts/` в .gitignore; в Dockerfile.backend голос качается
 * при сборке образа). Если оба файла уже на месте и размер `.onnx` в пределах
 * ожидаемого (~120 МБ) — скрипт выходит без скачивания (`--force` — заново).
 *
 * Лицензии: движок piper-tts — GPL-3.0 (OHF-Voice/piper1-gpl, запуск отдельным
 * процессом для личного некоммерческого проекта ок); голос Ryan — RyanSpeech,
 * CC BY-NC-SA 4.0. Подробности — docs/areas/speech.md.
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const VOICE = {
  name: 'en_US-ryan-high',
  baseUrl: 'https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/ryan/high',
  onnx: 'en_US-ryan-high.onnx',
  config: 'en_US-ryan-high.onnx.json',
  /** Ожидаемый размер .onnx (байт) — проверено 2027-01-01 на HF. */
  bytes: 120786792,
  /** Допуск «~120 МБ»: меньше 110 МБ — обрезанная загрузка, больше 130 — не тот файл. */
  minBytes: 110 * 1024 * 1024,
  maxBytes: 130 * 1024 * 1024,
};

const args = process.argv.slice(2);
const force = args.includes('--force');
const outIdx = args.indexOf('--out');
const outDir = outIdx >= 0 && args[outIdx + 1]
  ? (isAbsolute(args[outIdx + 1]) ? args[outIdx + 1] : resolve(process.cwd(), args[outIdx + 1]))
  : resolve(ROOT, 'apps/backend/data/tts');

function log(message) {
  console.log(`[piper-voice] ${message}`);
}

function fail(message) {
  console.error(`[piper-voice] ОШИБКА: ${message}`);
  process.exit(1);
}

function formatMb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} МБ`;
}

function validExisting() {
  const onnx = join(outDir, VOICE.onnx);
  const config = join(outDir, VOICE.config);
  if (!existsSync(onnx) || !existsSync(config)) return false;
  const size = statSync(onnx).size;
  return size >= VOICE.minBytes && size <= VOICE.maxBytes;
}

function download(target, url) {
  const hasProxy = Boolean(
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy,
  );
  const curlCheck = spawnSync('curl', ['--version'], { stdio: 'ignore' });
  if (curlCheck.status === 0) {
    log(`скачиваю через curl${hasProxy ? ' (через прокси)' : ''}: ${url}`);
    const result = spawnSync(
      'curl',
      ['-fL', '--retry', '3', '--connect-timeout', '30', '--max-time', '1800', '-o', target, url],
      { stdio: 'inherit' },
    );
    if (result.status !== 0) fail(`curl не смог скачать ${url}`);
    return;
  }

  return (async () => {
    log(`скачиваю через fetch: ${url}`);
    const response = await fetch(url);
    if (!response.ok || !response.body) fail(`HTTP ${response.status} на ${url}`);
    await pipeline(Readable.fromWeb(response.body), createWriteStream(target));
  })();
}

mkdirSync(outDir, { recursive: true });

if (validExisting() && !force) {
  log(`голос уже на месте: ${join(outDir, VOICE.onnx)} (${formatMb(statSync(join(outDir, VOICE.onnx)).size)})`);
  process.exit(0);
}

const downloads = [
  { file: VOICE.onnx, url: `${VOICE.baseUrl}/${VOICE.onnx}` },
  { file: VOICE.config, url: `${VOICE.baseUrl}/${VOICE.config}` },
];

for (const item of downloads) {
  const target = join(outDir, item.file);
  const part = `${target}.part`;
  if (validExisting() && item.file === VOICE.onnx && !force) continue;
  if (existsSync(target) && !force && item.file === VOICE.config && statSync(target).size > 0) {
    // Конфиг проверяем на валидный JSON ниже; повторно не тянем.
    continue;
  }
  rmSync(part, { force: true });
  try {
    const result = download(part, item.url);
    if (result && typeof result.then === 'function') {
      // async-ветка (fetch) — дожидаемся в конце через await ниже
      await result;
    }
  } catch (error) {
    rmSync(part, { force: true });
    fail(`не удалось скачать ${item.url}: ${error?.message || error}`);
  }
  if (!existsSync(part) || statSync(part).size === 0) {
    rmSync(part, { force: true });
    fail(`пустой файл после скачивания: ${item.url}`);
  }
  renameSync(part, target);
}

const onnxPath = join(outDir, VOICE.onnx);
const configPath = join(outDir, VOICE.config);
if (!existsSync(onnxPath) || !existsSync(configPath)) {
  fail(`после скачивания нет ${VOICE.onnx} или ${VOICE.config} в ${outDir}`);
}
const size = statSync(onnxPath).size;
if (size < VOICE.minBytes || size > VOICE.maxBytes) {
  rmSync(onnxPath, { force: true });
  fail(
    `размер ${VOICE.onnx} — ${formatMb(size)}, ожидалось ~${formatMb(VOICE.bytes)} ` +
      `(${formatMb(VOICE.minBytes)}..${formatMb(VOICE.maxBytes)}); файл удалён, попробуйте ещё раз`,
  );
}
try {
  const text = await import('node:fs').then((fs) => fs.readFileSync(configPath, 'utf8'));
  JSON.parse(text);
} catch {
  rmSync(configPath, { force: true });
  fail(`${VOICE.config} — не JSON; файл удалён, попробуйте ещё раз`);
}

log(`готово: ${onnxPath} (${formatMb(size)}) + ${VOICE.config}`);
