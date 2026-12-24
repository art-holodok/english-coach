<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import { useBranding } from '~/composables/useBranding';
import { newAttemptId } from '~/utils/exercises';
import {
  TEXTBOOK_KIND_HINTS,
  emptyTextbookAnswers,
  textbookAttemptErrorText,
  textbookBlankCount,
  textbookBlankNumbers,
  textbookBlanksTotal,
  textbookCountsLabel,
  textbookKindLabel,
  textbookRemainingLabel,
  type TextbookAnswerMap,
  type TextbookAttemptResult,
  type TextbookBlankResult,
  type TextbookExerciseView,
  type TextbookItemResult,
  type TextbookItemView,
} from '~/utils/textbook';

/**
 * /exercises/:id — прохождение учебникового упражнения (Мёрфи, D32, шаг 10.2b).
 *
 * Сценарий и почему так:
 *  1. **Пропуски — в строке предложения.** Пункт приходит разрезанным на части
 *     (`segments`): пропуск стоит между соседними частями. Экран ничего не
 *     ищет регулярками — он вставляет поле ввода (`typing`) или слот-кнопку
 *     (`bank`) после каждой части, кроме последней (`TextbookSentence`).
 *  2. **Два режима.** `typing` — `<input>` в пропуске (`text-base` = 16px, на
 *     телефоне нет зума). `bank` — слова-чипы сверху: на компьютере слово
 *     перетаскивается в пропуск (HTML5 DnD, без библиотек), на телефоне
 *     ставится тапом «слово → пропуск»; слово расходуется, нажатие по
 *     заполненному пропуску (или `Backspace`) возвращает его в банк.
 *  3. **Проверка — один `POST /:id/attempt`.** Эталонов в `GET /:id` нет:
 *     верность пропусков, `correct`/`total`/`percent` и эталоны присылает
 *     сервер. «Проверить» активна, когда заполнены все пропуски; иначе рядом
 *     подсказка, сколько осталось. `attemptId` — один на попытку, поэтому
 *     повтор после обрыва связи уходит **с тем же** `attemptId` и не плодит
 *     строк в `textbook_attempts` (ответы при этом не теряются: они живут на
 *     странице, а не в полях).
 *  4. **Разбор.** Пропуски показывают итог сервера: верный — зелёный с
 *     галочкой, неверный — красный, рядом эталон; сверху итог
 *     «Верно N из M · P%». «Ещё раз» — чистые пропуски и **новый** `attemptId`;
 *     «К списку» — в библиотеку.
 *
 * Удаление — из шапки, с подтверждением в модальном диалоге: `DELETE` уносит и
 * упражнение, и его попытки (значит, и вклад в «План»), поэтому диалог говорит
 * об этом честно. `Esc` закрывает диалог, пока он открыт (страница не
 * перехватывает его иначе — иначе закрылись бы и панели оболочки).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

const route = useRoute();
const router = useRouter();
const api = useApi();
const toast = useToast();
const { title: brandTitle } = useBranding();

const exerciseId = Number(route.params.id);
if (!Number.isInteger(exerciseId) || exerciseId <= 0) {
  throw createError({ statusCode: 404, statusMessage: 'Упражнение не найдено' });
}

const { data, status, refresh, error: fetchError } = await useAsyncData<TextbookExerciseView | null>(
  `textbook-exercise:${exerciseId}`,
  () => api.request<TextbookExerciseView>(`/textbook-exercises/${exerciseId}`),
  { default: () => null },
);

const exercise = computed(() => data.value);
const items = computed<TextbookItemView[]>(() => exercise.value?.items ?? []);
const bank = computed<string[]>(() => exercise.value?.bank ?? []);

/** Вид упражнения: непустой банк → `bank`, иначе ввод с клавиатуры. */
const isBank = computed(() => exercise.value?.kind === 'bank' && bank.value.length > 0);
const mode = computed<'bank' | 'typing'>(() => (isBank.value ? 'bank' : 'typing'));

/** Номера пропусков сквозные по упражнению — те же, что в подписях и разборе. */
const numbers = computed(() => textbookBlankNumbers(items.value));
const totalBlanks = computed(() => textbookBlanksTotal(items.value));
const countsLabel = computed(() =>
  textbookCountsLabel(items.value.length, totalBlanks.value),
);

useHead({
  title: computed(
    () => `${exercise.value?.title || 'Упражнение'} · Упражнения · ${brandTitle.value}`,
  ),
});

/** Скелетон первой загрузки: обновление (повтор после ошибки) экран не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error' || loaded.value) return null;
  return (fetchError.value as any)?.data?.message || 'Упражнение не загрузилось';
});

/* ───────────────────────── состояние прохождения ───────────────────────── */

/** Ответы по пунктам (`itemId → массив по пропускам`) — при ошибке сети не теряются. */
const answers = ref<TextbookAnswerMap>({});

/**
 * Банк: какой пропуск занят каким словом (`${itemId}:${blankIndex}` → индекс
 * слова в банке). Отдельно от `answers`, потому что слово в банке расходуется:
 * по этой карте видно, какие чипы уже недоступны.
 */
const placed = ref<Record<string, number>>({});

/** Банк: индекс выбранного слова (тап-постановка) или `null`. */
const selectedWord = ref<number | null>(null);
/** Банк: слово тащат над этим пропуском (desktop drag-and-drop). */
const dragOverKey = ref<string | null>(null);
/** Банк: что тащат прямо сейчас (нужно для подсветки слота: в `dragover` данных нет). */
const draggedWord = ref<number | null>(null);

/** Идёт отправка попытки. */
const submitting = ref(false);
/** Ошибка отправки: ответы остались, повтор уходит с тем же `attemptId`. */
const submitError = ref<string | null>(null);

/** Разбор попытки от сервера; `null` — ещё не проверяли. */
const attempt = ref<TextbookAttemptResult | null>(null);
/** Ключ идемпотентности попытки — один на прохождение. */
const attemptId = ref(newAttemptId());

/** Ключ пропуска: `itemId` (`i1`…) не содержит двоеточий, разбор однозначен. */
function slotKey(itemId: string, blankIndex: number): string {
  return `${itemId}:${blankIndex}`;
}

/** Сброс прохождения: пустые пропуски, банк и подсказки. */
function resetAnswers(): void {
  answers.value = emptyTextbookAnswers(items.value);
  placed.value = {};
  selectedWord.value = null;
  dragOverKey.value = null;
  draggedWord.value = null;
}

/** Упражнение загрузилось/сменилось — форма начинается с чистых пропусков. */
watch(
  () => exercise.value?.id,
  () => {
    resetAnswers();
  },
  { immediate: true },
);

/** Заполнено пропусков — «Проверить» активна, только когда заполнены все. */
const filledCount = computed(() =>
  items.value.reduce(
    (sum, item) =>
      sum + (answers.value[item.id] ?? []).filter((value) => value.trim().length > 0).length,
    0,
  ),
);
const missingCount = computed(() => Math.max(0, totalBlanks.value - filledCount.value));

const canCheck = computed(
  () =>
    Boolean(exercise.value) &&
    totalBlanks.value > 0 &&
    missingCount.value === 0 &&
    !submitting.value &&
    attempt.value === null,
);

/** Индексы слов, уже расставленных в пропуски, — эти чипы недоступны. */
const usedWords = computed(() => Object.values(placed.value));

/** Разбор по пунктам: `itemId → результат пункта`. */
const resultsByItem = computed(() => {
  const map = new Map<string, TextbookItemResult>();
  for (const result of attempt.value?.items ?? []) map.set(result.itemId, result);
  return map;
});

/** Разбор пропусков пункта (для `TextbookSentence`) или `null` до проверки. */
function itemResults(itemId: string): TextbookBlankResult[] | null {
  return resultsByItem.value.get(itemId)?.answers ?? null;
}

/** Ввод в поле (`typing`): обновляем строку ответов пункта. */
function setItemAnswers(itemId: string, next: string[]): void {
  answers.value = { ...answers.value, [itemId]: next };
}

/**
 * Пересобрать ответы из карты занятых пропусков (`bank`).
 *
 * Одно место, где карта слов превращается в ответы: постановка, возврат и
 * `Backspace` не дублируют сборку массива по пропускам.
 */
function applyPlaced(nextPlaced: Record<string, number>): void {
  placed.value = nextPlaced;
  const map: TextbookAnswerMap = {};
  for (const item of items.value) {
    const row = Array.from({ length: textbookBlankCount(item) }, () => '');
    for (let index = 0; index < row.length; index += 1) {
      const wordIndex = nextPlaced[slotKey(item.id, index)];
      if (wordIndex !== undefined) row[index] = bank.value[wordIndex] ?? '';
    }
    map[item.id] = row;
  }
  answers.value = map;
}

/** Банк: поставить слово в пропуск (тапом или перетаскиванием). */
function placeWord(itemId: string, blankIndex: number, wordIndex: number): void {
  if (attempt.value || submitting.value) return;
  if (bank.value[wordIndex] === undefined) return;

  const key = slotKey(itemId, blankIndex);
  const next: Record<string, number> = {};
  for (const [otherKey, otherWord] of Object.entries(placed.value)) {
    // Слово расходуется один раз: если его переносят — со старого пропуска снимаем.
    if (otherWord === wordIndex) continue;
    next[otherKey] = otherWord;
  }
  next[key] = wordIndex;

  applyPlaced(next);
  selectedWord.value = null;
  dragOverKey.value = null;
}

/** Банк: вернуть слово из пропуска обратно в банк. */
function returnWord(itemId: string, blankIndex: number): void {
  if (attempt.value || submitting.value) return;
  const key = slotKey(itemId, blankIndex);
  if (placed.value[key] === undefined) return;

  const next = { ...placed.value };
  delete next[key];
  applyPlaced(next);
  selectedWord.value = null;
}

/** Банк: `Backspace` возвращает слово из последнего заполненного пропуска. */
function returnLastWord(): void {
  if (!isBank.value || attempt.value || submitting.value) return;
  if (Object.keys(placed.value).length === 0) return;

  let lastKey: string | null = null;
  for (const item of items.value) {
    for (let index = 0; index < textbookBlankCount(item); index += 1) {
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

/** Банк: тап по слову — выбрать (повторный тап снимает выбор). */
function selectWord(wordIndex: number): void {
  if (attempt.value || submitting.value) return;
  if (usedWords.value.includes(wordIndex)) return;
  selectedWord.value = selectedWord.value === wordIndex ? null : wordIndex;
}

/**
 * Банк: тап/Enter по слоту. С выбранным словом — поставить его (в том числе
 * поверх другого: старое вернётся в банк); без выбора по заполненному пропуску
 * — вернуть слово в банк.
 */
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

/** Банк: на слот бросили слово (HTML5 DnD) — индекс слова прочитан из `dataTransfer`. */
function onDropWord(itemId: string, blankIndex: number, wordIndex: number): void {
  dragOverKey.value = null;
  draggedWord.value = null;
  placeWord(itemId, blankIndex, wordIndex);
}

/** Банк: слово тащат над пропуском — подсвечиваем слот. */
function onHoverSlot(itemId: string, blankIndex: number): void {
  if (draggedWord.value === null) return;
  dragOverKey.value = slotKey(itemId, blankIndex);
}

/** Банк: слово увезли с пропуска. */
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

/** Индекс пропуска этого пункта, над которым сейчас тащат слово (или `null`). */
function dragOverIndex(itemId: string): number | null {
  const key = dragOverKey.value;
  if (!key) return null;
  const [keyItem, blank] = key.split(':');
  if (keyItem !== itemId) return null;
  const index = Number(blank);
  return Number.isInteger(index) ? index : null;
}

/* ───────────────────────── проверка и разбор ───────────────────────── */

/**
 * `POST /api/textbook-exercises/:id/attempt` — один запрос на попытку и один
 * `attemptId` на прохождение. Повтор после ошибки сети уходит с тем же
 * `attemptId`: сервер либо запишет попытку, либо вернёт уже записанный разбор.
 */
async function submit(): Promise<void> {
  if (submitting.value || attempt.value || !exercise.value) return;

  submitting.value = true;
  submitError.value = null;

  const payload = items.value.map((item) => ({
    itemId: item.id,
    answers: (answers.value[item.id] ?? []).map((value) => String(value ?? '').trim()),
  }));

  try {
    attempt.value = await api.request<TextbookAttemptResult>(
      `/textbook-exercises/${exerciseId}/attempt`,
      { method: 'POST', body: { attemptId: attemptId.value, answers: payload } },
    );
    selectedWord.value = null;
    dragOverKey.value = null;
  } catch (e: any) {
    // Ответы остались в `answers`/`placed` — повтор отправит их же.
    submitError.value = textbookAttemptErrorText(e?.data?.message);
  } finally {
    submitting.value = false;
  }
}

async function check(): Promise<void> {
  if (!canCheck.value) return;
  await submit();
}

/** «Ещё раз»: чистые пропуски и **новый** `attemptId` — это уже другая попытка. */
function restart(): void {
  attempt.value = null;
  submitError.value = null;
  attemptId.value = newAttemptId();
  resetAnswers();
}

/* ───────────────────────── удаление ───────────────────────── */

const deleteOpen = ref(false);
const deleting = ref(false);
const deleteError = ref<string | null>(null);

async function confirmDelete(): Promise<void> {
  if (deleting.value) return;
  deleting.value = true;
  deleteError.value = null;

  try {
    await api.request(`/textbook-exercises/${exerciseId}`, { method: 'DELETE' });
    deleteOpen.value = false;
    toast.add({
      title: 'Упражнение удалено',
      description: `«${exercise.value?.title || 'Без названия'}» больше нет в библиотеке`,
      icon: 'i-lucide-trash-2',
      color: 'success',
    });
    await router.push('/exercises');
  } catch (e: any) {
    deleteError.value =
      e?.data?.message || 'Удалить не удалось — проверьте соединение и попробуйте ещё раз.';
  } finally {
    deleting.value = false;
  }
}

/* ───────────────────────── клавиатура ───────────────────────── */

/**
 * `Backspace` в режиме банка возвращает слово из последнего заполненного
 * пропуска; `Esc` закрывает диалог удаления, пока он открыт (иначе reka-ui не
 * получил бы событие — Nuxt UI делает `preventDefault` на совпадении).
 * Пока фокус в поле ввода (`typing`), шорткаты выключены сами (`usingInput`).
 */
type PageShortcuts = Record<string, { handler: () => void }>;

const pageShortcuts = computed<PageShortcuts>(() => {
  const shortcuts: PageShortcuts = {};

  if (deleteOpen.value && !deleting.value) {
    shortcuts.escape = {
      handler: () => {
        deleteOpen.value = false;
      },
    };
  }

  if (isBank.value && !attempt.value && !deleteOpen.value) {
    shortcuts.backspace = {
      handler: () => {
        returnLastWord();
      },
    };
  }

  return shortcuts;
});

defineShortcuts(pageShortcuts);
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Шапка: назад к списку, название (видимый h1 — имя сущности), факты, удаление -->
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
            {{ exercise?.title || 'Упражнение' }}
          </h1>
          <div
            v-if="exercise"
            class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted"
          >
            <UBadge color="neutral" variant="outline">{{ textbookKindLabel(exercise.kind) }}</UBadge>
            <span v-if="exercise.source" class="break-words">{{ exercise.source }}</span>
            <span>{{ countsLabel }}</span>
          </div>
        </div>

        <UButton
          v-if="exercise"
          color="neutral"
          variant="ghost"
          size="lg"
          icon="i-lucide-trash-2"
          aria-label="Удалить упражнение"
          @click="deleteOpen = true"
        />
      </div>

      <p v-if="exercise?.instruction" class="text-sm break-words text-muted">
        {{ exercise.instruction }}
      </p>
    </header>

    <!-- Загрузка: скелетоны той же формы, что и пункты -->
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
      title="Упражнение не открылось"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
        { label: 'К списку', color: 'neutral', variant: 'ghost', size: 'lg', to: '/exercises' },
      ]"
    />

    <template v-else-if="exercise">
      <!-- Итог попытки: числа сервера, не клиента -->
      <TextbookSummary
        v-if="attempt"
        :correct="attempt.correct"
        :total="attempt.total"
        :percent="attempt.percent"
      />

      <!-- Банк слов (вид `bank`): чипы, перетаскивание и тап-выбор -->
      <UCard v-if="isBank && !attempt" :ui="{ body: 'p-4 sm:p-5' }">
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

      <p v-else-if="!isBank && !attempt" class="text-sm text-muted">{{ TEXTBOOK_KIND_HINTS.typing }}</p>

      <!-- Пункты упражнения: пропуски в строке текста -->
      <form class="space-y-3" @submit.prevent="check">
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
              :results="itemResults(item.id)"
              :selected-word="isBank && !attempt ? selectedWord : null"
              :drag-over-index="isBank && !attempt ? dragOverIndex(item.id) : null"
              :disabled="submitting"
              @update:answers="setItemAnswers(item.id, $event)"
              @activate="(blankIndex) => onSlotActivate(item.id, blankIndex)"
              @drop-word="(blankIndex, wordIndex) => onDropWord(item.id, blankIndex, wordIndex)"
              @drag-enter="(blankIndex) => onHoverSlot(item.id, blankIndex)"
              @drag-leave="(blankIndex) => onLeaveSlot(item.id, blankIndex)"
            />
          </div>
        </UCard>

        <!-- Одна отправка на попытку; иначе — подсказка, сколько пропусков пусто -->
        <section v-if="!attempt" class="flex flex-wrap items-center gap-2">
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
            {{ missingCount > 0
              ? textbookRemainingLabel(missingCount)
              : 'Все пропуски заполнены — можно проверять.' }}
          </span>
        </section>

        <!-- Ошибка сети: ответы на месте, повтор уходит с тем же `attemptId` -->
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

        <!-- Разбор пройден: ещё раз (новый `attemptId`) или к списку -->
        <section v-if="attempt" class="flex flex-wrap items-center gap-2">
          <UButton size="lg" icon="i-lucide-rotate-ccw" @click="restart">Ещё раз</UButton>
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
      </form>
    </template>

    <!-- Удаление: модальный диалог, а не браузерный confirm() -->
    <UModal
      v-model:open="deleteOpen"
      title="Удалить упражнение?"
      :description="`«${exercise?.title || 'Без названия'}» уйдёт из библиотеки вместе с попытками.`"
      :close="{ size: 'lg' }"
    >
      <template #body>
        <div class="space-y-3">
          <p class="text-sm text-muted">
            Упражнение удаляется целиком: пройти его заново или посмотреть прошлые попытки
            будет нельзя. Его попытки перестанут учитываться в «Плане».
          </p>
          <UAlert
            v-if="deleteError"
            color="error"
            variant="soft"
            icon="i-lucide-circle-alert"
            title="Не удалилось"
            :description="deleteError"
            role="alert"
          />
        </div>
      </template>
      <template #footer>
        <div class="flex w-full items-center justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            size="lg"
            label="Отмена"
            :disabled="deleting"
            @click="deleteOpen = false"
          />
          <UButton
            color="error"
            icon="i-lucide-trash-2"
            size="lg"
            label="Удалить"
            :loading="deleting"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
