<script setup lang="ts">
import {
  REVIEW_ANSWER_MAX,
  closenessColor,
  closenessLabel,
  type ProductionGrade,
} from '~/utils/cards';

/**
 * Продуктивное повторение (D26): «дай определение слова своими словами».
 *
 * Две части в одном блоке, потому что это один разговор: поле ответа и разбор
 * модели под ним. Поле и кнопка остаются на месте после проверки — владелец
 * вправе поправить ответ и проверить снова, а при ошибке сети текст не должен
 * теряться (поэтому модель ответа живёт на странице, а не здесь).
 *
 * Что показывает разбор: близость **словами** (`closeness` 0..1 ни о чём не
 * говорит), обратную связь модели и найденные ошибки строкой
 * «тема · как было → как надо». «Как было» — дословный кусок ответа владельца,
 * поэтому он зачёркнут, а «как надо» — обычный текст (тот же вид, что в журнале
 * ошибок, `ErrorEventRow`).
 *
 * Оценку здесь не ставят: подтверждение предложения модели — это
 * `CardsRatingButtons` (право переоценки), а «Проверить» только спрашивает
 * модель. Поэтому после разбора кнопка проверки становится вторичной:
 * единственный `primary` на экране — подтверждение оценки.
 *
 * Клавиатура (`DESIGN.md` §3): `Enter` в поле — проверка, `Shift+Enter` — новая
 * строка. Шорткаты экрана (`1–4`) не срабатывают, пока фокус в поле: `defineShortcuts`
 * выключает их сам, когда активен `textarea`.
 */
const answer = defineModel<string>({ default: '' });

const props = withDefaults(
  defineProps<{
    /** Разбор модели; `null` — ещё не проверяли. */
    grade: ProductionGrade | null;
    /** Идёт запрос к модели. */
    checking?: boolean;
    /** Подписи тем из справочника: `код → название по-русски`. */
    topicLabels?: Record<string, string>;
  }>(),
  { checking: false, topicLabels: () => ({}) },
);

const emit = defineEmits<{ check: [] }>();

/** Можно ли спрашивать модель: пустой ответ оценивать нечего (сервер ответит 400). */
const canCheck = computed(() => answer.value.trim().length > 0 && !props.checking);

/** Подпись темы: код из справочника, а без справочника — сам код (не теряем ошибку). */
function topicLabel(code: string): string {
  return props.topicLabels[code] ?? code;
}
</script>

<template>
  <div class="space-y-3">
    <UFormField
      label="Ваше определение своими словами"
      name="cards-production-answer"
      description="Смысл важнее совпадения слов: синоним и парафраз тоже подходят."
    >
      <UTextarea
        v-model="answer"
        :rows="3"
        :maxlength="REVIEW_ANSWER_MAX"
        size="lg"
        class="w-full"
        placeholder="a loan you take from a bank to buy a house"
        @keydown.enter.exact.prevent="emit('check')"
      />
    </UFormField>

    <div class="flex flex-wrap items-center gap-2">
      <p class="text-sm text-muted">Enter — проверить · Shift+Enter — новая строка</p>
      <div class="ml-auto flex items-center gap-3">
        <p class="text-sm tabular-nums text-muted">
          {{ answer.length }} / {{ REVIEW_ANSWER_MAX }}
        </p>
        <UButton
          size="lg"
          :color="grade ? 'neutral' : 'primary'"
          :variant="grade ? 'outline' : 'solid'"
          icon="i-lucide-wand-sparkles"
          :loading="checking"
          :disabled="!canCheck"
          @click="emit('check')"
        >
          Проверить
          <template #trailing>
            <UKbd size="sm">Enter</UKbd>
          </template>
        </UButton>
      </div>
    </div>

    <!-- Разбор модели: близость, обратная связь, ошибки письма -->
    <div v-if="grade" class="space-y-3 rounded-xl border border-default p-4">
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-xs uppercase tracking-wider text-muted">Близость по смыслу</span>
        <UBadge :color="closenessColor(grade.closeness)" variant="outline" size="lg">
          {{ closenessLabel(grade.closeness) }}
        </UBadge>
      </div>

      <p v-if="grade.feedback" class="text-sm break-words text-highlighted">{{ grade.feedback }}</p>

      <div v-if="grade.errors.length" class="space-y-1.5">
        <p class="text-xs uppercase tracking-wider text-muted">Что поправить</p>
        <ul class="space-y-1.5">
          <li
            v-for="(error, index) in grade.errors"
            :key="`${error.topicCode}-${index}`"
            class="text-sm break-words"
          >
            <span class="text-muted">{{ topicLabel(error.topicCode) }}</span>
            <span class="text-muted" aria-hidden="true"> · </span>
            <span class="text-muted line-through decoration-1">{{ error.excerpt }}</span>
            <span class="text-muted" aria-hidden="true"> → </span>
            <span class="font-medium text-highlighted">{{ error.correction }}</span>
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>
