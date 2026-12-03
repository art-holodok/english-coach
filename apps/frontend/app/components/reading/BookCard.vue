<script setup lang="ts">
import { formatDate } from '~/utils/datetime';
import type { BookListItem } from '~/utils/reading';

/**
 * Карточка книги в библиотеке.
 *
 * Показывает главное для решения «продолжать или начинать»: название, автора,
 * формат, сколько глав и сколько уже прочитано. Кнопка одна — «Читать» /
 * «Продолжить»: у неё приоритет на экране, удаление — второстепенное действие.
 *
 * `primary` — у одной (последней читаемой) карточки в списке; остальные кнопки
 * нейтральные: один экран — один акцент (`DESIGN.md` §2).
 */
const props = defineProps<{ book: BookListItem; primary?: boolean }>();
const emit = defineEmits<{ delete: [book: BookListItem] }>();

const started = computed(() => props.book.percent > 0.4);
const percentLabel = computed(() => `${Math.round(props.book.percent)}%`);
const progressValue = computed(() => Math.min(100, Math.max(0, props.book.percent)));
const formatLabel = computed(() => (props.book.format === 'epub' ? 'EPUB' : 'FB2'));
const readLabel = computed(() => (started.value ? 'Продолжить' : 'Читать'));
</script>

<template>
  <UCard :ui="{ body: 'p-4 sm:p-5' }">
    <div class="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start">
      <span
        class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-elevated text-muted"
        aria-hidden="true"
      >
        <UIcon name="i-lucide-book-open" class="size-6" />
      </span>

      <div class="min-w-0 flex-1">
        <h3 class="text-base font-medium text-highlighted">
          {{ book.title }}
        </h3>
        <p class="mt-0.5 truncate text-sm text-muted">
          {{ book.author || 'Автор не указан' }}
        </p>

        <div class="mt-2 flex flex-wrap items-center gap-2">
          <UBadge color="neutral" variant="subtle" size="sm">{{ formatLabel }}</UBadge>
          <span class="text-xs text-muted">
            {{ book.chapters }} {{ book.chapters === 1 ? 'глава' : 'глав' }}
          </span>
          <span class="text-xs text-muted">·</span>
          <span class="text-xs text-muted">{{ formatDate(book.updatedAt) }}</span>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1 sm:flex-col sm:items-end">
        <UButton
          :to="`/reading/${book.id}`"
          :icon="started ? 'i-lucide-book-marked' : 'i-lucide-play'"
          :color="props.primary ? 'primary' : 'neutral'"
          :variant="props.primary ? 'solid' : 'outline'"
          size="lg"
        >
          {{ readLabel }}
        </UButton>
        <UButton
          icon="i-lucide-trash-2"
          color="error"
          variant="ghost"
          size="lg"
          :aria-label="`Удалить книгу «${book.title}»`"
          @click="emit('delete', book)"
        />
      </div>
    </div>

    <div class="mt-4">
      <div class="mb-1 flex items-center justify-between text-xs text-muted">
        <span>{{ started ? 'Прочитано' : 'Ещё не начата' }}</span>
        <span class="font-medium text-highlighted">{{ percentLabel }}</span>
      </div>
      <UProgress :model-value="progressValue" size="sm" :aria-label="`Прочитано ${percentLabel}`" />
    </div>
  </UCard>
</template>
