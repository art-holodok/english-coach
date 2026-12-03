/**
 * Доступность офлайн-словаря StarDict для e2e «слово в контексте».
 *
 * Словарь — артефакт, а не код: `npm run dict:fetch` качает запиненный
 * koreader-dicts en-ru в `apps/frontend/public/dict/en-ru/`, каталог в
 * `.gitignore`. В чистом окружении (свежий клон, CI без сети) файлов может не
 * быть — тогда сценарии, которым нужен перевод слова, честно пропускаются
 * (`test.skip`), а API-проверки `lexemes` работают всегда.
 *
 * Проверяем не только наличие файлов, но и что нужное слово в словаре реально
 * есть: `en-ru.idx` — точные headword'ы, `en-ru.syn` — словоформы
 * (`wielded` → `wield`). Так тест не упадёт молча, если однажды обновится
 * версия словаря и словоформы из фикстуры из него исчезнут.
 *
 * Формат (StarDict 2.4.2): `.idx` — записи `headword\0` + offset(4, BE) +
 * size(4, BE); `.syn` — `form\0` + индекс headword'а в `.idx` (4, BE).
 * Распаковка `.dict.dz` не нужна: для проверки слова достаточно индексов.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Корень репозитория: `e2e/tests/helpers` → три уровня вверх. */
const REPO_ROOT = path.resolve(__dirname, '../../../');

/** Каталог словаря (статика фронтенда, в git не хранится). */
export const DICT_DIR = path.join(REPO_ROOT, 'apps/frontend/public/dict/en-ru');

const IFO_FILE = path.join(DICT_DIR, 'en-ru.ifo');
const IDX_FILE = path.join(DICT_DIR, 'en-ru.idx');
const SYN_FILE = path.join(DICT_DIR, 'en-ru.syn');
const DICT_FILE = path.join(DICT_DIR, 'en-ru.dict.dz');

export interface DictionaryIndex {
  /** Точные headword'ы в порядке `.idx` — по индексу из `.syn` берём слово. */
  headwords: string[];
  /** Точные формы: headword → сам headword. */
  exact: Set<string>;
  /** Словоформы → headword (`wielded` → `wield`). */
  forms: Map<string, string>;
}

let cache: DictionaryIndex | null = null;

/** Словарь распакован на диск (все четыре файла на месте)? */
export function isDictionaryAvailable(): boolean {
  return [IFO_FILE, IDX_FILE, SYN_FILE, DICT_FILE].every((file) => fs.existsSync(file));
}

/** Разбирает `.idx`/`.syn` один раз за прогон: словарь большой, читать его на каждый тест незачем. */
function readIndexes(): DictionaryIndex | null {
  if (cache) return cache;
  if (!isDictionaryAvailable()) return null;

  try {
    const idx = fs.readFileSync(IDX_FILE);
    const headwords: string[] = [];
    let pos = 0;
    while (pos < idx.length) {
      let end = pos;
      while (end < idx.length && idx[end] !== 0) end += 1;
      headwords.push(idx.toString('utf8', pos, end));
      pos = end + 9; // \0 + offset(4) + size(4)
    }

    const syn = fs.readFileSync(SYN_FILE);
    const forms = new Map<string, string>();
    pos = 0;
    while (pos < syn.length) {
      let end = pos;
      while (end < syn.length && syn[end] !== 0) end += 1;
      const form = syn.toString('utf8', pos, end);
      const headword = headwords[syn.readUInt32BE(end + 1)];
      if (headword) forms.set(form, headword);
      pos = end + 5; // \0 + index(4)
    }

    cache = { headwords, exact: new Set(headwords), forms };
    return cache;
  } catch {
    // Битый или недочитанный артефакт — это «словаря нет», а не падение теста.
    return null;
  }
}

/**
 * Headword для слова из текста: сначала точный headword, потом словоформа.
 *
 * Порядок тот же, что в клиентском поиске (`findHeadword` → `findForm` в
 * `app/utils/stardict-core.ts`): в `.syn` бывают странные соответствия
 * (`book` → `bake`), поэтому точное совпадение по `.idx` всегда важнее.
 *
 * `null` — слова в словаре нет (или словарь не скачан): вызывающий тест должен
 * пропуститься, а не упасть.
 */
export function dictionaryHeadword(word: string): string | null {
  const indexes = readIndexes();
  if (!indexes) return null;

  const value = (word || '').trim().toLowerCase();
  if (!value) return null;

  if (indexes.exact.has(value)) return value;
  return indexes.forms.get(value) ?? null;
}
