<script setup lang="ts">
/**
 * Разбор одного задания отработки: «было / стало».
 *
 * Показывается только **после** проверки — правильный вариант не должен быть
 * виден заранее (иначе упражнение превращается в переписывание). Ошибка — это
 * не «двойка»: нейтральная пометка «разбор» и твой ответ рядом с эталоном
 * (D29: интерфейс не кричит о слабых местах).
 */
defineProps<{
  excerpt: string;
  expected: string;
  yourAnswer: string;
  correct: boolean;
}>();
</script>

<template>
  <div class="rounded-xl border border-default bg-default p-3">
    <div class="flex items-start justify-between gap-2">
      <p class="min-w-0 text-sm text-muted">Было: «{{ excerpt }}»</p>
      <UBadge :color="correct ? 'success' : 'neutral'" variant="subtle" size="sm" class="shrink-0">
        <UIcon
          :name="correct ? 'i-lucide-circle-check' : 'i-lucide-circle-dot'"
          class="size-3.5"
          aria-hidden="true"
        />
        {{ correct ? 'верно' : 'разбор' }}
      </UBadge>
    </div>

    <p class="mt-1 text-sm text-highlighted">Стало: {{ expected }}</p>
    <p v-if="!correct" class="mt-1 text-xs text-muted">Ваш ответ: {{ yourAnswer || '—' }}</p>
  </div>
</template>
