<script setup lang="ts">
import type { LearnerProfile, ProfilePatch } from '~/utils/chat';

/**
 * «Настройки профиля» — выдвижная панель, а не отдельная страница: профиль
 * правят редко и всегда по делу (появилась новая цель, поменялась методика),
 * поэтому он открывается поверх занятия и занятие не теряется. Уровень и
 * статистика ошибок здесь только для чтения — их считает сервер (D29).
 *
 * Панель сама читает профиль при открытии (`GET /api/profile` — если строки
 * ещё нет, сервер создаст пустую) и сохраняет правку (`PATCH /api/profile`).
 * Наверх отдаёт сохранённый профиль событием `saved`: экран может обновить
 * подписи, не зная, как устроен API.
 */
const open = defineModel<boolean>('open', { default: false });

const emit = defineEmits<{ saved: [profile: LearnerProfile] }>();

const api = useApi();

const profile = ref<LearnerProfile | null>(null);
const loading = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);

watch(open, async (isOpen) => {
  if (!isOpen || loading.value) return;
  await load();
});

async function load(): Promise<void> {
  loading.value = true;
  error.value = null;
  try {
    profile.value = await api.request<LearnerProfile>('/profile');
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось загрузить профиль';
  } finally {
    loading.value = false;
  }
}

async function save(patch: ProfilePatch): Promise<void> {
  if (saving.value) return;
  saving.value = true;
  error.value = null;
  try {
    const saved = await api.request<LearnerProfile>('/profile', {
      method: 'PATCH',
      body: patch,
    });
    profile.value = saved;
    emit('saved', saved);
    open.value = false;
  } catch (e: any) {
    error.value = e?.data?.message || 'Профиль не сохранился — проверьте соединение';
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <USlideover
    v-model:open="open"
    title="Настройки профиля"
    description="Уровень, цели, частые ошибки и методика — из этого репетитор строит занятие"
    :close="{ size: 'lg' }"
  >
    <template #body>
      <div class="space-y-4">
        <div v-if="loading" class="space-y-3">
          <USkeleton class="h-20 rounded-lg" />
          <USkeleton class="h-24 rounded-lg" />
          <USkeleton class="h-24 rounded-lg" />
        </div>

        <UAlert
          v-else-if="!profile"
          color="error"
          variant="soft"
          icon="i-lucide-circle-alert"
          title="Профиль не загрузился"
          :description="error ?? 'Обновите панель чуть позже'"
          role="alert"
          :actions="[
            { label: 'Повторить', color: 'neutral', variant: 'outline', size: 'lg', onClick: load },
          ]"
        />

        <ChatProfileForm
          v-else
          :profile="profile"
          :saving="saving"
          :error="error"
          @save="save"
          @cancel="open = false"
        />
      </div>
    </template>
  </USlideover>
</template>
