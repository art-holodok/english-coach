<script setup lang="ts">
import type { ScenarioChunkView } from '~/utils/scenario';

/**
 * Предложение этапа `chunk_pick`: текст с подсвеченными чанками-кандидатами.
 *
 * Чанк — кнопка с `aria-pressed`: тап/Enter/пробел переключает «незнакомый»
 * (по умолчанию отмечены все — состояние живёт на странице). Выделение не
 * только цветом: у отмеченного чанка плотная подложка акцента и подпись в
 * `aria-label`; у неотмеченного — нейтральная пунктирная граница.
 * Кликабельная зона ≥ 36×36 (`min-h-9`), длинные предложения переносятся.
 */
const props = withDefaults(
  defineProps<{
    item: { id: string; text: string; chunks: ScenarioChunkView[] };
    selected: string[];
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{ toggle: [chunkId: string] }>();

interface Piece {
  text?: string;
  chunk?: ScenarioChunkView;
}

const pieces = computed<Piece[]>(() => {
  const sorted = [...props.item.chunks].sort((a, b) => a.start - b.start);
  const result: Piece[] = [];
  let cursor = 0;
  for (const chunk of sorted) {
    if (chunk.start > cursor) {
      result.push({ text: props.item.text.slice(cursor, chunk.start) });
    }
    result.push({ chunk });
    cursor = Math.max(cursor, chunk.end);
  }
  if (cursor < props.item.text.length) {
    result.push({ text: props.item.text.slice(cursor) });
  }
  return result;
});

function isSelected(chunkId: string): boolean {
  return props.selected.includes(chunkId);
}

function chunkLabel(chunk: ScenarioChunkView): string {
  const state = isSelected(chunk.id) ? 'отмечен как незнакомый' : 'не отмечен';
  return `Чанк «${chunk.text}» — ${state}`;
}

function chunkClass(chunkId: string): string {
  return isSelected(chunkId)
    ? 'border-primary bg-primary-soft accent-on-soft font-medium text-primary'
    : 'border-default text-highlighted hover:border-primary';
}
</script>

<template>
  <p class="break-words text-lg leading-relaxed text-highlighted">
    <template v-for="(piece, index) in pieces" :key="`piece-${index}`">
      <span v-if="piece.text">{{ piece.text }}</span>
      <button
        v-else-if="piece.chunk"
        type="button"
        class="mx-0.5 inline-flex min-h-9 max-w-full items-center rounded-md border-b-2 px-1.5 align-baseline text-left break-words focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-75"
        :class="chunkClass(piece.chunk.id)"
        :aria-pressed="isSelected(piece.chunk.id)"
        :aria-label="chunkLabel(piece.chunk)"
        :disabled="disabled"
        @click="emit('toggle', piece.chunk.id)"
      >
        {{ piece.chunk.text }}
      </button>
    </template>
  </p>
</template>
