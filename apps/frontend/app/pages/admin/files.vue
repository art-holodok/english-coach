<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui';
import { useApi } from '~/composables/useApi';

definePageMeta({
  layout: 'admin',
  middleware: ['auth'],
});

interface FileItem {
  id: number;
  fileKey: string;
  originalName: string | null;
  size: string | null;
  contentType: string | null;
  inStorage: boolean;
  userId: number | null;
  createdAt: string;
  updatedAt: string;
}
interface ListFilesResponse { items: FileItem[]; total: number; }

const api = useApi();

const error = ref<string | null>(null);

const search = ref('');
const page = ref(0);
const pageSize = ref(20);
let searchTimer: ReturnType<typeof setTimeout> | null = null;

const totalPages = () => Math.max(1, Math.ceil(total.value / pageSize.value));

/**
 * Перезагрузка — это refresh() у useAsyncData: данные и loading живут в одном
 * источнике (см. ниже), поэтому copировать их в ref нельзя.
 */
const loadFiles = async () => {
  error.value = null;
  try {
    await refresh();
  } catch (e: any) {
    error.value = 'Не удалось загрузить список файлов';
    console.error(e);
  }
};

const onSearchInput = () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    page.value = 0;
    loadFiles();
  }, 350);
};

const goToPage = (p: number) => {
  if (p < 0 || p >= totalPages()) return;
  page.value = p;
  loadFiles();
};

const formatSize = (size: string | null): string => {
  if (!size) return '—';
  const n = Number(size);
  if (!Number.isFinite(n)) return size;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
};

const columns: TableColumn<FileItem>[] = [
  { accessorKey: 'id', header: 'ID' },
  { accessorKey: 'fileKey', header: 'Файл' },
  { accessorKey: 'originalName', header: 'Имя' },
  { accessorKey: 'contentType', header: 'Тип' },
  { accessorKey: 'size', header: 'Размер' },
  { accessorKey: 'inStorage', header: 'Статус' },
  { accessorKey: 'createdAt', header: 'Создан' },
  { id: 'actions', header: '' },
];

const deletingKey = ref<string | null>(null);

const handleDelete = async (file: FileItem) => {
  if (!confirm(`Удалить файл «${file.fileKey}»? Объект в S3 и запись будут удалены.`)) return;
  deletingKey.value = file.fileKey;
  try {
    await api.request('/files', { method: 'DELETE', params: { fileKey: file.fileKey } });
    await loadFiles();
  } catch (e: any) {
    error.value = e?.data?.message || 'Ошибка удаления файла';
    console.error(e);
  } finally {
    deletingKey.value = null;
  }
};

const downloadingKey = ref<string | null>(null);

const uploading = ref(false);
const uploadProgress = ref(0);
const uploadError = ref<string | null>(null);
const uploadResult = ref<{ fileKey: string; fileId: number } | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const selectedFile = ref<File | null>(null);
const isDragOver = ref(false);

const onFilePicked = (e: Event) => {
  const target = e.target as HTMLInputElement;
  selectedFile.value = target.files?.[0] ?? null;
  uploadError.value = null;
  uploadResult.value = null;
};

const onDrop = (e: DragEvent) => {
  isDragOver.value = false;
  const file = e.dataTransfer?.files?.[0];
  if (file) {
    selectedFile.value = file;
    uploadError.value = null;
    uploadResult.value = null;
    if (fileInput.value) {
      const dt = new DataTransfer();
      dt.items.add(file);
      fileInput.value.files = dt.files;
    }
  }
};

const handleUpload = async () => {
  if (!selectedFile.value) { uploadError.value = 'Выберите файл'; return; }
  uploading.value = true;
  uploadProgress.value = 0;
  uploadError.value = null;
  uploadResult.value = null;
  try {
    const form = new FormData();
    form.append('file', selectedFile.value);
    const res = await api.request<{ fileKey: string; fileId: number }>('/files', {
      method: 'POST',
      body: form,
      onRequest: (ctx: any) => {
        // Прогресс-загрузка — ofetch поддерживает onRequest, но не onUploadProgress.
        // Прогресс-bar здесь опционален; оставляем заглушку 0→100 по завершению.
        ctx.options.headers = { ...(ctx.options.headers || {}) };
      },
    });
    uploadProgress.value = 100;
    uploadResult.value = res;
    selectedFile.value = null;
    if (fileInput.value) fileInput.value.value = '';
    await loadFiles();
  } catch (e: any) {
    uploadError.value = e?.data?.message || 'Ошибка загрузки файла';
    console.error(e);
  } finally {
    uploading.value = false;
  }
};

const handleDownload = async (file: FileItem) => {
  downloadingKey.value = file.fileKey;
  try {
    const data = await api.request<{ url: string }>('/files/presigned-url', {
      params: { fileKey: file.fileKey, disposition: 'attachment' },
    });
    if (import.meta.client) window.open(data.url, '_blank', 'noopener');
  } catch (e: any) {
    error.value = e?.data?.message || 'Не удалось получить ссылку';
    console.error(e);
  } finally {
    downloadingKey.value = null;
  }
};

// Первичная загрузка (SSR + клиент) — данные в HTML с сервера.
// items/total/loading — computed от единственного источника (см. admin/index.vue):
// так первый клиентский рендер совпадает с серверным.
const { data: filesData, status, refresh } = await useAsyncData<ListFilesResponse>(
  'admin-files',
  () => api.request<ListFilesResponse>('/files', {
    params: {
      search: search.value.trim() || undefined,
      limit: pageSize.value,
      offset: page.value * pageSize.value,
    },
  }),
  { default: () => ({ items: [], total: 0 }) },
);

const items = computed<FileItem[]>(() => filesData.value?.items ?? []);
const total = computed(() => filesData.value?.total ?? 0);
const loading = computed(() => status.value === 'pending');

watch(pageSize, () => {
  page.value = 0;
  loadFiles();
});
</script>
<template>
  <div class="space-y-6">
    <div>
      <h2 class="text-xl font-semibold text-highlighted">Файлы</h2>
      <p class="mt-1 text-sm text-muted">Управление файлами в хранилище</p>
    </div>

    <UCard>
      <template #header>
        <h3 class="text-sm font-medium text-highlighted">Загрузить файл (имя генерируется автоматически)</h3>
      </template>

      <div
        class="flex flex-col gap-3 sm:flex-row sm:items-center"
        @dragover.prevent="isDragOver = true"
        @dragleave.prevent="isDragOver = false"
        @drop.prevent="onDrop"
      >
        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-upload"
          class="flex-1 justify-start border-dashed py-6"
          :class="isDragOver ? 'border-primary text-primary' : ''"
          @click="fileInput?.click()"
        >
          <span v-if="selectedFile" class="truncate">{{ selectedFile.name }}</span>
          <span v-else>Перетащите файл сюда или нажмите для выбора…</span>
        </UButton>
        <input ref="fileInput" type="file" class="hidden" @change="onFilePicked" />

        <UButton
          icon="i-lucide-cloud-upload"
          :loading="uploading"
          :disabled="!selectedFile"
          class="shrink-0"
          @click="handleUpload"
        >
          {{ uploading ? 'Загрузка…' : 'Загрузить' }}
        </UButton>
      </div>

      <div v-if="uploading && uploadProgress > 0" class="mt-3">
        <UProgress :model-value="uploadProgress" size="sm" />
      </div>

      <UAlert
        v-if="uploadResult"
        class="mt-3"
        color="success"
        variant="soft"
        icon="i-lucide-circle-check"
        :title="`Загружено: ${uploadResult.fileKey} (id #${uploadResult.fileId})`"
      />
      <UAlert
        v-if="uploadError"
        class="mt-3"
        color="error"
        variant="soft"
        icon="i-lucide-circle-alert"
        :title="uploadError"
      />
    </UCard>

    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <UInput
        v-model="search"
        icon="i-lucide-search"
        placeholder="Фильтр по имени файла…"
        class="w-full sm:max-w-md"
        @input="onSearchInput"
      />
      <div class="flex items-center gap-2 text-sm text-muted">
        <span>Всего:</span>
        <span class="font-medium text-highlighted">{{ total }}</span>
      </div>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      :title="error"
    />

    <ClientOnly>
      <UCard :ui="{ body: 'p-0 sm:p-0' }">
        <!-- `tabindex="0"` — как в таблице пользователей: горизонтальная
             прокрутка доступна клавиатурой (axe `scrollable-region-focusable`). -->
        <UTable
        :data="items"
        :columns="columns"
        :loading="loading"
        tabindex="0"
        :empty="search ? 'Файлов не найдено по фильтру.' : 'Файлов пока нет.'"
      >
        <template #fileKey-cell="{ row }">
          <span class="break-all font-mono text-sm text-highlighted">{{ row.original.fileKey }}</span>
        </template>

        <template #originalName-cell="{ row }">
          <span class="break-all text-sm text-muted">{{ row.original.originalName || '—' }}</span>
        </template>

        <template #contentType-cell="{ row }">
          <UBadge v-if="row.original.contentType" color="neutral" variant="subtle" size="sm">
            {{ row.original.contentType }}
          </UBadge>
          <span v-else class="text-sm text-muted">—</span>
        </template>

        <template #size-cell="{ row }">
          <span class="whitespace-nowrap text-sm text-muted">{{ formatSize(row.original.size) }}</span>
        </template>

        <template #inStorage-cell="{ row }">
          <UBadge
            :color="row.original.inStorage ? 'success' : 'warning'"
            variant="soft"
            size="sm"
            :icon="row.original.inStorage ? 'i-lucide-cloud-check' : 'i-lucide-clock'"
          >
            {{ row.original.inStorage ? 'в хранилище' : 'ожидает' }}
          </UBadge>
        </template>

        <template #createdAt-cell="{ row }">
          <span class="whitespace-nowrap text-sm text-muted">{{ formatDateTime(row.original.createdAt) }}</span>
        </template>

        <template #actions-cell="{ row }">
          <div class="flex justify-end gap-1">
            <UButton
              icon="i-lucide-download"
              color="neutral"
              variant="ghost"
              size="sm"
              aria-label="Скачать"
              :disabled="!row.original.inStorage"
              :loading="downloadingKey === row.original.fileKey"
              @click="handleDownload(row.original)"
            />
            <UButton
              icon="i-lucide-trash-2"
              color="error"
              variant="ghost"
              size="sm"
              aria-label="Удалить"
              :loading="deletingKey === row.original.fileKey"
              @click="handleDelete(row.original)"
            />
          </div>
        </template>
        </UTable>

        <template v-if="total > pageSize" #footer>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span class="text-sm text-muted">Страница {{ page + 1 }} из {{ totalPages() }}</span>
          <div class="flex items-center gap-1">
            <UButton icon="i-lucide-chevrons-left" color="neutral" variant="ghost" size="sm" :disabled="page === 0" aria-label="Первая страница" @click="goToPage(0)" />
            <UButton icon="i-lucide-chevron-left" color="neutral" variant="outline" size="sm" :disabled="page === 0" @click="goToPage(page - 1)">Назад</UButton>
            <UButton icon="i-lucide-chevron-right" color="neutral" variant="outline" size="sm" :disabled="page + 1 >= totalPages()" @click="goToPage(page + 1)">Далее</UButton>
            <UButton icon="i-lucide-chevrons-right" color="neutral" variant="ghost" size="sm" :disabled="page + 1 >= totalPages()" aria-label="Последняя страница" @click="goToPage(totalPages() - 1)" />
          </div>
          </div>
        </template>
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
