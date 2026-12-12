<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings } from '~/utils/cards';

/**
 * Блок «Повторение» на `/settings`: сколько новых карточек брать за день.
 *
 * Это **та же настройка**, что правится в панели на `/cards` (ключ `cards` в
 * таблице `settings`), поэтому дублей в БД нет: смена здесь видна на `/cards`
 * после обновления и наоборот. Границы 1..200 совпадают с DTO на сервере —
 * клиент не даёт отправить заведомо неверное значение, сервер перепроверит.
 *
 * Сохранение — явной кнопкой: лимит меняют редко, и «сохранилось на каждую
 * цифру» здесь скорее мешает (пока набираешь «120», успевает уйти «1», «12»).
 */
const props = defineProps<{
  /** Текущий лимит новых карточек с сервера. */
  newPerDay: number;
}>();

const emit = defineEmits<{ saved: [settings: AppSettings] }>();

const api = useApi();

const MIN = 1;
const MAX = 200;

/** Черновик — строкой: иначе нельзя стереть поле и набрать число заново. */
const draft = ref(String(props.newPerDay));
const saving = ref(false);
const error = ref<string | null>(null);

watch(
  () => props.newPerDay,
  (value) => {
    draft.value = String(value);
  },
);

const parsed = computed(() => Number(draft.value));
const valid = computed(
  () => Number.isInteger(parsed.value) && parsed.value >= MIN && parsed.value <= MAX,
);
const changed = computed(() => valid.value && parsed.value !== props.newPerDay);

async function save(): Promise<void> {
  if (!valid.value || !changed.value || saving.value) return;

  saving.value = true;
  error.value = null;
  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      body: { cards: { newPerDay: parsed.value } },
    });
    emit('saved', result);
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось сохранить лимит — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="space-y-3">
    <UFormField
      label="Новых в день"
      name="settings-cards-new-per-day"
      :error="draft !== '' && !valid ? `Введите целое число от ${MIN} до ${MAX}` : undefined"
    >
      <UInput
        v-model="draft"
        type="number"
        :min="MIN"
        :max="MAX"
        step="1"
        size="lg"
        inputmode="numeric"
        class="w-full sm:w-32"
        aria-label="Новых карточек в день"
      />
    </UFormField>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        color="neutral"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-check"
        label="Сохранить"
        :loading="saving"
        :disabled="!changed"
        @click="save"
      />
      <span class="text-sm text-muted">
        От {{ MIN }} до {{ MAX }}. Уже повторённые карточки сюда не входят — они приходят по
        своему расписанию.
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
