<script setup lang="ts">
import { formatDateTime } from '~/utils/datetime';
import { essayWordsLabel, type EssaySummary } from '~/utils/essays';

/**
 * Строка списка сочинений: тема, дата, статус, число ошибок.
 *
 * Вся строка — ссылка (`NuxtLink`), а не текст с отдельной кнопкой «Открыть»:
 * на телефоне палец попадает в строку целиком (зона заметно больше 36×36), а
 * клавиатура получает одну остановку Tab с видимым кольцом. Тот же приём, что у
 * строки словаря (`DictionaryLexemeRow`).
 *
 * Ошибки показываем числом только когда они есть: «0 ошибок» — это оценка,
 * которой владелец не просил, а разобранное без ошибок сочинение и так видно по
 * статусу.
 */
defineProps<{ essay: EssaySummary }>();
</script>

<template>
  <li class="surface-row">
    <NuxtLink
      :to="`/essays/${essay.id}`"
      class="surface-hover flex items-start gap-3 rounded-[var(--radius-row)] px-3 py-3 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none sm:px-4"
    >
      <span class="min-w-0 flex-1 space-y-1">
        <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="text-base font-medium break-words text-highlighted">
            {{ essay.topic || 'Сочинение без темы' }}
          </span>
          <EssaysStatusBadge :status="essay.status" />
        </span>

        <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <span class="inline-flex items-center gap-1">
            <UIcon name="i-lucide-calendar" class="size-3.5 shrink-0" aria-hidden="true" />
            {{ formatDateTime(essay.createdAt) }}
          </span>
          <span class="inline-flex items-center gap-1">
            <UIcon name="i-lucide-text" class="size-3.5 shrink-0" aria-hidden="true" />
            {{ essayWordsLabel(essay.wordCount) }}
          </span>
          <span v-if="essay.errorCount > 0" class="inline-flex items-center gap-1">
            <UIcon name="i-lucide-list-checks" class="size-3.5 shrink-0" aria-hidden="true" />
            Ошибок: {{ essay.errorCount }}
          </span>
        </span>
      </span>

      <UIcon
        name="i-lucide-chevron-right"
        class="size-4 shrink-0 self-center text-muted"
        aria-hidden="true"
      />
    </NuxtLink>
  </li>
</template>
