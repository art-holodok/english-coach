<script setup lang="ts">
import { formatDateTime } from '~/utils/datetime';
import type { EssayErrorItem, EssayFailure, EssayStatus } from '~/utils/essays';

/**
 * Блок разбора: ошибки «тема · как было → как надо», отзыв модели, неудача.
 *
 * Зачем отдельный блок, а не россыпь по экрану: разбор приходит целиком и
 * читается сверху вниз — сначала общий отзыв, потом ошибки; если разбор не
 * удался, на его месте объяснение и кнопка «Попробовать снова», а не пустота.
 *
 * Состояния (`DESIGN.md` §5):
 *  - `submitted` — идёт разбор: скелетоны той же формы, что и ошибки (не спиннер
 *    в пустоте), плюс честное «обычно до минуты»;
 *  - `failed` — `UAlert` с русским текстом причины и действием «Попробовать
 *    снова» (коды провайдера на экран не выводим);
 *  - `reviewed` без ошибок — «ошибок не нашлось», а не пустой список;
 *  - `reviewed` с ошибками — список; `feedback` модели показывается, только если
 *    она его дала (промпт просит отзыв лишь у сочинения).
 *
 * Компонент презентационный: состояние приходит пропсами, действие (`retry`)
 * уходит на страницу — она знает, идёт ли уже запрос.
 */
const props = withDefaults(
  defineProps<{
    status: EssayStatus;
    /** Ошибки из журнала (с подписями тем). */
    errors?: EssayErrorItem[];
    /** Отзыв модели по-русски; `null` — не дала. */
    feedback?: string | null;
    /** Причина неудачи разбора (русский текст внутри). */
    failure?: EssayFailure | null;
    /** Можно повторить разбор. */
    canRetry?: boolean;
    /** Идёт повторная отправка. */
    retrying?: boolean;
  }>(),
  {
    errors: () => [],
    feedback: null,
    failure: null,
    canRetry: false,
    retrying: false,
  },
);

const emit = defineEmits<{ retry: [] }>();

const isReviewing = computed(() => props.status === 'submitted');
const isFailed = computed(() => props.status === 'failed');
const hasErrors = computed(() => props.errors.length > 0);

/**
 * Подпись «что было / что надо» одной строкой, без стрелки-символа: стрелка в
 * `aria-label` читается диктором как «стрелка», поэтому направление задано
 * словами, а визуально — две строки с пометками.
 */
const retryLabel = computed(() => (props.status === 'failed' ? 'Попробовать снова' : 'Разобрать снова'));
</script>

<template>
  <section class="space-y-3" aria-labelledby="essay-review-title">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="essay-review-title" class="text-base font-medium text-highlighted">Разбор</h2>
      <p v-if="isReviewing" class="text-sm text-muted">Обычно занимает до минуты</p>
      <p v-else-if="hasErrors" class="text-sm text-muted">Ошибок: {{ errors.length }}</p>
    </div>

    <!-- Идёт разбор: скелетоны той же формы, что и строки ошибок -->
    <div v-if="isReviewing" class="space-y-2" aria-hidden="true">
      <USkeleton class="h-16 rounded-[var(--radius-row)]" />
      <USkeleton class="h-16 rounded-[var(--radius-row)]" />
      <USkeleton class="h-16 rounded-[var(--radius-row)]" />
    </div>

    <UAlert
      v-else-if="isFailed"
      color="warning"
      variant="soft"
      icon="i-lucide-triangle-alert"
      title="Разбор не получился"
      :description="failure?.message || 'Модель не ответила. Текст сохранён — попробуйте разобрать ещё раз.'"
      role="alert"
    >
      <template v-if="canRetry" #actions>
        <UButton
          :color="status === 'failed' ? 'primary' : 'neutral'"
          :variant="status === 'failed' ? 'solid' : 'outline'"
          size="lg"
          icon="i-lucide-rotate-ccw"
          :loading="retrying"
          @click="emit('retry')"
        >
          {{ retryLabel }}
        </UButton>
      </template>
    </UAlert>

    <template v-else>
      <!-- Отзыв модели — общее впечатление, выше конкретных ошибок -->
      <div v-if="feedback" class="surface-row space-y-1 p-3">
        <p class="text-xs uppercase tracking-wider text-muted">Что сказал репетитор</p>
        <p class="text-sm break-words text-default">{{ feedback }}</p>
      </div>

      <div
        v-if="!hasErrors && !feedback"
        class="flex flex-col items-center gap-2 rounded-xl border border-default px-4 py-6 text-center"
      >
        <UIcon name="i-lucide-circle-check" class="size-8 text-success" />
        <p class="text-base font-medium text-highlighted">Ошибок не нашлось</p>
        <p class="max-w-sm text-sm text-muted">
          Разбор прошёл, но поправить нечего — хороший знак. Тему можно взять посложнее.
        </p>
      </div>

      <ul v-else-if="hasErrors" class="space-y-2">
        <li v-for="error in errors" :key="error.id" class="surface-row space-y-2 p-3">
          <div class="flex flex-wrap items-center gap-2">
            <UBadge color="neutral" variant="outline" size="sm">
              {{ error.topicLabelRu }}
            </UBadge>
            <span class="text-xs text-muted">{{ formatDateTime(error.createdAt) }}</span>
          </div>

          <div class="space-y-1">
            <p class="text-base break-words text-default">
              <span class="text-muted">Было: </span>{{ error.excerpt }}
            </p>
            <p class="text-base break-words text-highlighted">
              <span class="text-muted">Надо: </span>{{ error.correction }}
            </p>
          </div>
        </li>
      </ul>

      <UButton
        v-if="status === 'reviewed' && canRetry"
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-rotate-ccw"
        :loading="retrying"
        @click="emit('retry')"
      >
        Разобрать снова
      </UButton>
    </template>
  </section>
</template>
