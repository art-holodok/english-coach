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
 * экран «Дашборд» (`components/today/Dashboard.vue`) один раз на страницу: тем же ответом
 * он заполняет и «дней подряд» (`streak`) в полосе показателей, и «занятия за неделю». Сам
 * виджет `useAsyncData` не объявляет: два объявления с одним ключом и разными опциями —
 * это предупреждение Nuxt `[NUXT_E3004] Incompatible options detected` (опции не
 * разделяются). Проп обязательный, поэтому «забыть передать» и незаметно сходить в API
 * повторно нельзя.
 *
 * Ошибка API не роняет страницу: родитель передаёт `null`, вместо чисел показывается
 * прочерк. Метрика вспомогательная, из-за неё экран ломаться не должен.
 *
 * Высота. Внутри панели «Дашборд» (`embedded`) виджет — гибкий раздел: корень
 * `flex min-h-0 flex-1 flex-col`, шапка `shrink-0`, график `flex-1 min-h-24`.
 * Поэтому график занимает всё свободное место правой колонки и растёт вместе с
 * окном (как в макете `/preview`), а 96px — только пол, ниже которого он не
 * опускается. Столбики — проценты от высоты этого блока (`barHeight`), так что
 * при росте графика они растут пропорционально; скелетон и прочерк «—»
 * пользуются теми же классами — экран не «прыгает» при загрузке.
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
   * `embedded` — виджет живёт внутри общей панели «Дашборд» (правая колонка,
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

/**
 * Корень: `embedded` — гибкий раздел панели (`flex-1` внутри правой колонки
 * `today/Dashboard.vue`), самостоятельный вид — прежняя панель-карточка.
 */
const sectionClass = computed(() =>
  props.embedded ? 'flex min-h-0 flex-1 flex-col' : 'surface-panel flex min-h-0 flex-col p-4',
);

/**
 * График и столбики.
 *
 *  - `embedded`: `flex-1` + `min-h-24` — график забирает остаток высоты правой
 *    колонки панели и растёт вместе с ней, но не ниже 96px (как `/preview`).
 *    Фиксированная `h-24` тут и была причиной «сплющенного» вида: блок не
 *    участвовал в цепочке высот панели.
 *  - самостоятельный вид (без `embedded`): прежние 96px. Высота столбиков
 *    считается в процентах, поэтому родителю нужна определённая высота: у
 *    панели в обычном потоке высота свободная (по содержимому), и `min-h-24`
 *    без `h-24` дала бы процентным столбикам высоту `auto` — они бы исчезли.
 *
 * Высота общая у столбиков, скелетона и прочерка: экран не «прыгает».
 */
const chartClass = computed(() =>
  props.embedded
    ? 'mt-2 flex min-h-24 flex-1 items-end gap-2'
    : 'mt-2 flex h-24 items-end gap-2',
);

/** Прочерк «нет данных» — та же высота, что у графика (свой `items-center`). */
const emptyClass = computed(() =>
  props.embedded
    ? 'mt-2 flex min-h-24 flex-1 items-center justify-center rounded-md border border-dashed border-default'
    : 'mt-2 flex h-24 items-center justify-center rounded-md border border-dashed border-default',
);
</script>

<template>
  <section :class="sectionClass" aria-labelledby="week-activity-title">
    <!-- Шапка в одну строку: значение справа от названия, не отдельной строкой.
         `shrink-0` — высоту шапки диктует содержимое, сжимается график.

         Неразрывность обязательна: в узкой правой колонке (201px на 1024×768)
         перенос шапки в две строки стоил ~20px высоты, и раздел переставал
         влезать — график вылезал за низ панели. Поэтому название не переносится
         (`truncate` = `overflow-hidden` + `whitespace-nowrap` + многоточие,
         тот же приём, что у подписей «Что подтянуть» в макете), счётчик
         `shrink-0` + `whitespace-nowrap` — сжимается название, а не число:
         «4357 откр.» переносилось на две строки вместе с заголовком.
         `min-w-0` нужен, чтобы flex-ребёнок вообще мог ужаться ниже своего
         содержимого. Полный текст заголовка остаётся в `aria-labelledby`. -->
    <div class="flex shrink-0 items-baseline justify-between gap-2">
      <h2 id="week-activity-title" class="min-w-0 truncate text-base font-medium text-highlighted">
        Активность за неделю
      </h2>
      <span class="shrink-0 whitespace-nowrap text-sm tabular-nums text-muted">
        {{ weekValue === null ? '—' : `${weekValue} откр.` }}
      </span>
    </div>

    <!-- Скелетон той же формы, что и столбики: экран не «прыгает» при загрузке -->
    <div v-if="loading" :class="chartClass" aria-hidden="true">
      <USkeleton v-for="i in 7" :key="i" class="h-full flex-1 rounded-md" />
    </div>

    <!-- Ошибка API или пустой ответ: прочерк вместо чисел, страница работает -->
    <div
      v-else-if="!days.length"
      :class="emptyClass"
      role="img"
      :aria-label="summary"
    >
      <span class="text-2xl text-muted">—</span>
    </div>

    <div v-else :class="chartClass" role="img" :aria-label="summary">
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
        <span class="text-sm text-muted">{{ formatWeekdayShort(day.date) }}</span>
      </div>
    </div>
  </section>
</template>
