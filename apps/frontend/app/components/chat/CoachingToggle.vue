<script setup lang="ts">
import type { FocusTopic, TutorSettings } from '~/utils/progress';

/**
 * Тумблер «Разбор» / «Свободный разговор» и подпись «В фокусе».
 *
 * Зачем он здесь: в режиме «Разбор» (по умолчанию) сервер добавляет в промпт до
 * двух тем из статистики и правила мягкой коррекции (D29) — один recast, не
 * больше одного явного замечания за занятие. В «Свободном разговоре» этого блока
 * в промпте **нет совсем**: ученик хочет поговорить, а не получать замечания.
 *
 * Значение живёт в `settings.chat.coaching` (БД), а не в браузере: переживает
 * перезагрузку и одинаково на телефоне и ноутбуке. Переключение оптимистичное —
 * кнопка отвечает сразу, а при ошибке возвращается в прежнее положение с
 * понятным текстом.
 *
 * Список фокуса показывается только в режиме разбора и только когда он есть:
 * пустые «В фокусе: —» выглядели бы поломкой.
 */
const api = useApi();

const { data, status, refresh } = await useAsyncData<TutorSettings>(
  'chat-settings',
  () => api.request<TutorSettings>('/settings'),
  {
    default: () => ({ cards: { newPerDay: 10 }, chat: { coaching: true }, drills: { last: {} } }),
  },
);

const { data: focus } = await useAsyncData<FocusTopic[]>(
  'chat-focus',
  () => api.request<FocusTopic[]>('/progress/focus'),
  { default: () => [] },
);

const coaching = ref(data.value?.chat.coaching ?? true);
watch(
  () => data.value?.chat.coaching,
  (value) => {
    if (typeof value === 'boolean') coaching.value = value;
  },
);

const saving = ref(false);
const error = ref<string | null>(null);
const focusLabels = computed(() => (focus.value ?? []).map((topic) => topic.labelRu));

async function toggle(): Promise<void> {
  if (saving.value) return;

  const next = !coaching.value;
  coaching.value = next;
  saving.value = true;
  error.value = null;

  try {
    const saved = await api.request<TutorSettings>('/settings', {
      method: 'PATCH',
      body: { chat: { coaching: next } },
    });
    coaching.value = saved.chat.coaching;
    await refresh();
  } catch (e: any) {
    coaching.value = !next;
    error.value = e?.data?.message || 'Не удалось сохранить режим — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="flex min-h-9 flex-wrap items-center gap-2">
    <UButton
      color="neutral"
      :variant="coaching ? 'soft' : 'outline'"
      size="lg"
      :icon="coaching ? 'i-lucide-sparkles' : 'i-lucide-message-circle'"
      :loading="saving"
      :aria-pressed="coaching"
      :aria-label="
        coaching
          ? 'Разбор включён: репетитор мягко поправляет темы из статистики. Нажмите для свободного разговора'
          : 'Свободный разговор: репетитор не даёт замечаний. Нажмите, чтобы включить разбор'
      "
      @click="toggle"
    >
      {{ coaching ? 'Разбор' : 'Свободный разговор' }}
    </UButton>

    <!-- Пояснение — на sm+ и одной строкой с обрезкой: в занятии важнее лента,
         а не подпись режима. На телефоне смысл остаётся в `aria-label`. -->
    <span v-if="status === 'pending'" class="hidden text-xs text-muted sm:inline">
      Сохраняем режим…
    </span>
    <span v-else class="hidden min-w-0 truncate text-xs text-muted sm:inline">
      <template v-if="coaching">
        Мягко поправляет;
        <template v-if="focusLabels.length > 0">в фокусе: {{ focusLabels.join(', ') }}</template>
        <template v-else>фокус появится по вашим занятиям</template>
      </template>
      <template v-else>Без замечаний — только разговор</template>
    </span>

    <UAlert
      v-if="error"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      :description="error"
      role="alert"
      class="w-full"
    />
  </div>
</template>
