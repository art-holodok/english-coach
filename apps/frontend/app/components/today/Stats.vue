<script setup lang="ts">
/**
 * «Сегодня» → полоса показателей: 2 колонки на телефоне, 4 на `sm+`.
 *
 * Одна панель с разделителями, значения по центру (макет `/preview`). Состав
 * задаёт страница: «дней подряд», «слова к повторению», «слов в словаре»,
 * «занятия за неделю».
 *
 * Загрузка — скелетоны той же формы, что и числа (`DESIGN.md` §5): панель не
 * «прыгает» и не показывает спиннер в пустоте. Нет данных (`null`) — прочерк:
 * блок остаётся на месте, даже если метрика не пришла.
 */
interface StatItem {
  /** Подпись под числом («дней подряд»). */
  label: string;
  /** Значение; `null` — данных нет (ошибка запроса). */
  value: number | null;
}

defineProps<{
  items: StatItem[];
  /** Первая загрузка: числа ещё не пришли. */
  loading?: boolean;
}>();
</script>

<template>
  <section
    class="grid grid-cols-2 divide-y divide-default rounded-xl border border-default bg-elevated sm:grid-cols-4 sm:divide-x sm:divide-y-0"
    aria-label="Показатели дня"
  >
    <div
      v-for="item in items"
      :key="item.label"
      class="flex flex-col items-center justify-center gap-0.5 px-3 py-3 text-center"
    >
      <USkeleton v-if="loading" class="h-6 w-10" />
      <span v-else class="text-xl font-semibold tabular-nums text-highlighted">
        {{ item.value === null ? '—' : item.value }}
      </span>
      <span class="text-xs text-muted">{{ item.label }}</span>
    </div>
  </section>
</template>
