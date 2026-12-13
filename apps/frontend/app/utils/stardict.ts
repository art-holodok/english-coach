/**
 * Офлайн-словарь StarDict в браузере: загрузка файлов, распаковка, поиск.
 *
 * Почему на клиенте: перевод должен появляться мгновенно и работать без сети,
 * поэтому словарь — статика (`public/dict/en-ru`, качается `npm run dict:fetch`)
 * и разбирается в браузере. Сервер в переводе не участвует вообще: никаких
 * словарных API и утечки текста книги наружу.
 *
 * Разбор формата — в `stardict-core.ts` (чистый код, проверяется отдельно),
 * здесь — только сеть, `DecompressionStream` и санитайз HTML статьи.
 *
 * Память: 21 МБ распакованного `.dict` и индексы живут в **модульных**
 * переменных, а не в `ref`/`reactive` — иначе Vue обернёт буфер в прокси и
 * поиск станет медленным.
 *
 * Файлы словаря кэширует сервис-воркер (`public/sw.js`), поэтому после первого
 * открытия читалки поиск работает при отключённой сети.
 */
import { createDictionary, lookupInDictionary, type Dictionary } from './stardict-core';

/** Где лежит словарь (статика Nuxt). */
const DICT_BASE = '/dict/en-ru';

/** Видимая подпись источника: CC BY-SA 4.0 требует атрибуции. */
export const DICT_ATTRIBUTION =
  'Словарь: koreader-dicts en-ru (WordNet 3.0, Wiktionary) · CC BY-SA 4.0';

/** Ссылка на лицензию — текстом в подписи (внешних запросов не делаем). */
export const DICT_LICENSE_URL = 'https://creativecommons.org/licenses/by-sa/4.0/';

/** Теги, которые можно оставить в HTML статьи словаря (всё остальное — в текст). */
const ALLOWED_TAGS = new Set(['div', 'span', 'b', 'i', 'em', 'strong', 'br']);

/** Почему словарь не поднялся — для человеческого текста в поповере. */
export type DictFailure = 'network' | 'format' | 'unsupported';

export class DictError extends Error {
  /** Код причины — по нему UI решает, что предложить («Повторить» или текст). */
  readonly code: DictFailure;

  constructor(code: DictFailure, message: string) {
    super(message);
    this.name = 'DictError';
    this.code = code;
  }
}

/** Результат поиска: либо статья, либо честное «не найдено» (не пустой поповер). */
export type DictLookupResult =
  | {
      status: 'found';
      /** Headword статьи (`wield` для `wielded`). */
      headword: string;
      /** HTML статьи (сырой; в `v-html` — только после `sanitizeDictHtml`). */
      html: string;
      /** Какая форма сработала: само слово, словоформа или лемма. */
      matched: string;
    }
  | { status: 'notfound' };

/** Кэш разобранного словаря — модульный, не реактивный. */
let dictionary: Dictionary | null = null;
let loading: Promise<Dictionary> | null = null;

async function fetchBytes(path: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(path);
  if (!response.ok) {
    throw new DictError('network', `Не удалось загрузить ${path} (${response.status})`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * Распаковка `.dict.dz`: это обычный gzip всего `.dict` (21 МБ).
 *
 * `DecompressionStream` есть во всех актуальных браузерах; если его нет
 * (старый WebView) — честно говорим, что словарь недоступен.
 */
async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === 'undefined') {
    throw new DictError('unsupported', 'Браузер не умеет распаковывать словарь');
  }

  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

async function loadDictionary(): Promise<Dictionary> {
  let ifo: Uint8Array<ArrayBuffer>;
  let idx: Uint8Array<ArrayBuffer>;
  let syn: Uint8Array<ArrayBuffer>;
  let dz: Uint8Array<ArrayBuffer>;

  try {
    [ifo, idx, syn, dz] = await Promise.all([
      fetchBytes(`${DICT_BASE}/en-ru.ifo`),
      fetchBytes(`${DICT_BASE}/en-ru.idx`),
      fetchBytes(`${DICT_BASE}/en-ru.syn`),
      fetchBytes(`${DICT_BASE}/en-ru.dict.dz`),
    ]);
  } catch (error) {
    if (error instanceof DictError) throw error;
    throw new DictError('network', 'Словарь не загрузился — проверьте соединение');
  }

  let articles: Uint8Array<ArrayBuffer>;
  try {
    articles = await gunzip(dz);
  } catch (error) {
    if (error instanceof DictError) throw error;
    throw new DictError('format', 'Словарь повреждён — не удалось распаковать файл');
  }

  try {
    return createDictionary({ ifo: new TextDecoder('utf-8').decode(ifo), idx, syn, articles });
  } catch {
    throw new DictError('format', 'Словарь повреждён — не удалось прочитать индекс');
  }
}

/**
 * Гарантирует, что словарь загружен и разобран. Повторные вызовы — тот же промис.
 * Ошибка сбрасывает кэш, чтобы работала кнопка «Повторить».
 */
export async function ensureDictionaryLoaded(): Promise<void> {
  if (dictionary) return;
  if (!loading) {
    loading = loadDictionary()
      .then((value) => {
        dictionary = value;
        return value;
      })
      .catch((error) => {
        loading = null;
        throw error;
      });
  }
  await loading;
}

/** Сбросить кэш — по кнопке «Повторить» после ошибки загрузки. */
export function resetDictionaryCache(): void {
  dictionary = null;
  loading = null;
}

/** Загружен ли словарь (для состояния кнопки, без запуска загрузки). */
export function isDictionaryLoaded(): boolean {
  return dictionary !== null;
}

/** Ищет слово/фразу: точное слово → словоформа (`.syn`) → лемма. */
export async function lookupWord(raw: string): Promise<DictLookupResult> {
  await ensureDictionaryLoaded();
  const dict = dictionary;
  if (!dict) return { status: 'notfound' };

  const found = lookupInDictionary(dict, raw);
  if (!found) return { status: 'notfound' };

  return { status: 'found', headword: found.headword, html: found.html, matched: found.matched };
}

/* ─────────────────── компактный перевод для словаря ─────────────────── */

/**
 * Длина сохранённого перевода (`lexemes.translation`) в символах.
 *
 * Статья словаря — это 400–5000 символов HTML с английскими толкованиями: в
 * словаре слов нужен перевод, а не статья целиком. 300 символов — это 2–3
 * строки в поповере и по-прежнему несколько значений для многозначного слова.
 *
 * Имя с префиксом `DICT_`: в `utils/translation.ts` живёт свой
 * `TRANSLATION_MAX_CHARS` (4000 — лимит абзаца для модели). Одинаковые
 * экспорты из двух `utils/*` давали неоднозначный автоимпорт Nuxt и
 * предупреждение в консоли dev-сборки (какой из двух попадёт в код — лотерея).
 */
export const DICT_TRANSLATION_MAX_CHARS = 300;

/** Именованные сущности, которыми размечает текст StarDict (плюс числовые). */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  deg: '°',
  times: '×',
};

/** HTML-сущности → символы (`&mdash;`, `&#8212;`, `&#x2014;`). */
function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, name: string) => {
    if (name.startsWith('#')) {
      const code =
        name[1] === 'x' || name[1] === 'X'
          ? Number.parseInt(name.slice(2), 16)
          : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? match;
  });
}

/**
 * HTML статьи словаря → обычный текст: теги снимаются, сущности раскрываются,
 * пробелы схлопываются. Результат безопасен для вывода интерполяцией `{{ }}`:
 * здесь не остаётся ни одного тега, а Vue экранирует то, что осталось.
 *
 * Нужен и для старых записей `lexemes.translation`, сохранённых как HTML статьи.
 */
export function dictHtmlToText(html: string): string {
  if (!html) return '';
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/** Есть ли в тексте кириллица — по ней отличаем перевод от толкования. */
const CYRILLIC = /[\u0400-\u04FF]/;

/**
 * Обрезка перевода по границам слов с многоточием.
 *
 * Сначала пробуем резать по разделителю значений (`; `) — тогда перевод
 * заканчивается на целом значении, а не посреди слова; если до лимита не
 * набралось, отступаем к последнему пробелу.
 */
function truncateAtWords(text: string, limit: number): string {
  if (text.length <= limit) return text;

  const cut = text.slice(0, limit);
  let end = cut.lastIndexOf('; ');
  if (end < limit * 0.55) end = cut.lastIndexOf(' ');
  if (end <= 0) end = limit;

  return `${cut.slice(0, end).replace(/[\s;,.:\-]+$/, '')}…`;
}

/**
 * Компактный перевод из статьи словаря — то, что сохраняется в
 * `lexemes.translation` при добавлении слова.
 *
 * Зачем не вся статья: в `lexemes` нужен перевод слова, а не 1–5 КБ HTML с
 * английскими толкованиями — иначе в поповере состояние «В словаре ✓»
 * показывает статью заново и на телефоне шит вырастает на весь экран.
 *
 * Как ищем содержательную часть: в словаре koreader-dicts en-ru русские
 * переводы размечены `<b>…</b>` (проверено по всем 58 922 статьям), а толкование
 * и транскрипция — обычным текстом. Берём только `<b>` с кириллицей, убираем
 * повторы (`пра́вый` в четырёх значениях — одно слово), склеиваем через `; ` и
 * подрезаем по границам слов. Функция работает со строкой, без DOM: одинаково
 * считается в браузере и в проверках.
 */
export function compactDictTranslation(html: string, limit = DICT_TRANSLATION_MAX_CHARS): string {
  if (!html) return '';

  const translations: string[] = [];
  const seen = new Set<string>();

  for (const match of html.matchAll(/<b\b[^>]*>([\s\S]*?)<\/b>/gi)) {
    const value = dictHtmlToText(match[1] ?? '');
    if (!value || !CYRILLIC.test(value)) continue;

    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    translations.push(value);
  }

  // Разметки `<b>` нет (другой словарь) — отдаём текст статьи, обрезанный по словам.
  const text = translations.length > 0 ? translations.join('; ') : dictHtmlToText(html);
  return truncateAtWords(text, limit);
}

/* ───────────────────────────── санитайз ───────────────────────────── */

/** Экранирование текстового узла при сборке безопасного HTML. */
function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Санитайз HTML статьи словаря до белого списка тегов и **без атрибутов**.
 *
 * Данные внешние (WordNet/Wiktionary через koreader-dicts), `<script>` там нет,
 * но правило проекта — не доверять внешним данным: атрибуты (`style`, `on*`,
 * `href`) снимаются, неизвестные теги разворачиваются в текст. Парсим через
 * `DOMParser`: он не выполняет скрипты и не грузит картинки.
 */
export function sanitizeDictHtml(html: string): string {
  if (!html) return '';
  if (typeof document === 'undefined' || typeof DOMParser === 'undefined') return '';

  const parsed = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const out: string[] = [];

  const walk = (node: Node): void => {
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) {
      const child = children[i];

      if (!child) continue;
      if (child.nodeType === 3) {
        out.push(escapeText(child.nodeValue || ''));
        continue;
      }
      if (child.nodeType !== 1) continue;

      const element = child as Element;
      const tag = element.tagName.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) {
        walk(element); // тег снимаем, содержимое оставляем
        continue;
      }
      if (tag === 'br') {
        out.push('<br>');
        continue;
      }

      out.push(`<${tag}>`);
      walk(element);
      out.push(`</${tag}>`);
    }
  };

  walk(parsed.body);
  return out.join('');
}
