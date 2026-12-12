<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings, LlmCatalogModel } from '~/utils/cards';

/**
 * Блок «Модели» на `/settings`: «мозг программы» (`settings.llm.brain`).
 *
 * Здесь ровно одна настройка — основная модель: она разбирает ошибки и
 * извлекает лексику. Модель для общения и заданий (`settings.llm.chat`) живёт в
 * блоке «Занятия» (`ChatMode.vue`) рядом с режимом занятий: это часть занятий, а
 * не отдельный «модельный» выбор. Селект общения **не дублируется** здесь —
 * иначе на странице было бы два контрола одной настройки.
 *
 * Почему «мозгом» нельзя любую: разбор ошибок просит у модели строгий JSON
 * (`response_format`). Модель без этого (у неё `supportsJson: false`) в селекторе
 * показана, но выключена — с объяснением в подписи, а не молча.
 *
 * Каталог вариантов приходит с сервера (`llm.catalog` в `GET /api/settings`) —
 * своей копии списка на клиенте нет: модели у провайдера снимают, и список
 * правится в одном месте (бэкенд).
 *
 * Сохранение — кнопкой: это редкая настройка, и явное «Сохранить» не оставляет
 * вопросов, применилось ли. `PATCH` частичный: уходит только `llm.brain`,
 * модель общения не сбрасывается.
 */
const props = defineProps<{
  /** Текущий «мозг программы» (id модели). */
  brain: string;
  /** Каталог с сервера — единственный источник вариантов. */
  catalog: LlmCatalogModel[];
}>();

const emit = defineEmits<{ saved: [settings: AppSettings] }>();

const api = useApi();

const brainDraft = ref(props.brain);
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.brain,
  (value) => {
    brainDraft.value = value;
  },
);

/**
 * Пункт селектора — подпись, а не `description`.
 *
 * `description` в пункте не передаём намеренно: Nuxt UI рисует его отдельным
 * видимым блоком, а доступное имя опции (`aria-labelledby` → `SelectItemText`)
 * собирается только из подписи. Из-за этого axe ругался
 * `label-content-name-mismatch`: видимый текст опции не совпадал с её именем.
 * Пояснение к выбору живёт в описании поля (`UFormField`), а подпись модели —
 * единственный видимый текст пункта, поэтому имя и текст совпадают.
 *
 * Модели без строгого JSON видны, но выключены — так видно, что модель есть и
 * почему недоступна, и нет вопроса «а куда делась пятая?». Причину пишем прямо
 * в подписи: видимый текст и доступное имя опции остаются одним и тем же.
 */
const brainItems = computed(() =>
  props.catalog.map((model) => ({
    label: model.supportsJson ? model.label : `${model.label} — не умеет JSON`,
    value: model.id,
    disabled: !model.supportsJson,
  })),
);

const changed = computed(() => brainDraft.value !== props.brain);

async function save(): Promise<void> {
  if (!changed.value || saving.value) return;

  saving.value = true;
  error.value = null;
  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      // Только `brain`: модель общения не трогаем — PATCH частичный.
      body: { llm: { brain: brainDraft.value } },
    });
    emit('saved', result);
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось сохранить модель — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-3">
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

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-check"
        label="Сохранить основную модель"
        :loading="saving"
        :disabled="!changed"
        @click="save"
      />
      <span class="text-sm text-muted">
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
