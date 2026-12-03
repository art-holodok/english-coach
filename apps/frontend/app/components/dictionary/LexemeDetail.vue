<script setup lang="ts">
import { formatDate } from '~/utils/datetime';
import { RATING_HINTS, RATING_LABELS } from '~/utils/cards';
import {
  LEXEME_MATURE_INTERVAL_DAYS,
  LEXEME_RECENT_REVIEWS,
  lexemeSourceLabel,
} from '~/utils/dictionary';
import type { Lexeme, LexemeReviewEntry } from '~/utils/lexemes';

/**
 * Деталь строки словаря: контекст целиком, источник, история повторений, действия.
 *
 * Что здесь и почему:
 *  - контекст полностью (в строке он обрезан одной строкой) — по нему видно, в
 *    каком смысле слово встретилось;
 *  - источник со ссылкой «Открыть в книге» — только если книга ещё существует
 *    (`bookId` приходит с сервера уже проверенным: удалённая книга его не даёт);
 *  - история последних оценок (до 5) — видно, что слово уже спрашивали;
 *  - правка и удаление. Правка меняет перевод и контекст (`text` неизменяем —
 *    это identity записи), удаление спрашивает подтверждение на странице.
 *
 * Презентационный: действия уходят эмитами, данные приходят пропсом — тот же вид
 * используется на витрине `/design`.
 */
const props = withDefaults(
  defineProps<{
    lexeme: Lexeme;
    /** Подсветка «это слово уже было в словаре» после повторного добавления. */
    duplicate?: boolean;
  }>(),
  { duplicate: false },
);

const emit = defineEmits<{
  edit: [lexeme: Lexeme];
  remove: [lexeme: Lexeme];
}>();

const source = computed(() => lexemeSourceLabel(props.lexeme));

/** Ссылка «Открыть в книге» есть только у слова с живой книгой. */
const bookLink = computed(() =>
  props.lexeme.bookId ? `/reading/${props.lexeme.bookId}` : null,
);

const reviews = computed(() => props.lexeme.recentReviews.slice(0, LEXEME_RECENT_REVIEWS));

const reviewsLabel = computed(() => {
  const count = props.lexeme.progress.reviews;
  if (count === 0) return 'Ещё не повторяли';
  return `${count} ${plural(count, 'оценка', 'оценки', 'оценок')}`;
});

const intervalLabel = computed(() => {
  const days = props.lexeme.progress.maxIntervalDays;
  if (!days) return null;
  const value = `${days} ${plural(Math.round(days), 'день', 'дня', 'дней')}`;
  return days >= LEXEME_MATURE_INTERVAL_DAYS
    ? `интервал ${value} — слово зрелое`
    : `интервал ${value}`;
});

function ratingLabel(review: LexemeReviewEntry): string {
  const label = RATING_LABELS[review.rating as keyof typeof RATING_LABELS];
  return label ?? review.rating;
}

function ratingHint(review: LexemeReviewEntry): string {
  return RATING_HINTS[review.rating as keyof typeof RATING_HINTS] ?? '';
}

/** Русская форма после числа: 1 оценка / 2 оценки / 5 оценок. */
function plural(count: number, one: string, few: string, many: string): string {
  const rest100 = count % 100;
  const rest10 = count % 10;
  if (rest100 >= 11 && rest100 <= 14) return many;
  if (rest10 === 1) return one;
  if (rest10 >= 2 && rest10 <= 4) return few;
  return many;
}
</script>

<template>
  <div class="space-y-4 border-t border-default px-3 py-4 sm:px-4">
    <UAlert
      v-if="duplicate"
      color="warning"
      variant="soft"
      icon="i-lucide-info"
      title="Это слово уже есть в словаре"
      description="Новая запись не создана — вы открыли существующую. Перевод можно поправить."
    />

    <div class="space-y-1">
      <p class="text-xs uppercase tracking-wider text-muted">Контекст</p>
      <p v-if="lexeme.context" class="text-sm break-words text-default">
        «{{ lexeme.context }}»
      </p>
      <p v-else class="text-sm text-muted">Контекст не указан</p>
    </div>

    <div class="grid gap-3 text-sm sm:grid-cols-2">
      <div class="min-w-0 space-y-1">
        <p class="text-xs uppercase tracking-wider text-muted">Источник</p>
        <p class="break-words text-default">{{ source }}</p>
        <!--
          Ссылка «Открыть в книге»: `size="lg"` (py-2) — тап-таргет 36 px,
          `px-0` держит её текстовой, как и была; `md` давал 32 px.
        -->
        <UButton
          v-if="bookLink"
          :to="bookLink"
          color="neutral"
          variant="link"
          size="lg"
          icon="i-lucide-arrow-up-right"
          class="px-0"
        >
          Открыть в книге
        </UButton>
      </div>

      <div class="min-w-0 space-y-1">
        <p class="text-xs uppercase tracking-wider text-muted">Повторения</p>
        <p class="text-default">{{ reviewsLabel }}</p>
        <p v-if="intervalLabel" class="text-xs text-muted">{{ intervalLabel }}</p>
        <p v-else class="text-xs text-muted">Карточек пока нет</p>
      </div>
    </div>

    <div v-if="reviews.length" class="space-y-1">
      <p class="text-xs uppercase tracking-wider text-muted">Последние оценки</p>
      <ul class="space-y-1">
        <li
          v-for="(review, index) in reviews"
          :key="`${review.reviewedAt}-${index}`"
          class="flex flex-wrap items-baseline justify-between gap-x-3 text-sm"
        >
          <span class="text-default">{{ formatDate(review.reviewedAt) }}</span>
          <span class="text-muted">
            {{ ratingLabel(review) }}<template v-if="ratingHint(review)">
              · {{ ratingHint(review) }}</template>
          </span>
        </li>
      </ul>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-pencil"
        @click="emit('edit', lexeme)"
      >
        Изменить
      </UButton>
      <UButton
        color="error"
        variant="soft"
        size="lg"
        icon="i-lucide-trash-2"
        @click="emit('remove', lexeme)"
      >
        Удалить
      </UButton>
    </div>
  </div>
</template>
