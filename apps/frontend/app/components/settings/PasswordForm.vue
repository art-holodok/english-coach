<script setup lang="ts">
import { useApi } from '~/composables/useApi';

/**
 * Блок «Аккаунт» на `/settings`: смена пароля.
 *
 * API уже было (`PATCH /api/auth/password`, `ChangePasswordDto`), не хватало
 * формы. Логин здесь же — только чтение: менять его нельзя, это одна учётная
 * запись владельца (пользователей заводит админка).
 *
 * Правила совпадают с сервером: новый пароль не короче 4 символов (проверяем
 * **до** отправки — незачем ходить в сеть за очевидным), текущий проверяет
 * сервер и отвечает «Неверный текущий пароль». После успеха поля очищаются и
 * показывается тост: остаться в неведении «сменилось или нет» — худший вариант.
 *
 * `autocomplete`: `current-password`/`new-password` — иначе браузер подставляет
 * в оба поля сохранённый пароль и мешает менеджерам паролей.
 */
const api = useApi();
const toast = useToast();

/** Минимум, как в `ChangePasswordDto` (`@MinLength(4)`). */
const MIN_LENGTH = 4;

const current = ref('');
const next = ref('');
const saving = ref(false);
const error = ref<string | null>(null);

/** Ошибка длины — только когда поле начали заполнять: пустое поле не «ошибка». */
const lengthError = computed(() =>
  next.value.length > 0 && next.value.length < MIN_LENGTH
    ? `Минимум ${MIN_LENGTH} символа`
    : undefined,
);

const canSubmit = computed(
  () => Boolean(current.value) && next.value.length >= MIN_LENGTH && !saving.value,
);

async function submit(): Promise<void> {
  if (!canSubmit.value) return;

  saving.value = true;
  error.value = null;
  try {
    await api.request<{ message: string }>('/auth/password', {
      method: 'PATCH',
      body: { currentPassword: current.value, newPassword: next.value },
    });
    current.value = '';
    next.value = '';
    toast.add({
      title: 'Пароль изменён',
      description: 'В следующий раз входите с новым паролем.',
      icon: 'i-lucide-check',
      color: 'success',
    });
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось сменить пароль — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <!-- Форма, а не набор полей: Enter в любом поле отправляет её же. -->
  <form class="space-y-3" novalidate @submit.prevent="submit">
    <UFormField label="Текущий пароль" name="settings-current-password">
      <UInput
        v-model="current"
        type="password"
        size="lg"
        autocomplete="current-password"
        class="w-full"
        aria-label="Текущий пароль"
      />
    </UFormField>

    <UFormField
      label="Новый пароль"
      name="settings-new-password"
      :error="lengthError"
    >
      <UInput
        v-model="next"
        type="password"
        size="lg"
        autocomplete="new-password"
        class="w-full"
        aria-label="Новый пароль"
      />
    </UFormField>

    <div class="flex flex-wrap items-center gap-2">
      <UButton
        type="submit"
        color="neutral"
        size="md"
        class="max-lg:min-h-9"
        icon="i-lucide-key-round"
        label="Сменить пароль"
        :loading="saving"
        :disabled="!canSubmit"
      />
      <span class="text-xs text-muted">Минимум {{ MIN_LENGTH }} символа.</span>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="outline"
      icon="i-lucide-circle-alert"
      title="Пароль не сменился"
      :description="error"
      role="alert"
    />
  </form>
</template>
