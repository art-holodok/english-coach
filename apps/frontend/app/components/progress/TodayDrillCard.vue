<script setup lang="ts">
import type { TodayDrill } from '~/utils/progress';

/**
 * Карточка «Отработать 5 минут» на «Сегодня».
 *
 * Появляется, когда есть тема в фокусе и её ещё не отрабатывали сегодня:
 * одна короткая отработка за день (D29), а не ежедневная очередь напоминаний.
 * После прохождения карточка исчезает до завтра — отметку дня ставит сервер
 * (`settings.drills.last`), поэтому она пропадает и на другом устройстве.
 *
 * Если тем в фокусе нет или отработка уже была — компонент не рисует ничего:
 * пустая плашка «нет данных» на главной была бы шумом.
 */
const api = useApi();

const { data } = await useAsyncData<TodayDrill>(
  'drills-today',
  () => api.request<TodayDrill>('/drills/today'),
  {
    default: () => ({ topic: null, drilledToday: false, date: '', lastDrillDate: null }),
  },
);

const topic = computed(() => data.value?.topic ?? null);
const visible = computed(() => Boolean(topic.value) && !data.value?.drilledToday);
</script>

<template>
  <UCard v-if="visible" class="border-primary">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="text-xs uppercase tracking-wider text-muted">Отработка дня</p>
        <p class="mt-1 text-base font-medium text-highlighted">
          Отработать 5 минут: {{ topic?.labelRu }}
        </p>
        <p class="mt-1 text-sm text-muted">
          Пять коротких фраз из ваших ошибок — с разбором «было / стало».
        </p>
      </div>

      <div class="flex shrink-0 flex-wrap items-center gap-2">
        <UButton
          :to="`/progress/drill/${topic?.code}`"
          size="lg"
          icon="i-lucide-timer"
        >
          Начать
        </UButton>
        <UButton to="/progress" color="neutral" variant="ghost" size="lg" icon="i-lucide-line-chart">
          Прогресс
        </UButton>
      </div>
    </div>
  </UCard>
</template>
