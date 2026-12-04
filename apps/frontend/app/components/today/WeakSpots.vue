<script setup lang="ts">
/**
 * «Сегодня» → «Что подтянуть»: три темы с наибольшей частотой ошибок.
 *
 * Источник — `focus` из `GET /api/progress` (страница запрашивает его один раз и
 * раздаёт и сюда, и в полосу показателей). Что показываем:
 *
 *  - подпись темы (`labelRu`) и частоту — «4,1 / 100 слов», а не проценты:
 *    знаменателя «доля ошибок» в данных нет, процент был бы выдумкой;
 *  - полоску, нормированную к максимуму из показанных трёх тем (`barWidth`):
 *    при 4,1 / 2,3 / 1,0 полоски иначе были бы почти невидимы.
 *
 * Нет тем — три строки с прочерком и та же подпись: блок не исчезает и не
 * схлопывается (макет `/preview`), просто говорит «данных пока нет».
 */
import type { FocusTopic } from '~/utils/progress';
import { barWidth, per100Label, WEAK_SPOTS_COUNT, weakSpots } from '~/utils/today';

const props = defineProps<{
  focus: FocusTopic[];
  /** Первая загрузка прогресса. */
  loading?: boolean;
}>();

/** Строка блока: подпись слева, значение справа, ширина полоски. */
interface WeakSpotRow {
  label: string;
  value: string;
  width: string;
}

const rows = computed<WeakSpotRow[]>(() => {
  const topics = weakSpots(props.focus);
  if (topics.length === 0) {
    return Array.from({ length: WEAK_SPOTS_COUNT }, () => ({
      label: '—',
      value: '—',
      width: '0%',
    }));
  }

  const max = Math.max(...topics.map((topic) => topic.per100Words), 0);
  return topics.map((topic) => ({
    label: topic.labelRu,
    value: per100Label(topic.per100Words),
    width: barWidth(topic.per100Words, max),
  }));
});
</script>

<template>
  <div class="px-4 py-3 sm:px-5">
    <h2 class="text-sm font-medium text-highlighted">Что подтянуть</h2>

    <div v-if="loading" class="mt-2.5 space-y-2.5" aria-hidden="true">
      <USkeleton v-for="i in WEAK_SPOTS_COUNT" :key="i" class="h-6" />
    </div>

    <div v-else class="mt-2.5 space-y-2.5">
      <div v-for="(spot, index) in rows" :key="`${spot.label}-${index}`">
        <div class="flex items-baseline justify-between gap-2">
          <span class="truncate text-xs text-highlighted">{{ spot.label }}</span>
          <span class="shrink-0 text-xs tabular-nums text-muted">{{ spot.value }}</span>
        </div>
        <div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-default">
          <div class="h-full rounded-full bg-primary" :style="{ width: spot.width }" />
        </div>
      </div>
    </div>

    <p class="mt-2.5 text-xs text-muted">Считается по ошибкам в занятиях и сочинениях.</p>
  </div>
</template>
