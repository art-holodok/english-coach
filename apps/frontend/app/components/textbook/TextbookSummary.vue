<script setup lang="ts">
import { textbookResultTitle } from '~/utils/textbook';

/**
 * Итог попытки учебникового упражнения (D32, шаг 10.2b): «Верно N из M · P%».
 *
 * Числа приходят из ответа `POST /api/textbook-exercises/:id/attempt` — клиент
 * не считает ни верность, ни проценты (проверка только на сервере, эталоны
 * приходят в том же ответе). Поэтому итог — ровно то, что записал сервер.
 *
 * Тон нейтральный: низкий процент — не «двойка», а «есть что повторить»;
 * красный цвет остаётся за неверными пропусками в разборе.
 */
defineProps<{
  /** Сколько пропусков сервер засчитал верными. */
  correct: number;
  /** Сколько всего пропусков в упражнении. */
  total: number;
  /** Процент верных 0..100 — как его посчитал сервер. */
  percent: number;
}>();
</script>

<template>
  <UCard>
    <div class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">Итог</p>
      <h2 class="text-base font-medium text-highlighted">
        {{ textbookResultTitle(correct, total, percent) }}
      </h2>
      <UProgress
        :model-value="percent"
        :max="100"
        size="sm"
        :aria-label="`Верных пропусков: ${percent} процентов`"
      />
      <p class="text-sm text-muted">
        Пропуски проверены на сервере; эталоны — рядом с неверными ответами.
      </p>
    </div>
  </UCard>
</template>
