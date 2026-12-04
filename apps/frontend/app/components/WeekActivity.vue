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
 * SSR: данные приходят сверху, пропом `stats` — запрос `GET /api/app-opens/stats` делает
 * экран «Сегодня» (`components/today/Dashboard.vue`) один раз на страницу: тем же ответом
 * он заполняет и «дней подряд» (`streak`) в полосе показателей, и «занятия за неделю». Сам
 * виджет `useAsyncData` не объявляет: два объявления с одним ключом и разными опциями —
 * это предупреждение Nuxt `[NUXT_E3004] Incompatible options detected` (опции не
 * разделяются). Проп обязательный, поэтому «забыть передать» и незаметно сходить в API
 * повторно нельзя.
 *
 * Ошибка API не роняет страницу: родитель передаёт `null`, вместо чисел показывается
 * прочерк. Метрика вспомогательная, из-за неё экран ломаться не должен.
 */
import type { AppOpensStats } from '~/utils/app-opens';

const props = defineProps<{
  /**
   * Ответ `GET /api/app-opens/stats` из родителя (`null` — ошибка или ещё нет данных).
   * Обязательный: виджет — только представление, своего запроса у него нет.
   */
  stats: AppOpensStats | null;
  /** Первая загрузка: родитель знает статус запроса, виджет рисует скелетон. */
  loading?: boolean;
  /**
   * `embedded` — виджет живёт внутри общей панели «Сегодня» (правая колонка,
   * разделы через `border-t`): у него тогда нет своих рамки, фона и отступов,
   * иначе внутри панели появлялась бы «карточка в карточке» (макет `/preview`).
   * По умолчанию виджет — самостоятельная панель.
   */
  embedded?: boolean;
}>();

const loading = computed(() => props.loading === true);
const days = computed(() => props.stats?.days ?? []);

/** `null` — данных нет (загрузка или ошибка): в интерфейсе это прочерк. */
const weekValue = computed(() => (props.stats ? props.stats.week : null));

/** Общая подпись для скринридера: столбики — картинка, числа озвучиваем словами. */
const summary = computed(() =>
  props.stats
    ? `Открытий за неделю: ${props.stats.week}, сегодня: ${props.stats.today}`
    : 'Данные об открытиях недоступны',
);

const maxCount = computed(() => Math.max(1, ...days.value.map((day) => day.count)));

/** Высота столбика в процентах; минимум 6% — «ноль» остаётся видимой точкой. */
function barHeight(count: number): string {
  return `${Math.max(6, Math.round((count / maxCount.value) * 100))}%`;
}
</script>

<template>
  <section
    :class="embedded ? '' : 'rounded-xl border border-default bg-elevated p-4'"
    aria-labelledby="week-activity-title"
  >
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
