<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui';
import { useApi } from '~/composables/useApi';
import { useAuth } from '~/composables/useAuth';

/**
 * /admin — управление пользователями.
 *
 * Логика (fetch, валидация, SSR через useAsyncData) не менялась; переписано
 * представление: UTable вместо ручной таблицы, UFormField/UInput/USelect вместо
 * самописных полей, UBadge для роли. Стили и состояния — из дизайн-системы.
 */
definePageMeta({
  layout: 'admin',
  middleware: ['auth'],
});

interface PublicUser {
  id: number;
  login: string;
  role: 'admin' | 'user';
  createdAt: string;
  updatedAt: string;
}
interface CreateUserRequest { login: string; password: string; role?: 'admin' | 'user'; }
interface UpdateUserRequest { login?: string; password?: string; role?: 'admin' | 'user'; }

const api = useApi();
const { user: currentUser } = useAuth();

const error = ref<string | null>(null);
const showForm = ref(false);
const editingId = ref<number | null>(null);
const form = reactive<CreateUserRequest>({ login: '', password: '', role: 'user' });
const formError = ref<string | null>(null);
const saving = ref(false);
const deletingId = ref<number | null>(null);

const isEditMode = computed(() => editingId.value !== null);
const roleItems = [
  { label: 'Пользователь', value: 'user' },
  { label: 'Администратор', value: 'admin' },
];

const columns: TableColumn<PublicUser>[] = [
  { accessorKey: 'id', header: 'ID' },
  { accessorKey: 'login', header: 'Логин' },
  { accessorKey: 'role', header: 'Роль' },
  { accessorKey: 'createdAt', header: 'Создан' },
  { id: 'actions', header: '' },
];

const resetForm = () => {
  form.login = '';
  form.password = '';
  form.role = 'user';
  editingId.value = null;
  formError.value = null;
  showForm.value = false;
};

const handleEdit = (u: PublicUser) => {
  editingId.value = u.id;
  form.login = u.login;
  form.password = '';
  form.role = u.role;
  formError.value = null;
  showForm.value = true;
};

const submit = async () => {
  formError.value = null;
  if (!form.login) { formError.value = 'Заполните логин'; return; }
  if (!isEditMode.value && !form.password) { formError.value = 'Заполните пароль'; return; }
  saving.value = true;
  try {
    if (isEditMode.value) {
      const updateData: UpdateUserRequest = { login: form.login, role: form.role };
      if (form.password) updateData.password = form.password;
      await api.request(`/users/${editingId.value}`, { method: 'PATCH', body: updateData });
    } else {
      await api.request('/users', { method: 'POST', body: { ...form } });
    }
    resetForm();
    await reloadUsers();
  } catch (e: any) {
    formError.value = e?.data?.message || (isEditMode.value ? 'Ошибка обновления' : 'Ошибка создания пользователя');
  } finally {
    saving.value = false;
  }
};

const handleDelete = async (id: number) => {
  if (!confirm('Удалить этого пользователя?')) return;
  deletingId.value = id;
  try {
    await api.request(`/users/${id}`, { method: 'DELETE' });
    await reloadUsers();
  } catch (e: any) {
    error.value = 'Ошибка удаления пользователя';
    console.error(e);
  } finally {
    deletingId.value = null;
  }
};

const isOwn = (u: PublicUser) => currentUser.value?.id === u.id;

// Первичная загрузка (SSR + клиент) через useAsyncData — данные в HTML с сервера.
// Данные и флаг загрузки — computed от единственного источника, без ref+watchEffect:
// иначе первый рендер на клиенте отличается от серверного (hydration mismatch).
const { data: usersData, status, refresh } = await useAsyncData<PublicUser[]>(
  'admin-users',
  () => api.request<PublicUser[]>('/users'),
  { default: () => [] as PublicUser[] },
);

const users = computed<PublicUser[]>(() => usersData.value ?? []);
const loading = computed(() => status.value === 'pending');

async function reloadUsers() {
  await refresh();
}
</script>

<template>
  <div class="space-y-6">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-xl font-semibold text-highlighted">Пользователи</h2>
        <p class="mt-1 text-sm text-muted">Управление доступом к системе</p>
      </div>
      <UButton
        v-if="!showForm"
        icon="i-lucide-plus"
        @click="showForm = true"
      >
        Создать пользователя
      </UButton>
      <UButton v-else color="neutral" variant="outline" icon="i-lucide-x" @click="resetForm">
        Отмена
      </UButton>
    </div>

    <UCard v-if="showForm">
      <template #header>
        <h3 class="font-medium text-highlighted">
          {{ isEditMode ? `Редактирование пользователя #${editingId}` : 'Новый пользователь' }}
        </h3>
      </template>

      <div class="grid gap-4 md:max-w-xl md:grid-cols-2">
        <UFormField label="Логин" name="login" required>
          <UInput v-model="form.login" placeholder="username" class="w-full" />
        </UFormField>

        <UFormField
          label="Пароль"
          name="password"
          :description="isEditMode ? 'Пусто — не менять' : undefined"
          :required="!isEditMode"
        >
          <UInput v-model="form.password" type="password" placeholder="Минимум 4 символа" class="w-full" />
        </UFormField>

        <UFormField label="Роль" name="role" class="md:col-span-2">
          <USelect v-model="form.role" :items="roleItems" class="w-full" />
        </UFormField>
      </div>

      <UAlert
        v-if="formError"
        class="mt-4"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        :title="formError"
      />

      <div class="mt-5">
        <UButton :loading="saving" :icon="isEditMode ? 'i-lucide-save' : 'i-lucide-plus'" @click="submit">
          {{ saving ? (isEditMode ? 'Сохранение…' : 'Создание…') : (isEditMode ? 'Сохранить' : 'Создать') }}
        </UButton>
      </div>
    </UCard>

    <UAlert
      v-if="error && !showForm"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      :title="error"
    />

    <!-- Таблица — только на клиенте: данные админки не нужны в SSR-HTML,
         а гидрация таблицы с асинхронными данными даёт ложные mismatch'и. -->
    <ClientOnly>
      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <!-- `tabindex="0"`: на телефоне таблица шире экрана и прокручивается
             по горизонтали — без фокуса её не пролистать клавиатурой (axe:
             `scrollable-region-focusable`). Фокус-кольцо у слота `root` уже есть. -->
        <UTable
        :data="users"
        :columns="columns"
        :loading="loading"
        tabindex="0"
        empty="Пользователей пока нет. Создайте первого!"
      >
        <template #id-cell="{ row }">
          <span class="text-sm text-muted">#{{ row.original.id }}</span>
        </template>

        <template #login-cell="{ row }">
          <span class="text-sm font-medium text-highlighted">{{ row.original.login }}</span>
        </template>

        <template #role-cell="{ row }">
          <!--
            `outline`, а не `soft`: плашка роли стоит внутри карточки, а карточка —
            та же панель (`slate-800` в тёмной теме). Подложка `bg-primary/10`
            поверх панели даёт акцентному тексту 4.2:1 — ниже AA; `outline` —
            тот же акцент без заливки и проходит в обеих темах.
          -->
          <UBadge
            :color="row.original.role === 'admin' ? 'primary' : 'neutral'"
            variant="outline"
            :icon="row.original.role === 'admin' ? 'i-lucide-shield-check' : 'i-lucide-user'"
          >
            {{ row.original.role === 'admin' ? 'Админ' : 'Пользователь' }}
          </UBadge>
        </template>

        <template #createdAt-cell="{ row }">
          <span class="text-sm text-muted">{{ formatDate(row.original.createdAt) }}</span>
        </template>

        <template #actions-cell="{ row }">
          <div class="flex justify-end gap-1">
            <UButton
              icon="i-lucide-pencil"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Редактировать"
              @click="handleEdit(row.original)"
            />
            <UButton
              v-if="!isOwn(row.original)"
              icon="i-lucide-trash-2"
              color="error"
              variant="ghost"
              size="sm"
              aria-label="Удалить"
              :loading="deletingId === row.original.id"
              @click="handleDelete(row.original.id)"
            />
            <UBadge v-else variant="subtle" color="neutral" size="sm">вы</UBadge>
          </div>
        </template>
        </UTable>
      </UCard>

      <template #fallback>
        <UCard :ui="{ body: 'p-4 sm:p-4' }">
          <div class="space-y-2">
            <USkeleton v-for="i in 6" :key="i" class="h-10 rounded-lg" />
          </div>
        </UCard>
      </template>
    </ClientOnly>
  </div>
</template>
