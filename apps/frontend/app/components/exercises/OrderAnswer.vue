<script setup lang="ts">
/**
 * Примитив `order` — сборка предложения из перемешанных слов.
 *
 * Слова приходят с сервера в перемешанном порядке (`prompt.words`), эталона в
 * задании нет: сервер сравнивает **последовательность** слов, поэтому клиент не
 * угадывает правильный порядок, а только собирает ответ.
 *
 * Ответ хранится строкой в `index.vue` (как и остальные примитивы), а выбранные
 * слова восстанавливаются из неё: индексы берутся по первому свободному
 * совпадению, поэтому повторяющиеся слова («the … the») не ломают состояние.
 * Клик по слову в собранном предложении возвращает его назад, `Backspace`
 * убирает последнее (обработчик — на странице, `defineShortcuts`).
 *
 * Кнопки — `type="button"`: рендерер лежит внутри `<form>` страницы, и без
 * явного типа клик по слову отправлял бы форму вместо выбора.
 */
const props = withDefaults(
  defineProps<{
    /** Слова предложения в перемешанном порядке. */
    words: string[];
    /** Собранный ответ: выбранные слова через пробел. */
    modelValue: string;
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{ 'update:modelValue': [value: string] }>();

/** Индексы уже поставленных слов — восстановлены из строки ответа. */
const picked = computed<number[]>(() => {
  const used = new Set<number>();
  const result: number[] = [];

  for (const word of props.modelValue.split(' ').filter(Boolean)) {
    const index = props.words.findIndex((item, position) => !used.has(position) && item === word);
    if (index < 0) continue;
    used.add(index);
    result.push(index);
  }

  return result;
});

/** Что ещё не поставлено — эти слова показываются вразброс. */
const available = computed(() =>
  props.words
    .map((word, index) => ({ word, index }))
    .filter(({ index }) => !picked.value.includes(index)),
);

function emitWords(indexes: number[]): void {
  emit('update:modelValue', indexes.map((index) => props.words[index] ?? '').join(' '));
}

function pick(index: number): void {
  if (props.disabled || picked.value.includes(index)) return;
  emitWords([...picked.value, index]);
}

function unpick(index: number): void {
  if (props.disabled) return;
  emitWords(picked.value.filter((value) => value !== index));
}
</script>

<template>
  <div class="space-y-3">
    <!-- Собранное предложение: строка панели, слова переносятся на 390. -->
    <div class="surface-row flex min-h-12 flex-wrap items-center gap-2 p-2">
      <UButton
        v-for="index in picked"
        :key="`picked-${index}`"
        type="button"
        color="primary"
        variant="outline"
        size="lg"
        :disabled="disabled"
        @click="unpick(index)"
      >
        <span class="flex items-center gap-1.5">
          <span class="break-words">{{ words[index] }}</span>
          <UIcon name="i-lucide-x" class="size-4 shrink-0" aria-hidden="true" />
        </span>
      </UButton>

      <p v-if="picked.length === 0" class="px-1 py-1.5 text-sm text-muted">
        Нажимайте слова по порядку — предложение собирается здесь.
      </p>
    </div>

    <!-- Перемешанные слова: клик ставит слово в конец предложения. -->
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Слова предложения">
      <UButton
        v-for="{ word, index } in available"
        :key="`word-${index}`"
        type="button"
        color="neutral"
        variant="outline"
        size="lg"
        :disabled="disabled"
        @click="pick(index)"
      >
        <span class="break-words">{{ word }}</span>
      </UButton>
    </div>
  </div>
</template>
