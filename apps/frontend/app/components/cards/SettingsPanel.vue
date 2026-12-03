<script setup lang="ts">
import { useApi } from '~/composables/useApi';
import type { AppSettings } from '~/utils/cards';

/**
 * Настройки повторения — выдвижная панель (`USlideover`).
 *
 * Одна настройка, принадлежащая владельцу: сколько новых карточек брать за
 * день. Значение живёт на сервере (`settings`, ключ `cards`), поэтому одинаково
 * на всех устройствах. Панель сама делает `PATCH /api/settings` и сообщает
 * наверх событием `saved` — страница обновляет очередь.
 *
 * Границы 1..200 те же, что в API: клиент не даёт отправить заведомо неверное
 * значение, а сервер всё равно перепроверит.
 */
const open = defineModel<boolean>('open', { default: false });

const props = defineProps<{
  /** Текущий лимит новых карточек с сервера. */
  newPerDay: number;
}>();

const emit = defineEmits<{ saved: [newPerDay: number] }>();

const api = useApi();

const MIN = 1;
const MAX = 200;

/** Черновик формы: строка из поля ввода — чтобы можно было стереть и набрать заново. */
const draft = ref<string>(String(props.newPerDay));
const saving = ref(false);
const error = ref<string | null>(null);

/** Открыли панель — показываем актуальное значение с сервера. */
watch(open, (isOpen) => {
  if (!isOpen) return;
  draft.value = String(props.newPerDay);
  error.value = null;
});

watch(
  () => props.newPerDay,
  (value) => {
    if (!open.value) draft.value = String(value);
  },
);

const parsed = computed(() => Number(draft.value));
const valid = computed(
  () => Number.isInteger(parsed.value) && parsed.value >= MIN && parsed.value <= MAX,
);
const changed = computed(() => valid.value && parsed.value !== props.newPerDay);

async function save(): Promise<void> {
  if (!valid.value || saving.value) return;

  saving.value = true;
  error.value = null;
  try {
    const result = await api.request<AppSettings>('/settings', {
      method: 'PATCH',
      body: { cards: { newPerDay: parsed.value } },
    });
    emit('saved', result.cards.newPerDay);
    open.value = false;
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось сохранить настройку';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <USlideover
    v-model:open="open"
    title="Настройки повторения"
    description="Сколько новых карточек брать за день"
    :close="{ size: 'lg' }"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          label="Новых в день"
          name="cards-new-per-day"
          :description="`От ${MIN} до ${MAX}. Уже повторённые карточки сюда не входят — они приходят по своему расписанию.`"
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
            class="w-full"
            aria-label="Новых карточек в день"
          />
        </UFormField>

        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          title="Не сохранилось"
          :description="error"
        />

        <p class="text-xs text-muted">
          Лимит действует на текущий день: если поставить 2, за сегодня новых будет не
          больше двух, а завтра счётчик начнётся заново.
        </p>
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          size="lg"
          label="Отмена"
          :disabled="saving"
          @click="open = false"
        />
        <UButton
          size="lg"
          icon="i-lucide-check"
          label="Сохранить"
          :loading="saving"
          :disabled="!changed"
          @click="save"
        />
      </div>
    </template>
  </USlideover>
</template>
