<script setup lang="ts">
import {
  textbookAttemptsLabel,
  textbookCountsLabel,
  textbookKindLabel,
  type TextbookSummary,
} from '~/utils/textbook';

/**
 * Карточка упражнения в библиотеке `/exercises` (D32, шаг 10.2b).
 *
 * Показывает то, по чему владелец выбирает упражнение: название, источник
 * («Murphy Unit 5»), вид бейджем (`Вписать` / `Из списка слов`), размер
 * («5 пунктов · 8 пропусков») и попытки («2 попытки · лучший 80%» или «Ещё не
 * проходили»). Всё это считает сервер (`GET /api/textbook-exercises`) — клиент
 * ничего не досчитывает.
 *
 * Вся строка — ссылка на `/exercises/:id` (`NuxtLink`), как у сочинений и
 * словаря: на телефоне палец попадает в строку целиком, клавиатура получает
 * одну остановку Tab. Удаление — отдельная иконка-кнопка справа: вложенная в
 * ссылку кнопка была бы и невалидной разметкой, и случайным удалением при
 * промахе. Подтверждение спрашивает страница (модальный диалог, а не
 * браузерный `confirm()`).
 */
defineProps<{ exercise: TextbookSummary }>();

const emit = defineEmits<{ delete: [exercise: TextbookSummary] }>();
</script>

<template>
  <li class="surface-row flex items-center gap-1 pr-1">
    <NuxtLink
      :to="`/exercises/${exercise.id}`"
      class="surface-hover flex min-w-0 flex-1 items-start gap-3 rounded-[var(--radius-row)] px-3 py-3 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none sm:px-4"
    >
      <span class="min-w-0 flex-1 space-y-1">
        <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span class="text-base font-medium break-words text-highlighted">
            {{ exercise.title || 'Упражнение без названия' }}
          </span>
          <UBadge color="neutral" variant="outline">{{ textbookKindLabel(exercise.kind) }}</UBadge>
        </span>

        <span class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <span v-if="exercise.source" class="break-words">{{ exercise.source }}</span>
          <span>{{ textbookCountsLabel(exercise.itemsCount, exercise.blanksCount) }}</span>
          <span>{{ textbookAttemptsLabel(exercise.attemptsCount, exercise.bestPercent) }}</span>
        </span>
      </span>

      <UIcon
        name="i-lucide-chevron-right"
        class="size-4 shrink-0 self-center text-muted"
        aria-hidden="true"
      />
    </NuxtLink>

    <UButton
      color="error"
      variant="ghost"
      size="lg"
      icon="i-lucide-trash-2"
      :aria-label="`Удалить упражнение «${exercise.title || 'без названия'}»`"
      @click="emit('delete', exercise)"
    />
  </li>
</template>
