<script setup lang="ts">
/**
 * Задание отработки: одна фраза с ошибкой и поле ответа.
 *
 * Вынесено отдельным компонентом, потому что это новый элемент дизайн-системы
 * (D29): он есть на витрине `/design` и на экране `/progress/drill/:topic`.
 * `Enter` проверяет задание — форма отправляется сама, поэтому своих обработчиков
 * клавиш здесь нет (`DESIGN.md` §3: клавиатура дублирует видимое действие).
 *
 * Компонент ничего не знает про API: он показывает задание и отдаёт набранное
 * наверх. Проверка ответов — на сервере, одним запросом в конце попытки.
 */
const props = withDefaults(
  defineProps<{
    /** Фраза с ошибкой (как было). */
    excerpt: string;
    /** Номер задания (0-based) и всего заданий. */
    index: number;
    total: number;
    /** Последнее задание: кнопка называется «Проверить». */
    isLast?: boolean;
    /** Идёт отправка попытки. */
    submitting?: boolean;
    /** Номер не показываем на витрине (демо-режим). */
    hideProgress?: boolean;
  }>(),
  { isLast: false, submitting: false, hideProgress: false },
);

const draft = defineModel<string>({ default: '' });
const emit = defineEmits<{ next: []; skip: [] }>();

const progressPercent = computed(() => {
  if (!props.total) return 0;
  return Math.round((props.index / props.total) * 100);
});
</script>

<template>
  <div class="space-y-4">
    <div v-if="!hideProgress" class="space-y-1">
      <div class="flex items-center justify-between gap-2 text-xs text-muted">
        <span>Задание {{ index + 1 }} из {{ total }}</span>
      </div>
      <UProgress
        :model-value="progressPercent"
        :max="100"
        size="sm"
        :aria-label="`Пройдено заданий: ${index} из ${total}`"
      />
    </div>

    <UCard>
      <p class="text-xs uppercase tracking-wider text-muted">Исправьте предложение</p>
      <p class="mt-2 text-lg leading-snug text-highlighted">«{{ excerpt }}»</p>

      <form class="mt-4 space-y-3" @submit.prevent="emit('next')">
        <UFormField label="Ваш вариант" name="drill-answer">
          <UInput
            v-model="draft"
            class="w-full"
            size="lg"
            autocomplete="off"
            autocapitalize="off"
            placeholder="Напишите фразу правильно"
          />
        </UFormField>

        <div class="flex flex-wrap items-center gap-2">
          <UButton type="submit" size="lg" :loading="submitting" :disabled="!draft.trim()">
            {{ isLast ? 'Проверить' : 'Далее' }}
          </UButton>
          <UButton color="neutral" variant="ghost" size="lg" :disabled="submitting" @click="emit('skip')">
            Пропустить
          </UButton>
          <span class="text-xs text-muted">Enter — {{ isLast ? 'проверить' : 'далее' }}</span>
        </div>
      </form>

      <p class="mt-3 text-xs text-muted">
        Регистр и точка в конце не важны — проверяется сама фраза.
      </p>
    </UCard>
  </div>
</template>
