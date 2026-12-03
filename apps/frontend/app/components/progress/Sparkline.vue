<script setup lang="ts">
import { sparklinePoints } from '~/utils/progress';

/**
 * Спарклайн частоты ошибок по теме — восемь недель «на 100 слов».
 *
 * Это картинка, а не график с осями: на экране важен тренд («становится реже»),
 * а числа рядом подписаны словами. Поэтому SVG-линия без заливки (в продукте
 * нет полупрозрачных подложек, `DESIGN.md` §2) и с текстовым описанием для
 * скринридера — цвета приходят из токенов через `text-primary`.
 *
 * Пустые данные (новая тема) — ровная линия по нижнему краю: место на экране не
 * «прыгает» при загрузке, а «нет недель» видно по подписи рядом.
 */
const props = withDefaults(
  defineProps<{
    /** Восемь точек частоты от старой недели к текущей. */
    values: number[];
    /** Подпись для скринридера (числа словами). */
    label?: string;
    /** Высота в пикселях: в строке темы — компактно, на витрине — крупнее. */
    height?: number;
  }>(),
  { label: 'Тренд темы за восемь недель', height: 24 },
);

const viewBoxWidth = 120;
const points = computed(() => sparklinePoints(props.values, viewBoxWidth, props.height));
const hasData = computed(() => props.values.some((value) => value > 0));
</script>

<template>
  <svg
    class="block w-full text-primary"
    :viewBox="`0 0 ${viewBoxWidth} ${height}`"
    :style="{ height: `${height}px` }"
    preserveAspectRatio="none"
    role="img"
    :aria-label="label"
  >
    <!-- Базовая линия: видно, что ряд «нулевой», а не пустой -->
    <line
      v-if="!hasData"
      :x1="0"
      :y1="height - 1"
      :x2="viewBoxWidth"
      :y2="height - 1"
      class="stroke-current opacity-30"
      stroke-width="1.5"
      stroke-linecap="round"
    />
    <polyline
      v-else
      :points="points"
      fill="none"
      class="stroke-current"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      vector-effect="non-scaling-stroke"
    />
  </svg>
</template>
