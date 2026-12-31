<script setup lang="ts">
import {
  SCENARIO_DESCRIPTION_MAX,
  SCENARIO_STAGE_HINTS,
  SCENARIO_STAGE_LABELS,
  SCENARIO_TITLE_MAX,
  type ScenarioItem,
  type ScenarioStage,
} from '~/utils/scenario';

/**
 * Предпросмотр черновика сценария после сборки моделью (`POST /propose`).
 *
 * Черновик ещё не сохранён: владелец видит три этапа с инструкциями, банк слов
 * и общие пункты с эталонами `bank_fill` (бледным, прямо в пропусках) и
 * чипами чанков с переводом. Название и описание правятся здесь же — они уходят
 * в `POST /api/scenario-exercises`.
 */
const title = defineModel<string>('title', { required: true });
const description = defineModel<string>('description', { required: true });

const props = withDefaults(
  defineProps<{
    stages: ScenarioStage[];
    items: ScenarioItem[];
    saving?: boolean;
    saveError?: string | null;
    canSave?: boolean;
  }>(),
  { saving: false, saveError: null, canSave: false },
);

const emit = defineEmits<{ save: [] }>();

const bankWords = computed(() => {
  const stage = props.stages.find((entry) => entry.type === 'bank_fill');
  return Array.isArray(stage?.bank) ? stage.bank : [];
});

/** Номера пропусков сквозные по сценарию (как на прохождении). */
const numbers = computed(() => {
  let next = 1;
  return props.items.map((item) =>
    item.answers.map(() => {
      const value = next;
      next += 1;
      return value;
    }),
  );
});

function stageBank(stage: ScenarioStage): string[] {
  return Array.isArray(stage.bank) ? stage.bank : [];
}
</script>

<template>
  <section class="space-y-4" aria-labelledby="scenario-draft-title">
    <div class="space-y-3">
      <p id="scenario-draft-title" class="text-xs uppercase tracking-wider text-muted">
        Проверьте черновик
      </p>
      <p class="text-sm text-muted">
        Название и описание можно поправить. Эталоны подстановки показаны бледным в пропусках,
        чанки — чипами с переводом: именно они предлагаются отметить незнакомыми.
      </p>

      <UFormField label="Название сценария" name="scenario-title" required>
        <UInput
          v-model="title"
          size="lg"
          class="w-full"
          :maxlength="SCENARIO_TITLE_MAX"
          autocomplete="off"
        />
      </UFormField>

      <UFormField label="Описание" name="scenario-description">
        <UTextarea
          v-model="description"
          :rows="3"
          :maxrows="8"
          autoresize
          size="lg"
          class="w-full"
          :maxlength="SCENARIO_DESCRIPTION_MAX"
          placeholder="Что за методика и зачем эти шаги"
        />
      </UFormField>
    </div>

    <!-- Этапы: порядок и инструкции модель задаёт в stages -->
    <div class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">Этапы</p>
      <ol class="grid gap-2 md:grid-cols-3">
        <li
          v-for="(stage, index) in stages"
          :key="stage.type"
          class="surface-row space-y-2 p-3"
        >
          <p class="flex flex-wrap items-center gap-2 text-base font-medium text-highlighted">
            <span class="text-muted">{{ index + 1 }}.</span>
            {{ SCENARIO_STAGE_LABELS[stage.type] }}
          </p>
          <p class="text-sm break-words text-muted">
            {{ stage.instruction || SCENARIO_STAGE_HINTS[stage.type] }}
          </p>
          <ul
            v-if="stage.type === 'bank_fill' && stageBank(stage).length"
            class="flex flex-wrap gap-2"
            aria-label="Банк слов"
          >
            <li
              v-for="(word, wordIndex) in stageBank(stage)"
              :key="`word-${wordIndex}`"
              class="surface-row px-2.5 py-1 text-sm break-words text-highlighted"
            >
              {{ word }}
            </li>
          </ul>
        </li>
      </ol>
    </div>

    <!-- Пункты: те же предложения для всех трёх этапов -->
    <div class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">
        Предложения · {{ items.length }}
      </p>
      <ol class="space-y-2">
        <li
          v-for="(item, itemIndex) in items"
          :key="item.id || `scenario-item-${itemIndex}`"
          class="surface-row space-y-2 p-3"
        >
          <p class="break-words text-base leading-relaxed text-highlighted">
            <span class="mr-1 text-muted">{{ itemIndex + 1 }}.</span>
            <template v-for="(segment, segIndex) in item.segments" :key="`seg-${segIndex}`">
              <span>{{ segment }}</span>
              <span
                v-if="segIndex < item.answers.length"
                class="mx-1 inline-block min-w-16 max-w-full rounded-md border-b-2 border-default px-1 text-center align-baseline text-sm break-words italic text-muted"
              ><span class="sr-only"
                >Пропуск {{ numbers[itemIndex]?.[segIndex] ?? segIndex + 1 }}, эталон:
              </span>{{ item.answers[segIndex] }}</span>
            </template>
          </p>

          <div v-if="item.chunks.length" class="space-y-1">
            <p class="text-xs uppercase tracking-wider text-muted">Чанки-кандидаты</p>
            <ul class="flex flex-wrap gap-2" aria-label="Чанки-кандидаты">
              <li
                v-for="chunk in item.chunks"
                :key="chunk.id"
                class="surface-row flex max-w-full flex-wrap items-baseline gap-1.5 px-2.5 py-1 text-sm"
              >
                <span class="font-medium break-words text-highlighted">{{ chunk.text }}</span>
                <span v-if="chunk.translation" class="text-muted break-words">
                  — {{ chunk.translation }}
                </span>
              </li>
            </ul>
          </div>
        </li>
      </ol>
    </div>

    <UAlert
      v-if="saveError"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Сценарий не сохранился"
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
        Сохранить сценарий
      </UButton>
      <span class="text-sm text-muted">
        После сохранения сценарий откроется для прохождения.
      </span>
    </div>
  </section>
</template>
