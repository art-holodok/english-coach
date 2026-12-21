<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import {
  PLANNER_DAILY_INTENSITY_MAX,
  PLANNER_DAILY_INTENSITY_MIN,
  PLANNER_MIX_LABELS,
  PLANNER_MIX_MODULES,
  emptyPlannerGoal,
  mixSum,
  plannerErrorText,
  type PlannerGoal,
  type PlannerMix,
  type PlannerMixModule,
} from '~/utils/planner';

/**
 * Форма цели «Плана»: интенсивность в день и доли разделов.
 *
 * Сохранение — явной кнопкой (`PATCH /api/planner/goal`): цель ставят редко, и
 * «сохраняется на каждую цифру» здесь только мешало бы — пока набираешь «120»,
 * успевает уйти «1» и «12». Кнопка блокируется, пока черновик не изменился или
 * пока значения не проходят проверку (те же границы, что в DTO сервера: 0..500
 * и целые 0..100, сумма микса 0 или 100).
 *
 * Черновики — строкой или числом: `UInput` с `type="number"` отдаёт в `v-model`
 * **число** (`looseToNumber` в самом компоненте), а очистку поля — пустую строку.
 * Поэтому значение поля всегда нормализуется через `String(value ?? '').trim()`:
 * ждать там строку нельзя (`TypeError: value.trim is not a function`). Сумма
 * микса проверяется по **всем** пяти полям сразу: «карточки 40 %» без
 * остальных — не микс, и сервер такую цель отвергнет (`400`).
 *
 * Ответ сервера (`{ dailyIntensity, mix }`) отдаётся наверх событием `saved`:
 * страница подставляет его в `useAsyncData`, чтобы блок «Сегодня» и прогресс
 * цели показали новое значение без перезагрузки.
 *
 * **Черновик из предложения репетитора (этап 8.2).** Проп `draft` — числа из
 * `plan.proposed` (или из ответа `POST /api/planner/plan/propose`): они только
 * заполняют поля формы, а не меняют цель. Сохраняет владелец — той же кнопкой
 * «Сохранить цель», и только тогда уходит `PATCH /api/planner/goal`. Так
 * предложение модели остаётся черновиком, пока человек не нажал кнопку.
 */
const props = defineProps<{
  /** Текущая цель с сервера (`dailyIntensity: 0` — цель не задана). */
  goal: PlannerGoal;
  /**
   * Черновик из предложения репетитора: числа, которые надо подставить в поля.
   * `null`/не передан — поля берутся из `goal`.
   *
   * Меняем по ссылке: одна и та же ссылка дважды не применяется (страница
   * передаёт новый объект на каждое предложение), поэтому владелец может
   * править поля после подстановки и его правка не затрётся.
   */
  draft?: PlannerGoal | null;
  /**
   * Режим витрины (`/design`): проверки и состояние «сохранено» работают, но
   * запроса на сервер нет — у витрины нет права менять настоящую цель.
   */
  demo?: boolean;
}>();

const emit = defineEmits<{ saved: [goal: PlannerGoal] }>();

const api = useApi();

const MIX_PERCENT_MIN = 0;
const MIX_PERCENT_MAX = 100;

/**
 * Черновик интенсивности: с сервера — строкой. В рантайме сюда попадает и
 * число (`UInput type="number"` отдаёт его в `v-model`), поэтому всё чтение
 * черновика идёт через `parseIntInRange(value: unknown)`.
 */
const intensityDraft = ref(String(props.goal.dailyIntensity));

/** Черновики долей — тоже строкой; число из поля приходит только в рантайме. */
const mixDrafts = reactive<Record<PlannerMixModule, string>>({
  cards: String(props.goal.mix.cards),
  exercises: String(props.goal.mix.exercises),
  essays: String(props.goal.mix.essays),
  chat: String(props.goal.mix.chat),
  reading: String(props.goal.mix.reading),
});

const saving = ref(false);
const error = ref<string | null>(null);
const saved = ref(false);

/** Сервер прислал новую цель (загрузка/повтор) — подтягиваем черновики. */
watch(
  () => props.goal,
  (goal) => {
    // Цель совпадает с черновиком (эхо нашего же `PATCH` — страница подставляет
    // ответ в `:goal`): поля не трогаем и «Цель сохранена» не гасим.
    const sameAsDraft =
      intensityValue.value === goal.dailyIntensity &&
      PLANNER_MIX_MODULES.every((module) => mixValues.value[module] === goal.mix[module]);
    if (sameAsDraft) return;

    intensityDraft.value = String(goal.dailyIntensity);
    for (const module of PLANNER_MIX_MODULES) mixDrafts[module] = String(goal.mix[module]);
    saved.value = false;
  },
  { deep: true },
);

/** Правка любого поля снимает «Сохранено» и прошлую ошибку. */
watch([intensityDraft, () => ({ ...mixDrafts })], () => {
  saved.value = false;
  error.value = null;
});

/**
 * Пришло предложение репетитора — подставляем его числа в поля формы.
 *
 * Цель при этом НЕ меняется: черновик ждёт «Сохранить цель». Сохранённое
 * значение после подстановки изменилось, поэтому кнопка сразу активна.
 */
function applyDraft(next: PlannerGoal | null | undefined): void {
  if (!next) return;
  intensityDraft.value = String(next.dailyIntensity);
  for (const module of PLANNER_MIX_MODULES) mixDrafts[module] = String(next.mix[module]);
  saved.value = false;
  error.value = null;
}

watch(
  () => props.draft,
  (next) => applyDraft(next),
  { immediate: true },
);

/**
 * Целое в границах или `null` (пустое поле, дробное, вне диапазона).
 *
 * Вход — `unknown`: `UInput type="number"` кладёт в `v-model` число, очистка
 * поля даёт `''`, а с сервера черновик приходит строкой.
 */
function parseIntInRange(value: unknown, min: number, max: number): number | null {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}

const intensityValue = computed(() =>
  parseIntInRange(intensityDraft.value, PLANNER_DAILY_INTENSITY_MIN, PLANNER_DAILY_INTENSITY_MAX),
);
const intensityError = computed(() =>
  intensityValue.value === null
    ? `Введите целое число от ${PLANNER_DAILY_INTENSITY_MIN} до ${PLANNER_DAILY_INTENSITY_MAX}`
    : undefined,
);

const mixValues = computed<PlannerMix>(() => {
  const mix: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };
  for (const module of PLANNER_MIX_MODULES) {
    mix[module] =
      parseIntInRange(mixDrafts[module], MIX_PERCENT_MIN, MIX_PERCENT_MAX) ?? Number.NaN;
  }
  return mix;
});

/** Все ли пять долей — целые 0..100. */
const mixFieldsValid = computed(() =>
  PLANNER_MIX_MODULES.every((module) => Number.isFinite(mixValues.value[module])),
);

/** Сумма микса, когда все поля разобраны (`null` — есть нечисловое поле). */
const mixTotal = computed(() => (mixFieldsValid.value ? mixSum(mixValues.value) : null));

/** Сумма обязана быть `0` («микс не задан») или `100`. */
const mixSumValid = computed(() => mixTotal.value === 0 || mixTotal.value === 100);

const mixSumError = computed(() => {
  if (!mixFieldsValid.value || mixSumValid.value) return undefined;
  return `В сумме должно быть 100 % (или все нули — «микс не задан»), сейчас ${mixTotal.value} %`;
});

/** Ошибка одного поля долей. */
function mixFieldError(module: PlannerMixModule): string | undefined {
  return Number.isFinite(mixValues.value[module])
    ? undefined
    : `Введите целое число от ${MIX_PERCENT_MIN} до ${MIX_PERCENT_MAX}`;
}

const changed = computed(() => {
  if (intensityValue.value === null || !mixFieldsValid.value) return false;
  if (intensityValue.value !== props.goal.dailyIntensity) return true;
  return PLANNER_MIX_MODULES.some((module) => mixValues.value[module] !== props.goal.mix[module]);
});

const canSave = computed(() => changed.value && mixSumValid.value && !saving.value);

async function save(): Promise<void> {
  if (!canSave.value || intensityValue.value === null) return;

  saving.value = true;
  error.value = null;
  saved.value = false;

  const mix: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };
  for (const module of PLANNER_MIX_MODULES) mix[module] = mixValues.value[module];

  try {
    if (props.demo) {
      // Витрина: показываем состояние «сохранено» без запроса — `PATCH` из
      // витрины менял бы настоящую цель владельца.
      saved.value = true;
      emit('saved', { dailyIntensity: intensityValue.value, mix });
      return;
    }

    const result = await api.request<PlannerGoal>('/planner/goal', {
      method: 'PATCH',
      body: { dailyIntensity: intensityValue.value, mix },
    });
    saved.value = true;
    emit('saved', result ?? emptyPlannerGoal());
  } catch (e: unknown) {
    error.value = plannerErrorText(e, 'Не удалось сохранить цель — проверьте соединение');
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-3">
    <UFormField
      label="Интенсивность в день"
      name="plan-goal-intensity"
      :error="intensityError"
      description="Сколько баллов хотите набирать за день. Балл — это усилие: повторение карточки 1, продукция 3, задание упражнения 2, сообщение в занятии 1, сочинение — 0,15 за слово, дочитанная глава книги — 2. Ноль — цель не задана."
    >
      <UInput
        v-model="intensityDraft"
        type="number"
        :min="PLANNER_DAILY_INTENSITY_MIN"
        :max="PLANNER_DAILY_INTENSITY_MAX"
        step="1"
        size="lg"
        inputmode="numeric"
        class="w-full sm:w-32"
        aria-label="Интенсивность в день, баллов"
      />
    </UFormField>

    <div class="space-y-2">
      <p class="text-sm text-muted">
        Доли разделов — от 100 % недели. В сумме 0 (микс не задан) или 100.
      </p>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <UFormField
          v-for="module in PLANNER_MIX_MODULES"
          :key="module"
          :label="`${PLANNER_MIX_LABELS[module]}, %`"
          :name="`plan-goal-mix-${module}`"
          :error="mixFieldError(module)"
        >
          <UInput
            v-model="mixDrafts[module]"
            type="number"
            :min="MIX_PERCENT_MIN"
            :max="MIX_PERCENT_MAX"
            step="1"
            size="lg"
            inputmode="numeric"
            class="w-full"
            :aria-label="`Доля раздела «${PLANNER_MIX_LABELS[module]}», процентов`"
          />
        </UFormField>
      </div>
      <p v-if="mixSumError" class="text-sm text-error" role="alert">{{ mixSumError }}</p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="primary"
        size="lg"
        icon="i-lucide-check"
        label="Сохранить цель"
        :loading="saving"
        :disabled="!canSave"
        @click="save"
      />
      <span v-if="saved" class="flex items-center gap-1.5 text-sm text-success">
        <UIcon name="i-lucide-circle-check" class="size-4" aria-hidden="true" />
        Цель сохранена
      </span>
      <span v-else-if="draft && changed" class="text-sm text-muted">
        Черновик из предложения репетитора — цель изменится только после «Сохранить цель».
      </span>
      <span v-else class="text-sm text-muted">
        Цель видит только этот экран — на остальные разделы она не влияет.
      </span>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Цель не сохранилась"
      :description="error"
      role="alert"
    />
  </div>
</template>
