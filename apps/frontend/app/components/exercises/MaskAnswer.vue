<script setup lang="ts">
import type { ExerciseItemPrompt } from '~/utils/exercises';

/**
 * Примитив `mask` — предложение с пропуском (`before` + пустой слот + `after`).
 *
 * Что стоит в пропуске, решают данные задания, а не экран: если в `prompt` есть
 * `options` (рецепт `cloze_context`), ответ выбирается из вариантов; если
 * вариантов нет — вписывается в поле. Пустой слот остаётся видимым (пунктирная
 * линия + многоточие), а выбранное или набранное слово встаёт в него — так
 * предложение читается целиком ещё до проверки.
 *
 * Сам ответ и его готовность живут в `index.vue`: при ошибке сети набранное не
 * должно пропасть.
 */
const props = withDefaults(
  defineProps<{
    prompt: ExerciseItemPrompt;
    modelValue: string;
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const options = computed(() => props.prompt.options ?? []);
const before = computed(() => props.prompt.before ?? '');
const after = computed(() => props.prompt.after ?? '');
const filled = computed(() => props.modelValue.trim());

const value = computed({
  get: () => props.modelValue,
  set: (next: string) => emit('update:modelValue', next),
});
</script>

<template>
  <div class="space-y-4">
    <!-- Предложение из книги: `before` + пропуск + `after`. Длинные предложения
         переносятся (`break-words`), горизонтального скролла нет. -->
    <p class="break-words text-lg leading-relaxed text-highlighted">
      <span v-if="before">{{ before }}</span>
      <span
        class="mx-1 inline-block min-w-16 rounded-md border-b-2 px-1 text-center align-baseline"
        :class="filled ? 'border-primary font-medium text-primary' : 'border-default text-muted'"
        :title="filled ? `Пропуск: ${filled}` : 'Пропуск в предложении'"
      >
        {{ filled || '…' }}
      </span>
      <span v-if="after">{{ after }}</span>
    </p>

    <ExercisesChoiceAnswer
      v-if="options.length"
      v-model="value"
      :options="options"
      :disabled="disabled"
    />
    <ExercisesTypingAnswer
      v-else
      v-model="value"
      label="Пропущенное слово"
      description="Впишите слово, которое стоит в предложении, — регистр и точка в конце не важны."
      placeholder="Впишите пропущенное слово"
      :disabled="disabled"
    />
  </div>
</template>
