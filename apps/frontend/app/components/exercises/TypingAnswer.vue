<script setup lang="ts">
import { EXERCISE_ANSWER_MAX } from '~/utils/exercises';

/**
 * Поле ответа примитива `typing` (и `mask`, когда вариантов в задании нет).
 *
 * `UInput` `size="lg"` в `UFormField` с описанием — поле одно на карточку, а
 * `Enter` отправляет форму страницы (проверка серверная: правильного ответа на
 * клиенте нет). Своих обработчиков клавиш здесь нет: `defineShortcuts` сам
 * выключает шорткаты, пока фокус в поле, поэтому `Enter` не задваивает отправку.
 *
 * `maxlength` — тот же предел, что `EXERCISE_ANSWER_MAX` в API: длинный ответ
 * сервер отклонил бы 400-м, а поле обрезает лишнее заранее.
 */
const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** Подпись поля. */
    label?: string;
    /** Описание под подписью — что считается ошибкой, а что нет. */
    description?: string;
    placeholder?: string;
    disabled?: boolean;
  }>(),
  {
    label: 'Ваш ответ',
    description: 'Регистр, лишние пробелы и точка в конце не важны — ответ проверяет сервер.',
    placeholder: 'Напишите ответ',
    disabled: false,
  },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

const value = computed({
  get: () => props.modelValue,
  set: (next: string) => emit('update:modelValue', next),
});
</script>

<template>
  <UFormField :label="label" :description="description" name="exercise-answer">
    <UInput
      v-model="value"
      class="w-full"
      size="lg"
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      :placeholder="placeholder"
      :maxlength="EXERCISE_ANSWER_MAX"
      :disabled="disabled"
    />
  </UFormField>
</template>
