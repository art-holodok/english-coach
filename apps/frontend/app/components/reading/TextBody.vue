<script setup lang="ts">
import type { ReaderPrefs } from '~/composables/useReaderPrefs';
import {
  extractWordAt,
  normalizeWord,
  sentenceAt,
  type WordPick,
} from '~/utils/lookup';

/**
 * Текст главы: одна колонка с комфортной мерой + выбор слова.
 *
 * Почему не просто `v-html` на странице: у вставленного HTML нет классов, его
 * абзацы/цитаты/списки нужно оформить один раз и в одном месте (витрина `/design`
 * показывает тот же блок). Оформление — на токенах (`var(--ui-*)`), поэтому
 * работает и в светлой, и в тёмной теме.
 *
 * Кегль, интерлиньяж и ширина колонки — из настроек чтения (`useReaderPrefs`):
 * это пользовательский выбор, а не токен дизайн-системы, поэтому inline-стиль.
 *
 * Слово в контексте: компонент сам ничего не ищет и ничего не показывает — он
 * только распознаёт **что** выбрал пользователь и **в каком предложении** это
 * стоит, и отдаёт событием `pick`. Дальше решение за страницей: искать в словаре,
 * открыть поповер, сохранить в словарь. Так текст остаётся чисто презентационным.
 */
const props = defineProps<{
  /** Санитизированный HTML главы (бэкенд отдаёт только разрешённые теги). */
  html: string;
  /** Заголовок главы: показывается, только если в тексте нет своего заголовка. */
  title?: string;
  prefs: ReaderPrefs;
}>();

const emit = defineEmits<{
  /** Пользователь ткнул в слово или выделил фразу. */
  pick: [WordPick];
}>();

/** Первый блок главы — заголовок? Тогда второй заголовок не рисуем. */
const hasOwnHeading = computed(() => /^\s*<(h[1-4])\b/i.test(props.html));

const articleStyle = computed(() => ({
  maxWidth: `${props.prefs.width}ch`,
  fontSize: `${props.prefs.fontSize}px`,
  lineHeight: String(props.prefs.lineHeight),
}));

/* ───────────────────── выбор слова и контекст ───────────────────── */

const root = ref<HTMLElement | null>(null);

/** Блоки текста: внутри одного абзаца ищем предложение, через границы — нет. */
const BLOCK_SELECTOR = 'p, li, h1, h2, h3, h4, blockquote, div';

/** Сколько символов текста внутри узла (в порядке документа). */
function textLengthOf(node: Node): number {
  return (node.textContent || '').length;
}

/**
 * Позиция точки `(node, offset)` в тексте `rootNode` в символах.
 *
 * Складываем длины текстовых узлов до нужного — так смещение не зависит от
 * разметки: `<em>` и `<b>` не сдвигают позицию, как и в тексте самой главы.
 */
function textOffset(rootNode: Node, node: Node, offsetInNode: number): number {
  const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
  let total = 0;
  let current = walker.nextNode();

  while (current) {
    if (current === node) return total + offsetInNode;
    total += textLengthOf(current);
    current = walker.nextNode();
  }

  return total;
}

/** Первый текстовый узел внутри элемента (для границ выделения). */
function firstTextNode(node: Node): Text | null {
  if (node.nodeType === 3) return node as Text;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  return (walker.nextNode() as Text | null) ?? null;
}

/** Последний текстовый узел внутри элемента. */
function lastTextNode(node: Node): Text | null {
  if (node.nodeType === 3) return node as Text;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  let current = walker.nextNode() as Text | null;
  while (current) {
    last = current;
    current = walker.nextNode() as Text | null;
  }
  return last;
}

/**
 * Текстовая точка по DOM-точке.
 *
 * Выделение может начинаться «на элементе» (выделили весь абзац целиком) —
 * тогда спускаемся к его первому/последнему текстовому узлу.
 */
function textPoint(
  node: Node,
  offset: number,
  preferEnd = false,
): { textNode: Text; offset: number } | null {
  if (node.nodeType === 3) return { textNode: node as Text, offset };

  const child = node.childNodes[Math.min(offset, node.childNodes.length - 1)];
  if (!child) return null;

  const textNode = preferEnd ? lastTextNode(child) : firstTextNode(child);
  if (!textNode) return null;

  return { textNode, offset: preferEnd ? (textNode.nodeValue || '').length : 0 };
}

/** Блок (абзац/заголовок/цитата), в котором стоит текстовая точка. */
function blockOf(textNode: Text): Node {
  const element = textNode.parentElement;
  const block = element?.closest(BLOCK_SELECTOR);
  return block ?? root.value ?? textNode.parentNode ?? textNode;
}

/** Текстовая точка по координатам клика/тапа (Chrome — caretRange, Firefox — caretPosition). */
function caretPoint(x: number, y: number): { textNode: Text; offset: number } | null {
  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };

  if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y);
    return range ? textPoint(range.startContainer, range.startOffset) : null;
  }
  if (typeof doc.caretPositionFromPoint === 'function') {
    const point = doc.caretPositionFromPoint(x, y);
    return point ? textPoint(point.offsetNode, point.offset) : null;
  }

  return null;
}

/** Собирает событие `pick` для слова по координатам. */
function pickWordAt(x: number, y: number): WordPick | null {
  const host = root.value;
  if (!host) return null;

  const point = caretPoint(x, y);
  if (!point) return null;

  const text = point.textNode.nodeValue || '';
  const word = extractWordAt(text, point.offset);
  if (!word) return null;

  const range = document.createRange();
  range.setStart(point.textNode, word.start);
  range.setEnd(point.textNode, word.end);

  const block = blockOf(point.textNode);
  const blockStart = textOffset(block, point.textNode, word.start);

  return {
    word: word.word,
    sentence: sentenceAt(block.textContent || '', blockStart, blockStart + word.word.length),
    offset: textOffset(host, point.textNode, word.start),
    rect: range.getBoundingClientRect(),
    phrase: false,
  };
}

/** Собирает событие `pick` для выделенного фрагмента (фразы). */
function pickSelection(range: Range): WordPick | null {
  const host = root.value;
  if (!host) return null;

  const word = normalizeWord(range.toString());
  if (!word || !/[A-Za-z]/.test(word)) return null;

  const start = textPoint(range.startContainer, range.startOffset);
  if (!start) return null;

  const end = textPoint(range.endContainer, range.endOffset, true);
  const block = blockOf(start.textNode);
  const blockStart = textOffset(block, start.textNode, start.offset);
  const blockEnd = end
    ? Math.max(blockStart + word.length, textOffset(block, end.textNode, end.offset))
    : blockStart + word.length;

  return {
    word,
    sentence: sentenceAt(block.textContent || '', blockStart, blockEnd),
    offset: textOffset(host, start.textNode, start.offset),
    rect: range.getBoundingClientRect(),
    phrase: true,
  };
}

/**
 * Тап/клик по тексту: сначала смотрим выделение (фраза), потом слово под точкой.
 *
 * `pointerup`, а не `click`: на телефоне долгий тап выделяет слово и `click`
 * уже не приходит. Небольшая задержка нужна, чтобы браузер успел обновить
 * `getSelection()` после жеста.
 *
 * Скролл пальцем тоже заканчивается `pointerup`, поэтому одиночное слово берём
 * только с короткого тапа без смещения (выделение мышью/долгим тапом идёт
 * отдельной веткой и движением не отсекается).
 */
let pointerStart: { x: number; y: number; at: number } | null = null;

function onPointerDown(event: PointerEvent): void {
  pointerStart = { x: event.clientX, y: event.clientY, at: Date.now() };
}

function onPointerUp(event: PointerEvent): void {
  const { clientX, clientY } = event;
  const start = pointerStart;
  pointerStart = null;

  const moved = start ? Math.abs(clientX - start.x) > 12 || Math.abs(clientY - start.y) > 12 : false;
  const held = start ? Date.now() - start.at : 0;

  window.setTimeout(() => {
    const host = root.value;
    if (!host) return;

    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      if (host.contains(range.commonAncestorContainer)) {
        const picked = pickSelection(range);
        if (picked) {
          emit('pick', picked);
          return;
        }
      }
    }

    // Дальше — только одиночный тап: после скролла или долгого удержания без
    // выделения ничего не открываем.
    if (moved || held > 700) return;

    const picked = pickWordAt(clientX, clientY);
    if (picked) emit('pick', picked);
  }, 0);
}
</script>

<template>
  <article
    class="reader-body mx-auto w-full text-default"
    :class="prefs.serif ? 'font-serif' : 'font-sans'"
    :style="articleStyle"
  >
    <h1 v-if="title && !hasOwnHeading" class="reader-title">
      {{ title }}
    </h1>

    <!-- HTML уже санитизирован на бэкенде: только p/h1–h4/em/strong/blockquote/br/hr/ul/ol/li -->
    <div ref="root" @pointerdown="onPointerDown" @pointerup="onPointerUp" v-html="html" />
  </article>
</template>

<style scoped>
/* Ритм текста задаётся здесь, а не в каждом абзаце книги: HTML приходит из
   файла без классов, поэтому оформляем теги внутри контейнера. */
.reader-body :deep(p) {
  margin: 0 0 0.85em;
}

.reader-body :deep(p:last-child) {
  margin-bottom: 0;
}

.reader-body :deep(h1),
.reader-body :deep(h2),
.reader-body :deep(h3),
.reader-body :deep(h4),
.reader-title {
  margin: 1.4em 0 0.6em;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ui-text-highlighted);
}

.reader-body :deep(h1),
.reader-title {
  font-size: 1.5em;
}

.reader-body :deep(h2) {
  font-size: 1.25em;
}

.reader-body :deep(h3),
.reader-body :deep(h4) {
  font-size: 1.1em;
}

.reader-body :deep(h1:first-child),
.reader-body :deep(h2:first-child),
.reader-title:first-child {
  margin-top: 0;
}

.reader-body :deep(blockquote) {
  margin: 1em 0;
  padding-left: 1em;
  border-left: 2px solid var(--ui-border);
  color: var(--ui-text-muted);
}

.reader-body :deep(ul),
.reader-body :deep(ol) {
  margin: 0 0 0.85em;
  padding-left: 1.25em;
}

.reader-body :deep(ul) {
  list-style: disc;
}

.reader-body :deep(ol) {
  list-style: decimal;
}

.reader-body :deep(li) {
  margin-bottom: 0.25em;
}

.reader-body :deep(hr) {
  margin: 1.5em 0;
  border: 0;
  border-top: 1px solid var(--ui-border);
}

.reader-body :deep(em),
.reader-body :deep(i) {
  font-style: italic;
}

.reader-body :deep(strong),
.reader-body :deep(b) {
  font-weight: 600;
}
</style>
