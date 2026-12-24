<script setup lang="ts">
import { TEXTBOOK_ANSWER_MAX, type TextbookBlankResult } from '~/utils/textbook';

/**
 * Пропуск в предложении учебникового упражнения (D32, шаг 10.2b).
 *
 * Один компонент на три состояния пропуска — чтобы они выглядели одинаково на
 * экране прохождения и на витрине `/design`:
 *
 *  - `typing` — `<input>` прямо в строке предложения (`aria-label` «Пропуск N»,
 *    `text-base` = 16px, поэтому на телефоне нет зума при фокусе). Ширина —
 *    по числу символов (`:size`), длинные слова не вылезают за экран;
 *  - `bank` — слот-кнопка: пустой (пунктирная линия и «…»), цель для тапа
 *    (`target` — слово в банке выбрано или его тащат над слотом) и заполненный
 *    словом. Клик по заполненному возвращает слово в банк (`activate`);
 *    `dropWord` приносит индекс слова из банка при перетаскивании;
 *  - разбор (`result` приходит из `POST /:id/attempt`) — статичный текст:
 *    верный пропуск зелёный с галочкой, неверный красный, а рядом эталон.
 *    Клиент ничего не проверяет — `correct`/`given`/`expected` присылает сервер.
 *
 * Кликабельная зона на телефоне — не меньше 36×36 (`min-h-9` у входа и слота):
 * зону проверяет `design-check` (`DESIGN.md` §5).
 */
const props = withDefaults(
  defineProps<{
    /** Что вписано/поставлено в пропуск (в разборе не используется — там `result.given`). */
    modelValue: string;
    /** Номер пропуска в упражнении (с единицы) — из него подпись «Пропуск N». */
    number: number;
    /** Режим упражнения: ввод с клавиатуры или слово из банка. */
    mode: 'typing' | 'bank';
    /** Разбор попытки для этого пропуска; `null` — упражнение ещё не проверяли. */
    result?: TextbookBlankResult | null;
    /** Банк: слово выбрано — пустой слот подсвечен как цель для тапа. */
    target?: boolean;
    /** Банк: слово тащат прямо над этим слотом (desktop drag-and-drop). */
    dragOver?: boolean;
    /** Идёт отправка: поля и слоты недоступны, но ответы не теряются. */
    disabled?: boolean;
  }>(),
  { result: null, target: false, dragOver: false, disabled: false },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  /** Банк: тап/Enter по слоту — поставить выбранное слово или вернуть слово в банк. */
  activate: [];
  /** Банк: на слот бросили слово — индекс слова в банке. */
  dropWord: [wordIndex: number];
  /** Банк: слово тащат над слотом. */
  dragEnter: [];
  /** Банк: слово увезли со слота. */
  dragLeave: [];
}>();

/** Разбор: показываем итог сервера, а не то, что осталось в поле. */
const review = computed(() => props.result !== null && props.result !== undefined);
const correct = computed(() => props.result?.correct === true);
const given = computed(() =>
  review.value ? String(props.result?.given ?? '').trim() : String(props.modelValue ?? '').trim(),
);
const expected = computed(() => String(props.result?.expected ?? '').trim());
const filled = computed(() => given.value.length > 0);

/** Подпись пропуска — одна на поле ввода, слот и скринридер. */
const ariaLabel = computed(() => `Пропуск ${props.number}`);

/** Ширина поля ввода по числу символов (`:size`, а не фиксированный `w-*`). */
const inputSize = computed(() => Math.min(26, Math.max(6, props.modelValue.length + 2)));

/** Классы слота банка: обычный → цель для тапа → заполненный словом. */
const slotClass = computed(() => {
  if (filled.value) return 'border-primary bg-primary-soft accent-on-soft font-medium';
  if (props.target || props.dragOver) return 'border-primary text-muted ring-2 ring-primary/40';
  return 'border-default text-muted';
});

/** Что произойдёт по нажатию — словами: цвет не единственный носитель смысла. */
const slotAriaLabel = computed(() => {
  if (filled.value) return `${ariaLabel.value}: ${given.value} — нажмите, чтобы вернуть слово в банк`;
  if (props.target || props.dragOver) {
    return `${ariaLabel.value} — пусто, нажмите, чтобы поставить выбранное слово`;
  }
  return `${ariaLabel.value} — пусто`;
});

function onInput(event: Event): void {
  const target = event.target as HTMLInputElement | null;
  emit('update:modelValue', target?.value ?? '');
}

/**
 * Слово тащат из банка через HTML5 DnD: на `drop` в `dataTransfer` лежит индекс
 * слова в банке (`text/plain`). Мусор/пустое — молча игнорируем.
 */
function onDrop(event: DragEvent): void {
  const raw = event.dataTransfer?.getData('text/plain') ?? '';
  const wordIndex = Number.parseInt(raw, 10);
  if (Number.isInteger(wordIndex) && wordIndex >= 0) emit('dropWord', wordIndex);
}
</script>

<template>
  <!-- Разбор после проверки: вердикт сервера цветом + иконкой, эталон рядом с ошибкой.
       `sr-only` дублирует вердикт словами — цвет не единственный носитель смысла. -->
  <span v-if="review" class="mx-1 inline-block max-w-full align-baseline">
    <span
      class="inline-block min-w-16 max-w-full rounded-md border-b-2 px-1 text-center align-baseline font-medium break-words"
      :class="correct ? 'border-success text-success' : 'border-error text-error'"
    >{{ given || '—' }}</span>

    <template v-if="correct">
      <UIcon
        name="i-lucide-circle-check"
        class="ml-1 size-4 align-text-bottom text-success"
        aria-hidden="true"
      />
      <span class="sr-only">— верно</span>
    </template>
    <template v-else>
      <span
        class="ml-1 inline-block max-w-full align-baseline text-sm font-medium break-words text-success"
      >→ {{ expected || '—' }}</span>
      <span class="sr-only">— неверно, верно: {{ expected || '—' }}</span>
    </template>
  </span>

  <!-- Ввод: `<input>` в строке предложения, 16px на телефоне (без зума при фокусе). -->
  <input
    v-else-if="mode === 'typing'"
    :value="modelValue"
    type="text"
    class="mx-1 inline-block h-9 min-w-24 max-w-full rounded-md border border-default bg-default px-2 text-base text-highlighted shadow-sm placeholder:text-dimmed focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none disabled:opacity-75"
    :size="inputSize"
    :aria-label="ariaLabel"
    :maxlength="TEXTBOOK_ANSWER_MAX"
    :disabled="disabled"
    autocomplete="off"
    autocapitalize="off"
    spellcheck="false"
    placeholder="…"
    @input="onInput"
  >

  <!-- Банк: слот-кнопка. Тап — поставить выбранное слово или вернуть слово в банк;
       desktop — слово можно перетащить (HTML5 DnD, без библиотек). -->
  <button
    v-else
    type="button"
    class="mx-1 inline-block min-h-9 min-w-16 max-w-full rounded-md border-b-2 px-2 align-baseline text-center break-words focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-75"
    :class="slotClass"
    :aria-label="slotAriaLabel"
    :disabled="disabled"
    @click="emit('activate')"
    @dragenter.prevent="emit('dragEnter')"
    @dragover.prevent="emit('dragEnter')"
    @dragleave="emit('dragLeave')"
    @drop.prevent="onDrop"
  >
    {{ given || '…' }}
  </button>
</template>
