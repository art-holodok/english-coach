/**
 * Markdown-минимум для ответов репетитора: `**жирный**`, `*курсив*`, `code`,
 * маркированные и нумерованные списки, блок кода.
 *
 * Зачем свой разбор, а не библиотека с HTML: ответ модели — недоверенный текст.
 * Здесь он превращается в **структуру** (блоки и куски), а рисует её Vue
 * обычной интерполяцией: `{{ }}` экранирует всё, поэтому `<script>` из ответа
 * покажется текстом, а не выполнится (`v-html` от LLM не используется нигде —
 * `DESIGN.md`, `30-ai-and-agents.md`).
 *
 * Переносы строк сохраняются: внутри абзаца они остаются `\n`, а абзацы
 * рисуются с `whitespace-pre-wrap`.
 */

/** Куски внутри абзаца или пункта списка. */
export interface MdSpan {
  type: 'text' | 'strong' | 'em' | 'code';
  text: string;
}

/** Блок ответа. */
export type MdBlock =
  | { type: 'paragraph'; spans: MdSpan[] }
  | { type: 'list'; ordered: boolean; items: MdSpan[][] }
  | { type: 'code'; text: string };

/** Маркеры внутри строки: сначала `code`, затем `**жирный**`, затем курсив. */
const INLINE_PATTERN = /`([^`\n]+)`|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\n]+)\*|_([^_\n]+)_/g;

const BULLET = /^\s*[-*•]\s+(.*)$/;
const ORDERED = /^\s*\d+[.)]\s+(.*)$/;
const FENCE = /^\s*```/;

/** Разбор строки на куски форматирования. */
export function parseInline(text: string): MdSpan[] {
  const spans: MdSpan[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  INLINE_PATTERN.lastIndex = 0;
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      spans.push({ type: 'text', text: text.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) spans.push({ type: 'code', text: match[1] });
    else if (match[2] !== undefined) spans.push({ type: 'strong', text: match[2] });
    else if (match[3] !== undefined) spans.push({ type: 'strong', text: match[3] });
    else if (match[4] !== undefined) spans.push({ type: 'em', text: match[4] });
    else if (match[5] !== undefined) spans.push({ type: 'em', text: match[5] });

    lastIndex = INLINE_PATTERN.lastIndex;
  }

  if (lastIndex < text.length) {
    spans.push({ type: 'text', text: text.slice(lastIndex) });
  }

  return spans.length > 0 ? spans : [{ type: 'text', text }];
}

/** Разбор ответа на блоки: абзацы, списки, блоки кода. */
export function parseMarkdown(source: string): MdBlock[] {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let fence: string[] | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const text = paragraph.join('\n').replace(/^\n+|\n+$/g, '');
    if (text) blocks.push({ type: 'paragraph', spans: parseInline(text) });
    paragraph = [];
  };

  const flushList = () => {
    if (!list) return;
    blocks.push({
      type: 'list',
      ordered: list.ordered,
      items: list.items.map((item) => parseInline(item)),
    });
    list = null;
  };

  for (const line of lines) {
    // Блок кода: всё до закрывающего ``` — как есть, без разбора.
    if (fence !== null) {
      if (FENCE.test(line)) {
        blocks.push({ type: 'code', text: fence.join('\n') });
        fence = null;
      } else {
        fence.push(line);
      }
      continue;
    }

    if (FENCE.test(line)) {
      flushParagraph();
      flushList();
      fence = [];
      continue;
    }

    const bullet = BULLET.exec(line);
    const ordered = ORDERED.exec(line);

    if (bullet || ordered) {
      flushParagraph();
      const isOrdered = Boolean(ordered);
      const item = (ordered ?? bullet)?.[1] ?? '';
      if (list && list.ordered !== isOrdered) flushList();
      if (!list) list = { ordered: isOrdered, items: [] };
      list.items.push(item);
      continue;
    }

    if (line.trim() === '') {
      flushParagraph();
      flushList();
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  // Незакрытый блок кода — показываем как текст, а не теряем.
  if (fence !== null) blocks.push({ type: 'code', text: fence.join('\n') });
  flushParagraph();
  flushList();

  return blocks;
}
