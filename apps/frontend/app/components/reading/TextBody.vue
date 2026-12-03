<script setup lang="ts">
import type { ReaderPrefs } from '~/composables/useReaderPrefs';

/**
 * Текст главы: одна колонка с комфортной мерой.
 *
 * Почему не просто `v-html` на странице: у вставленного HTML нет классов, его
 * абзацы/цитаты/списки нужно оформить один раз и в одном месте (витрина `/design`
 * показывает тот же блок). Оформление — на токенах (`var(--ui-*)`), поэтому
 * работает и в светлой, и в тёмной теме.
 *
 * Кегль, интерлиньяж и ширина колонки — из настроек чтения (`useReaderPrefs`):
 * это пользовательский выбор, а не токен дизайн-системы, поэтому inline-стиль.
 */
const props = defineProps<{
  /** Санитизированный HTML главы (бэкенд отдаёт только разрешённые теги). */
  html: string;
  /** Заголовок главы: показывается, только если в тексте нет своего заголовка. */
  title?: string;
  prefs: ReaderPrefs;
}>();

/** Первый блок главы — заголовок? Тогда второй заголовок не рисуем. */
const hasOwnHeading = computed(() => /^\s*<(h[1-4])\b/i.test(props.html));

const articleStyle = computed(() => ({
  maxWidth: `${props.prefs.width}ch`,
  fontSize: `${props.prefs.fontSize}px`,
  lineHeight: String(props.prefs.lineHeight),
}));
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
    <div v-html="html" />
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
