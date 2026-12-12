<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings, LlmCatalogModel } from '~/utils/cards';

/**
 * Блок «Занятия» на `/settings`: режим «Разбор» / «Свободный разговор» и модель
 * для общения.
 *
 * Режим живёт в `settings.chat.coaching` — это тот же тумблер, что в шапке
 * занятия (`chat/CoachingToggle`), поэтому смена здесь видна в чате после
 * обновления и наоборот. В режиме «Разбор» (по умолчанию) сервер добавляет в
 * промпт темы из статистики и правила мягкой коррекции (D29); в «Свободном
 * разговоре» этого блока нет совсем.
 *
 * Модель общения — `settings.llm.chat` (`ChatService` берёт её для занятий).
 * Контрол один на всё приложение и стоит здесь, рядом с режимом: занятия — это
 * и есть «общение», а в блоке «Модели» осталась только основная модель
 * (`LlmModels.vue`). Двух одинаковых селектов на странице быть не должно —
 * иначе значения разъезжаются и непонятно, какое из них настоящее. Каталог
 * вариантов приходит с сервера (`llm.catalog` в `GET /api/settings`), своей
 * копии списка на клиенте нет.
 *
 * Две кнопки режима вместо тумблера: у режима есть название, и человек выбирает
 * словами («Разбор» / «Свободный разговор»), а не догадывается, что значит
 * «выключено». Переключение режима оптимистичное, при ошибке возвращается
 * назад; модель сохраняется явной кнопкой (как лимит карточек и основная
 * модель) — выбор модели меняют редко, и «сохранилось на каждое движение»
 * здесь скорее мешает. Оба `PATCH` частичные, поэтому смена модели не сбрасывает
 * режим, а смена режима — модель.
 */
const props = defineProps<{
  /** `true` — «Разбор», `false` — «Свободный разговор». */
  coaching: boolean;
  /** Текущая модель для общения и заданий (id модели). */
  chat: string;
  /** Каталог с сервера — единственный источник вариантов. */
  catalog: LlmCatalogModel[];
}>();

const emit = defineEmits<{ saved: [settings: AppSettings] }>();

const api = useApi();

const mode = ref(props.coaching);
const saving = ref(false);
const error = ref<string | null>(null);

const chatDraft = ref(props.chat);
const savingModel = ref(false);
const modelError = ref<string | null>(null);

watch(
  () => props.coaching,
  (value) => {
    mode.value = value;
  },
);
watch(
  () => props.chat,
  (value) => {
    chatDraft.value = value;
  },
);

/**
 * Пункты селектора — только подпись, без `description`.
 *
 * Подпись модели — единственный видимый текст пункта: доступное имя опции
 * (`aria-labelledby` → `SelectItemText`) собирается из него же. С `description`
 * видимый текст и имя расходились, и axe ругался `label-content-name-mismatch`.
 * Пояснение к выбору живёт в описании поля (`UFormField`).
 *
 * Подходят все модели каталога: для общения строгий JSON не нужен.
 */
const chatItems = computed(() =>
  props.catalog.map((model) => ({ label: model.label, value: model.id })),
);

const chatChanged = computed(() => chatDraft.value !== props.chat);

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

async function saveModel(): Promise<void> {
  if (!chatChanged.value || savingModel.value) return;

  savingModel.value = true;
  modelError.value = null;
  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      // Только `chat`: «мозг программы» не трогаем — PATCH частичный.
      body: { llm: { chat: chatDraft.value } },
    });
    emit('saved', result);
  } catch (e: any) {
    modelError.value = e?.data?.message || 'Не удалось сохранить модель — проверьте соединение';
  } finally {
    savingModel.value = false;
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

    <p class="text-sm text-muted">
      <template v-if="mode">
        Репетитор мягко поправляет по темам из вашей статистики — не больше одного замечания за
        занятие.
      </template>
      <template v-else>Без замечаний: только разговор на английском.</template>
    </p>

    <!-- Модель общения — часть занятий: она отвечает в разговоре и заданиях.
         Селект один на страницу, здесь; в «Моделях» осталась только основная модель. -->
    <UFormField
      v-if="catalog.length"
      label="Модель для общения и заданий"
      name="settings-chat-model"
      description="Отвечает в занятии и заданиях: скорость ответа здесь важнее размера модели."
    >
      <USelect
        v-model="chatDraft"
        :items="chatItems"
        size="lg"
        class="w-full"
        aria-label="Модель для общения и заданий"
      />
    </UFormField>
    <p v-else class="text-sm text-muted">
      Список моделей не пришёл с сервера — модель общения можно сменить, когда список появится.
    </p>

    <div v-if="catalog.length" class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-check"
        label="Сохранить модель общения"
        :loading="savingModel"
        :disabled="!chatChanged"
        @click="saveModel"
      />
      <span class="text-sm text-muted">Режим занятий от этого не меняется.</span>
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

    <UAlert
      v-if="modelError"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Не сохранилось"
      :description="modelError"
      role="alert"
    />
  </div>
</template>
