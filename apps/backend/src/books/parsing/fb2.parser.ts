import * as iconv from 'iconv-lite';
import { XMLParser } from 'fast-xml-parser';
import { BookParseError, type ParsedBook, type ParsedChapter } from './types';
import { escapeHtml, sanitizeChapterHtml, textLength } from './html.util';

/**
 * Парсер FB2 ( FictionBook 2 ).
 *
 * Особенности формата, которые здесь закрыты:
 *   - кодировка: UTF-8, UTF-16 (BOM) и windows-1251 (iconv-lite);
 *   - «base64-body» — файл целиком в base64 (встречается в библиотеках);
 *   - `<body>` может быть несколько: основной текст + `name="notes"` (сноски);
 *   - `<section>` вкладываются друг в друга → каждая секция = глава;
 *   - `<poem>/<stanza>/<v>`, `<epigraph>`, `<cite>` — не «мусор», а текст:
 *     стихи идут абзацами со строками через `<br>`, эпиграфы — цитатами.
 *
 * Дерево разбирается в режиме `preserveOrder` (массив узлов в порядке
 * документа) — иначе fast-xml-parser теряет порядок текста и `<emphasis>`
 * внутри абзаца «переезжает» в начало строки.
 */

/** Предел числа глав: книга-«монстр» не должна съесть память. */
const MAX_CHAPTERS = 1000;
/** Порядок документа: массив узлов вида `{ tag: children, ':@': attrs }` или `{ '#text': '...' }`. */
type OrderedNode = Record<string, any>;

const orderedParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  preserveOrder: true,
  // В preserveOrder-режиме значение по умолчанию обрезает пробелы у текстовых
  // узлов — и «Простой абзац с <emphasis>курсивом</emphasis>» склеивается в
  // «с<em>курсивом</em>». Пробелы нужны как есть.
  trimValues: false,
});

/** Парсер метаданных: плоское дерево, порядок не важен. */
const flatParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  trimValues: true,
});

/** Имя тега узла (кроме `#text` и служебных атрибутов). */
function tagOf(node: OrderedNode | undefined): string | null {
  if (!node) return null;
  for (const key of Object.keys(node)) {
    if (key === '#text' || key === ':@') continue;
    return key;
  }
  return null;
}

/** Дочерние узлы элемента (порядок документа: текст и вложенные теги вперемешку). */
function childrenOf(node: OrderedNode | undefined, tag: string): OrderedNode[] {
  const children = node?.[tag];
  return Array.isArray(children) ? (children as OrderedNode[]) : [];
}

/** Плоский текст поддерева (для заголовков и метаданных). */
function plainTextOf(nodes: OrderedNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node['#text'] !== undefined) {
      out += String(node['#text']);
      continue;
    }
    const tag = tagOf(node);
    if (!tag || tag === 'image') continue;
    out += plainTextOf(childrenOf(node, tag));
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Инлайновая разметка абзаца: `<emphasis>` → `<em>`, `<strong>` → `<strong>`, остальное — текст. */
function renderInline(nodes: OrderedNode[]): string {
  let out = '';
  for (const node of nodes) {
    if (node['#text'] !== undefined) {
      out += escapeHtml(String(node['#text']));
      continue;
    }
    const tag = tagOf(node);
    if (!tag) continue;
    const kids = childrenOf(node, tag);

    switch (tag) {
      case 'emphasis':
      case 'style':
        out += `<em>${renderInline(kids)}</em>`;
        break;
      case 'strong':
        out += `<strong>${renderInline(kids)}</strong>`;
        break;
      case 'image':
        // Картинки не поддерживаем: текст важнее, внешние ссылки не тащим.
        break;
      default:
        // `a`, `sub`, `sup`, `code`, `strikethrough` — оставляем текст без тега.
        out += renderInline(kids);
    }
  }
  return out;
}

/** Строфа: строки `<v>` склеиваются в один абзац через `<br>`. */
function renderStanza(nodes: OrderedNode[], out: string[]): void {
  const lines: string[] = [];
  for (const node of nodes) {
    const tag = tagOf(node);
    if (!tag) {
      if (node['#text'] !== undefined) {
        const text = String(node['#text']).trim();
        if (text) lines.push(escapeHtml(text));
      }
      continue;
    }
    const inner = renderInline(childrenOf(node, tag)).trim();
    if (inner) lines.push(inner);
  }
  if (lines.length) out.push(`<p>${lines.join('<br>')}</p>`);
}

/** Стихотворение: заголовок, строфы, подпись автора. */
function renderPoem(nodes: OrderedNode[], out: string[]): void {
  for (const node of nodes) {
    const tag = tagOf(node);
    if (!tag) continue;
    const kids = childrenOf(node, tag);

    if (tag === 'title') {
      const title = plainTextOf(kids);
      if (title) out.push(`<p><strong>${escapeHtml(title)}</strong></p>`);
    } else if (tag === 'stanza') {
      renderStanza(kids, out);
    } else if (tag === 'epigraph' || tag === 'cite') {
      const inner: string[] = [];
      renderBlocks(kids, inner);
      if (inner.length) out.push(`<blockquote>${inner.join('')}</blockquote>`);
    } else if (tag === 'text-author') {
      const author = plainTextOf(kids);
      if (author) out.push(`<p><em>${escapeHtml(author)}</em></p>`);
    } else {
      renderBlocks([node], out);
    }
  }
}

/** Блочные элементы секции → абзацы/заголовки/цитаты. */
function renderBlocks(nodes: OrderedNode[], out: string[]): void {
  for (const node of nodes) {
    if (node['#text'] !== undefined) {
      const text = String(node['#text']).replace(/\s+/g, ' ').trim();
      if (text) out.push(`<p>${escapeHtml(text)}</p>`);
      continue;
    }
    const tag = tagOf(node);
    if (!tag) continue;
    const kids = childrenOf(node, tag);

    switch (tag) {
      case 'p': {
        const inner = renderInline(kids).trim();
        if (inner) out.push(`<p>${inner}</p>`);
        break;
      }
      case 'subtitle': {
        const inner = renderInline(kids).trim();
        if (inner) out.push(`<p><strong>${inner}</strong></p>`);
        break;
      }
      case 'v': {
        const inner = renderInline(kids).trim();
        if (inner) out.push(`<p>${inner}</p>`);
        break;
      }
      case 'empty-line':
        out.push('<br>');
        break;
      case 'poem':
        renderPoem(kids, out);
        break;
      case 'stanza':
        renderStanza(kids, out);
        break;
      case 'epigraph':
      case 'cite': {
        const inner: string[] = [];
        renderBlocks(kids, inner);
        if (inner.length) out.push(`<blockquote>${inner.join('')}</blockquote>`);
        break;
      }
      case 'text-author': {
        const inner = renderInline(kids).trim();
        if (inner) out.push(`<p><em>${inner}</em></p>`);
        break;
      }
      case 'image':
        break;
      case 'title':
        // Заголовок секции обрабатывается в walkSection; вложенный — как подзаголовок.
        break;
      default:
        renderBlocks(kids, out);
    }
  }
}

/** Заголовок секции: текст `<title>`. */
function sectionTitle(children: OrderedNode[]): string {
  const titleNode = children.find((node) => tagOf(node) === 'title');
  if (!titleNode) return '';
  return plainTextOf(childrenOf(titleNode, 'title'));
}

/**
 * Обход секций: секция без вложенных секций — глава; секция с вложенными —
 * сначала собственный текст (если он есть), затем дочерние секции по порядку.
 */
function walkSections(nodes: OrderedNode[], chapters: ParsedChapter[]): void {
  for (const node of nodes) {
    if (chapters.length >= MAX_CHAPTERS) return;
    const tag = tagOf(node);
    if (!tag || tag !== 'section') continue;

    const children = childrenOf(node, tag);
    const nested = children.filter((child) => tagOf(child) === 'section');
    const content = children.filter((child) => {
      const childTag = tagOf(child);
      return childTag !== 'title' && childTag !== 'section';
    });

    const blocks: string[] = [];
    renderBlocks(content, blocks);
    const html = sanitizeChapterHtml(blocks.join(''));
    const length = textLength(html);

    if (html && length > 0) {
      chapters.push({ title: sectionTitle(children), html, length });
    }

    if (nested.length) {
      walkSections(nested, chapters);
    }
  }
}

/** Достаёт `<body>` в виде упорядоченного массива (все тела книги). */
function bodyNodes(root: OrderedNode[]): OrderedNode[] {
  const fictionBookNode = root.find((node) => tagOf(node) === 'FictionBook');
  if (!fictionBookNode) {
    throw new BookParseError('bad_xml', 'Файл не похож на FB2: нет корневого элемента FictionBook');
  }
  const children = childrenOf(fictionBookNode, 'FictionBook');
  return children.filter((node) => tagOf(node) === 'body');
}

/** Тело с основным текстом: первое без `name` (у сносок `name="notes"`). */
function mainBody(bodies: OrderedNode[]): OrderedNode[] {
  const described = bodies.map((body) => ({
    body,
    name: attributeOf(body, 'name'),
  }));
  const withoutName = described.filter((item) => !item.name);
  const chosen = withoutName.length ? withoutName : described;
  return chosen.flatMap((item) => childrenOf(item.body, 'body'));
}

/** Значение атрибута элемента (`preserveOrder` кладёт их рядом с тегом, в `{ ':@': … }`). */
function attributeOf(node: OrderedNode | undefined, name: string): string {
  const attrs = node?.[':@'];
  if (!attrs || typeof attrs !== 'object') return '';
  const value = (attrs as Record<string, unknown>)[`@_${name}`];
  return typeof value === 'string' ? value : '';
}

/** Плоское значение узла → строка (одиночный тег или массив одинаковых). */
function asText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) return value.map(asText).join(' ');
  if (typeof value === 'object' && '#text' in (value as Record<string, unknown>)) {
    return String((value as Record<string, unknown>)['#text'] ?? '');
  }
  return '';
}

/** Метаданные книги: название и авторы из `description/title-info`. */
function readMetadata(text: string): { title: string; author: string } {
  let parsed: any;
  try {
    parsed = flatParser.parse(text, true);
  } catch {
    // Метаданные не критичны: текст книги уже разобран. Не валим загрузку.
    return { title: '', author: '' };
  }

  const info = parsed?.FictionBook?.description?.['title-info'];
  if (!info) return { title: '', author: '' };

  const title = asText(info['book-title']).trim();

  const authorsRaw = info.author;
  const authors = (Array.isArray(authorsRaw) ? authorsRaw : authorsRaw ? [authorsRaw] : [])
    .map((author: any) =>
      [author?.['first-name'], author?.['middle-name'], author?.['last-name']]
        .map(asText)
        .filter((part) => part.trim())
        .join(' ')
        .trim(),
    )
    .filter(Boolean);

  return { title, author: authors.join(', ') };
}

/** Кодировка из XML-декларации (`<?xml version="1.0" encoding="windows-1251"?>`). */
function declaredEncoding(head: string): string | null {
  const match = /<\?xml[^>]*encoding\s*=\s*["']([\w-]+)["']/i.exec(head);
  return match ? match[1].toLowerCase() : null;
}

/** Пробует раскодировать файл целиком из base64 (встречается в библиотеках). */
function tryBase64Body(buffer: Buffer): Buffer | null {
  const head = buffer.subarray(0, 256).toString('latin1').replace(/\s+/g, '');
  if (!head || !/^[A-Za-z0-9+/]+={0,2}$/.test(head)) return null;
  try {
    const decoded = Buffer.from(buffer.toString('latin1').replace(/\s+/g, ''), 'base64');
    const head2 = decoded.subarray(0, 64).toString('latin1').trimStart();
    return head2.startsWith('<') ? decoded : null;
  } catch {
    return null;
  }
}

/** Декодирует буфер FB2 в строку XML: BOM, base64-body, windows-1251, UTF-16. */
function decodeXml(buffer: Buffer): string {
  let data = buffer;

  // UTF-8 BOM
  if (data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf) {
    data = data.subarray(3);
  }

  // UTF-16 BOM
  if (data[0] === 0xff && data[1] === 0xfe) {
    return iconv.decode(data, 'utf-16le').replace(/^\uFEFF/, '');
  }
  if (data[0] === 0xfe && data[1] === 0xff) {
    return iconv.decode(data, 'utf-16be').replace(/^\uFEFF/, '');
  }

  const latinHead = data.subarray(0, 512).toString('latin1');

  // Файл целиком в base64: первый непробельный символ — не `<`.
  if (!latinHead.trimStart().startsWith('<')) {
    const decoded = tryBase64Body(data);
    if (!decoded) {
      throw new BookParseError('bad_encoding', 'Не удалось прочитать FB2: файл не похож на XML');
    }
    data = decoded;
  }

  const enc = declaredEncoding(data.subarray(0, 512).toString('latin1'));
  const text = enc && enc !== 'utf-8' && enc !== 'utf8'
    ? iconv.decode(data, enc)
    : data.toString('utf8');

  if (!text.includes('<')) {
    throw new BookParseError('bad_encoding', 'Не удалось прочитать FB2: неизвестная кодировка текста');
  }

  return text;
}

/** Разбирает FB2-буфер в главы. */
export function parseFb2(buffer: Buffer): ParsedBook {
  const text = decodeXml(buffer);

  let root: OrderedNode[];
  try {
    root = orderedParser.parse(text, true) as OrderedNode[];
  } catch {
    throw new BookParseError('bad_xml', 'Не удалось прочитать FB2: файл повреждён');
  }

  if (!Array.isArray(root)) {
    throw new BookParseError('bad_xml', 'Не удалось прочитать FB2: файл повреждён');
  }

  const bodies = bodyNodes(root);
  if (!bodies.length) {
    throw new BookParseError('bad_xml', 'В FB2 нет текста книги');
  }

  const chapters: ParsedChapter[] = [];
  walkSections(mainBody(bodies), chapters);

  if (chapters.length === 0) {
    throw new BookParseError('no_text', 'В книге не нашлось текста для чтения');
  }

  const { title, author } = readMetadata(text);

  return {
    title,
    author,
    format: 'fb2',
    chapters,
  };
}
