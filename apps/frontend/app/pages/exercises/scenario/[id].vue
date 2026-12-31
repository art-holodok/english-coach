<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { newAttemptId } from '~/utils/exercises';
import {
  textbookBlankNumbers,
  textbookBlanksTotal,
  textbookCountsLabel,
  textbookRemainingLabel,
  type TextbookBlankResult,
} from '~/utils/textbook';
import {
  SCENARIO_STAGE_HINTS,
  SCENARIO_STAGE_LABELS,
  SCENARIO_STAGE_TYPES,
  scenarioAllChunkIds,
  scenarioAttemptErrorText,
  scenarioBank,
  scenarioChunkGap,
  scenarioChunkMethodLabel,
  scenarioChunkResultsByItem,
  scenarioRemainingLabel,
  scenarioStage,
  type ScenarioAttemptResult,
  type ScenarioChunkResult,
  type ScenarioItemView,
  type ScenarioView,
} from '~/utils/scenario';

/**
 * /exercises/scenario/:id — прохождение сценария упражнения (D32, этап 10.3).
 *
 * Три шага на одних и тех же предложениях:
 *  1. `bank_fill` — пропуски + банк слов (переиспользуются `TextbookWordBank`,
 *     `TextbookSentence`, `TextbookGap`): слово ставится тапом «слово → пропуск»
 *     или перетаскиванием на компьютере; «Проверить» ведёт дальше, когда все
 *     пропуски заполнены.
 *  2. `chunk_pick` — те же предложения с подсвеченными чанками; по умолчанию
 *     отмечены все незнакомые, тап/Enter переключает, «Дальше» ведёт к шагу 3.
 *  3. `chunk_gap` — на месте отмеченных чанков пропуски, ввод; «Проверить»
 *     отправляет **один** `POST /:id/attempt` с `attemptId` и всеми ответами.
 *     Сервер проверяет `bank_fill` точно (нормализация как в 10.2), а для
 *     несовпавших чанков зовёт модель (`chunk_grade`); разбор и итог
 *     «Верно N из M · P%» показывают ответ сервера.
 *
 * Ошибка сети на проверке: ответы не теряются, повтор уходит с тем же
 * `attemptId`. «Ещё раз» сбрасывает на шаг 1 с новым `attemptId`.
 */
definePageMeta({ middleware: ['auth', 'shell'] });

const route = useRoute();
const api = useApi();
const { title: brandTitle } = useBranding();

const scenarioId = Number(route.params.id);
if (!Number.isInteger(scenarioId) || scenarioId <= 0) {
  throw createError({ statusCode: 404, statusMessage: 'Сценарий не найден' });
}

const { data, status, refresh, error: fetchError } = await useAsyncData<ScenarioView | null>(
  `scenario-exercise:${scenarioId}`,
  () => api.request<ScenarioView>(`/scenario-exercises/${scenarioId}`),
  { default: () => null },
);

const scenario = computed(() => data.value);
const items = computed<ScenarioItemView[]>(() => scenario.value?.items ?? []);
const bank = computed<string[]>(() => (scenario.value ? scenarioBank(scenario.value.stages) : []));
const isBank = computed(() => bank.value.length > 0);
const mode = computed<'bank' | 'typing'>(() => (isBank.value ? 'bank' : 'typing'));

const numbers = computed(() => textbookBlankNumbers(items.value));
const totalBlanks = computed(() => textbookBlanksTotal(items.value));
const countsLabel = computed(() => textbookCountsLabel(items.value.length, totalBlanks.value));

useHead({
  title: computed(() => `${scenario.value?.title || 'Сценарий'} · Упражнения · ${brandTitle.value}`),
});

const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});
const loadError = computed(() => {
  if (status.value !== 'error' || loaded.value) return null;
  return (fetchError.value as any)?.data?.message || 'Сценарий не загрузился';
});

/* ───────────────────────── состояние прохождения ───────────────────────── */

const step = ref<1 | 2 | 3>(1);
const attempt = ref<ScenarioAttemptResult | null>(null);
const submitting = ref(false);
const submitError = ref<string | null>(null);
const attemptId = ref(newAttemptId());

const answers = ref<Record<string, string[]>>({});
const placed = ref<Record<string, number>>({});
const selectedWord = ref<number | null>(null);
const dragOverKey = ref<string | null>(null);
const draggedWord = ref<number | null>(null);

const pickedChunks = ref<string[]>([]);
const chunkAnswers = ref<Record<string, string>>({});

function slotKey(itemId: string, blankIndex: number): string {
  return `${itemId}:${blankIndex}`;
}

function resetBankAnswers(): void {
  const map: Record<string, string[]> = {};
  for (const item of items.value) {
    map[item.id] = Array.from({ length: Math.max(0, item.segments.length - 1) }, () => '');
  }
  answers.value = map;
  placed.value = {};
  selectedWord.value = null;
  dragOverKey.value = null;
  draggedWord.value = null;
}

function resetAll(): void {
  step.value = 1;
  attempt.value = null;
  submitError.value = null;
  attemptId.value = newAttemptId();
  pickedChunks.value = scenarioAllChunkIds(items.value);
  chunkAnswers.value = {};
  resetBankAnswers();
}

watch(
  () => scenario.value?.id,
  () => {
    resetAll();
  },
  { immediate: true },
);

/* ───────────────────────── шаг 1: bank_fill ───────────────────────── */

const usedWords = computed(() => Object.values(placed.value));

function setItemAnswers(itemId: string, next: string[]): void {
  answers.value = { ...answers.value, [itemId]: next };
}

function applyPlaced(nextPlaced: Record<string, number>): void {
  placed.value = nextPlaced;
  const map: Record<string, string[]> = {};
  for (const item of items.value) {
    const count = Math.max(0, item.segments.length - 1);
    const row = Array.from({ length: count }, () => '');
    for (let index = 0; index < count; index += 1) {
      const wordIndex = nextPlaced[slotKey(item.id, index)];
      if (wordIndex !== undefined) row[index] = bank.value[wordIndex] ?? '';
    }
    map[item.id] = row;
  }
  answers.value = map;
}

function placeWord(itemId: string, blankIndex: number, wordIndex: number): void {
  if (attempt.value || submitting.value || step.value !== 1) return;
  if (bank.value[wordIndex] === undefined) return;
  const key = slotKey(itemId, blankIndex);
  const next: Record<string, number> = {};
  for (const [otherKey, otherWord] of Object.entries(placed.value)) {
    if (otherWord === wordIndex) continue;
    next[otherKey] = otherWord;
  }
  next[key] = wordIndex;
  applyPlaced(next);
  selectedWord.value = null;
  dragOverKey.value = null;
}

function returnWord(itemId: string, blankIndex: number): void {
  if (attempt.value || submitting.value) return;
  const key = slotKey(itemId, blankIndex);
  if (placed.value[key] === undefined) return;
  const next = { ...placed.value };
  delete next[key];
  applyPlaced(next);
  selectedWord.value = null;
}

function returnLastWord(): void {
  if (!isBank.value || attempt.value || submitting.value || step.value !== 1) return;
  if (Object.keys(placed.value).length === 0) return;
  let lastKey: string | null = null;
  for (const item of items.value) {
    for (let index = 0; index < Math.max(0, item.segments.length - 1); index += 1) {
      const key = slotKey(item.id, index);
      if (placed.value[key] !== undefined) lastKey = key;
    }
  }
  if (!lastKey) return;
  const next = { ...placed.value };
  delete next[lastKey];
  applyPlaced(next);
  selectedWord.value = null;
}

function selectWord(wordIndex: number): void {
  if (attempt.value || submitting.value) return;
  if (usedWords.value.includes(wordIndex)) return;
  selectedWord.value = selectedWord.value === wordIndex ? null : wordIndex;
}

function onSlotActivate(itemId: string, blankIndex: number): void {
  if (attempt.value || submitting.value) return;
  if (selectedWord.value !== null) {
    placeWord(itemId, blankIndex, selectedWord.value);
    return;
  }
  if (placed.value[slotKey(itemId, blankIndex)] !== undefined) {
    returnWord(itemId, blankIndex);
  }
}

function onDropWord(itemId: string, blankIndex: number, wordIndex: number): void {
  dragOverKey.value = null;
  draggedWord.value = null;
  placeWord(itemId, blankIndex, wordIndex);
}

function onHoverSlot(itemId: string, blankIndex: number): void {
  if (draggedWord.value === null) return;
  dragOverKey.value = slotKey(itemId, blankIndex);
}

function onLeaveSlot(itemId: string, blankIndex: number): void {
  if (dragOverKey.value === slotKey(itemId, blankIndex)) dragOverKey.value = null;
}

function onDragStart(wordIndex: number): void {
  draggedWord.value = wordIndex;
  selectedWord.value = null;
}

function onDragEnd(): void {
  draggedWord.value = null;
  dragOverKey.value = null;
}

function dragOverIndex(itemId: string): number | null {
  const key = dragOverKey.value;
  if (!key) return null;
  const [keyItem, blank] = key.split(':');
  if (keyItem !== itemId) return null;
  const index = Number(blank);
  return Number.isInteger(index) ? index : null;
}

const bankFilled = computed(() =>
  items.value.reduce(
    (sum, item) =>
      sum + (answers.value[item.id] ?? []).filter((value) => String(value ?? '').trim().length > 0).length,
    0,
  ),
);
const bankMissing = computed(() => Math.max(0, totalBlanks.value - bankFilled.value));
const canGoChunkPick = computed(
  () => !submitting.value && (totalBlanks.value === 0 || bankMissing.value === 0),
);

function goChunkPick(): void {
  if (!canGoChunkPick.value) return;
  step.value = 2;
}

/* ───────────────────────── шаг 2: chunk_pick ───────────────────────── */

const totalChunks = computed(() =>
  items.value.reduce((sum, item) => sum + item.chunks.length, 0),
);

function toggleChunk(chunkId: string): void {
  if (attempt.value || submitting.value) return;
  if (pickedChunks.value.includes(chunkId)) {
    pickedChunks.value = pickedChunks.value.filter((id) => id !== chunkId);
  } else {
    pickedChunks.value = [...pickedChunks.value, chunkId];
  }
}

const pickedCount = computed(() => pickedChunks.value.length);

/* ───────────────────────── шаг 3: chunk_gap ───────────────────────── */

interface GapRow {
  item: ScenarioItemView;
  gap: { segments: string[]; chunkIds: string[]; expected: string[] };
}

const gapRows = computed<GapRow[]>(() => {
  const rows: GapRow[] = [];
  for (const item of items.value) {
    const gap = scenarioChunkGap(item, pickedChunks.value);
    if (gap) rows.push({ item, gap });
  }
  return rows;
});

/** Номера пропусков `chunk_gap` сквозные по отмеченным чанкам. */
const gapNumbers = computed<Record<string, number[]>>(() => {
  let next = 1;
  const map: Record<string, number[]> = {};
  for (const row of gapRows.value) {
    map[row.item.id] = row.gap.chunkIds.map(() => {
      const value = next;
      next += 1;
      return value;
    });
  }
  return map;
});

const totalGapAnswers = computed(() => pickedChunks.value.length);
const filledGapAnswers = computed(
  () =>
    pickedChunks.value.filter((chunkId) => String(chunkAnswers.value[chunkId] ?? '').trim().length > 0)
      .length,
);
const gapMissing = computed(() => Math.max(0, totalGapAnswers.value - filledGapAnswers.value));

function gapRowAnswers(row: GapRow): string[] {
  return row.gap.chunkIds.map((chunkId) => chunkAnswers.value[chunkId] ?? '');
}

function setGapRowAnswers(row: GapRow, values: string[]): void {
  const next = { ...chunkAnswers.value };
  row.gap.chunkIds.forEach((chunkId, index) => {
    next[chunkId] = String(values[index] ?? '');
  });
  chunkAnswers.value = next;
}

const canCheck = computed(
  () =>
    Boolean(scenario.value) &&
    attempt.value === null &&
    !submitting.value &&
    gapMissing.value === 0,
);

/* ───────────────────────── проверка и разбор ───────────────────────── */

const bankResultsByItem = computed(() => {
  const map = new Map<string, TextbookBlankResult[]>();
  for (const entry of attempt.value?.stages.bank_fill.items ?? []) {
    map.set(
      entry.itemId,
      entry.answers.map((blank) => ({
        index: blank.index,
        given: blank.given,
        correct: blank.correct,
        expected: blank.expected,
      })),
    );
  }
  return map;
});

const chunkResultById = computed(() => {
  const map = new Map<string, ScenarioChunkResult>();
  if (!attempt.value) return map;
  for (const entry of attempt.value.stages.chunk_gap.items) {
    for (const chunk of entry.chunks) map.set(chunk.chunkId, chunk);
  }
  return map;
});

function chunkGapResults(row: GapRow): TextbookBlankResult[] {
  return row.gap.chunkIds.map((chunkId, index) => {
    const result = chunkResultById.value.get(chunkId);
    return {
      index,
      given: result?.given ?? chunkAnswers.value[chunkId] ?? '',
      correct: result?.correct === true,
      expected: result?.expected ?? row.gap.expected[index] ?? '',
    };
  });
}

function gapFeedback(row: GapRow): ScenarioChunkResult[] {
  return row.gap.chunkIds
    .map((chunkId) => chunkResultById.value.get(chunkId))
    .filter((entry): entry is ScenarioChunkResult => Boolean(entry));
}

function showChunkFeedback(result: ScenarioChunkResult): boolean {
  return result.method !== 'exact';
}

async function submit(): Promise<void> {
  if (submitting.value || attempt.value || !scenario.value) return;
  submitting.value = true;
  submitError.value = null;

  try {
    attempt.value = await api.request<ScenarioAttemptResult>(
      `/scenario-exercises/${scenarioId}/attempt`,
      {
        method: 'POST',
        body: {
          attemptId: attemptId.value,
          bankAnswers: items.value.map((item) => ({
            itemId: item.id,
            answers: (answers.value[item.id] ?? []).map((value) => String(value ?? '').trim()),
          })),
          pickedChunks: pickedChunks.value,
          chunkAnswers: pickedChunks.value.map((chunkId) => ({
            chunkId,
            answer: String(chunkAnswers.value[chunkId] ?? '').trim(),
          })),
        },
      },
    );
    selectedWord.value = null;
    dragOverKey.value = null;
  } catch (e: any) {
    submitError.value = scenarioAttemptErrorText(e?.data?.message);
  } finally {
    submitting.value = false;
  }
}

async function check(): Promise<void> {
  if (!canCheck.value) return;
  await submit();
}

/* ───────────────────────── клавиатура ───────────────────────── */

type PageShortcuts = Record<string, { handler: () => void }>;
const pageShortcuts = computed<PageShortcuts>(() => {
  const shortcuts: PageShortcuts = {};
  if (isBank.value && step.value === 1 && !attempt.value) {
    shortcuts.backspace = { handler: () => returnLastWord() };
  }
  return shortcuts;
});
defineShortcuts(pageShortcuts);

const stepNumber = computed(() => (attempt.value ? 3 : step.value));
const currentStage = computed(() =>
  scenario.value ? scenarioStage(scenario.value.stages, SCENARIO_STAGE_TYPES[step.value - 1]!) : null,
);
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Шапка: назад, название сценария (видимый h1), описание и размер -->
    <header class="space-y-2">
      <div class="flex items-start gap-2">
        <UButton
          to="/exercises"
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-arrow-left"
          aria-label="К списку упражнений"
        />
        <div class="min-w-0 flex-1">
          <h1 class="text-lg font-semibold tracking-tight text-highlighted sm:text-xl">
            {{ scenario?.title || 'Сценарий' }}
          </h1>
          <div
            v-if="scenario"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted"
          >
            <UBadge color="primary" variant="outline">Сценарий</UBadge>
            <span>{{ countsLabel }}</span>
          </div>
        </div>
      </div>
      <p v-if="scenario?.description" class="text-sm break-words text-muted">
        {{ scenario.description }}
      </p>
    </header>

    <!-- Загрузка / ошибка -->
    <div v-if="!loaded && !loadError" class="space-y-3" aria-hidden="true">
      <USkeleton class="h-24 rounded-[var(--radius-panel)]" />
      <USkeleton class="h-20 rounded-[var(--radius-panel)]" />
      <USkeleton class="h-20 rounded-[var(--radius-panel)]" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Сценарий не открылся"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
        { label: 'К списку', color: 'neutral', variant: 'ghost', size: 'lg', to: '/exercises' },
      ]"
    />

    <template v-else-if="scenario">
      <!-- Итог попытки: числа сервера -->
      <TextbookSummary
        v-if="attempt"
        :correct="attempt.correct"
        :total="attempt.total"
        :percent="attempt.percent"
      />

      <!-- Индикатор шагов (после проверки — все три пройдены) -->
      <section class="space-y-2" aria-label="Этапы сценария">
        <ol class="flex flex-wrap items-center gap-2">
          <li
            v-for="(type, index) in SCENARIO_STAGE_TYPES"
            :key="type"
            class="flex items-center gap-2"
          >
            <span
              class="flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm"
              :class="
                (attempt || index + 1 === step)
                  ? 'border-primary bg-primary-soft accent-on-soft font-medium text-primary'
                  : 'border-default text-muted'
              "
            >
              <span>{{ index + 1 }}.</span>
              <span>{{ SCENARIO_STAGE_LABELS[type] }}</span>
            </span>
          </li>
        </ol>
        <p v-if="!attempt" class="text-sm text-muted">
          Шаг {{ stepNumber }} из 3 · {{ SCENARIO_STAGE_HINTS[SCENARIO_STAGE_TYPES[step - 1]!] }}
        </p>
      </section>

      <!-- ═══ Разбор после проверки ═══ -->
      <template v-if="attempt">
        <UAlert
          v-if="attempt.stages.chunk_gap.semanticUnavailable"
          color="warning"
          variant="outline"
          icon="i-lucide-triangle-alert"
          title="Семантическая проверка недоступна"
          description="Модель не ответила на проверку несовпавших чанков — они засчитаны как неверные. Точная проверка при этом работала; попробуйте ещё раз позже."
          role="status"
        />

        <!-- Разбор bank_fill -->
        <section class="space-y-2">
          <h2 class="text-base font-medium text-highlighted">1. Подстановка слов</h2>
          <UCard
            v-for="(item, itemIndex) in items"
            :key="`review-bank-${item.id}`"
            :ui="{ body: 'p-4 sm:p-5' }"
          >
            <div class="flex min-w-0 items-baseline gap-2">
              <span class="w-5 shrink-0 text-sm text-muted" aria-hidden="true">
                {{ itemIndex + 1 }}.
              </span>
              <TextbookSentence
                class="min-w-0 flex-1"
                :segments="item.segments"
                :numbers="numbers[itemIndex] ?? []"
                :mode="mode"
                :answers="answers[item.id] ?? []"
                :results="bankResultsByItem.get(item.id) ?? null"
                :disabled="true"
              />
            </div>
          </UCard>
        </section>

        <!-- Разбор chunk_gap -->
        <section class="space-y-2">
          <h2 class="text-base font-medium text-highlighted">3. Ввод чанков</h2>
          <p v-if="gapRows.length === 0" class="text-sm text-muted">
            Отмеченных незнакомых чанков не было — этот шаг пуст.
          </p>
          <UCard
            v-for="row in gapRows"
            :key="`review-gap-${row.item.id}`"
            :ui="{ body: 'p-4 sm:p-5' }"
          >
            <div class="space-y-3">
              <TextbookSentence
                :segments="row.gap.segments"
                :numbers="gapNumbers[row.item.id] ?? []"
                :mode="'typing'"
                :answers="gapRowAnswers(row)"
                :results="chunkGapResults(row)"
                :disabled="true"
              />
              <ul v-if="gapFeedback(row).length" class="space-y-1">
                <li
                  v-for="chunk in gapFeedback(row)"
                  :key="`feedback-${chunk.chunkId}`"
                  class="text-sm break-words text-muted"
                >
                  <span
                    class="font-medium"
                    :class="chunk.correct ? 'text-success' : 'text-error'"
                  >{{ chunk.correct ? 'Верно' : 'Неверно' }}</span>
                  · «{{ chunk.expected }}»
                  <span v-if="chunk.given"> — ваш ответ «{{ chunk.given }}»</span>
                  · {{ scenarioChunkMethodLabel(chunk.method) }}
                  <template v-if="showChunkFeedback(chunk) && chunk.feedback">
                    · {{ chunk.feedback }}
                  </template>
                </li>
              </ul>
            </div>
          </UCard>
        </section>

        <section class="flex flex-wrap items-center gap-2">
          <UButton size="lg" icon="i-lucide-rotate-ccw" @click="resetAll">Ещё раз</UButton>
          <UButton
            to="/exercises"
            color="neutral"
            variant="outline"
            size="lg"
            icon="i-lucide-arrow-left"
          >
            К списку
          </UButton>
        </section>
      </template>

      <!-- ═══ Шаг 1: bank_fill ═══ -->
      <template v-else-if="step === 1">
        <UCard v-if="isBank" :ui="{ body: 'p-4 sm:p-5' }">
          <div class="space-y-2">
            <p class="text-xs uppercase tracking-wider text-muted">Банк слов</p>
            <TextbookWordBank
              :words="bank"
              :selected="selectedWord"
              :used="usedWords"
              :disabled="submitting"
              @select="selectWord"
              @drag-start="onDragStart"
              @drag-end="onDragEnd"
            />
          </div>
        </UCard>
        <p v-else class="text-sm text-muted">
          Банка слов нет — впишите подходящие слова в пропуски с клавиатуры.
        </p>

        <form class="space-y-3" @submit.prevent="goChunkPick">
          <UCard v-for="(item, itemIndex) in items" :key="item.id" :ui="{ body: 'p-4 sm:p-5' }">
            <div class="flex min-w-0 items-baseline gap-2">
              <span class="w-5 shrink-0 text-sm text-muted" aria-hidden="true">
                {{ itemIndex + 1 }}.
              </span>
              <TextbookSentence
                class="min-w-0 flex-1"
                :segments="item.segments"
                :numbers="numbers[itemIndex] ?? []"
                :mode="mode"
                :answers="answers[item.id] ?? []"
                :selected-word="isBank ? selectedWord : null"
                :drag-over-index="isBank ? dragOverIndex(item.id) : null"
                :disabled="submitting"
                @update:answers="setItemAnswers(item.id, $event)"
                @activate="(blankIndex) => onSlotActivate(item.id, blankIndex)"
                @drop-word="(blankIndex, wordIndex) => onDropWord(item.id, blankIndex, wordIndex)"
                @drag-enter="(blankIndex) => onHoverSlot(item.id, blankIndex)"
                @drag-leave="(blankIndex) => onLeaveSlot(item.id, blankIndex)"
              />
            </div>
          </UCard>

          <section class="flex flex-wrap items-center gap-2">
            <UButton
              type="submit"
              size="lg"
              icon="i-lucide-check"
              :disabled="!canGoChunkPick"
            >
              Проверить
            </UButton>
            <span class="text-sm text-muted">
              {{ bankMissing > 0
                ? textbookRemainingLabel(bankMissing)
                : 'Все пропуски заполнены — можно переходить к выбору чанков.' }}
            </span>
          </section>
        </form>
      </template>

      <!-- ═══ Шаг 2: chunk_pick ═══ -->
      <template v-else-if="step === 2">
        <UCard :ui="{ body: 'p-4 sm:p-5' }">
          <div class="space-y-2">
            <p class="text-xs uppercase tracking-wider text-muted">
              Незнакомые чанки — отмечено {{ pickedCount }} из {{ totalChunks }}
            </p>
            <p class="text-sm text-muted">
              Нажмите на чанк, чтобы снять отметку, если хорошо его знаете. По умолчанию отмечены все.
            </p>
          </div>
        </UCard>

        <div class="space-y-3">
          <UCard v-for="(item, itemIndex) in items" :key="item.id" :ui="{ body: 'p-4 sm:p-5' }">
            <div class="flex min-w-0 items-baseline gap-2">
              <span class="w-5 shrink-0 text-sm text-muted" aria-hidden="true">
                {{ itemIndex + 1 }}.
              </span>
              <div class="min-w-0 flex-1">
                <ScenarioChunkText
                  :item="item"
                  :selected="pickedChunks"
                  :disabled="submitting"
                  @toggle="toggleChunk"
                />
              </div>
            </div>
          </UCard>
        </div>

        <section class="flex flex-wrap items-center gap-2">
          <UButton
            size="lg"
            icon="i-lucide-arrow-right"
            :disabled="submitting"
            @click="step = 3"
          >
            Дальше
          </UButton>
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            icon="i-lucide-arrow-left"
            :disabled="submitting"
            @click="step = 1"
          >
            Назад
          </UButton>
          <span class="text-sm text-muted">
            {{ pickedCount > 0 ? `Отмечено ${pickedCount} — дальше впишете их по памяти.` : 'Ничего не отмечено — шаг ввода чанков будет пустым.' }}
          </span>
        </section>
      </template>

      <!-- ═══ Шаг 3: chunk_gap ═══ -->
      <template v-else>
        <p v-if="gapRows.length === 0" class="text-sm text-muted">
          Вы не отметили ни одного незнакомого чанка — можно проверить только шаг подстановки.
        </p>

        <form class="space-y-3" @submit.prevent="check">
          <UCard
            v-for="row in gapRows"
            :key="`gap-${row.item.id}`"
            :ui="{ body: 'p-4 sm:p-5' }"
          >
            <TextbookSentence
              :segments="row.gap.segments"
              :numbers="gapNumbers[row.item.id] ?? []"
              :mode="'typing'"
              :answers="gapRowAnswers(row)"
              :disabled="submitting"
              @update:answers="setGapRowAnswers(row, $event)"
            />
          </UCard>

          <section class="flex flex-wrap items-center gap-2">
            <UButton
              type="submit"
              size="lg"
              icon="i-lucide-check"
              :loading="submitting"
              :disabled="!canCheck"
            >
              Проверить
            </UButton>
            <span class="text-sm text-muted">
              {{ gapMissing > 0
                ? scenarioRemainingLabel(gapMissing)
                : 'Все отмеченные чанки заполнены — можно проверять.' }}
            </span>
          </section>

          <UAlert
            v-if="submitError"
            color="error"
            variant="soft"
            icon="i-lucide-circle-alert"
            title="Ответы не отправились"
            :description="submitError"
            role="alert"
            :actions="[
              { label: 'Отправить ещё раз', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => submit() },
            ]"
          />

          <section class="flex flex-wrap items-center gap-2">
            <UButton
              color="neutral"
              variant="outline"
              size="lg"
              icon="i-lucide-arrow-left"
              :disabled="submitting"
              @click="step = 2"
            >
              Назад
            </UButton>
          </section>
        </form>
      </template>
    </template>
  </div>
</template>
