<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import {
  EXERCISE_LOW_SCORE_HINT,
  exercisePromptOf,
  exerciseVerdict,
  isExerciseAnswerReady,
  isExerciseRenderer,
  newAttemptId,
  orderAnswerWords,
  type ExerciseAnswerPayload,
  type ExerciseAnswerResult,
  type ExerciseAttemptResult,
  type ExerciseDailySet,
  type ExerciseItem,
} from '~/utils/exercises';

/**
 * Поток дневного набора упражнений — четвёртый режим «Карточек» (D32, шаг 10.1).
 *
 * Раньше это был отдельный экран `/exercises` (D22, этап 7). По сути задания на
 * примитивах `mask`/`choice`/`typing`/`order` — интерактивный способ повторения
 * карточек, поэтому теперь они живут здесь и включаются сегментом режима на
 * `/cards` (`cards-mode=exercises`), а раздел «Упражнения» занят учебниковыми
 * упражнениями (Мёрфи, шаг 10.2). Логика и тексты потока прежние.
 *
 * Набор на день собирает сервер по рецептам (`GET /api/exercises/daily`):
 * правильных ответов в заданиях нет, поэтому проверка только серверная —
 * `POST /api/exercises/attempt` в конце набора. Отсюда две фазы:
 *
 *  1. **Прохождение** — задания по одному (прогресс «Задание 2 из 8», подсказка-
 *     перевод и рендерер примитива: `mask`/`choice`/`typing`/`order`).
 *     «Проверить» (`Enter`) фиксирует ответ и ведёт дальше; на последнем задании
 *     уходит один `POST /attempt` со всеми ответами.
 *  2. **Разбор** — по каждому заданию в том же порядке «Верно»/«Неверно» +
 *     эталон (`expected`), «Дальше» (`Enter`); после последнего — итог
 *     `correct/total/percent` и «Ещё раз» (новый `GET /daily` и новый `attemptId`).
 *
 * Почему один `POST` в конце, а не по одному ответу: ручка идемпотентна по
 * `attemptId` и на повтор **возвращает записанный разбор**, игнорируя новые
 * ответы (`exercises.service.ts`). Значит «проверить один ответ» ею не сделать:
 * второй запрос с тем же `attemptId` вернул бы разбор первого задания. Один
 * запрос на прохождение — единственный способ и получить эталоны, и не плодить
 * строки в `exercise_attempts` при повторе после обрыва связи.
 *
 * Ответы и `draft` живут здесь, а не в рендерерах: при ошибке сети набранное не
 * теряется, «Отправить ещё раз» уходит тем же `attemptId` с теми же ответами.
 *
 * Клавиатура (`defineShortcuts`, `layoutIndependent`): `1..4` — выбор варианта,
 * `Enter` — «Проверить» / «Дальше», `Backspace` — вернуть последнее слово в
 * `order`. Пока фокус в поле ввода, шорткаты выключаются сами (`usingInput`),
 * поэтому цифры и `Enter` не ломают набор текста и не задваивают отправку формы.
 * На `/cards` шорткаты самой страницы в этом режиме выключены (`pages/cards`),
 * иначе `1..4` и `Enter` сработали бы дважды — и здесь, и как оценка карточки.
 *
 * `useActivityTime` здесь нет намеренно: в «Карточках» время экрана считает
 * страница (`useActivityTime('cards')`) — режим меняется внутри одного экрана.
 *
 * `useAsyncData` **без `await`**: компонент монтируется по `v-if` при
 * переключении режима, а ожидание внутри setup подвесило бы `Suspense` посреди
 * уже отрисованной страницы. Данные всё равно префетчатся на SSR (`onServerPrefetch`
 * ставит сам `useAsyncData`) и приходят из payload при гидрации, а скелетон
 * `loading` показывает первую загрузку.
 */
withDefaults(defineProps<{ showCardsLink?: boolean }>(), { showCardsLink: true });

const api = useApi();

const { data, status, error: fetchError, refresh } = useAsyncData<ExerciseDailySet>(
  'exercises-daily',
  () => api.request<ExerciseDailySet>('/exercises/daily'),
  { default: () => ({ date: '', items: [] }) },
);

/**
 * Задания, которые экран умеет рисовать. Неизвестный примитив (новая версия
 * бэкенда) просто не попадает в набор: показать его нечем, а `POST` с чужим
 * `itemId` сервер отклонил бы 400-м.
 */
const items = computed<ExerciseItem[]>(() =>
  (data.value?.items ?? []).filter((item) => isExerciseRenderer(item.renderer)),
);
const total = computed(() => items.value.length);

/**
 * Идёт первая загрузка набора — показываем скелетон. Фоновое обновление
 * («Ещё раз») экран не мигает: прежние задания остаются на месте до ответа.
 */
const loading = computed(
  () => status.value !== 'success' && status.value !== 'error' && items.value.length === 0,
);

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return (fetchError.value as any)?.data?.message || 'Не удалось загрузить задания';
});

/** Пустой набор: словаря нет (`reason: 'no_lexemes'`) или рецепты не дали заданий. */
const isEmpty = computed(() => !loadError.value && items.value.length === 0);

/* ───────────────────────── состояние прохождения ───────────────────────── */

/** Номер текущего задания (0-based). */
const index = ref(0);

/** Ответы по `itemId` — то, что уйдёт в попытку; при ошибке сети не теряются. */
const answers = ref<Record<string, string>>({});
/** Черновик ответа текущего задания. */
const draft = ref('');

/** Момент начала прохождения: по нему сервер понимает, за какой день набор. */
const startedAt = ref(new Date().toISOString());
/** Ключ идемпотентности попытки — один на прохождение. */
const attemptId = ref(newAttemptId());

/** Идёт отправка попытки. */
const submitting = ref(false);
/** Ошибка отправки — показывается алертом с «Отправить ещё раз». */
const submitError = ref<string | null>(null);

/** Разбор попытки (ответ сервера); `null` — попытка ещё не отправлена. */
const attempt = ref<ExerciseAttemptResult | null>(null);
/** Номер разбираемого задания (0-based). */
const reviewIndex = ref(0);

const currentItem = computed<ExerciseItem | null>(() => items.value[index.value] ?? null);
const currentPrompt = computed(() => (currentItem.value ? exercisePromptOf(currentItem.value) : {}));
const isLast = computed(() => index.value >= total.value - 1);

/** Процент пройденного в первой фазе — для полосы прогресса. */
const runPercent = computed(() =>
  total.value > 0 ? Math.round((index.value / total.value) * 100) : 0,
);

/** «Проверить» активна, только когда ответ готов (для `order` — все слова). */
const canCheck = computed(
  () =>
    Boolean(currentItem.value) &&
    isExerciseAnswerReady(currentItem.value!.renderer, currentPrompt.value, draft.value),
);

const reviewResult = computed<ExerciseAnswerResult | null>(
  () => attempt.value?.results[reviewIndex.value] ?? null,
);
const reviewItem = computed<ExerciseItem | null>(() => {
  const result = reviewResult.value;
  if (!result) return null;
  return items.value.find((item) => item.itemId === result.itemId) ?? null;
});
const reviewPrompt = computed(() => (reviewItem.value ? exercisePromptOf(reviewItem.value) : {}));
/** `mask` в разборе: предложение показываем с правильным словом в пропуске. */
const reviewIsMask = computed(
  () => reviewPrompt.value.before !== undefined || reviewPrompt.value.after !== undefined,
);
const reviewPercent = computed(() => {
  const count = attempt.value?.results.length ?? 0;
  return count > 0 ? Math.round((reviewIndex.value / count) * 100) : 0;
});

/** Разбор пройден — показываем итог. */
const finished = computed(
  () => attempt.value !== null && reviewIndex.value >= attempt.value.results.length,
);

/** Итог набора (готов к показу) — вместе с подписью словами. */
const summary = computed(() => (finished.value ? attempt.value : null));
const verdict = computed(() => (summary.value ? exerciseVerdict(summary.value.percent) : ''));

/* ───────────────────────── действия ───────────────────────── */

/**
 * «Проверить» (`Enter`): запомнить ответ и перейти к следующему заданию. На
 * последнем — отправить попытку целиком. Вердикта здесь нет: эталон приходит
 * только от сервера, а попытка уходит одним запросом.
 */
async function check(): Promise<void> {
  const item = currentItem.value;
  if (!item || !canCheck.value || submitting.value) return;

  answers.value = { ...answers.value, [item.itemId]: draft.value.trim() };

  if (!isLast.value) {
    index.value += 1;
    draft.value = '';
    return;
  }

  await submit();
}

/**
 * `POST /api/exercises/attempt` — один на прохождение. Повтор после ошибки сети
 * идёт с тем же `attemptId` и теми же ответами: сервер либо запишет попытку,
 * либо вернёт уже записанный разбор (дублей в `exercise_attempts` не будет).
 */
async function submit(): Promise<void> {
  if (submitting.value || attempt.value) return;
  submitting.value = true;
  submitError.value = null;

  const payload: ExerciseAnswerPayload[] = items.value.map((item) => ({
    itemId: item.itemId,
    answer: answers.value[item.itemId] ?? '',
  }));

  try {
    attempt.value = await api.request<ExerciseAttemptResult>('/exercises/attempt', {
      method: 'POST',
      body: { attemptId: attemptId.value, startedAt: startedAt.value, answers: payload },
    });
    reviewIndex.value = 0;
    draft.value = '';
  } catch (e: any) {
    submitError.value = e?.data?.message || 'Не удалось проверить ответы — проверьте соединение';
  } finally {
    submitting.value = false;
  }
}

/** «Дальше» в разборе: следующее задание, а после последнего — итог. */
function nextReview(): void {
  if (!attempt.value) return;
  reviewIndex.value += 1;
}

/**
 * «Ещё раз»: новый набор (`GET /daily`) и **новый** `attemptId` — это уже другая
 * попытка. Ответы и разбор прошлой сбрасываются.
 */
async function restart(): Promise<void> {
  attempt.value = null;
  reviewIndex.value = 0;
  index.value = 0;
  answers.value = {};
  draft.value = '';
  submitError.value = null;
  attemptId.value = newAttemptId();
  startedAt.value = new Date().toISOString();
  await refresh();
}

/** «1..4» — выбрать вариант (как клик по кнопке). */
function pickOption(position: number): void {
  const option = (currentPrompt.value.options ?? [])[position];
  if (!option || submitting.value || attempt.value) return;

  draft.value = option;
  // Фокус снимаем: `defineShortcuts` гасит нативную активацию кнопки под
  // фокусом, и следующий `Enter` должен стать «Проверить», а не повторным
  // выбором того, что осталось под фокусом после клика мышью.
  const active = document.activeElement;
  if (active instanceof HTMLElement) active.blur();
}

/** `Backspace` — вернуть последнее поставленное слово (`order`). */
function undoWord(): void {
  if (currentItem.value?.renderer !== 'order' || submitting.value || attempt.value) return;

  const words = orderAnswerWords(draft.value);
  if (words.length === 0) return;
  draft.value = words.slice(0, -1).join(' ');
}

/**
 * `Enter` — главное действие потока: проверить ответ в прохождении, «Дальше» в
 * разборе.
 *
 * Если фокус на кнопке или ссылке, повторяем её клик: `defineShortcuts` отменяет
 * нативную активацию через `preventDefault`, и без этого `Enter` на выбранном
 * варианте или на «Дальше» не сработал бы как клик. Пока фокус в поле ввода,
 * шорткат выключен (`usingInput`) — там `Enter` отправляет форму сам.
 */
function onEnter(event?: KeyboardEvent): void {
  const target = event?.target as HTMLElement | null;
  const control = target?.closest?.('button, a[href]') as HTMLElement | null;

  if (control) {
    if (control.hasAttribute('disabled') || control.getAttribute('aria-disabled') === 'true') return;
    control.click();
    return;
  }

  if (reviewResult.value) {
    nextReview();
    return;
  }

  void check();
}

type FlowShortcuts = Record<
  string,
  { usingInput?: boolean | string; handler: (event?: KeyboardEvent) => void }
>;

/**
 * Шорткаты фазы. В итоге их нет: «Ещё раз» — осознанное действие, случайный
 * `Enter` не должен перезапускать набор.
 */
const flowShortcuts = computed<FlowShortcuts>(() => {
  const config: FlowShortcuts = {};
  if (loading.value || loadError.value || finished.value || isEmpty.value) return config;

  config.enter = { handler: onEnter };

  // Разбор: `Enter` — «Дальше», остальные клавиши не нужны.
  if (attempt.value) return config;

  const options = currentPrompt.value.options ?? [];
  if (options.length > 0) {
    for (let position = 0; position < Math.min(options.length, 4); position += 1) {
      config[String(position + 1)] = { handler: () => pickOption(position) };
    }
  }

  if (currentItem.value?.renderer === 'order') {
    config.backspace = { handler: () => undoWord() };
  }

  return config;
});

defineShortcuts(flowShortcuts, { layoutIndependent: true });
</script>

<template>
  <!-- Заголовка `h1` здесь нет: экран один (`/cards`), его `h1` — «Карточки».
       Второй `h1` в режиме упражнений сломал бы структуру заголовков страницы. -->
  <div class="w-full space-y-4">
    <!-- Загрузка: скелетоны той же формы, что полоса прогресса и карточка задания -->
    <template v-if="loading">
      <USkeleton class="h-2 w-full rounded-full" />
      <USkeleton class="h-56 rounded-2xl" />
    </template>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Задания не загрузились"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <!-- Пусто: словарь пуст (`reason: 'no_lexemes'`) или рецепты не дали заданий.
         Это не ошибка — объясняем, что делать дальше. -->
    <UCard v-else-if="isEmpty" :ui="{ body: 'p-8 text-center' }">
      <UIcon name="i-lucide-pen-line" class="mx-auto size-8 text-muted" />
      <p class="mt-3 text-base font-medium text-highlighted">Пока нечего упражнять</p>
      <p class="mt-1 text-sm text-muted">
        Задания собираются из ваших слов: добавьте слова в словарь — и набор появится.
      </p>
      <UButton to="/dictionary" size="lg" class="mt-5" icon="i-lucide-library-big">
        Добавить слова
      </UButton>
    </UCard>

    <!-- Итог набора -->
    <section v-else-if="summary" class="space-y-4" aria-labelledby="exercise-summary-title">
      <UCard>
        <div class="space-y-2">
          <p class="text-xs uppercase tracking-wider text-muted">Итог</p>
          <h2 id="exercise-summary-title" class="text-base font-medium text-highlighted">
            {{ verdict }}
          </h2>
          <UProgress
            :model-value="summary.percent"
            :max="100"
            size="sm"
            :aria-label="`Верных ответов: ${summary.percent} процентов`"
          />
          <p class="text-sm text-muted">
            {{ summary.correct }} из {{ summary.total }} верно — {{ summary.percent }}%.
          </p>
          <!-- Низкий процент — не «провал»: нейтральная подсказка вместо красных двоек. -->
          <p v-if="summary.percent < 60" class="text-sm text-muted">
            {{ EXERCISE_LOW_SCORE_HINT }}
          </p>
        </div>
      </UCard>

      <div class="flex flex-wrap items-center gap-2">
        <UButton size="lg" icon="i-lucide-rotate-ccw" :loading="status === 'pending'" @click="restart">
          Ещё раз
        </UButton>
        <!-- В «Карточках» ссылка на себя не нужна: режим переключается сегментом
             выше. Оставлена для случая, когда поток показывают вне `/cards`. -->
        <UButton
          v-if="showCardsLink"
          to="/cards"
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-layers"
        >
          К карточкам
        </UButton>
      </div>
    </section>

    <!-- Разбор: по заданию за раз, «Дальше» (Enter) -->
    <form
      v-else-if="reviewResult && reviewItem"
      class="space-y-4"
      @submit.prevent="nextReview"
    >
      <div class="space-y-1">
        <p class="text-sm text-muted">
          Разбор {{ reviewIndex + 1 }} из {{ attempt?.results.length ?? 0 }}
        </p>
        <UProgress
          :model-value="reviewPercent"
          :max="100"
          size="sm"
          :aria-label="`Разобрано заданий: ${reviewIndex} из ${attempt?.results.length ?? 0}`"
        />
      </div>

      <ExercisesExerciseCard :renderer="reviewItem.renderer" :prompt="reviewPrompt">
        <!-- `mask` в разборе: предложение целиком, с правильным словом в пропуске. -->
        <p
          v-if="!reviewPrompt.question && reviewIsMask"
          class="break-words text-lg leading-relaxed text-highlighted"
        >
          <span v-if="reviewPrompt.before">{{ reviewPrompt.before }}</span>
          <span class="mx-1 font-medium text-success">{{ reviewResult.expected }}</span>
          <span v-if="reviewPrompt.after">{{ reviewPrompt.after }}</span>
        </p>

        <ExercisesExerciseResult
          :correct="reviewResult.correct"
          :expected="reviewResult.expected"
          :your-answer="answers[reviewItem.itemId] ?? ''"
        />

        <div class="flex flex-wrap items-center gap-2">
          <UButton type="submit" size="lg" icon="i-lucide-arrow-right">
            Дальше
            <template #trailing>
              <UKbd size="sm">Enter</UKbd>
            </template>
          </UButton>
          <span class="text-sm text-muted">Итог набора — после последнего задания.</span>
        </div>
      </ExercisesExerciseCard>
    </form>

    <!-- Прохождение: задания по одному, «Проверить» (Enter) -->
    <section v-else-if="currentItem" class="space-y-4">
      <div class="space-y-1">
        <p class="text-sm text-muted">Задание {{ index + 1 }} из {{ total }}</p>
        <UProgress
          :model-value="runPercent"
          :max="100"
          size="sm"
          :aria-label="`Пройдено заданий: ${index} из ${total}`"
        />
      </div>

      <form class="space-y-4" @submit.prevent="check">
        <ExercisesExerciseCard :renderer="currentItem.renderer" :prompt="currentPrompt">
          <ExercisesChoiceAnswer
            v-if="currentItem.renderer === 'choice'"
            v-model="draft"
            :options="currentPrompt.options ?? []"
            :disabled="submitting"
          />

          <ExercisesMaskAnswer
            v-else-if="currentItem.renderer === 'mask'"
            v-model="draft"
            :prompt="currentPrompt"
            :disabled="submitting"
          />

          <ExercisesOrderAnswer
            v-else-if="currentItem.renderer === 'order'"
            v-model="draft"
            :words="currentPrompt.words ?? []"
            :disabled="submitting"
          />

          <ExercisesTypingAnswer v-else v-model="draft" :disabled="submitting" />

          <p v-if="currentItem.renderer === 'order'" class="text-sm text-muted">
            Клик по слову в предложении возвращает его назад,
            <UKbd size="sm">Backspace</UKbd> убирает последнее.
          </p>

          <div class="flex flex-wrap items-center gap-2">
            <UButton type="submit" size="lg" :loading="submitting" :disabled="!canCheck || submitting">
              Проверить
              <template #trailing>
                <UKbd size="sm">Enter</UKbd>
              </template>
            </UButton>
            <span class="text-sm text-muted">
              Ответы проверит сервер — эталон покажем после всего набора.
            </span>
          </div>
        </ExercisesExerciseCard>
      </form>

      <!-- Ошибка сети: ответы остались в памяти, повтор уходит тем же attemptId. -->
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
    </section>
  </div>
</template>
