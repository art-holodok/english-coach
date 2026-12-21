<script setup lang="ts">
import {
  PLAN_SKILLS,
  PLAN_SKILL_LABELS,
  PLAN_SKILL_MAX,
  PLAN_SKILL_MIN,
  type PlanSkill,
  type PlanSkills,
} from '~/utils/planner';

/**
 * Панель «Приоритеты» (D35): шесть навыков по шкале `0..10`.
 *
 * Зачем шкала, а не баллы и проценты. «Баллы интенсивности» и «проценты микса с
 * суммой 100» — внутренняя валюта системы: пользователю они ничего не говорят и
 * неудобны для ручного ввода. Шкала намерений говорит на человеческом: «поставь
 * больше там, чего хочется больше». Из приоритетов сервер сам считает доли
 * разделов (`skillsToMix`) и передаёт их репетитору-планировщику.
 *
 * Почему степпер, а не ползунок. У `USlider` на телефоне зона попадания по
 * делениям мелкая, а значение `0..10` нужно ставить точно: кнопки «−/+» —
 * `size="lg"` + `square` (36×36, `DESIGN.md` §5) и число между ними. Кнопки
 * озвучены (`aria-label` с названием навыка), строка — `role="group"` с именем
 * навыка, значение дублировано `sr-only` фразой «Словарный запас: 5 из 10».
 *
 * Компонент ничего не сохраняет: `v-model:skills` держит черновик анкеты, а
 * уезжает он одним `PATCH /api/planner/plan` вместе с остальными ответами
 * (`PlanSurvey`).
 */
const props = defineProps<{
  /** Текущие приоритеты (черновик анкеты). */
  skills: PlanSkills;
}>();

const emit = defineEmits<{ 'update:skills': [skills: PlanSkills] }>();

/** Сдвиг одного навыка на шаг и границы шкалы. */
function step(skill: PlanSkill, delta: number): void {
  const current = Number(props.skills?.[skill] ?? 0);
  const next = Math.min(PLAN_SKILL_MAX, Math.max(PLAN_SKILL_MIN, current + delta));
  if (next === current) return;
  emit('update:skills', { ...props.skills, [skill]: next });
}
</script>

<template>
  <UFormField
    label="Приоритеты"
    name="plan-skills"
    description="Поставьте больше там, чего хочется больше: 0 — «не сейчас», 10 — «очень хочу». По этим приоритетам репетитор собирает план и видит в занятии, на что делать упор."
  >
    <div class="grid gap-2 sm:grid-cols-2">
      <div
        v-for="skill in PLAN_SKILLS"
        :key="`skill-${skill}`"
        class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1"
        role="group"
        :data-plan-skill="skill"
        :aria-labelledby="`plan-skill-${skill}-label`"
      >
        <span :id="`plan-skill-${skill}-label`" class="text-sm text-highlighted">
          {{ PLAN_SKILL_LABELS[skill] }}
        </span>

        <div class="flex items-center gap-1">
          <UButton
            icon="i-lucide-minus"
            color="neutral"
            variant="outline"
            size="lg"
            square
            :disabled="Number(skills[skill] ?? 0) <= PLAN_SKILL_MIN"
            :aria-label="`Меньше: ${PLAN_SKILL_LABELS[skill]}`"
            @click="step(skill, -1)"
          />
          <span class="w-9 text-center text-base font-medium tabular-nums text-highlighted">
            {{ skills[skill] }}
          </span>
          <UButton
            icon="i-lucide-plus"
            color="neutral"
            variant="outline"
            size="lg"
            square
            :disabled="Number(skills[skill] ?? 0) >= PLAN_SKILL_MAX"
            :aria-label="`Больше: ${PLAN_SKILL_LABELS[skill]}`"
            @click="step(skill, 1)"
          />
          <span class="sr-only">
            {{ PLAN_SKILL_LABELS[skill] }}: {{ skills[skill] }} из {{ PLAN_SKILL_MAX }}
          </span>
        </div>
      </div>
    </div>

    <p class="mt-2 text-sm text-muted">
      «Понимание на слух» пока без отдельного раздела — оно тоже учитывается, когда
      репетитор собирает план.
    </p>
  </UFormField>
</template>
