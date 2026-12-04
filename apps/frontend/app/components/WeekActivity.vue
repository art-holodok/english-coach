<script setup lang="ts">
/**
 * WeekActivity — виджет «Активность за неделю»: сколько раз открывали приложение.
 *
 * Данные — публичный `GET /api/app-opens/stats` (см. `docs/areas/backend-api-structure.md`):
 * `week` — за 7 календарных дней, `today` — за сегодня, `days` — разбивка по дням.
 *
 * Шапка — одна строка: название слева, число за неделю справа. Отдельной строки
 * «Сегодня: N» нет (она стоила ~24px высоты ради одного числа), но сведения о
 * сегодняшнем дне не потеряны: `today` остаётся в `aria-label` сводки
 * (`role="img"` на графике), а сам сегодняшний столбик выделен цветом-ролью
 * `bg-primary`.
 *
 * SSR: ключ `app-opens-stats` стабильный, поэтому сервер и клиент работают с одним
 * и тем же результатом из payload — второго запроса при гидрации нет и данные
 * приходят уже в HTML (без мигания «пусто → числа»).
 *
 * Ошибка API не роняет страницу: вместо чисел показывается прочерк. Метрика
 * вспомогательная, из-за неё экран ломаться не должен.
 */
interface AppOpensDay {
  /** Календарный день `YYYY-MM-DD` в зоне сервера. */
  date: string;
  count: number;
}

interface AppOpensStats {
  total: number;
  week: number;
  today: number;
  days: AppOpensDay[];
}

const { data, status } = await useAsyncData<AppOpensStats | null>(
  'app-opens-stats',
  () => useApi().request<AppOpensStats>('/app-opens/stats'),
  { default: () => null },
);

const loading = computed(() => status.value === 'pending');
const days = computed(() => data.value?.days ?? []);

/** `null` — данных нет (загрузка или ошибка): в интерфейсе это прочерк. */
const weekValue = computed(() => (data.value ? data.value.week : null));

/** Общая подпись для скринридера: столбики — картинка, числа озвучиваем словами. */
const summary = computed(() =>
  data.value
    ? `Открытий за неделю: ${data.value.week}, сегодня: ${data.value.today}`
    : 'Данные об открытиях недоступны',
);

const maxCount = computed(() => Math.max(1, ...days.value.map((day) => day.count)));

/** Высота столбика в процентах; минимум 6% — «ноль» остаётся видимой точкой. */
function barHeight(count: number): string {
  return `${Math.max(6, Math.round((count / maxCount.value) * 100))}%`;
}
</script>

<template>
  <section class="rounded-xl border border-default bg-elevated p-4" aria-labelledby="week-activity-title">
    <!-- Шапка в одну строку: значение справа от названия, не отдельной строкой -->
    <div class="flex items-baseline justify-between gap-2">
      <h2 id="week-activity-title" class="text-sm font-medium text-highlighted">Активность за неделю</h2>
      <span class="text-xs tabular-nums text-muted">
        {{ weekValue === null ? '—' : `${weekValue} откр.` }}
      </span>
    </div>

    <!-- Скелетон той же формы, что и столбики: экран не «прыгает» при загрузке -->
    <div v-if="loading" class="mt-2 flex h-24 items-end gap-2" aria-hidden="true">
      <USkeleton v-for="i in 7" :key="i" class="h-full flex-1 rounded-md" />
    </div>

    <!-- Ошибка API или пустой ответ: прочерк вместо чисел, страница работает -->
    <div
      v-else-if="!days.length"
      class="mt-2 flex h-24 items-center justify-center rounded-md border border-dashed border-default"
      role="img"
      :aria-label="summary"
    >
      <span class="text-2xl text-muted">—</span>
    </div>

    <div v-else class="mt-2 flex h-24 items-end gap-2" role="img" :aria-label="summary">
      <div
        v-for="(day, index) in days"
        :key="day.date"
        class="flex h-full flex-1 flex-col items-center gap-1.5"
        aria-hidden="true"
      >
        <div class="flex w-full flex-1 items-end">
          <!-- Сегодня — последний день ряда (`days` идут по возрастанию, см. API):
               полная роль `bg-primary` отличает его от прошедших дней. -->
          <div
            class="mx-auto w-4 rounded-xs"
            :class="index === days.length - 1 ? 'bg-primary' : 'bg-primary/40'"
            :style="{ height: barHeight(day.count) }"
          />
        </div>
        <span class="text-xs text-muted">{{ formatWeekdayShort(day.date) }}</span>
      </div>
    </div>
  </section>
</template>
