<script setup lang="ts">
import { useAuth } from '~/composables/useAuth';
import { useBranding } from '~/composables/useBranding';

/**
 * /login — гостевая страница: если уже авторизован, редирект в /admin.
 * Форма собрана из Nuxt UI: UFormField сам отвечает за label/ошибку/отступы,
 * UButton — за состояния загрузки и фокус. Локальных стилей нет.
 */
definePageMeta({ middleware: ['guest'] });

const { login, loading, error } = useAuth();
const { title } = useBranding();

const form = reactive({ login: '', password: '' });
const touched = ref(false);

const canSubmit = computed(() => form.login.trim().length > 0 && form.password.length > 0);

async function submit() {
  touched.value = true;
  if (!canSubmit.value) return;
  const ok = await login({ login: form.login.trim(), password: form.password });
  if (ok) await navigateTo('/admin');
}
</script>

<template>
  <div class="flex min-h-[calc(100dvh-5rem)] items-center justify-center px-4 py-10">
    <UCard class="w-full max-w-md" :ui="{ body: 'p-8' }">
      <div class="mb-8 text-center">
        <div class="mx-auto mb-4 flex size-14 items-center justify-center rounded-2xl bg-primary text-white shadow-sm">
          <UIcon name="i-lucide-notebook-pen" class="size-7" />
        </div>
        <h1 class="text-xl font-semibold text-highlighted">{{ title }}</h1>
        <p class="mt-1 text-sm text-muted">Введите учётные данные для доступа к админ-панели</p>
      </div>

      <form class="space-y-5" novalidate @submit.prevent="submit">
        <UFormField
          label="Логин"
          name="login"
          :error="touched && !form.login.trim() ? 'Укажите логин' : undefined"
        >
          <UInput
            v-model="form.login"
            placeholder="admin"
            autocomplete="username"
            icon="i-lucide-user"
            size="lg"
            class="w-full"
          />
        </UFormField>

        <UFormField
          label="Пароль"
          name="password"
          :error="touched && !form.password ? 'Укажите пароль' : undefined"
        >
          <UInput
            v-model="form.password"
            type="password"
            placeholder="••••••••"
            autocomplete="current-password"
            icon="i-lucide-lock"
            size="lg"
            class="w-full"
          />
        </UFormField>

        <UAlert
          v-if="error"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          :title="error"
        />

        <UButton type="submit" size="lg" block :loading="loading" icon="i-lucide-log-in">
          {{ loading ? 'Вход…' : 'Войти' }}
        </UButton>
      </form>

      <div class="mt-6 text-center">
        <!-- Ссылка-кнопка в подвале: `size="sm"` даёт 28px, поэтому на телефоне зону
             добираем `max-lg:min-h-9` до 36px (`DESIGN.md` §5). -->
        <UButton
          to="/"
          variant="link"
          color="neutral"
          size="sm"
          icon="i-lucide-arrow-left"
          class="max-lg:min-h-9"
        >
          Вернуться на главную
        </UButton>
      </div>
    </UCard>
  </div>
</template>
