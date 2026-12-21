<script setup lang="ts">
import { useBranding } from '~/composables/useBranding';
import {
  PLANNER_MIX_LABELS,
  PLANNER_MIX_MODULES,
  driftHint,
  emptyPlannerPlan,
  emptyPlannerStats,
  intensityLabel,
  minutesLabel,
  mixSum,
  normalizePlannerPlan,
  plannerErrorText,
  weekMixPoints,
  weekMixShares,
  type PlannerGoal,
  type PlannerPlan,
  type PlannerProposal,
  type PlannerStats,
} from '~/utils/planner';

/**
 * /plan — «План» (этапы 8.1 + 8.2): сколько сделано, сколько хочется и зачем.
 *
 * Что здесь есть и почему именно это:
 *  1. **Сегодня** — усилие за день (баллы — факт) и прогресс к цели дня полосой
 *     в процентах. Цель `0` — это «цель не задана», а не «ноль процентов»:
 *     экран не рисует пустую полосу, а пишет словами.
 *  2. **Неделя** — график с двумя показателями на день (`PlanWeekIntensity`):
 *     баллы и минуты. Пустые дни — нули, а не пропуск: ряд всегда ровно 7 дней.
 *  3. **Итоги** — серия дней с занятиями, дни без занятий и счётчик открытий
 *     приложения (D25) отдельной строкой. Открытия — своя метрика и в
 *     «активность» не подмешивается (`streak` считается по интенсивности > 0).
 *  4. **Микс** — фактические доли разделов за неделю против цели (если задана).
 *  5. **Зачем вы учите язык** — анкета (`PlanSurvey`, шаг 8.2): режим, срок,
 *     минуты в день и приоритеты навыков по шкале `0..10` (`PlanSkillsPanel`,
 *     D35). Кнопка «Предложить план» просит модель собрать черновик цели
 *     (`POST /api/planner/plan/propose`) — он подставляется в форму цели, а
 *     сохраняет владелец кнопкой «Сохранить цель».
 *  6. **Цель** — (`PlanGoalForm`): показ цели по-человечески (прогресс дня в
 *     процентах) и черновик из предложения; ручного ввода баллов и процентов
 *     больше нет (D35).
 *
 * Дрейф (`stats.drift`) — мягкая подсказка («план, видимо, великоват —
 * пересобрать?»): она только предлагает пересобрать план кнопкой; цель сама не
 * меняется никогда.
 *
 * Данные — два `useAsyncData` (SSR): витрину считает сервер
 * (`GET /api/planner/stats`), анкету отдаёт `GET /api/planner/plan`. `PATCH
 * /api/planner/goal` возвращает новую цель — она подставляется в `data`, поэтому
 * блок «Сегодня» сразу показывает новый знаменатель.
 *
 * Никаких «красных двоек»: ноль показан честно числом и подсказкой, что делать
 * (`DESIGN.md` §5, D29).
 */
definePageMeta({ middleware: ['auth', 'shell'] });

/**
 * Заголовок вкладки: «Раздел · бренд». Бренд не хардкодим — в проде он
 * настраивается (`BRAND_TITLE`) и приходит из `useBranding()`.
 */
const { title: brandTitle } = useBranding();
useHead({ title: computed(() => `План · ${brandTitle.value}`) });

const api = useApi();

const { data, status, refresh, error: fetchError } = await useAsyncData<PlannerStats>(
  'planner-stats',
  () => api.request<PlannerStats>('/planner/stats'),
  { default: emptyPlannerStats },
);

/** Ответ мог прийти неполным (старый бэкенд) — добираем из пустого объекта. */
const stats = computed<PlannerStats>(() => {
  const fallback = emptyPlannerStats();
  const raw = (data.value ?? null) as Partial<PlannerStats> | null;
  if (!raw) return fallback;

  return {
    today: { ...fallback.today, ...raw.today },
    goal: { ...fallback.goal, ...raw.goal, mix: { ...fallback.goal.mix, ...raw.goal?.mix } },
    days: Array.isArray(raw.days) ? raw.days : fallback.days,
    streak: Number(raw.streak ?? 0),
    daysWithoutStudy: Number(raw.daysWithoutStudy ?? 0),
    opens: { ...fallback.opens, ...raw.opens },
    drift: raw.drift === 'under' || raw.drift === 'over' ? raw.drift : null,
  };
});

/** Анкета «зачем вы учите язык» и последнее предложение модели. */
const {
  data: planData,
  status: planStatus,
  refresh: refreshPlan,
  error: planFetchError,
} = await useAsyncData<PlannerPlan>(
  'planner-plan',
  () => api.request<PlannerPlan>('/planner/plan'),
  { default: emptyPlannerPlan },
);

/** Анкета с добором полей: старый/частичный ответ не ломает экран. */
const plan = computed<PlannerPlan>(() => normalizePlannerPlan(planData.value));

/** Ошибка загрузки анкеты — показывается в её панели, остальной экран цел. */
const planLoadError = computed(() => {
  if (planStatus.value !== 'error') return null;
  return plannerErrorText(planFetchError.value, 'Не удалось загрузить анкету');
});

/** Черновик цели из предложения репетитора (новый объект на каждый ответ). */
const goalDraft = ref<PlannerGoal | null>(null);

/** Ссылка на анкету: из подсказки о дрейфе её просят пересобрать план. */
const surveyRef = ref<{ propose: () => Promise<void> } | null>(null);

/** Анкета сохранена: страница сразу видит новые ответы (и строку о цели). */
function onPlanSaved(next: PlannerPlan): void {
  planData.value = next;
}

/** Модель собрала предложение: карточка уже в анкете, числа — в черновик цели. */
function onProposed(proposal: PlannerProposal): void {
  planData.value = { ...plan.value, proposed: proposal };
  goalDraft.value = { dailyIntensity: proposal.dailyIntensity, mix: { ...proposal.mix } };
}

/** Скелетоны — только на первой загрузке: обновление не мигает. */
const loaded = ref(status.value === 'success');
watch(status, (value) => {
  if (value === 'success') loaded.value = true;
});

const loadError = computed(() => {
  if (status.value !== 'error') return null;
  return plannerErrorText(fetchError.value, 'Не удалось посчитать план');
});

const today = computed(() => stats.value.today);
const goalIntensity = computed(() => today.value.goalIntensity);

/** Цель задана числом (`0` — не задана). */
const hasGoal = computed(() => goalIntensity.value > 0);

/** Прогресс дня к цели в процентах (не больше 100 — полоса не «переполняется»). */
const goalPercent = computed(() => {
  if (!hasGoal.value) return 0;
  return Math.min(100, Math.round((today.value.intensity / goalIntensity.value) * 100));
});

/** Фактические доли разделов за неделю. */
const mixShares = computed(() => weekMixShares(stats.value.days));

/** Целевой микс задан (сумма долей 100). */
const hasMixGoal = computed(() => mixSum(stats.value.goal.mix) > 0);

/** Активность за неделю по модулям микса (без отработок). */
const weekPoints = computed(() => weekMixPoints(stats.value.days));

/** Совсем тихо: за неделю и сегодня — нули. Показываем подсказку, а не пустоту. */
const isQuiet = computed(() => weekPoints.value <= 0 && today.value.intensity <= 0);

/**
 * Подсказка по дрейфу (текст) — только при заданной цели.
 *
 * Цель `0` — «не задана»: подсказывать «не добираешь» без цели нечего. Цель
 * сама не меняется ни при каком дрейфе.
 */
const driftText = computed(() => (hasGoal.value ? driftHint(stats.value.drift) : null));

/** «Пересобрать» из подсказки — та же кнопка «Предложить план» в анкете. */
async function rebuildPlan(): Promise<void> {
  await surveyRef.value?.propose();
}

/** Новая цель с сервера — подставляем в данные, чтобы «Сегодня» пересчиталось. */
function onGoalSaved(goal: PlannerGoal): void {
  data.value = {
    ...stats.value,
    goal,
    today: { ...today.value, goalIntensity: goal.dailyIntensity },
  };
}
</script>

<template>
  <div class="w-full space-y-4">
    <!-- Название и описание раздела живут в шапке оболочки (подсказка у названия):
         в контенте остаётся только скрытый `h1` для структуры и скринридера. -->
    <h1 class="sr-only">План</h1>

    <!-- Загрузка: скелетоны той же формы, что и панели -->
    <div v-if="status === 'pending' && !loaded" class="space-y-3" aria-hidden="true">
      <div class="grid gap-3 lg:grid-cols-3">
        <USkeleton class="h-36 rounded-xl lg:col-span-2" />
        <USkeleton class="h-36 rounded-xl" />
      </div>
      <USkeleton class="h-56 rounded-xl" />
      <USkeleton class="h-40 rounded-xl" />
    </div>

    <UAlert
      v-else-if="loadError"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="План не открылся"
      :description="loadError"
      role="alert"
      :actions="[
        { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refresh() },
      ]"
    />

    <template v-else>
      <!-- Нет активности: честный ноль в панелях + подсказка, что делать -->
      <UAlert
        v-if="isQuiet"
        color="neutral"
        variant="subtle"
        icon="i-lucide-sprout"
        title="Пока тихо"
        description="Как только позанимаетесь — здесь появятся баллы, минуты и серия дней. Начать можно с упражнений или карточек."
        :actions="[
          { label: 'К упражнениям', color: 'neutral', variant: 'outline', size: 'lg', to: '/exercises' },
        ]"
      />

      <!-- Дрейф: мягкая подсказка, а не приговор. Цель сама не меняется —
           решение за владельцем (кнопка ведёт к пересбору плана). -->
      <UAlert
        v-if="driftText"
        color="neutral"
        variant="subtle"
        icon="i-lucide-scale"
        title="План стоит пересмотреть"
        :description="driftText"
        data-plan-drift
        :actions="[
          {
            label: 'Пересобрать',
            color: 'neutral',
            variant: 'outline',
            size: 'lg',
            onClick: rebuildPlan,
          },
        ]"
      />

      <div class="grid gap-3 lg:grid-cols-3">
        <!-- ─── Сегодня ─── -->
        <section
          class="surface-panel min-w-0 space-y-3 p-4 lg:col-span-2"
          aria-labelledby="plan-today-title"
        >
          <div>
            <h2 id="plan-today-title" class="text-base font-medium text-highlighted">Сегодня</h2>
            <p class="mt-1 text-sm text-muted">
              Баллы за усилие: повторение карточки, задание упражнения, реплика в занятии,
              отправленное сочинение. Оценка за ответ в баллы не входит — ошибиться не страшно.
            </p>
          </div>

          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p class="text-2xl font-semibold tabular-nums text-highlighted">
              {{ intensityLabel(today.intensity) }}
            </p>
            <p v-if="hasGoal" class="text-sm text-muted">
              <span class="tabular-nums">{{ goalPercent }} %</span> от цели дня
            </p>
            <p v-else class="text-sm text-muted">цель не задана</p>
          </div>

          <UProgress
            v-if="hasGoal"
            :model-value="goalPercent"
            size="sm"
            :aria-label="`Прогресс дня: ${goalPercent}% от цели`"
          />
          <p v-else class="text-sm text-muted">
            Цель появится, когда вы нажмёте «Предложить план» в анкете ниже.
          </p>

          <p class="text-sm text-muted">
            Время в приложении сегодня: <span class="tabular-nums">{{ minutesLabel(today.seconds) }}</span>
          </p>
        </section>

        <!-- ─── Итоги ─── -->
        <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="plan-totals-title">
          <div>
            <h2 id="plan-totals-title" class="text-base font-medium text-highlighted">Итоги</h2>
            <p class="mt-1 text-sm text-muted">
              Серия считается по занятиям, а не по открытиям приложения.
            </p>
          </div>

          <div class="space-y-2">
            <div class="surface-row flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span class="text-muted">Дней подряд с занятиями</span>
              <span class="font-medium tabular-nums text-highlighted">{{ stats.streak }}</span>
            </div>
            <div class="surface-row flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span class="text-muted">Дней без занятий</span>
              <span class="font-medium tabular-nums text-highlighted">{{ stats.daysWithoutStudy }}</span>
            </div>
            <div class="surface-row flex flex-wrap items-center justify-between gap-2 px-3 py-2.5">
              <span class="text-muted">Открытий за неделю</span>
              <span class="font-medium tabular-nums text-highlighted">{{ stats.opens.week }}</span>
            </div>
          </div>

          <p class="text-sm text-muted">
            «Дней без занятий» — полные дни без активности с первого дня занятий.
          </p>
        </section>
      </div>

      <!-- ─── Неделя ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="plan-week-title">
        <div>
          <h2 id="plan-week-title" class="text-base font-medium text-highlighted">Неделя</h2>
          <p class="mt-1 text-sm text-muted">
            У каждого дня два показателя: баллы и минуты. Баллы — усилие, минуты — сколько
            вы реально просидели в разделе.
          </p>
        </div>

        <PlanWeekIntensity :days="stats.days" :loading="status === 'pending' && !loaded" />
      </section>

      <!-- ─── Микс ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="plan-mix-title">
        <div>
          <h2 id="plan-mix-title" class="text-base font-medium text-highlighted">Микс разделов</h2>
          <p class="mt-1 text-sm text-muted">
            Какую долю занятий на этой неделе пришлось на какой раздел — и как это
            соотносится с целью.
          </p>
        </div>

        <p v-if="weekPoints <= 0" class="text-sm text-muted">
          За неделю активности нет — делить пока нечего.
        </p>

        <div v-else class="space-y-3">
          <div v-for="module in PLANNER_MIX_MODULES" :key="`mix-${module}`" class="space-y-1.5">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span class="text-sm text-highlighted">{{ PLANNER_MIX_LABELS[module] }}</span>
              <span class="text-sm tabular-nums text-muted">
                {{ mixShares[module] }} %
                <template v-if="hasMixGoal">
                  · цель {{ stats.goal.mix[module] }} %
                </template>
              </span>
            </div>
            <UProgress
              :model-value="mixShares[module]"
              size="sm"
              :aria-label="`${PLANNER_MIX_LABELS[module]}: ${mixShares[module]} процентов недели`"
            />
          </div>

          <p v-if="!hasMixGoal" class="text-sm text-muted">
            Цель по долям не задана — показаны фактические доли недели.
          </p>
        </div>
      </section>

      <!-- ─── Зачем вы учите язык (шаг 8.2) ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="plan-survey-title">
        <div>
          <h2 id="plan-survey-title" class="text-base font-medium text-highlighted">
            Зачем вы учите язык
          </h2>
          <p class="mt-1 text-sm text-muted">
            Ответы на вопросы о цели — что репетитор и модель знают о ваших намерениях. По ним
            собирается предложение плана, а в занятии у репетитора появляется одна строка о
            цели.
          </p>
        </div>

        <!-- Скелетон той же формы, что и поля анкеты: экран не «прыгает». -->
        <div v-if="planStatus === 'pending'" class="space-y-3" aria-hidden="true">
          <USkeleton class="h-10 w-full rounded-xl" />
          <USkeleton class="h-10 w-full rounded-xl" />
          <USkeleton class="h-24 w-full rounded-xl" />
        </div>

        <UAlert
          v-else-if="planLoadError"
          color="error"
          variant="outline"
          icon="i-lucide-circle-alert"
          title="Анкета не загрузилась"
          :description="planLoadError"
          role="alert"
          :actions="[
            { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: () => refreshPlan() },
          ]"
        />

        <PlanSurvey
          v-else
          ref="surveyRef"
          :plan="plan"
          @saved="onPlanSaved"
          @proposed="onProposed"
        />
      </section>

      <!-- ─── Цель ─── -->
      <section class="surface-panel min-w-0 space-y-3 p-4" aria-labelledby="plan-goal-title">
        <div>
          <h2 id="plan-goal-title" class="text-base font-medium text-highlighted">Цель</h2>
          <p class="mt-1 text-sm text-muted">
            Ориентир на день, который собрал репетитор по вашим приоритетам. Цель — не
            дедлайн: она ничего не блокирует.
          </p>
        </div>

        <PlanGoalForm
          :goal="stats.goal"
          :today-intensity="today.intensity"
          :draft="goalDraft"
          @saved="onGoalSaved"
        />
      </section>
    </template>
  </div>
</template>
