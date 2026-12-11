<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings, LlmCatalogModel } from '~/utils/cards';

/**
 * Блок «Модели» на `/settings`: «мозг программы» и модель для общения.
 *
 * Две независимые настройки (`settings.llm.brain` и `settings.llm.chat`):
 * разбор ошибок и извлечение лексики можно держать на самой сильной модели, а
 * разговор — на той, что отвечает быстрее. Каталог вариантов приходит с сервера
 * (`llm.catalog` в `GET /api/settings`) — своей копии списка на клиенте нет:
 * модели у провайдера снимают, и список правится в одном месте (бэкенд).
 *
 * Почему «мозгом» нельзя любую: разбор ошибок просит у модели строгий JSON
 * (`response_format`). Модель без этого (у неё `supportsJson: false`) в селекторе
 * «Основная модель» показана, но выключена — с объяснением, а не молча.
 *
 * Сохранение — кнопкой: две настройки меняют вместе («мозг» и «общение»), и
 * явное «Сохранить» не оставляет вопросов, применилось ли.
 */
const props = defineProps<{
  /** Текущий «мозг программы» (id модели). */
  brain: string;
  /** Текущая модель для общения и заданий (id модели). */
  chat: string;
  /** Каталог с сервера — единственный источник вариантов. */
  catalog: LlmCatalogModel[];
}>();

const emit = defineEmits<{ saved: [settings: AppSettings] }>();

const api = useApi();

const brainDraft = ref(props.brain);
const chatDraft = ref(props.chat);
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.brain,
  (value) => {
    brainDraft.value = value;
  },
);
watch(
  () => props.chat,
  (value) => {
    chatDraft.value = value;
  },
);

/**
 * Пункт селектора — только подпись, без `description`.
 *
 * `description` в пункте не передаём намеренно: Nuxt UI рисует его отдельным
 * видимым блоком, а доступное имя опции (`aria-labelledby` → `SelectItemText`)
 * собирается только из подписи. Из-за этого axe ругался
 * `label-content-name-mismatch`: видимый текст опции не совпадал с её именем.
 * Пояснение к выбору живёт в описании поля (`UFormField`), а подпись модели —
 * единственный видимый текст пункта, поэтому имя и текст совпадают.
 */

/** Варианты для «общения»: подходят все модели каталога. */
const chatItems = computed(() =>
  props.catalog.map((model) => ({ label: model.label, value: model.id })),
);

/**
 * Варианты для «мозга»: модели без строгого JSON видны, но выключены — так
 * видно, что модель есть и почему недоступна, и нет вопроса «а куда делась
 * пятая?». Причину пишем прямо в подписи: видимый текст и доступное имя опции
 * остаются одним и тем же.
 */
const brainItems = computed(() =>
  props.catalog.map((model) => ({
    label: model.supportsJson ? model.label : `${model.label} — не умеет JSON`,
    value: model.id,
    disabled: !model.supportsJson,
  })),
);

const changed = computed(
  () => brainDraft.value !== props.brain || chatDraft.value !== props.chat,
);

async function save(): Promise<void> {
  if (!changed.value || saving.value) return;

  saving.value = true;
  error.value = null;
  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      body: { llm: { brain: brainDraft.value, chat: chatDraft.value } },
    });
    emit('saved', result);
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось сохранить модели — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-4">
    <UFormField
      label="Основная модель"
      name="settings-llm-brain"
      description="Разбор ошибок и извлечение лексики. Только модели, умеющие строгий JSON."
    >
      <USelect
        v-model="brainDraft"
        :items="brainItems"
        size="lg"
        class="w-full"
        aria-label="Основная модель (мозг программы)"
      />
    </UFormField>

    <UFormField
      label="Модель для общения и заданий"
      name="settings-llm-chat"
      description="Занятия с репетитором: скорость ответа здесь важнее размера модели."
    >
      <USelect
        v-model="chatDraft"
        :items="chatItems"
        size="lg"
        class="w-full"
        aria-label="Модель для общения и заданий"
      />
    </UFormField>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-check"
        label="Сохранить модели"
        :loading="saving"
        :disabled="!changed"
        @click="save"
      />
      <span class="text-xs text-muted">
        Все модели в списке бесплатные — платить ни за что не нужно.
      </span>
    </div>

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
