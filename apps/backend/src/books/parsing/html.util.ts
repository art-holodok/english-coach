import type { IOptions } from 'sanitize-html';

/**
 * Работа с HTML глав: санитайз до безопасного минимума и служебные хелперы.
 *
 * Книги приходят извне, а читалка вставляет HTML через `v-html`. Поэтому всё,
 * что попадает в БД, проходит через белый список тегов: никаких `<script>`,
 * `on*`-атрибутов, ссылок и внешних картинок. Всё остальное превращается в текст.
 */

// sanitize-html — CommonJS-модуль (`export = function`), поэтому берём его
// через require: default-импорт сломался бы в рантайме (esModuleInterop выключен).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const sanitize = require('sanitize-html') as (dirty: string, options?: IOptions) => string;

/** Разрешённые на фронтенде теги (список из задачи/`DESIGN.md`). */
export const ALLOWED_CHAPTER_TAGS = [
  'p',
  'h1',
  'h2',
  'h3',
  'h4',
  'em',
  'i',
  'strong',
  'b',
  'blockquote',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
];

const SANITIZE_OPTIONS: IOptions = {
  allowedTags: ALLOWED_CHAPTER_TAGS,
  // Никаких атрибутов: нет `src`, `href`, `style` и `on*`.
  allowedAttributes: {},
  allowedSchemes: [],
  // Содержимое этих тегов — служебное, его выбрасываем целиком вместе с текстом.
  nonTextTags: ['style', 'script', 'title', 'head', 'iframe', 'object', 'textarea', 'noscript'],
  // «discard»: неразрешённый тег снимается, а его текст остаётся.
  disallowedTagsMode: 'discard',
  transformTags: {
    // Подзаголовки глубже h4 становятся абзацами: уровень h5/h6 в читалке
    // не нужен, а текст терять нельзя. «Обёртки» EPUB (`div`/`section`)
    // снимаются целиком — их содержимое уже разбито абзацами.
    h5: 'p',
    h6: 'p',
  },
};

/** Санитайз HTML главы до белого списка тегов без атрибутов. */
export function sanitizeChapterHtml(html: string): string {
  const cleaned = sanitize(html, SANITIZE_OPTIONS);
  return tidyHtml(wrapLooseText(cleaned));
}

/** Блочные теги, внутри которых текст уже оформлен. */
const BLOCK_TAGS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'ul', 'ol', 'li']);

/**
 * Оборачивает «бесхозный» текст в абзацы.
 *
 * В книгах встречается текст прямо в `div` (после снятия обёртки он оказывается
 * на верхнем уровне документа). Без обёртки такой текст теряет отступ и
 * слипается с соседними абзацами — читалка выглядит неопрятно.
 */
export function wrapLooseText(html: string): string {
  const tagPattern = /<\/?([a-z0-9]+)[^>]*>/gi;
  let out = '';
  let blockDepth = 0;
  let index = 0;

  let match: RegExpExecArray | null = tagPattern.exec(html);
  while (match) {
    const text = html.slice(index, match.index);
    if (text.trim()) out += blockDepth > 0 ? text : `<p>${text.trim()}</p>`;

    const tag = match[1].toLowerCase();
    const isClosing = match[0].startsWith('</');
    if (BLOCK_TAGS.has(tag)) {
      blockDepth = Math.max(0, blockDepth + (isClosing ? -1 : 1));
    }

    out += match[0];
    index = match.index + match[0].length;
    match = tagPattern.exec(html);
  }

  const tail = html.slice(index);
  if (tail.trim()) out += blockDepth > 0 ? tail : `<p>${tail.trim()}</p>`;

  return out;
}

/**
 * Убирает мусор, который остаётся после санитайза: пустые абзацы, склейку
 * `<br>` и абзацы из одного пробела. Иначе в читалке появляются «дырки».
 */
export function tidyHtml(html: string): string {
  return html
    .replace(/<p>\s*(?:&nbsp;|\u00a0)?\s*<\/p>/gi, '')
    .replace(/(?:<br\s*\/?>\s*){3,}/gi, '<br><br>')
    .replace(/^\s*(?:<br\s*\/?>\s*)+/i, '')
    .replace(/(?:<br\s*\/?>\s*)+$/i, '')
    .trim();
}

/**
 * Длина видимого текста главы в символах.
 *
 * Точность до символа не нужна: значение — общая шкала для клиента и сервера
 * при пересчёте процента и восстановлении позиции. Поэтому сущности вроде
 * `&amp;` считаются одним символом, а пробелы схлопываются.
 */
export function textLength(html: string): number {
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[#a-zA-Z0-9]+;/g, 'x')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length;
}

/** Экранирование текста для вставки в HTML (FB2 собираем из текстовых узлов). */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Убирает теги из строки заголовка и схлопывает пробелы. */
export function stripTags(text: string): string {
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
