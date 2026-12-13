<script setup lang="ts">
import {
  hasEmptyTranslation,
  readyCandidates,
  selectedCount,
  type LexemeCandidateDraft,
  type LexemeCandidatesEmptyReason,
} from '~/utils/lexemes';
import {
  LEXEME_CONTEXT_MAX,
  LEXEME_TRANSLATION_MAX,
} from '~/utils/dictionary';

/**
 * Предпросмотр лексики из текста — только вид и поля.
 *
 * Диалог (`LexemesExtractionDialog`) владеет данными: он зовёт сервер, считает
 * итоги и сохраняет. Здесь — список с чекбоксами и правимые перевод/контекст;
 * правки идут **по месту** в объекте строки (массив принадлежит диалогу), иначе
 * каждый символ проходил бы через `emit` и поле теряло бы курсор.
 *
 * Три состояния строки:
 *  - новое — включено, перевод и контекст правятся;
 *  - «было удалено» — включено с пометкой: добавление вернёт слово и его карточки;
 *  - «уже в словаре» — чекбокс выключен и поля только для чтения: повтор ничего
 *    не создаст (`POST /api/lexemes` вернёт `existing`).
 *
 * Компонент презентационный, поэтому живёт и в диалоге, и на витрине `/design`.
 *
 * Источник приходит пропсом `source`: у занятия и сочинения контракт один, а
 * слова вокруг разные («в занятии нет реплик» против «в сочинении нет текста»,
 * «предложение из занятия» против «предложение из сочинения»). Копия разметки на
 * второй источник разошлась бы молча.
 */
const props = withDefaults(
  defineProps<{
    /** Строки предпросмотра (с сервера + признак выбора). */
    candidates?: LexemeCandidateDraft[];
    /** Откуда лексика: подписи пустого состояния и плейсхолдер контекста. */
    source?: 'chat' | 'essay';
    /** Идёт запрос к модели. */
    loading?: boolean;
    /** Текст ошибки извлечения (уже по-русски). */
    errorText?: string | null;
    /** Почему список пуст — подпись пустого состояния. */
    emptyReason?: LexemeCandidatesEmptyReason | null;
    /** Идёт сохранение в словарь. */
    saving?: boolean;
    /** Ошибка сохранения части строк. */
    saveError?: string | null;
  }>(),
  {
    candidates: () => [],
    source: 'chat',
    loading: false,
    errorText: null,
    emptyReason: null,
    saving: false,
    saveError: null,
  },
);

const emit = defineEmits<{
  retry: [];
  save: [];
  cancel: [];
}>();

const selected = computed(() => selectedCount(props.candidates));
const ready = computed(() => readyCandidates(props.candidates));
const emptyTranslation = computed(() => hasEmptyTranslation(props.candidates));
const canSave = computed(
  () =>
    ready.value.length > 0 &&
    !emptyTranslation.value &&
    !props.saving &&
    !props.loading,
);

/**
 * «занятия» / «сочинения» — родительный падеж для подписей ниже
 * (не «из сочинении»: подпись читает владелец, а не только e2e-тест).
 */
const sourceFrom = computed(() => (props.source === 'essay' ? 'сочинения' : 'занятия'));

/** Что подставить в текстовое поле контекста. */
const contextPlaceholder = computed(() => `Предложение из ${sourceFrom.value}`);

/** Строка «смотрим…» на время запроса: источник называется своим словом. */
const loadingText = computed(() =>
  props.source === 'essay' ? 'Смотрим сочинение…' : 'Смотрим занятие…',
);

const emptyTitle = computed(() => {
  if (props.emptyReason !== 'no_messages') return 'Ничего нового не нашлось';
  return props.source === 'essay' ? 'В сочинении пока нет текста' : 'В занятии пока нет реплик';
});

const emptyText = computed(() => {
  if (props.emptyReason !== 'no_messages') {
    return 'Модель не нашла слов, которых ещё нет в словаре. Попробуйте повторить позже или добавьте слово вручную.';
  }
  return props.source === 'essay'
    ? 'Напишите текст сочинения — после этого из него будет что взять.'
    : 'Напишите репетитору пару фраз — после этого из занятия будет что взять.';
});

/** Перевод выбранной строки пуст — подсвечиваем поле и объясняем, что не так. */
function translationInvalid(candidate: LexemeCandidateDraft): boolean {
  return candidate.selected && !candidate.exists && !candidate.translation.trim();
}
</script>

<template>
  <!--
    Корень — flex-колонка: прокручивается только список, подвал с главным
    действием остаётся на месте (`DESIGN.md` §5, эталон — «Настройки вида»).
    Иначе на телефоне после правки переводов в трёх строках кнопку «Добавить»
    пришлось бы искать за прокруткой десяти кандидатов.
  -->
  <div
    class="flex min-h-0 flex-col gap-3"
    :class="candidates.length > 0 && !loading ? 'max-h-[70vh]' : ''"
  >
    <!-- Загрузка: скелетоны той же формы, что и строки (DESIGN.md §5) -->
    <div v-if="loading" class="space-y-2">
      <p class="text-sm text-muted">{{ loadingText }}</p>
      <div v-for="index in 3" :key="index" class="surface-row space-y-2 p-3">
        <USkeleton class="h-5 w-1/3" />
        <USkeleton class="h-9 w-full" />
      </div>
    </div>

    <UAlert
      v-else-if="errorText"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Слова не получились"
      :description="errorText"
      role="alert"
    >
      <template #actions>
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-rotate-ccw"
          @click="emit('retry')"
        >
          Повторить
        </UButton>
      </template>
    </UAlert>

    <!-- Пусто — приглашение и действие, а не пустой экран -->
    <div
      v-else-if="candidates.length === 0"
      class="flex flex-col items-center gap-2 rounded-xl border border-default px-4 py-6 text-center"
    >
      <UIcon name="i-lucide-book-open" class="size-8 text-muted" />
      <p class="text-sm font-medium text-highlighted">{{ emptyTitle }}</p>
      <p class="max-w-sm text-sm text-muted">{{ emptyText }}</p>
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-rotate-ccw"
        class="mt-1"
        @click="emit('retry')"
      >
        Повторить
      </UButton>
    </div>

    <template v-else>
      <div class="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <p class="text-sm text-muted">
          Выбрано {{ selected }} из {{ candidates.length }}
        </p>
        <p class="text-xs text-muted">Перевод и контекст можно поправить</p>
      </div>

      <ul class="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pe-1">
        <li
          v-for="candidate in candidates"
          :key="candidate.text.toLowerCase()"
          class="surface-row space-y-3 p-3"
        >
          <div class="flex items-start gap-1">
            <!--
              Зона клика 36×36 на телефоне (DESIGN.md §5): сам квадрат чекбокса
              16×16, поэтому 36×36 держит корень, а `as="label"` делает корень
              кликабельной подписью — клик по всей зоне переключает чекбокс
              (с `div`-корнем клик мимо квадрата не делал ничего).
            -->
            <UCheckbox
              v-model="candidate.selected"
              as="label"
              class="min-h-9 min-w-9 cursor-pointer items-center justify-center has-disabled:cursor-default"
              :disabled="candidate.exists || saving"
              :aria-label="`Добавить в словарь: ${candidate.text}`"
            />

            <div class="min-w-0 flex-1 space-y-1">
              <p class="text-base font-medium break-words text-highlighted">
                {{ candidate.text }}
              </p>

              <div class="flex flex-wrap items-center gap-2">
                <UBadge v-if="candidate.exists" color="neutral" variant="subtle" size="sm">
                  уже в словаре
                </UBadge>
                <UBadge
                  v-else-if="candidate.deleted"
                  color="warning"
                  variant="subtle"
                  size="sm"
                >
                  было удалено, вернуть
                </UBadge>
                <UBadge v-else color="success" variant="subtle" size="sm">новое</UBadge>
              </div>
            </div>
          </div>

          <!-- Уже есть: показываем, что нашла модель, но не даём править -->
          <div v-if="candidate.exists" class="space-y-1">
            <p class="text-sm break-words text-muted">{{ candidate.translation }}</p>
            <p v-if="candidate.context" class="text-xs break-words text-muted">
              «{{ candidate.context }}»
            </p>
          </div>

          <div v-else class="space-y-2">
            <div class="space-y-1">
              <UTextarea
                v-model="candidate.translation"
                :rows="1"
                autoresize
                size="lg"
                class="w-full"
                placeholder="Перевод"
                :aria-label="`Перевод: ${candidate.text}`"
                :maxlength="LEXEME_TRANSLATION_MAX"
                :disabled="saving"
                :color="translationInvalid(candidate) ? 'error' : undefined"
              />
              <p
                v-if="translationInvalid(candidate)"
                class="text-xs text-error"
                role="alert"
              >
                Без перевода слово не добавить
              </p>
            </div>

            <UTextarea
              v-model="candidate.context"
              :rows="1"
              autoresize
              size="lg"
              class="w-full"
              :placeholder="contextPlaceholder"
              :aria-label="`${contextPlaceholder}: ${candidate.text}`"
              :maxlength="LEXEME_CONTEXT_MAX"
              :disabled="saving"
            />

            <p v-if="candidate.deleted" class="text-xs text-muted">
              Слово было в словаре — добавление вернёт его вместе с карточками.
            </p>
          </div>
        </li>
      </ul>

      <UAlert
        v-if="saveError"
        class="shrink-0"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        title="Сохранилось не всё"
        :description="saveError"
        role="alert"
      />

      <div class="flex shrink-0 flex-wrap items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          label="Отмена"
          :disabled="saving"
          @click="emit('cancel')"
        />
        <UButton
          size="lg"
          icon="i-lucide-book-plus"
          :loading="saving"
          :disabled="!canSave"
          @click="emit('save')"
        >
          Добавить выбранные ({{ selected }})
        </UButton>
      </div>
    </template>
  </div>
</template>
