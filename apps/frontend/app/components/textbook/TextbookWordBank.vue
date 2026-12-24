<script setup lang="ts">
/**
 * Банк слов учебникового упражнения (вид `bank`, D32, шаг 10.2b).
 *
 * Слова — кнопки-чипы: тап выбирает слово (тап по выбранному снимает выбор),
 * после чего тап по пропуску ставит его (`TextbookGap`). На компьютере слово
 * ещё и перетаскивается в пропуск — обычный HTML5 DnD без библиотек: на
 * `dragstart` в `dataTransfer` кладётся индекс слова в банке (`text/plain`), а
 * слот-пропуск читает его на `drop`.
 *
 * Слово расходуется (`used`): занятое слово в банке недоступно и подписано
 * «уже использовано». Возврат — нажатием по заполненному пропуску (или
 * `Backspace` на странице): слово снова становится доступным.
 *
 * Состояние выбора живёт на странице: банк только показывает и сообщает о
 * действиях, поэтому он же стоит на витрине `/design` с готовыми пропсами.
 * Выбранное слово — плотная подложка акцента (`bg-primary-soft`), а не
 * полупрозрачная (`DESIGN.md` §2: на панели `bg-primary/10` в тёмной теме даёт
 * 4.2:1 при норме 4.5:1).
 */
const props = withDefaults(
  defineProps<{
    /** Слова банка — в том порядке, в каком их сохранили. */
    words: string[];
    /** Индекс выбранного слова (тап-постановка) или `null`. */
    selected: number | null;
    /** Индексы уже расставленных в пропуски слов — они недоступны. */
    used: number[];
    /** Идёт отправка: банк недоступен, но выбор сохраняется. */
    disabled?: boolean;
  }>(),
  { disabled: false },
);

const emit = defineEmits<{
  /** Тап по слову: выбрать или снять выбор. */
  select: [index: number];
  /** Начало перетаскивания слова (индекс в банке). */
  dragStart: [index: number];
  /** Перетаскивание закончилось (успешно или нет). */
  dragEnd: [];
}>();

const selectedWord = computed(() =>
  props.selected !== null ? (props.words[props.selected] ?? '') : '',
);

/** Подсказка словами: следующий шаг зависит от выбранного слова. */
const hint = computed(() => {
  if (props.selected !== null) {
    return `Выбрано слово «${selectedWord.value}» — нажмите на пропуск, чтобы поставить его.`;
  }
  if (props.words.length > 0 && props.used.length >= props.words.length) {
    return 'Все слова расставлены. Нажмите по заполненному пропуску, чтобы вернуть слово в банк.';
  }
  return 'Нажмите слово, затем пропуск — или перетащите слово в пропуск на компьютере.';
});

function isSelected(index: number): boolean {
  return props.selected === index;
}

function isUsed(index: number): boolean {
  return props.used.includes(index);
}

/** Выбранное слово — плотная подложка акцента (как активный пункт рейла). */
function chipClass(index: number): string[] {
  const classes = ['max-lg:min-h-9'];
  if (isSelected(index)) classes.push('bg-primary-soft accent-on-soft font-medium');
  return classes;
}

/** `aria-label` говорит, что слово уже занято: «серое» не единственный признак. */
function chipLabel(index: number): string {
  const word = props.words[index] ?? '';
  return isUsed(index) ? `Слово «${word}» — уже использовано` : `Слово «${word}»`;
}

function onDragStart(index: number, event: DragEvent): void {
  if (props.disabled || isUsed(index)) {
    event.preventDefault();
    return;
  }
  event.dataTransfer?.setData('text/plain', String(index));
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  emit('dragStart', index);
}
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Банк слов">
      <UButton
        v-for="(word, index) in words"
        :key="`word-${index}`"
        type="button"
        size="lg"
        :color="isSelected(index) ? 'primary' : 'neutral'"
        variant="outline"
        draggable="true"
        :aria-pressed="isSelected(index)"
        :aria-label="chipLabel(index)"
        :class="chipClass(index)"
        :disabled="disabled || isUsed(index)"
        @click="emit('select', index)"
        @dragstart="onDragStart(index, $event)"
        @dragend="emit('dragEnd')"
      >
        {{ word }}
      </UButton>
    </div>

    <p class="text-sm text-muted">{{ hint }}</p>
  </div>
</template>
