<script setup lang="ts">
import type { TextbookBlankResult } from '~/utils/textbook';

/**
 * Пункт учебникового упражнения: текст с пропусками в строку (D32, шаг 10.2b).
 *
 * Пункт приходит с сервера разрезанным на части (`segments`) — пропуск стоит
 * между соседними частями (`segments.length === answers.length + 1`), поэтому
 * экран не ищет подчёркивания регуляркой, а просто вставляет поле/слот после
 * каждой части, кроме последней. Так пропуски остаются частью предложения, а не
 * отдельным списком под ним.
 *
 * Состояние ответов живёт на странице (`v-model:answers` — массив по пропускам
 * пункта): при ошибке сети набранное и расставленное не теряется. Компонент
 * ничего не проверяет — в разборе он рисует то, что прислал сервер (`results`).
 *
 * Номера пропусков сквозные по упражнению (`numbers`), поэтому подпись
 * «Пропуск N» совпадает и в поле ввода, и в разборе, и в подсказке «осталось
 * заполнить».
 */
const props = withDefaults(
  defineProps<{
    /** Части текста пункта; пропусков — на один меньше. */
    segments: string[];
    /** Номера пропусков в упражнении (с единицы) — по одному на пропуск. */
    numbers: number[];
    /** Режим упражнения: ввод с клавиатуры или слово из банка. */
    mode: 'typing' | 'bank';
    /** Разбор попытки по пропускам пункта (после проверки). */
    results?: TextbookBlankResult[] | null;
    /** Банк: индекс выбранного слова — пустые слоты становятся целью для тапа. */
    selectedWord?: number | null;
    /** Банк: индекс пропуска, над которым тащат слово. */
    dragOverIndex?: number | null;
    /** Идёт отправка попытки: поля и слоты недоступны. */
    disabled?: boolean;
  }>(),
  { results: null, selectedWord: null, dragOverIndex: null, disabled: false },
);

const emit = defineEmits<{
  /** Банк: тап по слоту (пустой — поставить выбранное слово, заполненный — вернуть). */
  activate: [blankIndex: number];
  /** Банк: на слот бросили слово — индекс пропуска и индекс слова в банке. */
  dropWord: [blankIndex: number, wordIndex: number];
  /** Банк: слово тащат над пропуском. */
  dragEnter: [blankIndex: number];
  /** Банк: слово увезли с пропуска. */
  dragLeave: [blankIndex: number];
}>();

/** Ответы по пропускам пункта (`v-model:answers`). */
const answers = defineModel<string[]>('answers', { default: () => [] });

/** Пропусков ровно на один меньше, чем частей текста. */
const blankCount = computed(() => Math.max(0, props.segments.length - 1));

function setAnswer(index: number, value: string): void {
  const next = [...(answers.value ?? [])];
  next[index] = value;
  answers.value = next;
}
</script>

<template>
  <p class="break-words text-lg leading-relaxed text-highlighted">
    <template v-for="(segment, segIndex) in segments" :key="`seg-${segIndex}`">
      <span>{{ segment }}</span>
      <TextbookGap
        v-if="segIndex < blankCount"
        :model-value="answers[segIndex] ?? ''"
        :number="numbers[segIndex] ?? segIndex + 1"
        :mode="mode"
        :result="results?.[segIndex] ?? null"
        :target="selectedWord !== null"
        :drag-over="dragOverIndex === segIndex"
        :disabled="disabled"
        @update:model-value="setAnswer(segIndex, $event)"
        @activate="emit('activate', segIndex)"
        @drop-word="emit('dropWord', segIndex, $event)"
        @drag-enter="emit('dragEnter', segIndex)"
        @drag-leave="emit('dragLeave', segIndex)"
      />
    </template>
  </p>
</template>
