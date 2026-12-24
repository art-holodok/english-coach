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
 * Номер клавиши берётся из порядка `REVIEW_RATINGS`, а не из позиции в списке
 * показа: в продукции одна оценка (предложенная) уходит в кнопку подтверждения,
 * и оставшиеся три сохраняют свои номера.
 *
 * `suggested` — предложение модели в продукции (D26, право переоценки): оно
 * показывается **предвыбранным** главной кнопкой «Подтвердить: Good», а рядом
 * остаются три остальные оценки — владелец вправе не согласиться с моделью
 * (итоговая оценка всё равно его).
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
    /** Предложение модели (`null` — обычная самооценка без подсказки). */
    suggested?: ReviewRating | null;
  }>(),
  { disabled: false, suggested: null },
);

const emit = defineEmits<{ rate: [rating: ReviewRating] }>();

/** Все четыре оценки с номерами клавиш. */
const all = computed(() =>
  REVIEW_RATINGS.map((rating) => ({
    rating,
    label: RATING_LABELS[rating],
    hint: RATING_HINTS[rating],
    color: RATING_COLORS[rating],
    interval: props.options.find((option) => option.rating === rating)?.label ?? '',
    key: REVIEW_RATINGS.indexOf(rating) + 1,
  })),
);

/** Предложение модели — отдельной кнопкой подтверждения. */
const suggestedItem = computed(() =>
  props.suggested ? (all.value.find((item) => item.rating === props.suggested) ?? null) : null,
);

/** Кнопки выбора владельца: без предложенной (она уже показана подтверждением). */
const items = computed(() =>
  props.suggested ? all.value.filter((item) => item.rating !== props.suggested) : all.value,
);
</script>

<template>
  <div class="space-y-2">
    <div v-if="suggestedItem" class="space-y-2">
      <p class="text-sm text-muted">
        Модель считает: <span class="font-medium text-highlighted">{{ suggestedItem.label }}</span>
        ({{ suggestedItem.hint }}). Подтвердите — или поставьте свою оценку ниже.
      </p>
      <UButton
        block
        size="lg"
        icon="i-lucide-check"
        :disabled="disabled"
        :aria-keyshortcuts="String(suggestedItem.key)"
        @click="emit('rate', suggestedItem.rating)"
      >
        <span class="flex flex-wrap items-center justify-center gap-2">
          <span>Подтвердить: {{ suggestedItem.label }}</span>
          <!--
            Интервал — без `opacity-80`: полупрозрачный `text-inverted` на
            `primary` давал на тёмной теме 4.41:1 < 4.5:1 (axe serious на
            `/design`). Полный `text-inverted` — 5.98:1 тёмная / 6.29:1 светлая.
          -->
          <span v-if="suggestedItem.interval" class="text-xs font-normal">
            {{ suggestedItem.interval }}
          </span>
          <UKbd size="sm">Enter</UKbd>
        </span>
      </UButton>
    </div>

    <div
      class="grid grid-cols-2 gap-2"
      :class="suggestedItem ? 'sm:grid-cols-3' : 'sm:grid-cols-4'"
      role="group"
      aria-label="Оценка карточки"
    >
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
  </div>
</template>
