<script setup lang="ts">
import {
  TEXTBOOK_INSTRUCTION_MAX,
  TEXTBOOK_SOURCE_MAX,
  TEXTBOOK_TITLE_MAX,
  textbookBlankNumbers,
  textbookBlanksTotal,
  textbookCountsLabel,
  type TextbookItem,
} from '~/utils/textbook';

/**
 * Предпросмотр черновика учебникового упражнения после разбора текста моделью
 * (`POST /api/textbook-exercises/parse`, D32, шаг 10.2b).
 *
 * Черновик **ещё не сохранён**: сервер отдал то, как модель разбила текст на
 * пункты и пропуски, и владелец сверяет разбор до записи в библиотеку.
 * Название, источник и задание можно поправить здесь же — они уходят в
 * `POST /api/textbook-exercises` (`PATCH` — у конструктора 10.3).
 *
 * Эталоны показаны **бледным прямо в пропусках** (и подписаны как «эталон»
 * для скринридера): именно их правильность владелец и проверяет. Доп. варианты
 * (`alternatives`) — строкой под пунктом: «Пропуск 3: ещё верно — «was»».
 * Номера пропусков сквозные по упражнению — те же, что будут на прохождении.
 *
 * Форма ничего не отправляет сама: `save` уходит странице, ошибка сервера
 * приходит пропом `saveError` и показывается алертом (текст сервера несёт
 * названия полей и цифры).
 */
const title = defineModel<string>('title', { required: true });
const source = defineModel<string>('source', { required: true });
const instruction = defineModel<string>('instruction', { required: true });

const props = withDefaults(
  defineProps<{
    /** Пункты черновика с эталонами. */
    items: TextbookItem[];
    /** Банк слов (вид `bank`) или `null` — ввод с клавиатуры. */
    bank: string[] | null;
    /** Идёт сохранение. */
    saving?: boolean;
    /** Ошибка сохранения (`UAlert`). */
    saveError?: string | null;
    /** Можно сохранять: есть название и хотя бы один пункт. */
    canSave?: boolean;
  }>(),
  { saving: false, saveError: null, canSave: false },
);

const emit = defineEmits<{ save: [] }>();

/** Номера пропусков по всему упражнению — как на прохождении. */
const numbers = computed(() => textbookBlankNumbers(props.items));

/** Счётчики упражнения словами. */
const countsLabel = computed(() =>
  textbookCountsLabel(props.items.length, textbookBlanksTotal(props.items)),
);

/**
 * Доп. варианты эталона — строкой под пунктом: «Пропуск 3: ещё верно — «was»».
 * Каждый ряд `alternatives` включает сам эталон первым, поэтому его пропускаем.
 */
function alternativesLine(item: TextbookItem, itemIndex: number): string {
  const rows = item.alternatives ?? [];
  const parts: string[] = [];
  rows.forEach((row, blankIndex) => {
    const extras = (row ?? []).slice(1).filter((variant) => String(variant).trim().length > 0);
    if (extras.length === 0) return;
    const number = numbers.value[itemIndex]?.[blankIndex] ?? blankIndex + 1;
    parts.push(`Пропуск ${number}: ещё верно — ${extras.map((variant) => `«${variant}»`).join(', ')}`);
  });
  return parts.join(' · ');
}
</script>

<template>
  <section class="space-y-4" aria-labelledby="textbook-draft-title">
    <div class="space-y-3">
      <p id="textbook-draft-title" class="text-xs uppercase tracking-wider text-muted">
        Проверьте разбор
      </p>
      <p class="text-sm text-muted">
        Название, источник и задание можно поправить. Эталоны показаны бледным прямо в
        пропусках — сверьте, что модель поняла упражнение правильно.
      </p>

      <UFormField label="Название" name="textbook-title" required>
        <UInput
          v-model="title"
          size="lg"
          class="w-full"
          :maxlength="TEXTBOOK_TITLE_MAX"
          autocomplete="off"
        />
      </UFormField>

      <div class="grid gap-3 md:grid-cols-2">
        <UFormField
          label="Источник"
          name="textbook-source"
          description="Откуда упражнение — например, «Murphy Unit 5»"
        >
          <UInput
            v-model="source"
            size="lg"
            class="w-full"
            :maxlength="TEXTBOOK_SOURCE_MAX"
            autocomplete="off"
            placeholder="Murphy Unit 5"
          />
        </UFormField>

        <UFormField label="Задание" name="textbook-instruction">
          <UInput
            v-model="instruction"
            size="lg"
            class="w-full"
            :maxlength="TEXTBOOK_INSTRUCTION_MAX"
            autocomplete="off"
            placeholder="Поставьте глагол в нужную форму"
          />
        </UFormField>
      </div>
    </div>

    <!-- Банк слов: вид упражнения определяет сам банк (непустой → `bank`) -->
    <div v-if="bank && bank.length" class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">
        Банк слов — слова перетаскиваются в пропуски
      </p>
      <ul class="flex flex-wrap gap-2" aria-label="Банк слов">
        <li
          v-for="(word, index) in bank"
          :key="`bank-${index}`"
          class="surface-row px-3 py-1 text-sm break-words text-highlighted"
        >
          {{ word }}
        </li>
      </ul>
    </div>
    <p v-else class="text-sm text-muted">
      Банка слов нет — слова вписываются в пропуски с клавиатуры.
    </p>

    <!-- Пункты с пропусками и эталонами -->
    <div class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">Пункты · {{ countsLabel }}</p>
      <ol class="space-y-2">
        <li
          v-for="(item, itemIndex) in items"
          :key="item.id || `item-${itemIndex}`"
          class="surface-row space-y-1 p-3"
        >
          <p class="break-words text-base leading-relaxed text-highlighted">
            <span class="mr-1 text-muted">{{ itemIndex + 1 }}.</span>
            <template v-for="(segment, segIndex) in item.segments" :key="`seg-${segIndex}`">
              <span>{{ segment }}</span>
              <!-- Эталон бледным прямо в пропуске: владелец сверяет разбор до сохранения.
                   «Эталон» и номер пропуска — словами для скринридера (`sr-only`), а не
                   `aria-label` на `span`: на обычном `span` он запрещён (§ axe `aria-prohibited-attr`). -->
              <span
                v-if="segIndex < item.answers.length"
                class="mx-1 inline-block min-w-16 max-w-full rounded-md border-b-2 border-default px-1 text-center align-baseline text-sm break-words italic text-muted"
              ><span class="sr-only">Пропуск {{ numbers[itemIndex]?.[segIndex] ?? segIndex + 1 }}, эталон: </span>{{ item.answers[segIndex] }}</span>
            </template>
          </p>
          <p v-if="alternativesLine(item, itemIndex)" class="break-words text-sm text-muted">
            {{ alternativesLine(item, itemIndex) }}
          </p>
        </li>
      </ol>
    </div>

    <UAlert
      v-if="saveError"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Упражнение не сохранилось"
      :description="saveError"
      role="alert"
    />

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        size="lg"
        icon="i-lucide-save"
        :loading="saving"
        :disabled="!canSave || saving"
        @click="emit('save')"
      >
        Сохранить упражнение
      </UButton>
      <span class="text-sm text-muted">
        После сохранения упражнение откроется для прохождения.
      </span>
    </div>
  </section>
</template>
