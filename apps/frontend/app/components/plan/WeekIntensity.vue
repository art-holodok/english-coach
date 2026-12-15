<script setup lang="ts">
import { formatWeekdayShort } from '~/utils/datetime';
import { intensityLabel, minutesLabel, minutesOf, type PlannerDay } from '~/utils/planner';

/**
 * WeekIntensity — недельный график «Плана»: **два показателя на день**.
 *
 * У каждого дня две колонки: интенсивность (баллы, акцент) и время (минуты,
 * нейтральный `bg-accented`). Два показателя — потому что они не заменяют друг
 * друга: 20 минут в сочинении и 20 минут в карточках по усилию разные (баллы),
 * а «сколько я реально просидел» видно только в минутах.
 *
 * Почему отдельные полосы, а не одна: складывать баллы с минутами в одну
 * высоту — значит выдумать курс обмена. Поэтому у каждой метрики своя шкала
 * (своя максимальная колонка недели), а точные числа всегда подписаны словами:
 * в сводке сверху и в `aria-label` графика (`role="img"`, как у `WeekActivity`).
 * Высота столбика — доля от максимума недели, минимум 6 %, поэтому «ноль»
 * остаётся видимой точкой, а не пустым местом (и столбики не «прыгают» между
 * днями).
 *
 * Сегодня — последний день ряда (`days` идут по возрастанию, см. API): у него
 * полная роль `bg-primary` и подпись дня выделена, остальные — `bg-primary/40`.
 *
 * Компонент — только представление: данные приходят пропом `days` из
 * `useAsyncData` страницы `/plan` (два объявления с одним ключом дали бы
 * предупреждение Nuxt `[NUXT_E3004]`). Поэтому же он годен для витрины
 * `/design`: там он получает демо-дни и никуда не ходит.
 *
 * Мобильная ширина 390: 7 колонок `flex-1` с `min-w-0`, подписи — короткий день
 * недели (`text-xs`), легенда и сводка переносятся (`flex-wrap`), горизонтального
 * скролла нет.
 */
const props = defineProps<{
  /** Дни недели по возрастанию даты (ровно 7 у `/plan`, меньше — на витрине). */
  days: PlannerDay[];
  /** Первая загрузка: скелетон той же формы, что и график (экран не «прыгает»). */
  loading?: boolean;
}>();

const loading = computed(() => props.loading === true);
const list = computed<PlannerDay[]>(() => props.days ?? []);

/** Сегодня — последний день ряда (API отдаёт дни по возрастанию даты). */
function isToday(index: number): boolean {
  return index === list.value.length - 1;
}

const totals = computed(() => {
  const intensity = list.value.reduce((sum, day) => sum + (Number(day.intensity) || 0), 0);
  const seconds = list.value.reduce((sum, day) => sum + (Number(day.seconds) || 0), 0);
  return { intensity, seconds };
});

/** Максимумы недели — свои у каждой метрики (общего курса «балл ↔ минута» нет). */
const maxIntensity = computed(() =>
  Math.max(0, ...list.value.map((day) => Number(day.intensity) || 0)),
);
const maxMinutes = computed(() =>
  Math.max(0, ...list.value.map((day) => minutesOf(Number(day.seconds) || 0))),
);

/**
 * Высота столбика в процентах от максимума своей метрики.
 * `6 %` — пол: «ноль» остаётся видимой точкой (как в `WeekActivity`).
 */
function barHeight(value: number, max: number): string {
  if (max <= 0 || value <= 0) return '6%';
  return `${Math.max(6, Math.round((value / max) * 100))}%`;
}

function intensityHeight(day: PlannerDay): string {
  return barHeight(Number(day.intensity) || 0, maxIntensity.value);
}

function minutesHeight(day: PlannerDay): string {
  return barHeight(minutesOf(Number(day.seconds) || 0), maxMinutes.value);
}

/** Подпись дня для скринридера: «Пн 09» (без года — неделя и так текущая). */
function dayLabel(date: string): string {
  const weekday = formatWeekdayShort(date);
  const dayOfMonth = /^\d{4}-\d{2}-\d{2}$/.test(date) ? String(Number(date.slice(8, 10))) : '';
  return dayOfMonth ? `${weekday} ${dayOfMonth}` : weekday;
}

/**
 * Общая подпись графика: столбики — картинка, числа озвучиваем словами
 * (`role="img"` + `aria-label`, как у `WeekActivity`).
 */
const summary = computed(() => {
  if (!list.value.length) return 'Данных за неделю нет';
  const parts = list.value.map(
    (day, index) =>
      `${dayLabel(day.date)}${isToday(index) ? ' (сегодня)' : ''}: ${intensityLabel(day.intensity)}, ${minutesLabel(day.seconds)}`,
  );
  return `Интенсивность и время по дням. ${parts.join('; ')}`;
});

/**
 * Сводка сверху — видимые числа (те же, что в `aria-label`).
 *
 * Пока грузится или дней нет — прочерк, а не «0 баллов · 0 мин»: ноль и «нет
 * данных» — разные вещи, и подпись «0» над скелетоном читалась бы как факт.
 */
const totalsLine = computed(() => {
  if (loading.value || !list.value.length) return '—';
  return `${intensityLabel(totals.value.intensity)} · ${minutesLabel(totals.value.seconds)}`;
});
</script>

<template>
  <div class="min-w-0">
    <!-- Сводка за неделю: два показателя словами, чтобы числа читались без
         скринридера. `tabular-nums` — цифры не «пляшут» при обновлении. -->
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p class="text-sm text-muted">За неделю</p>
      <p class="text-sm font-medium tabular-nums text-highlighted">{{ totalsLine }}</p>
    </div>

    <!-- Скелетон той же формы, что и график: экран не «прыгает» при загрузке -->
    <div v-if="loading" class="mt-3 flex h-32 items-end gap-2" aria-hidden="true">
      <div v-for="i in 7" :key="`week-skeleton-${i}`" class="flex h-full min-w-0 flex-1 flex-col items-center gap-1.5">
        <USkeleton class="w-full flex-1 rounded-md" />
        <USkeleton class="h-4 w-6 rounded-md" />
      </div>
    </div>

    <!-- Нет дней (ошибка или пустой ответ): прочерк вместо чисел, страница работает -->
    <div
      v-else-if="!list.length"
      class="mt-3 flex h-32 items-center justify-center rounded-md border border-dashed border-default"
      role="img"
      aria-label="Данных за неделю нет"
    >
      <span class="text-2xl text-muted">—</span>
    </div>

    <div v-else class="mt-3 flex h-32 items-end gap-2" role="img" :aria-label="summary">
      <div
        v-for="(day, index) in list"
        :key="day.date"
        class="flex h-full min-w-0 flex-1 flex-col items-center gap-1.5"
        aria-hidden="true"
      >
        <div class="flex w-full min-h-0 flex-1 items-end justify-center gap-1">
          <!-- Интенсивность (баллы): сегодня — полная роль акцента -->
          <div
            class="w-2 rounded-xs"
            :class="isToday(index) ? 'bg-primary' : 'bg-primary/40'"
            :style="{ height: intensityHeight(day) }"
          />
          <!-- Время (минуты): нейтральная метрика, своя шкала -->
          <div class="w-2 rounded-xs bg-accented" :style="{ height: minutesHeight(day) }" />
        </div>
        <span
          class="max-w-full truncate text-xs"
          :class="isToday(index) ? 'font-medium text-highlighted' : 'text-muted'"
        >
          {{ formatWeekdayShort(day.date) }}
        </span>
      </div>
    </div>

    <!-- Легенда: что за полосы. Текст `text-sm` — нижняя граница читаемого текста
         (`DESIGN.md` §3); образцы цветов — только токены/роли. -->
    <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
      <span class="flex items-center gap-1.5">
        <span class="size-2.5 shrink-0 rounded-xs bg-primary" aria-hidden="true" />
        Интенсивность, баллы
      </span>
      <span class="flex items-center gap-1.5">
        <span class="size-2.5 shrink-0 rounded-xs bg-accented" aria-hidden="true" />
        Время, минуты
      </span>
    </div>
  </div>
</template>
