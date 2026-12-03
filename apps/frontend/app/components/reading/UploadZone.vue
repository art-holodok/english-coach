<script setup lang="ts">
/**
 * Зона загрузки книги: кнопка выбора файла + drag&drop (на `lg+` подсказка
 * «перетащите файл», на телефоне — только выбор через проводник: там нет
 * drag&drop, и текст не должен обещать несуществующее действие).
 *
 * Состояния, которые обязан показать экран (`DESIGN.md` §5): обычное, наведение
 * при перетаскивании, загрузка, ошибка с человеческим текстом, успех.
 */
const emit = defineEmits<{ uploaded: [book: { id: number; title: string }] }>();

const api = useApi();
const MAX_BYTES = 25 * 1024 * 1024;
const ACCEPT = '.epub,.fb2';

const inputRef = ref<HTMLInputElement | null>(null);
const selectedFile = ref<File | null>(null);
const dragging = ref(false);
const uploading = ref(false);
const error = ref<string | null>(null);
const success = ref<string | null>(null);

/** Открыть проводник из родителя (пустое состояние библиотеки зовёт это же действие). */
function openPicker(): void {
  inputRef.value?.click();
}

defineExpose({ openPicker });

/** Заголовок ответа об ошибке → человеческий текст без кодов. */
function describeError(e: any): string {
  const status = e?.statusCode ?? e?.status ?? e?.response?.status;
  if (status === 413) return 'Файл больше 25 МБ — такую книгу читалка не примет';

  const data = e?.data ?? e?.response?._data;
  const message = data?.message;
  if (Array.isArray(message)) return message.join('. ');
  if (typeof message === 'string' && message.trim()) return message;

  return 'Не удалось загрузить книгу. Попробуйте ещё раз.';
}

/** Проверка до отправки: формат и размер — чтобы не гонять 25 МБ зря. */
function pickFile(file: File | null): void {
  error.value = null;
  success.value = null;
  if (!file) {
    selectedFile.value = null;
    return;
  }

  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  if (extension !== 'epub' && extension !== 'fb2') {
    selectedFile.value = null;
    error.value = 'Поддерживаются только EPUB и FB2';
    return;
  }

  if (file.size > MAX_BYTES) {
    selectedFile.value = null;
    error.value = 'Файл больше 25 МБ — такую книгу читалка не примет';
    return;
  }

  selectedFile.value = file;
}

function onInputChange(event: Event): void {
  const input = event.target as HTMLInputElement;
  pickFile(input.files?.[0] ?? null);
}

function onDrop(event: DragEvent): void {
  dragging.value = false;
  pickFile(event.dataTransfer?.files?.[0] ?? null);
}

async function upload(): Promise<void> {
  if (!selectedFile.value || uploading.value) return;

  uploading.value = true;
  error.value = null;
  success.value = null;

  try {
    const form = new FormData();
    form.append('file', selectedFile.value);

    const created = await api.request<{ id: number; title: string }>('/books', {
      method: 'POST',
      body: form,
    });

    success.value = `Книга «${created.title}» добавлена в библиотеку`;
    selectedFile.value = null;
    if (inputRef.value) inputRef.value.value = '';
    emit('uploaded', created);
  } catch (e: any) {
    error.value = describeError(e);
  } finally {
    uploading.value = false;
  }
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon name="i-lucide-upload" class="size-4 text-muted" />
        <h2 class="text-sm font-medium text-highlighted">Добавить книгу</h2>
      </div>
    </template>

    <div
      class="flex flex-col gap-3 sm:flex-row sm:items-center"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <UButton
        color="neutral"
        variant="outline"
        icon="i-lucide-file-plus-2"
        size="lg"
        class="flex-1 justify-start border-dashed"
        :class="dragging ? 'border-primary text-primary' : ''"
        @click="inputRef?.click()"
      >
        <span class="truncate">
          {{ selectedFile ? selectedFile.name : 'Выберите файл EPUB или FB2' }}
        </span>
        <span class="ml-1 hidden text-muted lg:inline">— или перетащите его сюда</span>
      </UButton>
      <input
        ref="inputRef"
        type="file"
        :accept="ACCEPT"
        class="hidden"
        @change="onInputChange"
      />

      <UButton
        icon="i-lucide-book-plus"
        color="neutral"
        variant="solid"
        size="lg"
        :loading="uploading"
        :disabled="!selectedFile"
        class="shrink-0"
        @click="upload"
      >
        {{ uploading ? 'Загрузка…' : 'Добавить' }}
      </UButton>
    </div>

    <UProgress v-if="uploading" class="mt-3" size="sm" />

    <p v-if="!error && !success" class="mt-2 text-xs text-muted">
      EPUB или FB2, до 25 МБ. Книга разбирается на главы сразу при загрузке.
    </p>

    <UAlert
      v-if="error"
      class="mt-3"
      color="error"
      variant="soft"
      icon="i-lucide-circle-alert"
      title="Не получилось загрузить книгу"
      :description="error"
    />

    <UAlert
      v-if="success"
      class="mt-3"
      color="success"
      variant="soft"
      icon="i-lucide-circle-check"
      :title="success"
    />
  </UCard>
</template>
