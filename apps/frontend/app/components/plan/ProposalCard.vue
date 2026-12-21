<script setup lang="ts">
import {
  PLANNER_MIX_LABELS,
  PLANNER_MIX_MODULES,
  intensityLabel,
  proposalDateLabel,
  type PlannerProposal,
} from '~/utils/planner';

/**
 * Карточка предложения плана (этап 8.2).
 *
 * Показывает то, что вернула модель: дневную нагрузку, доли разделов и **почему
 * так** (`rationale`). Ничего не сохраняет и не меняет — это черновик: числа
 * уезжают в форму цели (`GoalForm`) и сохраняются только кнопкой «Сохранить
 * цель». Поэтому в карточке прямо написано, что план — предложение, а не новая
 * цель (D29: интерфейс не принимает решения за владельца).
 *
 * Даты подписаны как дни (`ДД.ММ.ГГГГ`): `generatedAt` — ISO-момент, но
 * человеку важно «когда собрано», а не часовой пояс.
 */
defineProps<{
  /** Предложение модели (`plan.proposed` или ответ `POST …/propose`). */
  proposal: PlannerProposal;
  /**
   * Режим витрины (`/design`): подпись про черновик та же, просто без ссылки
   * на форму цели, которой на витрине нет.
   */
  demo?: boolean;
}>();
</script>

<template>
  <div class="surface-row space-y-3 p-3" data-plan-proposal>
    <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <h3 class="text-base font-medium text-highlighted">Предложение репетитора</h3>
      <span v-if="proposalDateLabel(proposal.generatedAt)" class="text-sm text-muted">
        собрано {{ proposalDateLabel(proposal.generatedAt) }}
      </span>
    </div>

    <p class="text-sm text-highlighted" data-plan-proposal-rationale>{{ proposal.rationale }}</p>

    <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <span class="text-sm text-muted">Интенсивность в день</span>
      <span class="text-base font-medium tabular-nums text-highlighted">
        {{ intensityLabel(proposal.dailyIntensity) }}
      </span>
    </div>

    <div class="space-y-1.5">
      <p class="text-sm text-muted">Доли разделов:</p>
      <ul class="flex flex-wrap gap-x-4 gap-y-1 text-sm text-highlighted">
        <li v-for="module in PLANNER_MIX_MODULES" :key="`proposal-mix-${module}`">
          {{ PLANNER_MIX_LABELS[module] }} —
          <span class="tabular-nums">{{ proposal.mix[module] }} %</span>
        </li>
      </ul>
    </div>

    <p class="text-sm text-muted">
      Это предложение, а не новая цель: оно подставлено в черновик формы «Цель»
      ниже — поправьте числа и нажмите «Сохранить цель».
      <template v-if="demo">На витрине числа остаются демонстрационными.</template>
    </p>
  </div>
</template>
