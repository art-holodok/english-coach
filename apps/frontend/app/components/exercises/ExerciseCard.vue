<script setup lang="ts">
import {
  EXERCISE_RENDERER_LABELS,
  type ExerciseItemPrompt,
  type ExerciseRenderer,
} from '~/utils/exercises';

/**
 * Карточка задания упражнения: метка примитива, подсказка-перевод и вопрос.
 *
 * Тело задания (сам рендерер и кнопка действия) приходит слотом: примитивов
 * четыре (`mask`/`choice`/`typing`/`order`), и они разные по форме, а обвязка —
 * метка, подсказка и вопрос — у всех одна. Поэтому `ExerciseCard` не знает, что
 * внутри, и годится и для прохождения, и для разбора (где в слот кладут вердикт
 * с эталоном).
 *
 * Правильного ответа в `prompt` нет — карточка показывает только то, что
 * пришло с сервера до проверки.
 */
defineProps<{
  /** Примитив задания — по нему берётся подпись-надзаголовок. */
  renderer: ExerciseRenderer;
  /** Данные задания от сервера (без эталона). */
  prompt: ExerciseItemPrompt;
}>();
</script>

<template>
  <UCard>
    <div class="space-y-4">
      <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <p class="text-xs uppercase tracking-wider text-muted">
          {{ EXERCISE_RENDERER_LABELS[renderer] }}
        </p>
        <!-- Подсказка — перевод лексемы: само слово в подсказку не попадает. -->
        <p v-if="prompt.hint" class="min-w-0 break-words text-sm text-muted">
          Подсказка: <span class="text-highlighted">{{ prompt.hint }}</span>
        </p>
      </div>

      <!-- Вопрос задания (`choice`, `typing`); у `mask` предложение с пропуском
           рисует рендерер, у `order` — сами слова. -->
      <p v-if="prompt.question" class="break-words text-lg leading-snug text-highlighted">
        {{ prompt.question }}
      </p>

      <slot />
    </div>
  </UCard>
</template>
