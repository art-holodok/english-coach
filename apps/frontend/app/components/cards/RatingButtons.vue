<script setup lang="ts">
import {
  RATING_COLORS,
  RATING_HINTS,
  RATING_LABELS,
  REVIEW_RATINGS,
  type CardOption,
  type ReviewRating,
} from '~/utils/cards';

/**
 * Четыре кнопки оценки с интервалами FSRS.
 *
 * Интервалы считает сервер и отдаёт готовыми подписями (`CardOption.label`):
 * клиент не считает дни и не форматирует даты — иначе SSR и браузер разойдутся
 * в часовых поясах (`DESIGN.md` §8). Цвета — роли (`error`/`warning`/`success`/
 * `info`), а не акцент экрана: это смысловая подсказка «насколько трудно», а
 * единственный `primary` на экране остаётся у главного действия.
 *
 * Клавиши `1–4` обрабатывает страница; здесь они подписаны, чтобы связь была
 * видимой (`DESIGN.md` §3 — горячая клавиша дублируется видимым действием).
 *
 * `aria-label` здесь нет сознательно: доступное имя собирается из видимого
 * текста кнопки (оценка → подсказка → интервал), а клавиша дублируется
 * `aria-keyshortcuts`. Ручная подпись начиналась бы со слов, которых на кнопке
 * нет («Снова (…), через 10 мин, клавиша 1»), и axe ругался на расхождение
 * `label-content-name-mismatch` (WCAG 2.5.3).
 */
const props = withDefaults(
  defineProps<{
    options: CardOption[];
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{ rate: [rating: ReviewRating] }>();

/** Интервалы по оценке — порядок кнопок фиксированный (как в Anki). */
const items = computed(() =>
  REVIEW_RATINGS.map((rating, index) => ({
    rating,
    label: RATING_LABELS[rating],
    hint: RATING_HINTS[rating],
    color: RATING_COLORS[rating],
    interval: props.options.find((option) => option.rating === rating)?.label ?? '',
    key: index + 1,
  })),
);
</script>

<template>
  <div class="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Оценка карточки">
    <UButton
      v-for="item in items"
      :key="item.rating"
      :color="item.color"
      variant="soft"
      size="lg"
      block
      :disabled="disabled"
      :aria-keyshortcuts="String(item.key)"
      class="min-h-16 justify-center py-2.5"
      @click="emit('rate', item.rating)"
    >
      <span class="flex flex-col items-center gap-0.5">
        <span class="flex items-center gap-1.5 text-sm font-medium">
          {{ item.label }}
          <UKbd size="sm">{{ item.key }}</UKbd>
        </span>
        <span class="text-xs text-muted">{{ item.hint }}</span>
        <span class="text-xs font-medium">{{ item.interval }}</span>
      </span>
    </UButton>
  </div>
</template>
