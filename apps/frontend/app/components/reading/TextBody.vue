<script setup lang="ts">
import type { ReaderPrefs } from '~/composables/useReaderPrefs';
import {
  extractWordAt,
  normalizeWord,
  sentenceAt,
  type WordPick,
} from '~/utils/lookup';
import {
  TRANSLATION_MAX_CHARS,
  TranslationError,
  cachedTranslation,
  requestTranslation,
  translationErrorText,
  truncateForTranslation,
} from '~/utils/translation';

/**
 * Текст главы: одна колонка с комфортной мерой, выбор слова и перевод абзаца.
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
 *
 * Перевод абзаца — здесь же, потому что только этот компонент знает абзацы как
 * единицы текста. Текст абзаца берётся из DOM (`p.textContent`), а не из
 * отдельного поля API: бэкенд отдаёт санитайзенный HTML главы, абзацев в нём
 * столько, сколько в книге, и второй источник («абзацы текстом») неизбежно
 * разошёлся бы с первым.
 *
 * Как это устроено (важно для SSR):
 *  1. сервер и первая отрисовка клиента показывают **тот же** `v-html` — гидрация
 *     не расходится;
 *  2. после `onMounted` глава раскладывается на блоки (`DOMParser`, только в
 *     браузере) и рендерится списком: у каждого абзаца появляется кнопка
 *     «Перевести абзац» и место под перевод. Это прогрессивное улучшение:
 *     без JS текст читается, кнопок просто нет;
 *  3. перевод запрашивается действием пользователя (не автоматически), живёт в
 *     клиентском кэше (`utils/translation.ts`) и не блокирует чтение: пока идёт
 *     запрос, текст и остальные абзацы доступны.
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
 *
 * Ребёнок без текста (кнопка перевода в конце абзаца — `<svg>` внутри неё)
 * пропускается: тройной клик по абзацу должен давать фразу, а не «ничего».
 */
function textPoint(
  node: Node,
  offset: number,
  preferEnd = false,
): { textNode: Text; offset: number } | null {
  if (node.nodeType === 3) return { textNode: node as Text, offset };

  const children = [...node.childNodes];
  if (children.length === 0) return null;

  const start = Math.min(offset, children.length - 1);
  const order = preferEnd
    ? children.slice(0, start + 1).reverse()
    : children.slice(start);

  for (const child of order) {
    const textNode = preferEnd ? lastTextNode(child) : firstTextNode(child);
    if (!textNode) continue;
    return { textNode, offset: preferEnd ? (textNode.nodeValue || '').length : 0 };
  }

  return null;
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
 *
 * Кнопки интерфейса внутри текста (перевод абзаца, «Повторить») — не слова:
 * жест по ним не должен открывать поповер, поэтому такие цели отбрасываем сразу.
 */
let pointerStart: { x: number; y: number; at: number } | null = null;

/** Цель жеста — интерактивный элемент читалки, а не текст книги. */
function isReaderUi(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null;
  return Boolean(element?.closest('button, a, [data-reader-ui]'));
}

function onPointerDown(event: PointerEvent): void {
  pointerStart = { x: event.clientX, y: event.clientY, at: Date.now() };
}

function onPointerUp(event: PointerEvent): void {
  const { clientX, clientY } = event;
  const target = event.target;
  const start = pointerStart;
  pointerStart = null;

  if (isReaderUi(target)) return;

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

/* ─────────────────────── перевод абзаца ─────────────────────── */

/** Один блок главы после разбора: тег, HTML и (для абзацев) текст для перевода. */
interface ArticleBlock {
  /** Тег исходного элемента: `p`, `h2`, `blockquote`, `ul`, ... */
  tag: string;
  /** HTML блока как есть — он уже санитизирован на бэкенде. */
  html: string;
  /** Содержимое абзаца без самого `<p>`: его рендерим сами (нужна кнопка внутри). */
  inner: string;
  /** Текст абзаца (пусто у остальных блоков) — то, что уходит в перевод. */
  text: string;
  /** Абзац длиннее предела: переводим начало до границы предложения. */
  truncated: boolean;
}

/**
 * Разложить HTML главы на блоки верхнего уровня (только в браузере).
 *
 * Абзацы переводим по одному, значит нужны границы блоков. `DOMParser` даёт их
 * бесплатно и без своего HTML-парсера в проекте; на сервере его нет, поэтому до
 * `onMounted` показывается обычный `v-html` (см. шапку компонента).
 *
 * `null` — раскладывать нельзя: сервер, либо в разметке есть текст вне тегов
 * (после санитайзера такого быть не должно — тогда безопаснее остаться на
 * `v-html` без кнопок, чем потерять кусок главы).
 */
function splitBlocks(html: string): ArticleBlock[] | null {
  if (!import.meta.client) return null;

  const parsed = new DOMParser().parseFromString(
    `<div id="reader-split">${html}</div>`,
    'text/html',
  );
  const holder = parsed.getElementById('reader-split');
  if (!holder) return null;

  const strayText = [...holder.childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '',
  );
  if (strayText) return null;

  return [...holder.children].map((element) => {
    const tag = element.tagName.toLowerCase();
    const raw = tag === 'p' ? (element.textContent ?? '') : '';
    const { text, truncated } = truncateForTranslation(raw);

    return {
      tag,
      html: element.outerHTML,
      inner: tag === 'p' ? element.innerHTML : '',
      text,
      truncated,
    };
  });
}

/** Блоки главы; `null` — показываем главу одним `v-html` (SSR и до монтирования). */
const blocks = ref<ArticleBlock[] | null>(null);

onMounted(() => {
  blocks.value = splitBlocks(props.html);
});

watch(
  () => props.html,
  (html) => {
    blocks.value = splitBlocks(html);
  },
);

/** Состояние перевода конкретного абзаца. */
interface ParagraphTranslation {
  status: 'loading' | 'ready' | 'error';
  translation: string;
  error: string;
  /** Перевод виден под абзацем (кнопка-переключатель). */
  visible: boolean;
}

/**
 * Переводы по тексту абзаца (`Map`, а не массив: одинаковый текст — один
 * перевод). Состояние живёт в компоненте, а полученный перевод ещё и в
 * клиентском кэше (`utils/translation.ts`), поэтому смена главы перевод не
 * теряет.
 */
const translations = reactive(new Map<string, ParagraphTranslation>());

/** Состояние перевода блока (у не-абзацев и пустых абзацев — `null`). */
function stateOf(block: ArticleBlock): ParagraphTranslation | null {
  return block.text ? (translations.get(block.text) ?? null) : null;
}

/** Запросить перевод абзаца (кэш → сервер), обновив состояние под абзацем. */
async function translateParagraph(block: ArticleBlock): Promise<void> {
  const text = block.text;
  if (!text) return;

  // Уже переводили в этой сессии — показываем сразу, без запроса и без мигания.
  const remembered = cachedTranslation('paragraph', text);
  if (remembered) {
    translations.set(text, { status: 'ready', translation: remembered, error: '', visible: true });
    return;
  }

  translations.set(text, { status: 'loading', translation: '', error: '', visible: true });

  try {
    const result = await requestTranslation('paragraph', text);
    translations.set(text, {
      status: 'ready',
      translation: result.translation,
      error: '',
      visible: true,
    });
  } catch (error) {
    const code = error instanceof TranslationError ? error.code : null;
    const fallback = error instanceof TranslationError ? error.message : null;
    translations.set(text, {
      status: 'error',
      translation: '',
      error: translationErrorText(code, fallback),
      visible: true,
    });
  }
}

/**
 * Кнопка-переключатель абзаца: показать → скрыть → показать.
 *
 * Перевод не сбрасывается при скрытии: повторное нажатие показывает уже
 * полученный текст, не тратя ни запрос, ни токены. Пока идёт запрос, кнопка в
 * состоянии `loading` и второй запрос не стартует.
 */
function toggleParagraph(block: ArticleBlock): void {
  const text = block.text;
  if (!text) return;

  const current = translations.get(text);
  if (current?.status === 'loading') return;

  if (current) {
    translations.set(text, { ...current, visible: !current.visible });
    return;
  }

  void translateParagraph(block);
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

    <!--
      HTML уже санитизирован на бэкенде: только p/h1–h4/em/strong/blockquote/br/hr/ul/ol/li.

      `blocks` появляется после монтирования: серверный HTML и первый клиентский
      рендер совпадают (гидрация), а кнопки перевода абзацев добавляются следом.
    -->
    <div ref="root" @pointerdown="onPointerDown" @pointerup="onPointerUp">
      <template v-if="blocks">
        <template v-for="(block, index) in blocks" :key="`${index}-${block.tag}`">
          <!--
            Абзац рендерим сами, а его содержимое — в `span` через `v-html`:
            только так кнопка перевода оказывается **в конце текста абзаца**, не
            добавляя пустой строки между абзацами и не перекрывая слова. Текст
            абзаца при этом не меняется: кнопка не содержит текстовых узлов.
          -->
          <p v-if="block.tag === 'p'" class="reader-paragraph">
            <span v-html="block.inner" />
            <UButton
              v-if="block.text"
              :icon="stateOf(block)?.visible ? 'i-lucide-eye-off' : 'i-lucide-languages'"
              color="neutral"
              variant="ghost"
              size="lg"
              class="reader-paragraph-button"
              :loading="stateOf(block)?.status === 'loading'"
              :aria-pressed="Boolean(stateOf(block)?.visible)"
              :aria-label="stateOf(block)?.visible ? 'Скрыть перевод абзаца' : 'Перевести абзац'"
              :title="
                stateOf(block)?.visible
                  ? 'Скрыть перевод'
                  : 'Перевести абзац (фрагмент уходит модели)'
              "
              @click="toggleParagraph(block)"
            />
          </p>

          <!-- Остальные блоки (заголовки, цитаты, списки) — как есть, без действий. -->
          <div v-else v-html="block.html" />

          <!-- Перевод под абзацем: скелетон той же формы, что и текст перевода. -->
          <div
            v-if="block.text && stateOf(block)?.visible && stateOf(block)?.status === 'loading'"
            class="reader-translation surface-row space-y-2 p-3"
            data-reader-ui
            aria-live="polite"
          >
            <p class="text-xs uppercase tracking-wider text-muted">Перевод</p>
            <USkeleton class="h-4 w-full" />
            <USkeleton class="h-4 w-3/4" />
          </div>

          <!-- Готовый перевод или ошибка с «Повторить» — тоже под абзацем. -->
          <div
            v-else-if="block.text && stateOf(block)?.visible"
            class="reader-translation space-y-2"
            data-reader-ui
            aria-live="polite"
          >
            <UAlert
              v-if="stateOf(block)?.status === 'error'"
              color="error"
              variant="soft"
              icon="i-lucide-circle-alert"
              :title="stateOf(block)?.error"
            >
              <template #actions>
                <!-- Нейтральная кнопка: `error`-тон на мягком фоне не добирает AA -->
                <UButton
                  color="neutral"
                  variant="outline"
                  size="lg"
                  icon="i-lucide-refresh-cw"
                  @click="translateParagraph(block)"
                >
                  Повторить
                </UButton>
              </template>
            </UAlert>

            <div v-else class="surface-row space-y-2 p-3">
              <p class="text-xs uppercase tracking-wider text-muted">Перевод</p>
              <p class="text-sm text-default">{{ stateOf(block)?.translation }}</p>
              <p v-if="block.truncated" class="text-sm text-muted">
                Абзац длиннее {{ TRANSLATION_MAX_CHARS }} символов — перевёл начало до границы
                предложения.
              </p>
            </div>
          </div>
        </template>
      </template>

      <!-- SSR и первый клиентский рендер: глава одним куском, без кнопок абзацев. -->
      <div v-else v-html="html" />
    </div>
  </article>
</template>

<style scoped>
/* Ритм текста задаётся здесь, а не в каждом абзаце книги: HTML приходит из
   файла без классов, поэтому оформляем теги внутри контейнера. */
.reader-body :deep(p) {
  margin: 0 0 0.85em;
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

/* ─────────────────────── перевод абзаца ─────────────────────── */

/* Кнопка стоит в конце последней строки абзаца: так она всегда доступна (в том
   числе на телефоне и с клавиатуры), но не занимает отдельную строку между
   абзацами и не перекрывает слова — тап по тексту по-прежнему попадает в слово.
   Зона нажатия ≥ 36×36 (`DESIGN.md` §5) — её даёт `size="lg"` у `UButton`. */
.reader-body :deep(.reader-paragraph) {
  position: relative;
}

.reader-paragraph-button {
  display: inline-block;
  vertical-align: middle;
  margin-left: 0.25em;
}

/* Ненавязчивость на десктопе: кнопка проявляется при наведении на абзац или
   когда фокус внутри него (клавиатура). Условие — «широкий экран И есть hover»:
   на телефоне (и в проверках на ширине 390) кнопка видна всегда, иначе перевести
   абзац было бы нечем. С клавиатуры она доступна в любом случае. */
@media (hover: hover) and (min-width: 768px) {
  .reader-paragraph-button {
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .reader-body :deep(.reader-paragraph:hover) .reader-paragraph-button,
  .reader-body :deep(.reader-paragraph:focus-within) .reader-paragraph-button,
  .reader-paragraph-button:focus-visible {
    opacity: 1;
  }
}

/* Перевод — отдельный блок под абзацем, в интерфейсной гарнитуре: это не текст
   книги, и он не должен «притворяться» её продолжением (особенно в режиме
   засечек). */
.reader-translation {
  margin-bottom: 0.85em;
  font-family: var(--font-sans);
}
</style>
