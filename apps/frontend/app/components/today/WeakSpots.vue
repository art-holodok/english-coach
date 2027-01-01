<script setup lang="ts">
/**
 * «Дашборд» → «Что подтянуть»: три темы с наибольшим числом ошибок.
 *
 * Источник — `topics[]` из `GET /api/progress` (все темы окна статистики); страница
 * запрашивает прогресс один раз и раздаёт ответ сюда и в полосу показателей.
 * Фокус (`focus`, не больше двух тем для отработок — правило D29) остаётся
 * фолбэком: старые ответы и кэши без `topics` не должны оставлять блок пустым.
 *
 * Что показываем в строке:
 *
 *  - подпись темы (`labelRu`) и частоту — «4,1 / 100 слов», а не проценты:
 *    знаменателя «доля ошибок» в данных нет, процент был бы выдумкой;
 *  - число ошибок по теме («3 ошибки», согласование — в `errorsLabel`), чтобы
 *    было видно, на чём основана частота;
 *  - полоску, нормированную к максимуму из показанных трёх тем (`barWidth`):
 *    при 4,1 / 2,3 / 1,0 полоски иначе были бы почти невидимы.
 *
 * Нет тем — три строки с прочерком и та же подпись: блок не исчезает и не
 * схлопывается (макет `/preview`), просто говорит «данных пока нет».
 */
import type { FocusTopic, ProgressTopic } from '~/utils/progress';
import {
  barWidth,
  errorsLabel,
  per100Label,
  topWeakSpots,
  WEAK_SPOTS_COUNT,
} from '~/utils/today';

const props = defineProps<{
  /** Все темы окна из `GET /api/progress` — основной источник витрины. */
  topics?: ProgressTopic[];
  /** Темы в фокусе (≤2): фолбэк, если в ответе нет `topics`. */
  focus?: FocusTopic[];
  /** Первая загрузка прогресса. */
  loading?: boolean;
}>();

/** Строка блока: подпись слева, частота и число ошибок справа, ширина полоски. */
interface WeakSpotRow {
  label: string;
  value: string;
  errors: string;
  width: string;
}

/** Прочерк вместо темы: блок всегда одной высоты (3 строки), даже когда тем меньше. */
function placeholderRow(): WeakSpotRow {
  return { label: '—', value: '—', errors: '', width: '0%' };
}

const rows = computed<WeakSpotRow[]>(() => {
  const spots = topWeakSpots(props.topics, props.focus);
  if (spots.length === 0) {
    return Array.from({ length: WEAK_SPOTS_COUNT }, placeholderRow);
  }

  // Полоска — от максимума из показанных тем, а не от 100: иначе при 4,1 / 2,3 / 1,0
  // она была бы почти невидима.
  const max = Math.max(...spots.map((spot) => spot.per100Words), 0);
  const list: WeakSpotRow[] = spots.map((spot) => ({
    label: spot.labelRu,
    value: per100Label(spot.per100Words),
    errors: errorsLabel(spot.events),
    width: barWidth(spot.per100Words, max),
  }));

  // Тем меньше трёх — добиваем прочерками: блок не «прыгает» по высоте между состояниями.
  while (list.length < WEAK_SPOTS_COUNT) list.push(placeholderRow());
  return list;
});
</script>

<template>
  <!-- `shrink-0` — блок всегда одной высоты (3 строки), сжимать его нельзя:
       высота участвует в цепочке главной (`today/Dashboard.vue`).
       В компактном режиме (`short`, ≤ 820px по высоте) отступы и шаг строк
       плотнее — как в макете `/preview` (`DESIGN.md` §5). -->
  <div class="shrink-0 px-4 py-2.5 sm:px-5 short:py-2">
    <h2 class="text-base font-medium text-highlighted">Что подтянуть</h2>

    <!-- Скелетон той же формы, что строка: две линии (подпись+частота, полоска+число),
         поэтому высота блока при загрузке и после неё совпадает. -->
    <div
      v-if="loading"
      class="mt-2 space-y-2 short:mt-1.5 short:space-y-1.5"
      aria-hidden="true"
    >
      <div v-for="i in WEAK_SPOTS_COUNT" :key="i" class="min-h-11">
        <div class="flex items-baseline justify-between gap-2">
          <USkeleton class="h-4 w-24" />
          <USkeleton class="h-4 w-16" />
        </div>
        <div class="mt-1 flex items-center gap-2">
          <USkeleton class="h-1 min-w-0 flex-1" />
          <USkeleton class="h-4 w-10" />
        </div>
      </div>
    </div>

    <div v-else class="mt-2 space-y-2 short:mt-1.5 short:space-y-1.5">
      <!-- `min-h-11` — высота реальной строки (20 + 4 + 20): прочерк без числа ошибок
           резервирует вторую линию, и шаг между строками не меняется. -->
      <div v-for="(spot, index) in rows" :key="`${spot.label}-${index}`" class="min-h-11">
        <div class="flex items-baseline justify-between gap-2">
          <span class="truncate text-sm text-highlighted">{{ spot.label }}</span>
          <span class="shrink-0 text-sm tabular-nums text-muted">{{ spot.value }}</span>
        </div>
        <!-- Полоска и число ошибок в одной строке: частота сверху, её основа — рядом. -->
        <div class="mt-1 flex items-center gap-2">
          <div class="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-default">
            <div class="h-full rounded-full bg-primary" :style="{ width: spot.width }" />
          </div>
          <span class="shrink-0 text-sm tabular-nums text-muted">{{ spot.errors }}</span>
        </div>
      </div>
    </div>

    <p class="mt-2 text-sm text-muted short:mt-1.5">Считается по ошибкам в занятиях и сочинениях.</p>
  </div>
</template>
