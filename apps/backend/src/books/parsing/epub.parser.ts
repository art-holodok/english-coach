import { strFromU8, unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import { BookParseError, type ParsedBook, type ParsedChapter } from './types';
import { sanitizeChapterHtml, stripTags, textLength } from './html.util';

/**
 * Парсер EPUB.
 *
 * Порядок: `META-INF/container.xml` → путь к OPF → манифест (id → файл) →
 * spine (порядок чтения) → каждый документ spine становится главой.
 * Так читалка получает ровно тот порядок, который задумал автор книги, а не
 * алфавитный порядок файлов в архиве.
 *
 * Своими руками (без `epub2`/`cheerio`): нужен только текст глав, а не полная
 * объектная модель книги — меньше зависимостей и предсказуемое поведение.
 */

/** Предел распакованного объёма (защита от zip-bomb). */
const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;
/** Предел числа файлов в архиве (защита от «миллиона» записей). */
const MAX_ARCHIVE_ENTRIES = 2000;
/** Предел числа глав: книга-«монстр» не должна съесть память. */
const MAX_CHAPTERS = 1000;
/** Предел HTML одной главы (после распаковки). */
const MAX_CHAPTER_BYTES = 2 * 1024 * 1024;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
});

/** Любое значение → массив (fast-xml-parser отдаёт одиночный объект, если тег один). */
function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

/** Значение узла → строка (узел может быть строкой, числом или объектом с `#text`). */
function asText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object' && '#text' in (value as Record<string, unknown>)) {
    return String((value as Record<string, unknown>)['#text'] ?? '');
  }
  if (Array.isArray(value)) return value.map(asText).join(' ');
  return '';
}

/** Разбирает XML, превращая синтаксическую ошибку в понятную ошибку книги. */
function parseXml(xml: string, what: string): any {
  try {
    return xmlParser.parse(xml, true);
  } catch {
    throw new BookParseError('bad_xml', `Не удалось прочитать EPUB: ${what} повреждён`);
  }
}

/** Декодирует URL-часть пути; битую последовательность (`%zz`) оставляет как есть. */
function decodeHref(href: string): string {
  try {
    return decodeURIComponent(href);
  } catch {
    return href;
  }
}

/** Склеивает базовую папку и относительный путь, убирая `.` и `..`. */
function resolvePath(baseDir: string, href: string): string {
  const cleanHref = decodeHref(href.split('#')[0]);
  const parts = (baseDir ? baseDir.split('/') : []).concat(cleanHref.split('/'));
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** Каталог (без имени файла) пути внутри архива. */
function dirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

/**
 * Распаковывает архив с ограничениями по суммарному размеру и числу файлов.
 * Превышение — `archive_too_large`, битый zip — `bad_archive`.
 */
function unzipLimited(buffer: Buffer): Record<string, Uint8Array> {
  let total = 0;
  let count = 0;
  let overflow = false;

  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(buffer), {
      filter: (file) => {
        count += 1;
        total += file.originalSize;
        if (
          count > MAX_ARCHIVE_ENTRIES ||
          total > MAX_UNZIPPED_BYTES ||
          file.originalSize > MAX_UNZIPPED_BYTES
        ) {
          overflow = true;
          return false;
        }
        return true;
      },
    });
  } catch {
    throw new BookParseError('bad_archive', 'Не удалось открыть EPUB: файл повреждён или это не zip-архив');
  }

  if (overflow) {
    throw new BookParseError(
      'archive_too_large',
      'Книга слишком большая после распаковки — файл не похож на обычный EPUB',
    );
  }

  return entries;
}

/** Ищет файл в архиве без учёта регистра (в EPUB встречается `META-INF` и `meta-inf`). */
function findEntry(entries: Record<string, Uint8Array>, path: string): Uint8Array | null {
  if (entries[path]) return entries[path];
  const lower = path.toLowerCase();
  const key = Object.keys(entries).find((name) => name.toLowerCase() === lower);
  return key ? entries[key] : null;
}

/** Извлекает внутренности `<body>` (или документ целиком, если body нет). */
function extractBody(markup: string): string {
  const match = /<body[^>]*>([\s\S]*?)<\/body>/i.exec(markup);
  return match ? match[1] : markup;
}

/**
 * Заголовок главы: первый h1–h3 документа, иначе `<title>`.
 *
 * Заголовок в тексте важнее `<title>`: у многих EPUB в `<title>` лежит название
 * книги, и тогда все главы в оглавлении назывались бы одинаково.
 */
function extractChapterTitle(markup: string, bodyHtml: string): string {
  const headingMatch = /<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/i.exec(bodyHtml);
  if (headingMatch) {
    const heading = stripTags(headingMatch[2]);
    if (heading) return heading;
  }

  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(markup);
  if (titleMatch) {
    const title = stripTags(titleMatch[1]);
    if (title) return title;
  }

  return '';
}

/** Разбирает EPUB-буфер в главы. */
export function parseEpub(buffer: Buffer): ParsedBook {
  const entries = unzipLimited(buffer);

  const containerRaw = findEntry(entries, 'META-INF/container.xml');
  if (!containerRaw) {
    throw new BookParseError('bad_archive', 'В EPUB нет META-INF/container.xml — файл повреждён');
  }

  const container = parseXml(strFromU8(containerRaw), 'контейнер');
  const rootfile = toArray(container?.container?.rootfiles?.rootfile)[0];
  const opfPath = typeof rootfile?.['@_full-path'] === 'string' ? rootfile['@_full-path'] : '';
  if (!opfPath) {
    throw new BookParseError('bad_archive', 'В EPUB не указан файл описания книги (OPF)');
  }

  const opfRaw = findEntry(entries, opfPath);
  if (!opfRaw) {
    throw new BookParseError('bad_archive', 'Файл описания книги (OPF) не найден в архиве');
  }

  const opf = parseXml(strFromU8(opfRaw), 'файл описания книги (OPF)');
  const pkg = opf?.package;
  if (!pkg) {
    throw new BookParseError('bad_xml', 'Файл описания книги (OPF) не похож на EPUB');
  }

  const metadata = pkg.metadata ?? {};
  const bookTitle = asText(metadata.title).trim();
  const author =
    toArray(metadata.creator)
      .map((creator) => asText(creator).trim())
      .filter(Boolean)
      .join(', ');

  // Манифест: id элемента → путь внутри архива.
  // Заодно помечаем «оглавление книги» (nav): в EPUB 3 это документ с
  // properties="nav", в EPUB 2 — nav.xhtml/toc.xhtml. В списке глав он не нужен:
  // читалка строит своё оглавление, а страница со ссылками в начале книги
  // выглядела бы как «первая глава» из одного списка.
  const manifest = new Map<string, string>();
  const navigationHrefs = new Set<string>();
  for (const item of toArray(pkg.manifest?.item)) {
    const id = typeof item?.['@_id'] === 'string' ? item['@_id'] : '';
    const href = typeof item?.['@_href'] === 'string' ? item['@_href'] : '';
    if (!id || !href) continue;

    const resolved = resolvePath(dirOf(opfPath), href);
    manifest.set(id, resolved);

    const properties = typeof item?.['@_properties'] === 'string' ? item['@_properties'] : '';
    const fileName = (resolved.split('/').pop() || '').toLowerCase();
    if (
      properties.split(/\s+/).includes('nav') ||
      id === 'nav' ||
      fileName === 'nav.xhtml' ||
      fileName === 'toc.xhtml' ||
      fileName === 'toc.html'
    ) {
      navigationHrefs.add(resolved);
    }
  }

  // Spine: порядок чтения.
  const spineHrefs: string[] = [];
  for (const itemref of toArray(pkg.spine?.itemref)) {
    const idref = typeof itemref?.['@_idref'] === 'string' ? itemref['@_idref'] : '';
    const href = idref ? manifest.get(idref) : undefined;
    if (href) spineHrefs.push(href);
  }

  if (spineHrefs.length === 0) {
    throw new BookParseError('no_text', 'В EPUB не нашлось глав: нарушен порядок чтения (spine)');
  }

  const chapters: ParsedChapter[] = [];
  for (const href of spineHrefs) {
    if (chapters.length >= MAX_CHAPTERS) break;
    if (navigationHrefs.has(href)) continue;

    const raw = findEntry(entries, href);
    if (!raw || raw.byteLength > MAX_CHAPTER_BYTES) continue;

    const markup = strFromU8(raw);
    const bodyHtml = extractBody(markup);
    const html = sanitizeChapterHtml(bodyHtml);
    const length = textLength(html);
    if (!html || length === 0) continue;

    chapters.push({
      title: extractChapterTitle(markup, bodyHtml),
      html,
      length,
    });
  }

  if (chapters.length === 0) {
    throw new BookParseError('no_text', 'В книге не нашлось текста для чтения');
  }

  return {
    title: bookTitle || stripTags(extractChapterTitleFromChapters(chapters)),
    author,
    format: 'epub',
    chapters,
  };
}

/** Первый непустой заголовок глав — фолбэк для названия книги. */
function extractChapterTitleFromChapters(chapters: ParsedChapter[]): string {
  const first = chapters.find((chapter) => chapter.title.trim());
  return first ? first.title : '';
}
