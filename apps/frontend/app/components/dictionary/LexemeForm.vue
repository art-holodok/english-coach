<script setup lang="ts">
import {
  LEXEME_CONTEXT_MAX,
  LEXEME_TEXT_MAX,
  LEXEME_TRANSLATION_MAX,
} from '~/utils/dictionary';
import type { Lexeme } from '~/utils/lexemes';

/**
 * Форма слова: слово/фраза, перевод, контекст.
 *
 * Одна форма на два случая — добавить и изменить. В правке слово показано
 * текстом без поля: `text` — identity записи (по нему ищутся дубликаты и
 * строятся карточки), поэтому смена слова это «удалить и добавить», а не правка.
 *
 * Валидация на месте (те же пределы, что у API): пустое слово, пустой перевод и
 * превышение длины видны до отправки, а не после 400. Кнопка «Сохранить» активна
 * только когда всё в порядке — но сервер всё равно перепроверит: клиент не
 * источник правды.
 *
 * Презентационная: сохранение делает страница (запрос, тосты, дубликаты) —
 * поэтому форма годится и для диалога, и для витрины `/design`.
 */
const props = withDefaults(
  defineProps<{
    mode?: 'create' | 'edit';
    /** Слово, которое правим (в режиме `edit`). */
    lexeme?: Lexeme | null;
    /** Идёт запрос сохранения. */
    saving?: boolean;
    /** Текст ошибки с сервера (сеть/валидация). */
    error?: string | null;
  }>(),
  { mode: 'create', lexeme: null, saving: false, error: null },
);

const emit = defineEmits<{
  submit: [payload: { text: string; translation: string; context: string }];
  cancel: [];
}>();

const text = ref('');
const translation = ref('');
const context = ref('');

/**
 * «Поле трогали» — первый ввод или blur. Пока поле не тронуто, его ошибку не
 * показываем: пустая форма не должна быть красной с первого кадра.
 */
const touched = reactive({ text: false, translation: false, context: false });
/** Была попытка сохранить: тогда ошибки видны у всех полей, даже нетронутых. */
const submitAttempted = ref(false);

function touch(field: keyof typeof touched): void {
  touched[field] = true;
}

/** Заполняем поля при открытии и при смене правимого слова. */
watch(
  () => [props.mode, props.lexeme?.id] as const,
  () => {
    text.value = props.lexeme?.text ?? '';
    translation.value = props.lexeme?.translation ?? '';
    context.value = props.lexeme?.context ?? '';
    touched.text = false;
    touched.translation = false;
    touched.context = false;
    submitAttempted.value = false;
  },
  { immediate: true },
);

const isEdit = computed(() => props.mode === 'edit');

const trimmedText = computed(() => text.value.trim());
const trimmedTranslation = computed(() => translation.value.trim());
const trimmedContext = computed(() => context.value.trim());

/*
 * Валидация и показ ошибок — разное. `textProblem`/`translationProblem` —
 * фактическая проверка (по ней же считается доступность «Сохранить»);
 * `textError`/`translationError` — то, что видит пользователь: только после
 * того, как поле тронули, или после попытки сохранить. Иначе пустая форма
 * «красная» с порога и выглядит как поломка.
 */
const textProblem = computed(() => {
  if (!trimmedText.value) return 'Введите слово или фразу';
  if (trimmedText.value.length > LEXEME_TEXT_MAX) {
    return `До ${LEXEME_TEXT_MAX} символов — дальше это уже не слово и не фраза`;
  }
  return undefined;
});

const translationProblem = computed(() => {
  if (!trimmedTranslation.value) return 'Без перевода нечего спрашивать';
  if (trimmedTranslation.value.length > LEXEME_TRANSLATION_MAX) {
    return `Перевод — до ${LEXEME_TRANSLATION_MAX} символов`;
  }
  return undefined;
});

const contextProblem = computed(() =>
  trimmedContext.value.length > LEXEME_CONTEXT_MAX
    ? `Контекст — до ${LEXEME_CONTEXT_MAX} символов`
    : undefined,
);

const textError = computed(() =>
  touched.text || submitAttempted.value ? textProblem.value : undefined,
);

const translationError = computed(() =>
  touched.translation || submitAttempted.value
    ? translationProblem.value
    : undefined,
);

const contextError = computed(() =>
  touched.context || submitAttempted.value ? contextProblem.value : undefined,
);

const valid = computed(
  () =>
    !textProblem.value && !translationProblem.value && !contextProblem.value,
);

const canSubmit = computed(() => valid.value && !props.saving);

function submit(): void {
  // Enter в поле отправляет форму даже с неактивной кнопкой — тогда показываем
  // ошибки всех полей: пользователь уже попробовал сохранить.
  submitAttempted.value = true;
  if (!canSubmit.value) return;
  emit('submit', {
    text: trimmedText.value,
    translation: trimmedTranslation.value,
    context: trimmedContext.value,
  });
}
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="submit">
    <UFormField
      v-if="isEdit"
      label="Слово"
      name="lexeme-text-readonly"
      description="Слово не меняется: удалите его и добавьте заново, если нужно другое"
    >
      <p class="text-base font-medium break-words text-highlighted">{{ lexeme?.text }}</p>
    </UFormField>

    <UFormField
      v-else
      label="Слово или фраза"
      name="lexeme-text"
      required
      :description="`До ${LEXEME_TEXT_MAX} символов. Можно чанк: «look forward to»`"
      :error="textError"
    >
      <UInput
        v-model="text"
        size="lg"
        class="w-full"
        placeholder="look forward to"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        :maxlength="LEXEME_TEXT_MAX"
        @update:model-value="touch('text')"
        @blur="touch('text')"
      />
    </UFormField>

    <UFormField
      label="Перевод"
      name="lexeme-translation"
      required
      :description="`До ${LEXEME_TRANSLATION_MAX} символов — коротко, без статьи словаря`"
      :error="translationError"
    >
      <UTextarea
        v-model="translation"
        :rows="2"
        size="lg"
        class="w-full"
        placeholder="ждать с нетерпением"
        :maxlength="LEXEME_TRANSLATION_MAX"
        @update:model-value="touch('translation')"
        @blur="touch('translation')"
      />
    </UFormField>

    <UFormField
      label="Контекст"
      name="lexeme-context"
      :description="`Необязательно: предложение, в котором встретилось слово (до ${LEXEME_CONTEXT_MAX})`"
      :error="contextError"
    >
      <UTextarea
        v-model="context"
        :rows="3"
        size="lg"
        class="w-full"
        placeholder="I look forward to hearing from you."
        :maxlength="LEXEME_CONTEXT_MAX"
        @update:model-value="touch('context')"
        @blur="touch('context')"
      />
    </UFormField>

    <UAlert
      v-if="error"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Не сохранилось"
      :description="error"
      role="alert"
    />

    <div class="flex flex-wrap items-center justify-end gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        label="Отмена"
        :disabled="saving"
        @click="emit('cancel')"
      />
      <UButton
        type="submit"
        size="lg"
        icon="i-lucide-check"
        :loading="saving"
        :disabled="!canSubmit"
      >
        {{ isEdit ? 'Сохранить' : 'Добавить слово' }}
      </UButton>
    </div>
  </form>
</template>
