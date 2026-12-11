<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings } from '~/utils/cards';

/**
 * Блок «Занятия» на `/settings`: режим «Разбор» / «Свободный разговор».
 *
 * Значение живёт в `settings.chat.coaching` — это тот же тумблер, что в шапке
 * занятия (`chat/CoachingToggle`), поэтому смена здесь видна в чате после
 * обновления и наоборот. В режиме «Разбор» (по умолчанию) сервер добавляет в
 * промпт темы из статистики и правила мягкой коррекции (D29); в «Свободном
 * разговоре» этого блока нет совсем.
 *
 * Две кнопки вместо тумблера: у режима есть название, и человек выбирает
 * словами («Разбор» / «Свободный разговор»), а не догадывается, что значит
 * «выключено». Переключение оптимистичное, при ошибке возвращается назад.
 */
const props = defineProps<{
  /** `true` — «Разбор», `false` — «Свободный разговор». */
  coaching: boolean;
}>();

const emit = defineEmits<{ saved: [settings: AppSettings] }>();

const api = useApi();

const mode = ref(props.coaching);
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.coaching,
  (value) => {
    mode.value = value;
  },
);

async function choose(next: boolean): Promise<void> {
  if (next === mode.value || saving.value) return;

  const before = mode.value;
  mode.value = next;
  saving.value = true;
  error.value = null;

  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      body: { chat: { coaching: next } },
    });
    emit('saved', result);
  } catch (e: any) {
    mode.value = before;
    error.value = e?.data?.message || 'Не удалось сохранить режим — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        :variant="mode ? 'soft' : 'outline'"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-sparkles"
        :loading="saving && mode"
        :aria-pressed="mode"
        @click="choose(true)"
      >
        Разбор
      </UButton>
      <UButton
        color="neutral"
        :variant="mode ? 'outline' : 'soft'"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-message-circle"
        :loading="saving && !mode"
        :aria-pressed="!mode"
        @click="choose(false)"
      >
        Свободный разговор
      </UButton>
    </div>

    <p class="text-xs text-muted">
      <template v-if="mode">
        Репетитор мягко поправляет по темам из вашей статистики — не больше одного замечания за
        занятие.
      </template>
      <template v-else>Без замечаний: только разговор на английском.</template>
    </p>

    <UAlert
      v-if="error"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Не сохранилось"
      :description="error"
      role="alert"
    />
  </div>
</template>
