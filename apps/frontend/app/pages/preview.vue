<script setup lang="ts">
/**
 * /preview — макет оболочки приложения (картинка для согласования вида).
 *
 * Назначение: показать, как выглядит приложение целиком — меню, шапка, карточки,
 * состояния — до того, как появятся настоящие разделы. Данных не запрашивает,
 * ничего не сохраняет: все числа и тексты демонстрационные.
 *
 * Композиция: оболочка занимает ровно видимую высоту окна (в Safari — не вместе
 * с панелями браузера), прокручивается только содержимое. Блоков мало и они
 * крупные: шапка, приветствие, показатели, одна общая панель с разделами.
 *
 * Вид: минимализм, спокойные цвета, полупрозрачные поверхности с размытием.
 * Переключатели в шапке (только на большом экране) меняют акцент, нейтральный
 * тон, схему фоновых разводов и шрифт — это примерка, а не функция приложения.
 *
 * Правила — DESIGN.md: только компоненты Nuxt UI, токены и роли, без своих цветов.
 */
definePageMeta({ layout: false });

useHead({ title: 'Макет оболочки — English Coach' });

const { isDark, toggle } = useThemeMode();
const themeLabel = computed(() => (isDark.value ? 'Включить светлую тему' : 'Включить тёмную тему'));

const sections = [
  { label: 'Сегодня', icon: 'i-lucide-sparkles' },
  { label: 'Занятия', icon: 'i-lucide-message-circle' },
  { label: 'Карточки', icon: 'i-lucide-layers' },
  { label: 'Упражнения', icon: 'i-lucide-pen-line' },
  { label: 'Сочинения', icon: 'i-lucide-feather' },
  { label: 'План', icon: 'i-lucide-calendar-check' },
];

const activeSection = ref('Сегодня');
const menuOpen = ref(false);

/* --- примерка вида: акцент, нейтральный тон, схема разводов, шрифт --- */
/* Кружок показывает не «задуманный» цвет, а тот, который реально применится
   в текущей теме: у чёрного в тёмной теме это светлый — так и видно. */
const accents = [
  { id: 'indigo', label: 'Индиго' },
  { id: 'black', label: 'Чёрный / белый' },
  { id: 'green', label: 'Зелёный' },
  { id: 'brown', label: 'Коричневый' },
  { id: 'orange', label: 'Оранжевый' },
];

const neutrals = [
  { id: 'slate', label: 'Slate' },
  { id: 'zinc', label: 'Zinc' },
  { id: 'gray', label: 'Gray' },
  { id: 'stone', label: 'Stone' },
];

const washes = [
  { id: 'mono', label: 'Моно' },
  { id: 'contrast', label: 'Контраст' },
  { id: 'adjacent', label: 'Соседние' },
];

const fonts = [
  { id: 'rubik', label: 'Rubik' },
  { id: 'nunito', label: 'Nunito' },
  { id: 'jakarta', label: 'Jakarta' },
  { id: 'manrope', label: 'Manrope' },
];

/**
 * Настройки вида сохраняются в cookie: при обновлении страницы выбор остаётся.
 * Это заготовка будущей фичи «кастомизация темы» — пока только на этой странице.
 */
interface Tune { accent: string; neutral: string; wash: string; font: string; bg: string }

const tune = useCookie<Tune>('preview-tune', {
  sameSite: 'lax',
  path: '/',
  default: () => ({ accent: 'indigo', neutral: 'zinc', wash: 'contrast', font: 'rubik', bg: 'washes' }),
});

const accent = ref(tune.value.accent);
const neutral = ref(tune.value.neutral);
const wash = ref(tune.value.wash);
const font = ref(tune.value.font);
const bgMode = ref(tune.value.bg);

watch([accent, neutral, wash, font, bgMode], () => {
  tune.value = {
    accent: accent.value,
    neutral: neutral.value,
    wash: wash.value,
    font: font.value,
    bg: bgMode.value,
  };
});

/* Своё фоновое изображение (для примера — только в памяти этой вкладки). */
/** Демо-изображение (фото с Unsplash через picsum, свободная лицензия). */
const DEMO_BG = '/mock/bg-photo.jpg';

const uploadedBg = ref<string | null>(null);
const bgSrc = computed(() => uploadedBg.value || DEMO_BG);
const fileInput = ref<HTMLInputElement | null>(null);

/* Поле выбора файла живёт вне поповера: при открытии системного диалога
   поповер закрывается и уничтожает своё содержимое — вместе с полем. */
function pickBackground(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  uploadedBg.value = URL.createObjectURL(file);
  bgMode.value = 'image';
  input.value = '';
}

const tuningClass = computed(() => [
  `accent-${accent.value}`,
  `neutral-${neutral.value}`,
  `wash-${wash.value}`,
  `font-${font.value}`,
]);

/** Одинаковый вид «кнопки-переключателя» в панели примерки. */
const chipClass = (isActive: boolean) =>
  isActive
    ? 'rounded-lg bg-primary/10 px-2 py-1 text-xs font-medium text-primary'
    : 'rounded-lg px-2 py-1 text-xs text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted';

const stats = [
  { value: '12', label: 'дней подряд' },
  { value: '24', label: 'слова к повторению' },
  { value: '386', label: 'слов в словаре' },
  { value: '4', label: 'занятия за неделю' },
];

const plan = [
  { title: 'Повторение карточек', meta: '24 слова · около 7 минут', state: 'done' },
  { title: 'Занятие: small talk', meta: '20 минут · планы на выходные', state: 'current' },
  { title: 'Сочинение «Мой город»', meta: '120–150 слов · разбор ошибок', state: 'todo' },
];

const weakSpots = [
  { label: 'Артикли', value: 62 },
  { label: 'Present Perfect', value: 48 },
  { label: 'Предлоги времени', value: 71 },
];

const week = [
  { label: 'Пн', minutes: 46 },
  { label: 'Вт', minutes: 0 },
  { label: 'Ср', minutes: 72 },
  { label: 'Чт', minutes: 35 },
  { label: 'Пт', minutes: 58 },
  { label: 'Сб', minutes: 20 },
  { label: 'Вс', minutes: 0 },
];

const sessions = [
  { title: 'Small talk: планы на выходные', meta: 'Вчера · 22 минуты · 6 новых выражений', icon: 'i-lucide-message-circle' },
  { title: 'Разбор сочинения «Мой город»', meta: '3 дня назад · 14 минут · 8 ошибок', icon: 'i-lucide-feather' },
  { title: 'Карточки: еда и покупки', meta: '4 дня назад · 9 минут · 12 повторов', icon: 'i-lucide-layers' },
  { title: 'Упражнение: артикли', meta: '5 дней назад · 11 минут · 80% верно', icon: 'i-lucide-pen-line' },
  { title: 'Small talk: работа и планы', meta: 'неделю назад · 25 минут · 4 выражения', icon: 'i-lucide-message-circle' },
];
</script>

<template>
  <div
    class="relative isolate h-[100svh] overflow-hidden bg-[var(--mock-page-bg)] font-sans transition-colors"
    :class="tuningClass"
    :style="{ '--ui-radius': '0.5rem' }"
  >
    <!-- Живой фон: без него «стекло» не читается. Цвета разводов задаёт схема:
         моно — цвет акцента, контраст — комплементарный, соседние — ближний оттенок. -->
    <div aria-hidden="true" class="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <template v-if="bgMode === 'image'">
        <div class="absolute inset-0 bg-cover bg-center" :style="{ backgroundImage: `url(${bgSrc})` }" />
        <!-- Затемнение поверх картинки: текст в шапке лежит прямо на фоне,
             без него он теряет читаемость на пёстром изображении. -->
        <div class="absolute inset-0 bg-default/35" />
      </template>

      <template v-else>
        <div
          class="absolute -top-60 left-1/2 size-[40rem] -translate-x-1/2 rounded-full opacity-25 blur-3xl transition-colors sm:opacity-30 lg:opacity-40 dark:opacity-20 dark:lg:opacity-25"
          :style="{ backgroundColor: 'var(--wash-a)' }"
        />
        <div
          class="absolute right-0 top-1/2 hidden size-[34rem] translate-x-1/3 rounded-full opacity-15 blur-3xl transition-colors sm:block lg:opacity-25 dark:opacity-10 dark:lg:opacity-15"
          :style="{ backgroundColor: 'var(--wash-b)' }"
        />
      </template>
    </div>

    <!-- Поле загрузки своего фона: спрятано, открывается кнопкой в панели примерки -->
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      class="sr-only"
      aria-label="Загрузить своё фоновое изображение"
      @change="pickBackground"
    />

    <div class="mx-auto flex h-full w-full max-w-[104rem] gap-3 p-3.5 sm:p-4 lg:gap-4 lg:p-5">
      <!-- Затемнение под мобильным меню -->
      <div
        v-if="menuOpen"
        class="fixed inset-0 z-40 bg-black/20 backdrop-blur-sm lg:hidden"
        @click="menuOpen = false"
      />

      <!-- Меню: на телефоне — выезжает, на большом экране — колонка на всю высоту -->
      <aside
        class="glass-panel fixed inset-y-3.5 left-3.5 z-50 flex w-60 shrink-0 flex-col p-2.5 transition-transform duration-200 lg:static lg:inset-auto lg:z-auto lg:h-full lg:translate-x-0"
        :class="menuOpen ? 'translate-x-0' : '-translate-x-[110%]'"
      >
        <div class="flex items-center gap-2.5 px-2 py-1.5 short:py-1">
          <span class="flex size-8 items-center justify-center rounded-lg bg-primary text-inverted">
            <UIcon name="i-lucide-notebook-pen" class="size-4" />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-sm font-semibold text-highlighted">English Coach</span>
            <span class="block truncate text-xs text-muted">Личный репетитор</span>
          </span>
        </div>

        <p class="mt-4 px-2.5 text-xs font-medium uppercase tracking-wider text-muted short:mt-3">Разделы</p>
        <nav class="mt-1 space-y-0.5" aria-label="Разделы приложения">
          <button
            v-for="section in sections"
            :key="section.label"
            type="button"
            class="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 short:py-1.5"
            :aria-current="section.label === activeSection ? 'page' : undefined"
            :class="
              section.label === activeSection
                ? 'bg-primary/10 font-medium text-primary'
                : 'text-muted hover:bg-elevated/60 hover:text-highlighted dark:hover:bg-white/5'
            "
            @click="activeSection = section.label; menuOpen = false"
          >
            <UIcon :name="section.icon" class="size-4 shrink-0" />
            <span class="truncate">{{ section.label }}</span>
          </button>
        </nav>

        <div class="mt-auto space-y-1 pt-3">
          <div class="h-px bg-default" />

          <div class="flex items-center gap-2.5 px-2 py-1.5">
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
            >
              АК
            </span>
            <span class="min-w-0">
              <span class="block truncate text-sm text-highlighted">Алексей</span>
              <span class="block truncate text-xs text-muted">B1 · Intermediate</span>
            </span>
          </div>
        </div>
      </aside>

      <div class="flex h-full min-w-0 flex-1 flex-col gap-3 lg:gap-4">
        <!-- Шапка — строка, а не карточка -->
        <header class="flex shrink-0 items-center gap-2">
          <UButton
            class="lg:hidden"
            icon="i-lucide-menu"
            color="neutral"
            variant="ghost"
            aria-label="Открыть меню"
            @click="menuOpen = true"
          />

          <div class="min-w-0">
            <p class="truncate text-sm font-medium text-highlighted">Обзор</p>
            <p class="hidden truncate text-xs text-muted sm:block">Среда, 3 декабря</p>
          </div>

          <div class="ml-auto flex items-center gap-2">
            <!-- Панель примерки: акцент, серый тон, разводы, шрифт -->
            <UPopover :content="{ side: 'bottom', align: 'end' }">
              <UButton
                class="hidden lg:inline-flex"
                icon="i-lucide-sliders-horizontal"
                color="neutral"
                variant="ghost"
                aria-label="Настройки примера"
              />

              <template #content>
                <div class="w-72 space-y-4 p-3.5">
                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Основной цвет</p>
                    <div class="mt-2 flex items-center gap-2">
                      <button
                        v-for="a in accents"
                        :key="a.id"
                        type="button"
                        class="size-5 rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        :class="[
                          `accent-${a.id}`,
                          accent === a.id ? 'ring-2 ring-inverted/60' : 'ring-1 ring-black/10 dark:ring-white/20',
                        ]"
                        :style="{ backgroundColor: 'var(--ui-primary)' }"
                        :aria-label="a.label"
                        :aria-pressed="accent === a.id"
                        :title="a.label"
                        @click="accent = a.id"
                      />
                    </div>
                  </div>

                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Серый тон</p>
                    <div class="mt-2 flex flex-wrap gap-1">
                      <button
                        v-for="n in neutrals"
                        :key="n.id"
                        type="button"
                        :class="chipClass(neutral === n.id)"
                        :aria-pressed="neutral === n.id"
                        @click="neutral = n.id"
                      >
                        {{ n.label }}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Фоновые разводы</p>
                    <div class="mt-2 flex flex-wrap gap-1">
                      <button
                        v-for="w in washes"
                        :key="w.id"
                        type="button"
                        :class="chipClass(wash === w.id)"
                        :aria-pressed="wash === w.id"
                        @click="wash = w.id"
                      >
                        {{ w.label }}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Фон</p>
                    <div class="mt-2 flex flex-wrap items-center gap-1">
                      <button type="button" :class="chipClass(bgMode === 'washes')" :aria-pressed="bgMode === 'washes'" @click="bgMode = 'washes'">
                        Разводы
                      </button>
                      <button type="button" :class="chipClass(bgMode === 'image')" :aria-pressed="bgMode === 'image'" @click="bgMode = 'image'">
                        Изображение
                      </button>

                      <button
                        type="button"
                        class="ml-1 rounded-lg px-2 py-1 text-xs text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        @click="fileInput?.click()"
                      >
                        Загрузить
                      </button>
                    </div>
                  </div>

                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Шрифт</p>
                    <div class="mt-2 flex flex-wrap gap-1">
                      <button
                        v-for="f in fonts"
                        :key="f.id"
                        type="button"
                        :class="chipClass(font === f.id)"
                        :aria-pressed="font === f.id"
                        @click="font = f.id"
                      >
                        {{ f.label }}
                      </button>
                    </div>
                  </div>

                  <p class="border-t border-default pt-3 text-xs text-muted">
                    Настройки сохраняются в браузере — это заготовка кастомизации темы.
                  </p>
                </div>
              </template>
            </UPopover>

            <button
              type="button"
              class="glass-row hidden w-52 items-center gap-2 px-2.5 py-1.5 text-sm text-muted transition-colors hover:text-highlighted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 md:flex"
            >
              <UIcon name="i-lucide-search" class="size-4" />
              <span>Найти</span>
              <UKbd class="ml-auto" size="sm">⌘K</UKbd>
            </button>

            <UBadge class="hidden sm:inline-flex" color="neutral" variant="subtle" size="sm">
              макет
            </UBadge>

            <!-- Два статичных значка: имя иконки, подставленное «на лету», может
                 не попасть в сборку значков и тогда кнопка останется пустой. -->
            <UButton
              color="neutral"
              variant="ghost"
              :aria-label="themeLabel"
              :title="themeLabel"
              @click="toggle"
            >
              <UIcon v-if="isDark" name="i-lucide-sun" class="size-5" />
              <UIcon v-else name="i-lucide-moon" class="size-5" />
            </UButton>

            <span
              class="flex size-8 items-center justify-center rounded-full bg-elevated text-xs font-medium text-highlighted"
            >
              АК
            </span>
          </div>
        </header>

        <!-- Прокручивается только содержимое, шапка и меню остаются на месте -->
        <main class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto lg:gap-4 short:gap-2">
          <!-- Приветствие: одна строка с действиями, без пустого места -->
          <section class="glass-panel relative shrink-0 overflow-hidden px-4 py-3.5 sm:px-5 short:py-2.5">
            <div
              aria-hidden="true"
              class="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-primary/15 blur-2xl"
            />
            <div class="relative flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <div class="min-w-0">
                <p class="text-xs uppercase tracking-wider text-muted">Сегодня</p>
                <h1 class="mt-0.5 text-xl font-semibold tracking-tight text-highlighted short:text-lg">
                  Доброе утро, Алексей
                </h1>
                <p class="mt-1 text-sm text-muted short:hidden">
                  24 слова к повторению, в плане — разговорная практика на 20 минут.
                </p>
              </div>

              <div class="flex items-center gap-2">
                <UButton icon="i-lucide-play">Продолжить</UButton>
                <UButton icon="i-lucide-layers" color="neutral" variant="outline" class="max-sm:hidden">
                  Карточки
                </UButton>
              </div>
            </div>
          </section>

          <!-- Показатели: одна полоса с разделителями, всё по центру -->
          <section class="glass-panel grid shrink-0 grid-cols-2 sm:grid-cols-4 sm:divide-x sm:divide-default">
            <div
              v-for="stat in stats"
              :key="stat.label"
              class="flex flex-col items-center justify-center gap-0.5 px-3 py-3 text-center short:py-2"
            >
              <span class="text-xl font-semibold tabular-nums text-highlighted">{{ stat.value }}</span>
              <span class="text-xs text-muted">{{ stat.label }}</span>
            </div>
          </section>

          <!-- Одна панель с разделами: слева занятия, справа слово дня и слабые места -->
          <section class="glass-panel grid lg:min-h-0 lg:flex-1 lg:grid-cols-3">
            <div class="flex flex-col lg:col-span-2 lg:min-h-0">
              <div class="border-b border-default px-4 py-3 sm:px-5 short:py-2">
                <div class="flex items-center justify-between gap-3">
                  <h2 class="text-sm font-medium text-highlighted">План на сегодня</h2>
                  <UButton color="neutral" variant="ghost" size="xs" trailing-icon="i-lucide-arrow-right">
                    Весь план
                  </UButton>
                </div>

                <ul class="mt-2">
                  <li
                    v-for="item in plan"
                    :key="item.title"
                    class="flex items-center gap-3 rounded-lg px-2 py-2"
                    :class="item.state === 'current' ? 'bg-primary/10' : ''"
                  >
                    <span
                      class="flex size-6 shrink-0 items-center justify-center rounded-full border"
                      :class="
                        item.state === 'done'
                          ? 'border-transparent bg-success/15 text-success'
                          : item.state === 'current'
                            ? 'border-primary/30 text-primary'
                            : 'border-default text-muted'
                      "
                    >
                      <UIcon
                        :name="
                          item.state === 'done'
                            ? 'i-lucide-check'
                            : item.state === 'current'
                              ? 'i-lucide-play'
                              : 'i-lucide-circle'
                        "
                        class="size-3"
                      />
                    </span>

                    <span class="min-w-0 flex-1">
                      <span
                        class="block truncate text-sm"
                        :class="item.state === 'done' ? 'text-muted line-through' : 'text-highlighted'"
                      >
                        {{ item.title }}
                      </span>
                      <span class="block truncate text-xs text-muted">{{ item.meta }}</span>
                    </span>

                    <UBadge v-if="item.state === 'current'" color="primary" variant="subtle" size="sm">
                      сейчас
                    </UBadge>
                  </li>
                </ul>
              </div>

              <div class="flex flex-1 flex-col px-4 py-3 sm:px-5 short:py-2">
                <h2 class="text-sm font-medium text-highlighted">Последние занятия</h2>

                <ul class="mt-2">
                  <li
                    v-for="(session, index) in sessions"
                    :key="session.title"
                    class="flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-elevated/60 dark:hover:bg-white/5"
                    :class="index > 1 ? 'short:hidden' : ''"
                  >
                    <span class="flex size-7 shrink-0 items-center justify-center rounded-lg bg-elevated text-muted">
                      <UIcon :name="session.icon" class="size-3.5" />
                    </span>

                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm text-highlighted">{{ session.title }}</span>
                      <span class="block truncate text-xs text-muted">{{ session.meta }}</span>
                    </span>

                    <UButton
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      icon="i-lucide-chevron-right"
                      aria-label="Открыть занятие"
                    />
                  </li>
                </ul>

                <UButton
                  class="mt-1 self-start"
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  trailing-icon="i-lucide-arrow-right"
                >
                  Все занятия
                </UButton>
              </div>
            </div>

            <div class="flex flex-col divide-y divide-default border-t border-default lg:min-h-0 lg:border-t-0 lg:border-l">
              <div class="px-4 py-3 sm:px-5 short:py-2">
                <h2 class="text-sm font-medium text-highlighted">Слово дня</h2>
                <p class="mt-1.5 text-base font-medium text-highlighted">to wind down</p>
                <p class="text-xs text-muted">расслабиться, снять напряжение</p>

                <p class="glass-row mt-2 px-2.5 py-2 text-sm text-muted">
                  I like to <span class="text-highlighted">wind down</span> with a book after work.
                </p>

                <div class="mt-2 flex items-center justify-between">
                  <UBadge color="neutral" variant="subtle" size="sm">фразовый глагол</UBadge>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-volume-2"
                    aria-label="Произнести слово"
                  />
                </div>
              </div>

              <div class="px-4 py-3 sm:px-5 short:py-2">
                <h2 class="text-sm font-medium text-highlighted">Что подтянуть</h2>

                <div class="mt-2.5 space-y-2.5">
                  <div v-for="spot in weakSpots" :key="spot.label">
                    <div class="flex items-baseline justify-between gap-2">
                      <span class="truncate text-xs text-highlighted">{{ spot.label }}</span>
                      <span class="text-xs text-muted">{{ spot.value }}%</span>
                    </div>
                    <div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-elevated">
                      <div class="h-full rounded-full bg-primary/50" :style="{ width: `${spot.value}%` }" />
                    </div>
                  </div>
                </div>

                <p class="mt-2.5 text-xs text-muted">Считается по ошибкам в занятиях и сочинениях.</p>
              </div>

              <div class="mt-auto flex min-h-0 flex-1 flex-col px-4 py-3 sm:px-5 short:py-2">
                <div class="flex items-baseline justify-between gap-2">
                  <h2 class="text-sm font-medium text-highlighted">Активность за неделю</h2>
                  <span class="text-xs text-muted">95 минут</span>
                </div>

                <!-- Высота столбиков подстраивается под свободное место в карточке. -->
                <div class="mt-3 flex min-h-0 flex-1 items-end gap-2 short:mt-2">
                  <div v-for="day in week" :key="day.label" class="flex h-full min-h-10 flex-1 flex-col items-center gap-1.5">
                    <div class="flex w-full flex-1 items-end">
                      <div
                        class="mx-auto w-4 rounded-xs bg-primary/40"
                        :style="{ height: `${Math.max(day.minutes, 4)}%` }"
                      />
                    </div>
                    <span class="text-xs text-muted">{{ day.label }}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  </div>
</template>
