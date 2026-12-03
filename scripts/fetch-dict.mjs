#!/usr/bin/env node
/**
 * fetch-dict.mjs — скачивание офлайн-словаря StarDict en-ru для читалки.
 *
 * Зачем: перевод слова в книге должен работать мгновенно и **без интернета**
 * (никаких словарных API — лишние задержки и утечка текста книги наружу).
 * Поэтому словарь лежит статикой фронтенда (`apps/frontend/public/dict/en-ru/`)
 * и разбирается в браузере (`app/utils/stardict.ts`), а сервис-воркер кэширует
 * файлы после первого открытия читалки.
 *
 * Источник запинен: URL + sha256 + размер. Другой архив не примем — смена
 * словаря это осознанное решение (проверить лицензию и формат статьи), а не
 * «подтянулось обновление».
 *
 *   npm run dict:fetch            — скачать и распаковать (если файлы уже есть и
 *                                   совпадают по размеру — выход без работы)
 *   npm run dict:fetch -- --force — скачать заново
 *
 * Артефакт в git не попадает (`apps/frontend/public/dict/` в .gitignore);
 * в Dockerfile.frontend скрипт вызывается перед `nuxi build`.
 *
 * Лицензия словаря — CC BY-SA 4.0 (WordNet 3.0 + English Wiktionary), поэтому
 * рядом с файлами кладутся LICENSE и ATTRIBUTION, а в интерфейсе есть видимая
 * подпись источника.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = resolve(ROOT, 'apps/frontend/public/dict/en-ru');

/** Запиненный релиз словаря: koreader-dicts en-ru v1.3.0 (StarDict 2.4.2). */
const DICT = {
  url: 'https://github.com/DanielGregorini/koreader-dicts/releases/download/v1.3.0/en-ru.zip',
  sha256: '3769efb339f37015792f7a2e133242866982c4930448121a9f4aefd376710211',
  bytes: 6157346,
};

/** Что вытаскиваем из архива: всё внутри `en-ru/`, кроме README. */
const WANTED = ['en-ru.ifo', 'en-ru.idx', 'en-ru.dict.dz', 'en-ru.syn', 'LICENSE', 'ATTRIBUTION'];

const force = process.argv.includes('--force');

function log(message) {
  console.log(`[dict] ${message}`);
}

function fail(message) {
  console.error(`[dict] ОШИБКА: ${message}`);
  process.exit(1);
}

// ───────────────────────────── скачивание ─────────────────────────────

/**
 * Скачивание во временный файл.
 *
 * Почему curl, а не только `fetch`: Node 22 не читает `http_proxy`/`https_proxy`
 * (это появилось в Node 24), а в окружении разработки внешний интернет идёт
 * только через прокси. curl прокси понимает сам, поэтому он — основной путь;
 * если curl в системе нет (минимальный образ) — падаем на `fetch`.
 */
function download(target) {
  const hasProxy = Boolean(
    process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy,
  );
  const curl = spawnSync('curl', ['--version'], { stdio: 'ignore' });
  const canCurl = curl.status === 0;

  if (canCurl) {
    log(`скачиваю через curl${hasProxy ? ' (через прокси)' : ''} ${DICT.url}`);
    const result = spawnSync(
      'curl',
      ['-fL', '--retry', '3', '--connect-timeout', '30', '--max-time', '600', '-o', target, DICT.url],
      { stdio: 'inherit' },
    );
    if (result.status !== 0) fail(`curl завершился с кодом ${result.status}`);
    return;
  }

  log(`curl не найден — скачиваю встроенным fetch ${DICT.url}`);
  if (hasProxy) {
    log('ВНИМАНИЕ: задан proxy, а Node 22 его не использует — скачивание может не пройти');
  }
  return downloadWithFetch(target);
}

async function downloadWithFetch(target) {
  const response = await fetch(DICT.url, { redirect: 'follow' });
  if (!response.ok) fail(`сервер ответил ${response.status}`);
  writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

// ───────────────────────────── zip ─────────────────────────────

/**
 * Чтение zip через центральный каталог (End Of Central Directory).
 *
 * Своими руками, потому что зависимостей в скрипте не хочется: в архиве один
 * каталог и семь файлов, методов сжатия два — `store` (0) и `deflate` (8).
 */
function unzip(buffer) {
  const EOCD_SIGNATURE = 0x06054b50;
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0 && i >= buffer.length - 66_000; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) fail('это не zip-архив (нет End Of Central Directory)');

  const entries = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  const files = new Map();
  for (let i = 0; i < entries; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) fail('битый центральный каталог zip');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith('/')) continue; // каталог
    const base = name.split('/').pop();
    if (!WANTED.includes(base)) continue;

    // Локальный заголовок: длина имени и extra-поля могут отличаться от центрального.
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) fail(`битый локальный заголовок: ${name}`);
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const data = buffer.subarray(dataStart, dataStart + compressedSize);

    if (method === 0) files.set(base, data);
    else if (method === 8) files.set(base, inflateRawSync(data));
    else fail(`неизвестный метод сжатия ${method} у ${name}`);
  }

  return files;
}

// ───────────────────────────── main ─────────────────────────────

function alreadyThere() {
  if (force) return false;
  return WANTED.every((name) => existsSync(join(OUT_DIR, name)));
}

async function main() {
  if (alreadyThere()) {
    log(`словарь уже на месте: ${OUT_DIR}`);
    log('перекачать — npm run dict:fetch -- --force');
    return;
  }

  const workDir = mkdtempSync(join(tmpdir(), 'dict-'));
  const zipPath = join(workDir, 'en-ru.zip');

  try {
    await download(zipPath);

    const archive = readFileSync(zipPath);
    if (archive.length !== DICT.bytes) {
      log(`ВНИМАНИЕ: размер архива ${archive.length} вместо ${DICT.bytes}`);
    }

    const digest = createHash('sha256').update(archive).digest('hex');
    if (digest !== DICT.sha256) {
      fail(`sha256 не совпал: получили ${digest}, ожидали ${DICT.sha256}`);
    }
    log('sha256 совпал');

    const files = unzip(archive);
    const missing = WANTED.filter((name) => !files.has(name));
    if (missing.length > 0) fail(`в архиве нет файлов: ${missing.join(', ')}`);

    rmSync(OUT_DIR, { recursive: true, force: true });
    mkdirSync(OUT_DIR, { recursive: true });
    for (const name of WANTED) {
      writeFileSync(join(OUT_DIR, name), files.get(name));
    }

    log(`готово: ${OUT_DIR}`);
    log(WANTED.map((name) => `${name} (${files.get(name).length} Б)`).join(', '));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error)));
