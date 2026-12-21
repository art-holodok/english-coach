<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import {
  PLANNER_DAILY_INTENSITY_MAX,
  PLANNER_MIX_LABELS,
  PLANNER_MIX_MODULES,
  emptyPlannerGoal,
  mixSum,
  plannerErrorText,
  type PlannerGoal,
  type PlannerMix,
} from '~/utils/planner';

/**
 * Цель «Плана» — показ, а не ввод (D35).
 *
 * Раньше здесь были поля ручного ввода: «интенсивность в день» в баллах и пять
 * долей в процентах с суммой ровно 100. И то и другое — внутренняя валюта
 * системы: пользователю числа ничего не говорят. Теперь цель **задаётся только
 * предложением репетитора** («Предложить план» в анкете выше → черновик →
 * «Сохранить цель»), а форма показывает её по-человечески:
 *  - прогресс дня в процентах от цели (`UProgress`, без «баллов» в тексте);
 *  - разделы цели — словами («Карточки 35 %…»), чтобы было с чем сравнить
 *    панель «Микс разделов».
 *
 * **Черновик (`draft`)** — ответ `POST /api/planner/plan/propose` (или из
 * `plan.proposed`): он не меняет цель, пока владелец не нажал «Сохранить цель».
 * Кнопки «Полегче»/«Амбициознее» — вместо ручного ввода: шаг ±20 % от значения
 * черновика (или текущей цели, если черновика ещё нет) с округлением до целого.
 *
 * Сохранение — `PATCH /api/planner/goal` (`{ dailyIntensity, mix }` — тот же
 * контракт, что у `propose`): ответ отдаётся наверх событием `saved`, страница
 * подставляет его в `useAsyncData`, и блок «Сегодня» пересчитывается без
 * перезагрузки.
 */
const props = defineProps<{
  /** Текущая цель с сервера (`dailyIntensity: 0` — цель не задана). */
  goal: PlannerGoal;
  /** Факт дня по интенсивности — из него считается прогресс к цели в процентах. */
  todayIntensity?: number;
  /**
   * Черновик из предложения репетитора: `{ dailyIntensity, mix }`.
   * `null`/не передан — черновика нет.
   *
   * Меняем по ссылке: страница передаёт новый объект на каждое предложение,
   * поэтому правка владельца («Полегче») не затирается.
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

/** Шаг кнопок «Полегче»/«Амбициознее»: ±20 % от значения (с округлением). */
const ADJUST_STEP = 0.2;

/** Минимум, до которого можно «облегчить» цель: ноль — это «цель не задана». */
const INTENSITY_FLOOR = 1;

/** Черновик цели: пришёл из предложения или собран кнопками «Полегче»/«Амбициознее». */
const draftGoal = ref<PlannerGoal | null>(props.draft ? cloneGoal(props.draft) : null);
const saving = ref(false);
const error = ref<string | null>(null);
const saved = ref(false);

function cloneGoal(goal: PlannerGoal): PlannerGoal {
  const mix: PlannerMix = { cards: 0, exercises: 0, essays: 0, chat: 0, reading: 0 };
  for (const module of PLANNER_MIX_MODULES) mix[module] = Number(goal.mix?.[module] ?? 0);
  return { dailyIntensity: Number(goal.dailyIntensity ?? 0), mix };
}

/** Цель задана (`0` — «цель не задана»). */
const hasGoal = computed(() => Number(props.goal.dailyIntensity ?? 0) > 0);

/** Целевой микс задан (сумма долей 100). */
const hasMix = computed(() => mixSum(props.goal.mix) > 0);

/** Прогресс дня в процентах от цели (не больше 100 — полоса не «переполняется»). */
const percent = computed(() => {
  if (!hasGoal.value) return 0;
  const fact = Number(props.todayIntensity ?? 0);
  const value = Number.isFinite(fact) ? fact : 0;
  return Math.min(100, Math.max(0, Math.round((value / props.goal.dailyIntensity) * 100)));
});

/**
 * Предложение изменит цель по-человечески: «впервые», «останется прежней»,
 * «на 20 % больше/меньше». Никаких баллов в тексте.
 */
const draftDelta = computed(() => {
  const next = draftGoal.value;
  if (!next) return '';
  const current = Number(props.goal.dailyIntensity ?? 0);
  const value = Number(next.dailyIntensity ?? 0);

  if (!hasGoal.value) return 'Цель дня появится впервые';
  if (value === current) return 'Цель дня останется прежней';
  const delta = Math.round(((value - current) / current) * 100);
  if (delta === 0) return 'Почти как сейчас';
  return delta > 0 ? `Цель дня вырастет на ${delta} %` : `Цель дня станет на ${Math.abs(delta)} % меньше`;
});

/** Цель совпадает с черновиком — сохранять нечего. */
const draftChanged = computed(() => {
  const next = draftGoal.value;
  if (!next) return false;
  if (Number(next.dailyIntensity ?? 0) !== Number(props.goal.dailyIntensity ?? 0)) return true;
  return PLANNER_MIX_MODULES.some(
    (module) => Number(next.mix?.[module] ?? 0) !== Number(props.goal.mix?.[module] ?? 0),
  );
});

/** База для «Полегче»/«Амбициознее»: черновик, а если его нет — текущая цель. */
const adjustBase = computed(() => {
  const base = draftGoal.value ?? props.goal;
  return Number(base?.dailyIntensity ?? 0);
});

/** Есть ли что облегчать/усиливать (нулевая цель — нечего менять). */
const canAdjust = computed(() => adjustBase.value > 0 && !saving.value);

const canSave = computed(() => draftGoal.value !== null && draftChanged.value && !saving.value);

/** Сервер прислал новую цель (загрузка/повтор) — черновик не трогаем. */
watch(
  () => props.goal,
  () => {
    // Эхо нашего же `PATCH` — черновик совпал с целью, «Цель сохранена» не гасим.
    if (!draftChanged.value) return;
    saved.value = false;
  },
  { deep: true },
);

/** Пришло новое предложение репетитора — подставляем его в черновик. */
watch(
  () => props.draft,
  (next) => {
    if (!next) return;
    draftGoal.value = cloneGoal(next);
    saved.value = false;
    error.value = null;
  },
  { immediate: true },
);

/**
 * «Полегче»/«Амбициознее»: шаг ±20 % от базы (черновика или текущей цели).
 *
 * Округление до целого: цель в баллах — целое число (`PATCH /goal` принимает
 * только целое). Ниже единицы не опускаемся: ноль — это «цель не задана», и
 * «полегче» не должно случайно стирать цель.
 */
function adjust(direction: 'lighter' | 'harder'): void {
  const base = adjustBase.value;
  if (base <= 0) return;

  const factor = direction === 'lighter' ? 1 - ADJUST_STEP : 1 + ADJUST_STEP;
  let value = Math.round(base * factor);
  // Шаг обязан быть шагом: на маленькой цели округление возвращало бы то же
  // число, и кнопка выглядела бы сломанной.
  if (direction === 'lighter' && value >= base) value = base - 1;
  if (direction === 'harder' && value <= base) value = base + 1;
  value = Math.min(PLANNER_DAILY_INTENSITY_MAX, Math.max(INTENSITY_FLOOR, value));

  const source = draftGoal.value ?? props.goal;
  draftGoal.value = { ...cloneGoal(source), dailyIntensity: value };
  saved.value = false;
  error.value = null;
}

async function save(): Promise<void> {
  const next = draftGoal.value;
  if (!next || !canSave.value) return;

  saving.value = true;
  error.value = null;
  saved.value = false;

  const payload = cloneGoal(next);

  try {
    if (props.demo) {
      // Витрина: показываем состояние «сохранено» без запроса — `PATCH` из
      // витрины менял бы настоящую цель владельца.
      saved.value = true;
      emit('saved', payload);
      return;
    }

    const result = await api.request<PlannerGoal>('/planner/goal', {
      method: 'PATCH',
      body: payload,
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
    <!-- Цель по-человечески: прогресс дня в процентах, без баллов -->
    <div class="space-y-2" data-plan-goal-current>
      <template v-if="hasGoal">
        <p class="text-sm text-muted">
          Сегодня <span class="font-medium tabular-nums text-highlighted">{{ percent }} %</span> от
          цели дня
        </p>
        <UProgress
          :model-value="percent"
          size="sm"
          :aria-label="`Прогресс дня: ${percent}% от цели`"
        />
        <ul v-if="hasMix" class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-highlighted">
          <li v-for="module in PLANNER_MIX_MODULES" :key="`goal-mix-${module}`">
            {{ PLANNER_MIX_LABELS[module] }} —
            <span class="tabular-nums">{{ goal.mix[module] }} %</span>
          </li>
        </ul>
      </template>
      <p v-else class="text-sm text-muted">
        Цель пока не задана. Нажмите «Предложить план» в анкете выше — репетитор соберёт
        черновик, а вы его сохраните.
      </p>
    </div>

    <!-- Черновик из предложения: цель изменится только после «Сохранить цель» -->
    <div v-if="draftGoal" class="surface-row space-y-3 p-3" data-plan-goal-draft>
      <div class="space-y-1">
        <p class="text-sm text-highlighted">Черновик цели: {{ draftDelta }}</p>
        <p class="text-sm text-muted">
          Нажмите «Сохранить цель» — или подправьте шаг кнопками «Полегче»/«Амбициознее»
          (±20 %). Доли разделов — как в черновике.
        </p>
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
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-minus"
          label="Полегче"
          :disabled="!canAdjust"
          aria-label="Полегче — цель на 20 % меньше"
          @click="adjust('lighter')"
        />
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          icon="i-lucide-plus"
          label="Амбициознее"
          :disabled="!canAdjust"
          aria-label="Амбициознее — цель на 20 % больше"
          @click="adjust('harder')"
        />
        <span v-if="saved" class="flex items-center gap-1.5 text-sm text-success">
          <UIcon name="i-lucide-circle-check" class="size-4" aria-hidden="true" />
          Цель сохранена
        </span>
      </div>
    </div>

    <!-- Без черновика цель всё равно можно подправить на ±20 % (кнопки вместо полей) -->
    <div v-else-if="hasGoal" class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-minus"
        label="Полегче"
        :disabled="!canAdjust"
        aria-label="Полегче — цель на 20 % меньше"
        @click="adjust('lighter')"
      />
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-plus"
        label="Амбициознее"
        :disabled="!canAdjust"
        aria-label="Амбициознее — цель на 20 % больше"
        @click="adjust('harder')"
      />
      <span v-if="saved" class="flex items-center gap-1.5 text-sm text-success">
        <UIcon name="i-lucide-circle-check" class="size-4" aria-hidden="true" />
        Цель сохранена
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
