<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import {
  PLAN_KINDS,
  PLAN_KIND_LABELS,
  PLAN_MINUTES_MAX,
  PLAN_MINUTES_MIN,
  PLAN_SKILLS,
  PLAN_TARGET_LEVELS,
  normalizePlannerPlan,
  normalizePlanSkills,
  normalizeProposal,
  plannerErrorText,
  type PlanKind,
  type PlanSkills,
  type PlannerPlan,
  type PlannerProposal,
} from '~/utils/planner';

/**
 * Анкета «Зачем вы учите язык» (этап 8.2).
 *
 * Зачем она нужна. Цель — это «сколько», а анкета — «зачем» и «куда»: режим
 * (поддерживать уровень или поднять), срок, минуты в день и приоритеты навыков
 * (`skills`, шкала `0..10`, D35). По ней репетитор понимает, к чему ученик идёт
 * (одна строка в промпте занятия), а модель — каким может быть план
 * (`POST /api/planner/plan/propose`).
 *
 * Сохранение — явной кнопкой (`PATCH /api/planner/plan`): ответы меняют редко, и
 * «сохраняется на каждый клик» здесь только мешало бы (как у формы цели рядом).
 * Поля отправляются целиком: `null` — осознанное «стёр ответ», поэтому снятую
 * дату или минуты не нужно угадывать по разнице.
 *
 * **«Предложить план» — только черновик.** Кнопка активна, когда режим отвечен
 * (`kind`), потому что без него сервер откажет (`400`). Перед запросом к модели
 * несохранённые ответы сохраняются: иначе модель собирала бы план по старой
 * анкете. Ответ модели показывается карточкой (`PlanProposalCard`) и через
 * событие `proposed` уходит наверх — страница подставляет его в черновик формы
 * цели. Само предложение цель **не меняет**: владелец нажимает «Сохранить цель»
 * (или «Полегче»/«Амбициознее»).
 *
 * Ошибки модели (нет ключа, лимит токенов, ответ не по формату) показываются
 * по-русски в `UAlert` и не «ломают» экран: ответы анкеты уже сохранены, план
 * можно попросить ещё раз.
 */
const props = defineProps<{
  /** Ответы анкеты и последнее предложение модели (`GET /api/planner/plan`). */
  plan: PlannerPlan;
  /**
   * Режим витрины (`/design`): проверки и состояния работают, но запроса на
   * сервер нет — у витрины нет права менять анкету владельца.
   */
  demo?: boolean;
}>();

const emit = defineEmits<{
  /** Анкета сохранена: страница подставляет ответ в `useAsyncData`. */
  saved: [plan: PlannerPlan];
  /** Модель собрала предложение: страница отдаёт его в черновик формы цели. */
  proposed: [proposal: PlannerProposal];
}>();

const api = useApi();

/** Черновик ответов — из сохранённой анкеты (и приходит с сервера). */
const kind = ref<PlanKind | null>(props.plan.kind);
const targetLevelDraft = ref<string | undefined>(props.plan.targetLevel ?? undefined);
const deadlineDraft = ref(props.plan.deadline ?? '');
const minutesDraft = ref(
  props.plan.minutesPerDay === undefined || props.plan.minutesPerDay === null
    ? ''
    : String(props.plan.minutesPerDay),
);
const skills = ref<PlanSkills>(normalizePlanSkills(props.plan.skills));

/** Последнее предложение: своё (после `propose`) или сохранённое на сервере. */
const proposal = ref<PlannerProposal | null>(props.plan.proposed);

const saving = ref(false);
const saved = ref(false);
const error = ref<string | null>(null);
const proposing = ref(false);
const proposeError = ref<string | null>(null);

/** Пункты списка ступеней: подпись = значение (как в профиле, `CEFR_LADDER`). */
const LEVEL_ITEMS = PLAN_TARGET_LEVELS.map((level) => ({ label: level, value: level }));

/** Иконки сегментов — по смыслу режима. */
const KIND_ICONS: Record<PlanKind, string> = {
  maintain: 'i-lucide-repeat',
  level_up: 'i-lucide-trending-up',
};

/**
 * Целое минут из черновика или `null`.
 *
 * Вход — `unknown`: `UInput type="number"` кладёт в `v-model` число, очистка
 * поля даёт `''`, а с сервера значение приходит строкой (тот же приём, что в
 * `GoalForm.vue`).
 */
function parseMinutes(value: unknown): number | null {
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < PLAN_MINUTES_MIN || parsed > PLAN_MINUTES_MAX) {
    return null;
  }
  return parsed;
}

const minutesFilled = computed(() => String(minutesDraft.value ?? '').trim() !== '');
const minutesValue = computed(() => parseMinutes(minutesDraft.value));
const minutesError = computed(() => {
  if (!minutesFilled.value || minutesValue.value !== null) return undefined;
  return `Введите целое число от ${PLAN_MINUTES_MIN} до ${PLAN_MINUTES_MAX}`;
});

/** Тело `PATCH /api/planner/plan` — все ответы целиком. */
const draft = computed(() => ({
  kind: kind.value,
  targetLevel: kind.value === 'level_up' ? (targetLevelDraft.value ?? null) : null,
  deadline: deadlineDraft.value.trim() || null,
  minutesPerDay: minutesValue.value,
  skills: { ...skills.value },
}));

/** Приоритеты изменились (по любому из шести навыков). */
const skillsChanged = computed(() => {
  const stored = normalizePlanSkills(props.plan.skills);
  return PLAN_SKILLS.some((skill) => Number(draft.value.skills[skill]) !== stored[skill]);
});

/** Черновик отличается от сохранённого (кнопка «Сохранить ответы» оживает). */
const changed = computed(() => {
  const stored = props.plan;
  return (
    draft.value.kind !== stored.kind ||
    draft.value.targetLevel !== (stored.targetLevel ?? null) ||
    draft.value.deadline !== (stored.deadline ?? null) ||
    draft.value.minutesPerDay !== (stored.minutesPerDay ?? null) ||
    skillsChanged.value
  );
});

const canSave = computed(() => changed.value && minutesError.value === undefined && !saving.value);

/** Кнопка «Предложить план»: нужен режим (иначе сервер ответит `400`). */
const canPropose = computed(() => kind.value !== null && !proposing.value);

/** Сервер прислал другую анкету (загрузка/повтор) — подтягиваем черновики. */
watch(
  () => props.plan,
  (plan) => {
    proposal.value = plan.proposed;
    // Эхо нашего же `PATCH` — черновик уже такой же, поля не трогаем и
    // «Ответы сохранены» не гасим (как в `GoalForm.vue`).
    if (!changed.value) return;

    kind.value = plan.kind;
    targetLevelDraft.value = plan.targetLevel ?? undefined;
    deadlineDraft.value = plan.deadline ?? '';
    minutesDraft.value =
      plan.minutesPerDay === undefined || plan.minutesPerDay === null
        ? ''
        : String(plan.minutesPerDay);
    skills.value = normalizePlanSkills(plan.skills);
    saved.value = false;
  },
  { deep: true },
);

/** Правка любого ответа снимает «Сохранено» и прошлые ошибки. */
watch([kind, targetLevelDraft, deadlineDraft, minutesDraft, skills], () => {
  saved.value = false;
  error.value = null;
});

/** Сегмент режима: повторный клик по выбранному ответ не сбрасывает. */
function chooseKind(next: PlanKind): void {
  if (kind.value === next) return;
  kind.value = next;
  // Ступень нужна только «поднять уровень»: при смене режима её не тащим.
  if (next !== 'level_up') targetLevelDraft.value = undefined;
}

/** Приоритеты из панели — в черновик анкеты (сохранятся вместе с ней). */
function setSkills(next: PlanSkills): void {
  skills.value = normalizePlanSkills(next);
}

/** Анкета «как её увидят другие блоки» — после успешного сохранения. */
function nextPlan(): PlannerPlan {
  return normalizePlannerPlan({
    ...props.plan,
    ...draft.value,
    proposed: proposal.value,
  });
}

type SaveResult = 'saved' | 'unchanged' | 'failed';

async function save(): Promise<SaveResult> {
  // Минуты вне 5..480: у поля уже есть подсказка-ошибка, дублируем её в алерт
  // — иначе нажатие «Сохранить ответы»/«Предложить план» выглядело бы «ничем».
  if (minutesError.value !== undefined) {
    error.value = minutesError.value;
    return 'failed';
  }
  if (!props.demo && !canSave.value) return changed.value ? 'failed' : 'unchanged';
  if (props.demo && !changed.value) return 'unchanged';

  saving.value = true;
  error.value = null;
  saved.value = false;

  try {
    if (props.demo) {
      // Витрина: показываем состояние «сохранено» без запроса.
      saved.value = true;
      emit('saved', nextPlan());
      return 'saved';
    }

    const result = await api.request<PlannerPlan>('/planner/plan', {
      method: 'PATCH',
      body: draft.value,
    });
    saved.value = true;
    emit('saved', normalizePlannerPlan(result));
    return 'saved';
  } catch (e: unknown) {
    error.value = plannerErrorText(e, 'Не удалось сохранить ответы — проверьте соединение');
    return 'failed';
  } finally {
    saving.value = false;
  }
}

/**
 * `POST /api/planner/plan/propose` — предложение плана моделью.
 *
 * Несохранённые ответы сначала сохраняются (`PATCH`): модель должна собирать
 * план по тому, что владелец видит на экране, а не по прошлой версии анкеты.
 */
async function propose(): Promise<void> {
  if (!canPropose.value) return;

  proposing.value = true;
  proposeError.value = null;

  try {
    if (changed.value) {
      const result = await save();
      if (result === 'failed') return;
    }

    if (props.demo) {
      proposal.value = DEMO_PROPOSAL;
      emit('proposed', DEMO_PROPOSAL);
      return;
    }

    const result = await api.request<PlannerProposal>('/planner/plan/propose', {
      method: 'POST',
      body: {},
    });
    const next = normalizeProposal(result);
    if (!next) {
      proposeError.value = 'Модель ответила не по формату. Попробуйте ещё раз.';
      return;
    }
    proposal.value = next;
    emit('proposed', next);
  } catch (e: unknown) {
    proposeError.value = plannerErrorText(
      e,
      'Не удалось собрать план — проверьте соединение и попробуйте ещё раз',
    );
  } finally {
    proposing.value = false;
  }
}

/** Витрине нужно что-то показать после нажатия — сервера там нет. */
const DEMO_PROPOSAL: PlannerProposal = {
  dailyIntensity: 40,
  mix: { cards: 35, exercises: 25, essays: 15, chat: 15, reading: 10 },
  rationale:
    'За две недели вы занимались 9 дней из 14 и в среднем набирали 18 баллов в день. Начинать с 40 баллов и упора на разговор — посильный шаг к цели, а не рывок.',
  generatedAt: '2026-12-16T09:00:00.000Z',
};

// Страница зовёт пересбор плана из подсказки о дрейфе — кнопка живёт здесь,
// рядом с анкетой (см. `pages/plan/index.vue`, баннер «план великоват/маловат»).
defineExpose({ propose });
</script>

<template>
  <div class="space-y-4">
    <!-- Режим: два равноправных варианта — сегмент пилюль, а не свитч
         (DESIGN.md §5: выбор из равноправных вариантов — кнопки с aria-pressed). -->
    <UFormField
      label="Зачем вы учите язык"
      name="plan-kind"
      description="Поддерживать уровень — чтобы не растерять; поднять — чтобы выйти на следующую ступень. От ответа зависит, что предложит репетитор и какую строку о цели он увидит в занятии."
    >
      <div class="flex flex-wrap gap-2" role="group" aria-label="Режим цели">
        <UButton
          v-for="option in PLAN_KINDS"
          :key="option"
          color="neutral"
          :variant="kind === option ? 'soft' : 'outline'"
          size="lg"
          :icon="KIND_ICONS[option]"
          :aria-pressed="kind === option"
          @click="chooseKind(option)"
        >
          {{ PLAN_KIND_LABELS[option] }}
        </UButton>
      </div>
    </UFormField>

    <!-- Ступень — только при «поднять уровень»: в режиме поддержки она
         бессмысленна и сервер такую анкету отвергнет. -->
    <UFormField
      v-if="kind === 'level_up'"
      label="До какого уровня"
      name="plan-target-level"
      description="Ступень CEFR, к которой идём. Список тот же, что у профиля: A1…C2."
    >
      <USelect
        v-model="targetLevelDraft"
        :items="LEVEL_ITEMS"
        placeholder="Выберите ступень"
        size="lg"
        class="w-full sm:w-40"
        aria-label="До какого уровня"
      />
    </UFormField>

    <div class="grid gap-3 sm:grid-cols-2">
      <UFormField
        label="Срок"
        name="plan-deadline"
        description="К какому дню хотите прийти к цели. Дата должна быть в будущем; можно не заполнять."
      >
        <UInput v-model="deadlineDraft" type="date" size="lg" class="w-full" aria-label="Срок" />
      </UFormField>

      <UFormField
        label="Минут в день"
        name="plan-minutes"
        :error="minutesError"
        :description="`Сколько минут в день вы готовы заниматься — от ${PLAN_MINUTES_MIN} до ${PLAN_MINUTES_MAX}. Поле можно оставить пустым.`"
      >
        <UInput
          v-model="minutesDraft"
          type="number"
          :min="PLAN_MINUTES_MIN"
          :max="PLAN_MINUTES_MAX"
          step="1"
          size="lg"
          inputmode="numeric"
          class="w-full sm:w-32"
          aria-label="Минут в день"
        />
      </UFormField>
    </div>

    <!-- Приоритеты навыков (D35): шкала 0..10 вместо прежнего «что важнее» →
         из неё сервер сам считает доли разделов (`skillsToMix`). -->
    <PlanSkillsPanel :skills="skills" @update:skills="setSkills" />

    <!-- Действия панели: оба нейтральные — главный акцент экрана у «Сохранить
         цель» ниже (DESIGN.md §2: один экран — один primary). -->
    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        variant="outline"
        size="lg"
        icon="i-lucide-check"
        label="Сохранить ответы"
        :loading="saving"
        :disabled="!canSave"
        @click="save"
      />
      <UButton
        color="neutral"
        variant="soft"
        size="lg"
        icon="i-lucide-sparkles"
        label="Предложить план"
        :loading="proposing"
        :disabled="!canPropose"
        @click="propose"
      />
      <span v-if="saved" class="flex items-center gap-1.5 text-sm text-success">
        <UIcon name="i-lucide-circle-check" class="size-4" aria-hidden="true" />
        Ответы сохранены
      </span>
      <span v-else-if="kind === null" class="text-sm text-muted">
        Выберите режим — и можно просить репетитора собрать план.
      </span>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Ответы не сохранились"
      :description="error"
      role="alert"
    />

    <!-- Ошибка модели: анкета цела, план можно попросить ещё раз. -->
    <UAlert
      v-if="proposeError"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="План не собрался"
      :description="proposeError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: propose },
      ]"
    />

    <!-- Последнее предложение: показывается до следующего, цель сама не меняется. -->
    <PlanProposalCard v-if="proposal" :proposal="proposal" />
  </div>
</template>
