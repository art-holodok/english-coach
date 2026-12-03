<script setup lang="ts">
/**
 * /design — витрина дизайн-системы.
 *
 * Назначение: глазами проверить, что токены и компоненты выглядят одинаково
 * во всех состояниях и в обеих темах. Это «эталон»: если элемент на продуктовой
 * странице отличается от того, что здесь — расхождение ищется здесь, а не
 * точечно на экране.
 *
 * Правило: каждая новая вариация компонента сначала появляется тут.
 */
import { READER_DEFAULT_PREFS, type ReaderPrefs } from '~/composables/useReaderPrefs';
import type { BookListItem, ChapterRef } from '~/utils/reading';

definePageMeta({ layout: 'default', middleware: ['shell'] });

const { isDark } = useThemeMode();

const palette = [
  { name: 'primary', token: 'bg-primary', text: 'text-primary', soft: 'bg-primary/10 text-primary' },
  { name: 'success', token: 'bg-success', text: 'text-success', soft: 'bg-success/10 text-success' },
  { name: 'warning', token: 'bg-warning', text: 'text-warning', soft: 'bg-warning/10 text-warning' },
  { name: 'error', token: 'bg-error', text: 'text-error', soft: 'bg-error/10 text-error' },
  { name: 'info', token: 'bg-info', text: 'text-info', soft: 'bg-info/10 text-info' },
  { name: 'neutral', token: 'bg-inverted', text: 'text-highlighted', soft: 'bg-elevated text-muted' },
];

const typeScale = [
  { cls: 'text-4xl font-semibold tracking-tight', label: 'text-4xl · заголовок страницы' },
  { cls: 'text-2xl font-semibold tracking-tight', label: 'text-2xl · заголовок секции' },
  { cls: 'text-lg font-medium', label: 'text-lg · подзаголовок' },
  { cls: 'text-base', label: 'text-base · основной текст' },
  { cls: 'text-sm text-muted', label: 'text-sm · вторичный текст' },
  { cls: 'text-xs uppercase tracking-wider text-muted', label: 'text-xs · подпись/метка' },
];

const buttonColors = ['primary', 'secondary', 'success', 'warning', 'error', 'info', 'neutral'] as const;
const buttonVariants = ['solid', 'outline', 'soft', 'subtle', 'ghost', 'link'] as const;

const demoUser = reactive({ login: 'student', password: 'secret', role: 'user' });
const roleItems = [
  { label: 'Пользователь', value: 'user' },
  { label: 'Администратор', value: 'admin' },
];
const demoLoading = ref(false);
const demoChecked = ref(true);

/* ── Библиотека чтения: образцы для «Чтения» ──────────────────────────────
   Настройки чтения здесь живут в локальном ref, а не в cookie: витрина
   показывает вид панели и не должна менять настоящие предпочтения читалки. */
const demoBookRead: BookListItem = {
  id: 1,
  title: 'The Old Man and the Sea',
  author: 'Ernest Hemingway',
  format: 'epub',
  chapters: 24,
  percent: 42.5,
  chapterIndex: 10,
  createdAt: '2026-11-20T09:00:00.000Z',
  updatedAt: '2026-12-01T18:20:00.000Z',
};

const demoBookNew: BookListItem = {
  ...demoBookRead,
  id: 2,
  title: 'Animal Farm',
  author: 'George Orwell',
  format: 'fb2',
  chapters: 10,
  percent: 0,
  chapterIndex: 0,
};

const readerPrefs = ref<ReaderPrefs>({ ...READER_DEFAULT_PREFS });

const demoChapters: ChapterRef[] = [
  { index: 0, title: 'Chapter One' },
  { index: 1, title: 'Chapter Two' },
  { index: 2, title: '' },
];

const demoChapterIndex = ref(1);

const demoChapterHtml =
  '<h2>Chapter Two</h2>'
  + '<p>He was an old man who fished alone in a skiff in the Gulf Stream and he had gone '
  + 'eighty-four days now without taking a fish. <em>Eighty-four</em> days.</p>'
  + '<blockquote><p>“Everything about him was old except his eyes.”</p></blockquote>'
  + '<p>The boy loved him, and the old man trusted the sea.</p>'
  + '<ul><li>first</li><li>second</li></ul>';
</script>

<template>
  <div class="space-y-10 px-4 py-10 sm:px-6">
    <header class="space-y-2">
      <p class="text-xs uppercase tracking-wider text-muted">Дизайн-система</p>
      <h1 class="text-3xl font-semibold tracking-tight text-highlighted">Витрина компонентов</h1>
      <p class="max-w-2xl text-sm text-muted">
        Все элементы собраны из Nuxt UI и наших токенов. Светлая и тёмная темы,
        состояния и размеры — в одном месте. Если что-то на продуктовой странице
        выглядит иначе, чем здесь, — это дефект, а не «так задумано».
      </p>
      <div class="flex items-center gap-3 pt-2">
        <ThemeToggle />
        <span class="text-xs text-muted">
          Тема: {{ isDark ? 'тёмная' : 'светлая' }} — переключатель один на всё приложение,
          контраст текста проверяем в обоих режимах
        </span>
      </div>
    </header>

    <!-- Цвета -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Цветовые роли</h2>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div v-for="c in palette" :key="c.name" class="rounded-xl border border-default p-3">
          <div class="h-12 rounded-lg" :class="c.token" />
          <p class="mt-2 text-xs font-medium text-highlighted">{{ c.name }}</p>
          <p class="text-xs text-muted">{{ c.token }}</p>
        </div>
      </div>
      <p class="text-xs text-muted">
        В коде используются только роли (primary/success/error), не hex-значения.
      </p>
    </section>

    <!-- Типографика -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Типографика</h2>
      <div class="space-y-3 rounded-xl border border-default p-5">
        <p v-for="t in typeScale" :key="t.label" :class="t.cls">{{ t.label }}</p>
        <p class="text-sm text-muted">
          Шрифт интерфейса — Manrope (самохостинг). Межстрочный интервал и вес
          подобраны под чтение на телефоне: 16px базовый, 1.5 интерлиньяж.
        </p>
      </div>
    </section>

    <!-- Кнопки -->
    <section class="space-y-4">
      <h2 class="text-lg font-medium text-highlighted">Кнопки</h2>

      <div class="space-y-2">
        <p class="text-xs uppercase tracking-wider text-muted">Цвета · variant=solid</p>
        <div class="flex flex-wrap gap-2">
          <UButton v-for="c in buttonColors" :key="c" :color="c">{{ c }}</UButton>
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs uppercase tracking-wider text-muted">Варианты · color=primary</p>
        <div class="flex flex-wrap gap-2">
          <UButton v-for="v in buttonVariants" :key="v" :variant="v">{{ v }}</UButton>
        </div>
      </div>

      <div class="space-y-2">
        <p class="text-xs uppercase tracking-wider text-muted">Размеры и состояния</p>
        <div class="flex flex-wrap items-center gap-2">
          <UButton size="xs">xs</UButton>
          <UButton size="sm">sm</UButton>
          <UButton size="md">md</UButton>
          <UButton size="lg">lg</UButton>
          <UButton size="xl">xl</UButton>
          <UButton icon="i-lucide-plus">С иконкой</UButton>
          <UButton icon="i-lucide-download" loading>Загрузка</UButton>
          <UButton disabled>Недоступна</UButton>
        </div>
        <p class="text-xs text-muted">
          Высота кликабельной зоны ≥ 36px на телефоне; фокус с клавиатуры виден всегда (Tab).
        </p>
      </div>
    </section>

    <!-- Поля и формы -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Формы</h2>
      <div class="grid gap-4 rounded-xl border border-default p-5 md:grid-cols-2">
        <UFormField label="Логин" name="demo-login" required description="Латиница, без пробелов">
          <UInput v-model="demoUser.login" placeholder="student" icon="i-lucide-user" class="w-full" />
        </UFormField>

        <UFormField label="Пароль" name="demo-password" required>
          <UInput v-model="demoUser.password" type="password" icon="i-lucide-lock" class="w-full" />
        </UFormField>

        <UFormField label="Роль" name="demo-role">
          <USelect v-model="demoUser.role" :items="roleItems" class="w-full" />
        </UFormField>

        <UFormField label="С ошибкой" name="demo-error" error="Обязательное поле">
          <UInput placeholder="не заполнено" class="w-full" />
        </UFormField>

        <div class="md:col-span-2">
          <UCheckbox v-model="demoChecked" label="Запомнить меня" />
        </div>

        <div class="md:col-span-2">
          <UButton :loading="demoLoading" @click="demoLoading = !demoLoading">
            Проверить состояние загрузки
          </UButton>
        </div>
      </div>
    </section>

    <!-- Обратная связь -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Сообщения, бейджи, скелетоны</h2>
      <div class="grid gap-3 md:grid-cols-2">
        <UAlert color="info" variant="soft" icon="i-lucide-info" title="Подсказка" description="Текст пояснения к действию." />
        <UAlert color="success" variant="soft" icon="i-lucide-circle-check" title="Сохранено" description="Изменения применены." />
        <UAlert color="warning" variant="soft" icon="i-lucide-triangle-alert" title="Внимание" description="Действие необратимо." />
        <UAlert color="error" variant="soft" icon="i-lucide-circle-alert" title="Ошибка" description="Не удалось выполнить запрос." />
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <UBadge color="primary" variant="soft">новое</UBadge>
        <UBadge color="success" variant="soft">готово</UBadge>
        <UBadge color="warning" variant="soft">ожидает</UBadge>
        <UBadge color="error" variant="soft">ошибка</UBadge>
        <UBadge color="neutral" variant="subtle">черновик</UBadge>
      </div>

      <div class="grid gap-3 sm:grid-cols-3">
        <USkeleton class="h-20 rounded-xl" />
        <USkeleton class="h-20 rounded-xl" />
        <USkeleton class="h-20 rounded-xl" />
      </div>
      <p class="text-xs text-muted">
        Правило: пока данные грузятся — скелетон той же формы, что и контент
        (не спиннер в пустоте).
      </p>
    </section>

    <!-- Компоненты-обёртки -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Карточки</h2>
      <div class="grid gap-4 sm:grid-cols-2">
        <UCard>
          <template #header>
            <h3 class="font-medium text-highlighted">Обычная карточка</h3>
          </template>
          <p class="text-sm text-muted">
            Заголовок, тело и подвал собираются слотами — отступы внутри уже заданы токенами.
            Не добавляйте свои padding'и: если нужно иначе — меняйте токен.
          </p>
          <template #footer>
            <div class="flex justify-end gap-2">
              <UButton color="neutral" variant="outline" size="sm">Отмена</UButton>
              <UButton size="sm">Сохранить</UButton>
            </div>
          </template>
        </UCard>

        <UCard variant="subtle">
          <h3 class="font-medium text-highlighted">Акцентная карточка</h3>
          <p class="mt-2 text-sm text-muted">
            variant="subtle" — для второстепенных блоков, чтобы не конкурировать
            с основным действием на экране.
          </p>
        </UCard>
      </div>
    </section>

    <!-- Чтение: пункт рейла, карточка книги, настройки, оглавление, текст главы -->
    <section class="space-y-3">
      <h2 class="text-lg font-medium text-highlighted">Чтение</h2>
      <p class="max-w-2xl text-sm text-muted">
        Образцы раздела «Чтение»: пункт рейла, карточка книги в библиотеке,
        настройки типографики, оглавление и текст главы. Один и тот же вид
        используется на <code class="font-mono text-xs">/reading</code> и в читалке.
      </p>

      <div class="grid gap-4 lg:grid-cols-2">
        <div class="space-y-2 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Пункт рейла</p>
          <div class="max-w-56 space-y-1">
            <UButton
              to="/reading"
              icon="i-lucide-book-open"
              color="neutral"
              variant="soft"
              class="justify-start text-primary"
              block
            >
              Чтение
            </UButton>
            <UButton icon="i-lucide-book-open" color="neutral" variant="ghost" class="justify-start" block>
              Чтение (не активен)
            </UButton>
            <UButton icon="i-lucide-message-circle" disabled color="neutral" variant="ghost" class="justify-start" block>
              Занятия
              <template #trailing>
                <UBadge class="ml-auto" color="neutral" variant="subtle" size="sm">скоро</UBadge>
              </template>
            </UButton>
          </div>
          <p class="text-xs text-muted">
            Активный пункт — `variant="soft"` и цвет `primary`; выключенный раздел — бейдж «скоро».
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Карточка книги</p>
          <ReadingBookCard :book="demoBookRead" primary />
          <ReadingBookCard :book="demoBookNew" />
          <p class="text-xs text-muted">
            Сверху — книга с прогрессом 42% и кнопкой «Продолжить» (единственная
            primary на экране), ниже — новая («Читать», нейтральная).
          </p>
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Настройки чтения</p>
          <ReadingSettingsPanel
            :prefs="readerPrefs"
            @update="(patch) => (readerPrefs = { ...readerPrefs, ...patch })"
            @reset="readerPrefs = { ...READER_DEFAULT_PREFS }"
          />
        </div>

        <div class="space-y-3 rounded-xl border border-default p-4">
          <p class="text-xs uppercase tracking-wider text-muted">Оглавление и текст главы</p>
          <ReadingChapterList
            :chapters="demoChapters"
            :current="demoChapterIndex"
            @select="(index) => (demoChapterIndex = index)"
          />
          <div class="rounded-lg bg-elevated/40 p-4">
            <ReadingTextBody :html="demoChapterHtml" title="Chapter Two" :prefs="readerPrefs" />
          </div>
        </div>
      </div>
    </section>

    <section class="space-y-2 rounded-xl border border-default p-5">
      <h2 class="text-lg font-medium text-highlighted">Правила, которые витрина закрепляет</h2>
      <ul class="list-inside list-disc space-y-1 text-sm text-muted">
        <li>Никаких hex-цветов и произвольных отступов в .vue — только токены и классы системы.</li>
        <li>Один экран = один главный акцент (primary). Остальное — neutral.</li>
        <li>Любое действие имеет 4 состояния: обычное, hover, фокус, недоступное.</li>
        <li>Для загрузки — скелетон; для пустоты — текст-приглашение с действием; для ошибки — UAlert.</li>
        <li>Кликабельная зона на телефоне — не меньше 36×36 px.</li>
      </ul>
    </section>
  </div>
</template>
