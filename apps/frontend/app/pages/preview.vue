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
 * Вид: минимализм, яркие акценты, полупрозрачные поверхности с размытием.
 * Переключатели в шапке (только на большом экране) меняют акцент, заливку
 * полей и её плотность, цвет фона и узор, шрифт — это примерка, а не функция
 * приложения. Заливка, фон и узор у светлой и тёмной темы свои.
 * Нейтральный тон не настраивается: нейтраль берётся из темы без тонирования.
 *
 * Отдельного варианта заливки «Стекло» нет: плотность — общий ползунок для
 * всех цветов (100% — чистый цвет, ниже — стекло).
 *
 * Правила — DESIGN.md: только компоненты Nuxt UI, токены и роли, без своих цветов.
 *
 * Стили примерки (`mock.css`) подключаются здесь, а не глобально: продуктовые
 * страницы этого файла не видят, и /preview остаётся независимым эталоном вида
 * (в `main.css` — свои токены и классы без префикса `mock-`, задача 02).
 */
import '~/assets/css/mock.css';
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

/* --- примерка вида: акцент, нейтральный тон, заливка, фон, узор, шрифт --- */
type Option = { id: string; label: string };

/* Акценты одинаковы в обеих темах по насыщенности: в светлой берутся яркие
   ступени (500), в тёмной — их же светлые варианты (400). Бирюзовый заменил
   пару «чёрный / белый»: это цвет в обеих темах, а не инверсия нейтрали. */
const accents: Option[] = [
  { id: 'indigo', label: 'Индиго' },
  { id: 'teal', label: 'Бирюзовый' },
  { id: 'green', label: 'Зелёный' },
  { id: 'brown', label: 'Коричневый' },
  { id: 'orange', label: 'Оранжевый' },
];

/* Заливка полей: у каждой темы свой набор — пастель для светлой, глубокие тона
   для тёмной. Отдельного «Стекло» нет: прозрачность задаёт общий ползунок
   плотности, поэтому стеклом можно сделать любой цвет. */
const fillsLight: Option[] = [
  { id: 'theme', label: 'Как в теме' },
  { id: 'mist', label: 'Дымка' },
  { id: 'sand', label: 'Песок' },
  { id: 'mint', label: 'Мята' },
  { id: 'lilac', label: 'Сирень' },
];

const fillsDark: Option[] = [
  { id: 'theme', label: 'Как в теме' },
  { id: 'graphite', label: 'Графит' },
  { id: 'night', label: 'Ночь' },
  { id: 'pine', label: 'Хвоя' },
  { id: 'plum', label: 'Слива' },
];

/* Цвет фона: пара «основной + второй». Пара красит базовый холст мягким
   градиентом. Пары подобраны по оттенку и насыщенности — пастель для светлой
   темы, глубокие тона для тёмной. */
const bgColorsLight: Option[] = [
  { id: 'plain', label: 'Белый' },
  { id: 'lavender', label: 'Лаванда' },
  { id: 'mint', label: 'Мята' },
  { id: 'sand', label: 'Песок' },
  { id: 'sky', label: 'Небо' },
  { id: 'graphite', label: 'Графит' },
];

const bgColorsDark: Option[] = [
  { id: 'plain', label: 'Чёрный' },
  { id: 'indigo', label: 'Индиго' },
  { id: 'pine', label: 'Хвоя' },
  { id: 'amber', label: 'Янтарь' },
  { id: 'berry', label: 'Ягода' },
  { id: 'graphite', label: 'Графит' },
];

/* Варианты цвета узора — тот же набор фона, но без «Белого/Чёрного»: узор цветом
   холста не виден ни в одной теме, поэтому в списке ему не место. */
const patternColorsList = (options: Option[]) => options.filter(option => option.id !== 'plain');

/* Режимы фона: узор (по умолчанию) или своё изображение. Разводов-пятен больше
   нет — базовый холст красится цветом фона. */
const bgModes: Option[] = [
  { id: 'pattern', label: 'Узор' },
  { id: 'image', label: 'Изображение' },
];

const patterns: Option[] = [
  { id: 'dots', label: 'Точки' },
  { id: 'grid', label: 'Сетка' },
  { id: 'diagonal', label: 'Диагональ' },
  { id: 'rings', label: 'Кольца' },
  { id: 'grain', label: 'Зерно' },
  { id: 'none', label: 'Нет' },
];

const fonts: Option[] = [
  { id: 'rubik', label: 'Rubik' },
  { id: 'nunito', label: 'Nunito' },
  { id: 'jakarta', label: 'Jakarta' },
  { id: 'manrope', label: 'Manrope' },
];

/**
 * Настройки вида сохраняются в cookie: при обновлении страницы выбор остаётся.
 * Это заготовка будущей фичи «кастомизация темы» — пока только на этой странице.
 *
 * Заливка, её плотность, цвет фона и цвет узора хранятся отдельно для светлой
 * и тёмной темы: на светлом фоне нужны пастельные тона, на тёмном — глубокие,
 * и сравнивать их удобнее по отдельности.
 */
interface Tune {
  accent: string;
  fill: { light: string; dark: string };
  /** Плотность заливки: 100% — чистый цвет, ниже — стекло. */
  fillDensity: { light: number; dark: number };
  bg: string;
  bgColor: { light: string; dark: string };
  /** Насыщенность фона: сколько цвета фона подмешивать в холст (0–100%). */
  bgSaturation: number;
  pattern: string;
  patternColor: { light: string; dark: string };
  patternAlpha: number;
  font: string;
}

/**
 * Чистые дефолты: две спокойные темы без перенасыщения — белый холст со светлыми
 * карточками в светлой теме и чёрный холст с графитовыми карточками в тёмной.
 * Поверхности непрозрачные (плотность 100%), узора нет, акцент — фирменный индиго.
 * Всё остальное (цвет фона, узоры, плотность, шрифт) — необязательная примерка:
 * к этим значениям возвращает кнопка «Вернуть чистые темы» в панели.
 */
const DEFAULT_TUNE: Tune = {
  accent: 'indigo',
  fill: { light: 'theme', dark: 'night' },
  fillDensity: { light: 100, dark: 100 },
  bg: 'pattern',
  bgColor: { light: 'plain', dark: 'plain' },
  bgSaturation: 0,
  pattern: 'none',
  patternColor: { light: 'lavender', dark: 'indigo' },
  patternAlpha: 25,
  font: 'rubik',
};

/** Вариант из списка или дефолт: неизвестный id из старого cookie не ломает вид. */
function pickId(value: unknown, options: Option[], fallback: string): string {
  return typeof value === 'string' && options.some(option => option.id === value) ? value : fallback;
}

/** Проценты приводятся к 0–100: ползунок и cookie не должны давать мусор. */
function pickPercent(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/* Первая итерация хранила отдельный пресет «Стекло» и режим «Разводы». Значения
   из старого cookie переводим в новую модель, иначе выбор молча сбросится. */
const LEGACY_FILLS: Record<string, string> = { glass: 'theme' };

/* Прежний акцент «чёрный / белый» стал бирюзовым. */
const LEGACY_ACCENTS: Record<string, string> = { black: 'teal' };

/** Режим фона: всё, что не «изображение» (включая старые «разводы»), — узор. */
function pickBgMode(value: unknown): string {
  return value === 'image' ? 'image' : 'pattern';
}

/**
 * Слияние cookie с дефолтами. `useCookie.default` не спасает от частично
 * заполненного cookie (старая версия настроек), поэтому нормализуем вручную:
 * отсутствующие и неизвестные поля заменяются дефолтными.
 */
function normalizeTune(raw: unknown): Tune {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const nested = (key: string): Record<string, unknown> => {
    const value = source[key];
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  };

  const fill = nested('fill');
  const fillDensity = nested('fillDensity');
  /* Старое имя плотности — glassAlpha: читаем как fallback, чтобы выбранная
     раньше прозрачность не потерялась. */
  const legacyAlpha = nested('glassAlpha');
  const densityLight = fillDensity.light === undefined ? legacyAlpha.light : fillDensity.light;
  const densityDark = fillDensity.dark === undefined ? legacyAlpha.dark : fillDensity.dark;
  const bgColor = nested('bgColor');
  const patternColor = nested('patternColor');

  const pickFill = (value: unknown, options: Option[], fallback: string) =>
    typeof value === 'string' && LEGACY_FILLS[value] ? LEGACY_FILLS[value] : pickId(value, options, fallback);

  const pickAccent = (value: unknown, fallback: string) => {
    if (typeof value === 'string' && LEGACY_ACCENTS[value]) return LEGACY_ACCENTS[value];
    return pickId(value, accents, fallback);
  };

  return {
    accent: pickAccent(source.accent, DEFAULT_TUNE.accent),
    fill: {
      light: pickFill(fill.light, fillsLight, DEFAULT_TUNE.fill.light),
      dark: pickFill(fill.dark, fillsDark, DEFAULT_TUNE.fill.dark),
    },
    fillDensity: {
      light: pickPercent(densityLight, DEFAULT_TUNE.fillDensity.light),
      dark: pickPercent(densityDark, DEFAULT_TUNE.fillDensity.dark),
    },
    bg: pickBgMode(source.bg),
    bgSaturation: pickPercent(source.bgSaturation, DEFAULT_TUNE.bgSaturation),
    bgColor: {
      light: pickId(bgColor.light, bgColorsLight, DEFAULT_TUNE.bgColor.light),
      dark: pickId(bgColor.dark, bgColorsDark, DEFAULT_TUNE.bgColor.dark),
    },
    pattern: pickId(source.pattern, patterns, DEFAULT_TUNE.pattern),
    patternColor: {
      light: pickId(patternColor.light, patternColorsList(bgColorsLight), DEFAULT_TUNE.patternColor.light),
      dark: pickId(patternColor.dark, patternColorsList(bgColorsDark), DEFAULT_TUNE.patternColor.dark),
    },
    patternAlpha: pickPercent(source.patternAlpha, DEFAULT_TUNE.patternAlpha),
    font: pickId(source.font, fonts, DEFAULT_TUNE.font),
  };
}

const tuneCookie = useCookie<Tune>('preview-tune', {
  sameSite: 'lax',
  path: '/',
  default: () => normalizeTune(null),
});

/* Рабочая копия: в cookie уходит только проверенное и полное состояние. */
const model = reactive<Tune>(normalizeTune(tuneCookie.value));

watch(model, () => {
  tuneCookie.value = {
    accent: model.accent,
    fill: { light: model.fill.light, dark: model.fill.dark },
    fillDensity: { light: model.fillDensity.light, dark: model.fillDensity.dark },
    bg: model.bg,
    bgColor: { light: model.bgColor.light, dark: model.bgColor.dark },
    bgSaturation: model.bgSaturation,
    pattern: model.pattern,
    patternColor: { light: model.patternColor.light, dark: model.patternColor.dark },
    patternAlpha: model.patternAlpha,
    font: model.font,
  };
}, { deep: true });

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
  model.bg = 'image';
  input.value = '';
}

/* Панель примерки показывает набор текущей темы и её выбор: светлая и тёмная
   темы хранят заливку, фон и цвет узора независимо друг от друга. */
const themeName = computed(() => (isDark.value ? 'тёмная' : 'светлая'));
const fills = computed(() => (isDark.value ? fillsDark : fillsLight));
const bgColors = computed(() => (isDark.value ? bgColorsDark : bgColorsLight));

const patternColors = computed(() => patternColorsList(bgColors.value));

const fillId = computed(() => (isDark.value ? model.fill.dark : model.fill.light));
const bgColorId = computed(() => (isDark.value ? model.bgColor.dark : model.bgColor.light));
const patternColorId = computed(() => (isDark.value ? model.patternColor.dark : model.patternColor.light));

/** Плотность заливки: своя для каждой темы, ползунок правит текущую. */
const fillDensity = computed<number>({
  get: () => (isDark.value ? model.fillDensity.dark : model.fillDensity.light),
  set: (value) => {
    if (isDark.value) model.fillDensity.dark = pickPercent(value, model.fillDensity.dark);
    else model.fillDensity.light = pickPercent(value, model.fillDensity.light);
  },
});

const bgSaturation = computed<number>({
  get: () => model.bgSaturation,
  set: (value) => {
    model.bgSaturation = pickPercent(value, model.bgSaturation);
  },
});

const patternAlpha = computed<number>({
  get: () => model.patternAlpha,
  set: (value) => {
    model.patternAlpha = pickPercent(value, model.patternAlpha);
  },
});

/** Вернуть чистые темы: сбрасывает примерку к дефолтам (см. DEFAULT_TUNE). */
function resetTune() {
  Object.assign(model, normalizeTune(DEFAULT_TUNE));
}

function selectFill(id: string) {
  if (isDark.value) model.fill.dark = id;
  else model.fill.light = id;
}

function selectBgColor(id: string) {
  if (isDark.value) model.bgColor.dark = id;
  else model.bgColor.light = id;
}

function selectPatternColor(id: string) {
  if (isDark.value) model.patternColor.dark = id;
  else model.patternColor.light = id;
}

const tuningClass = computed(() => [
  `accent-${model.accent}`,
  `fill-${fillId.value}`,
  `font-${model.font}`,
]);

/* Числа примерки уходят в CSS-переменные: цвета остаются в mock.css.
   Плотность заливки — одна на текущую тему и действует на любой цвет;
   строка внутри панели всегда легче панели (0.72 от плотности). */
const tuningStyle = computed(() => ({
  '--ui-radius': '0.5rem',
  '--mock-fill-alpha': `${fillDensity.value}%`,
  '--mock-row-alpha': `${Math.round(fillDensity.value * 0.72)}%`,
  '--mock-bg-tint-mix': `${model.bgSaturation}%`,
  '--mock-pattern-opacity': String(patternAlpha.value / 100),
}));

const patternClass = computed(() => `mock-pattern-${model.pattern}`);

/** Одинаковый вид «кнопки-переключателя» в панели примерки. */
const chipClass = (isActive: boolean) =>
  isActive
    ? 'accent-ink rounded-lg bg-primary/10 px-2 py-1 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40'
    : 'rounded-lg px-2 py-1 text-xs text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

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
    :style="tuningStyle"
  >
    <!-- Живой фон: без него полупрозрачные панели не читаются. Слоёв два:
         базовый холст красится «Цветом фона», поверх него ложится узор
         или фотография. -->
    <div aria-hidden="true" class="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <!-- Базовый холст: мягкий градиент из пары a/b, подмешанной в цвет холста
           темы. Виден всегда — и в режиме узора, и под фотографией, поэтому
           смена «Цвета фона» меняет вид страницы. -->
      <div class="mock-bg-tint absolute inset-0" :class="`wash-${bgColorId}`" />

      <template v-if="model.bg === 'image'">
        <div class="absolute inset-0 bg-cover bg-center" :style="{ backgroundImage: `url(${bgSrc})` }" />
        <!-- Затемнение поверх картинки: текст в шапке лежит прямо на фоне,
             без него он теряет читаемость на пёстром изображении. -->
        <div class="absolute inset-0 bg-default/35" />
      </template>

      <!-- Узор: свой цвет из набора фона текущей темы и своя прозрачность.
           Слой лежит поверх холста и под контентом. -->
      <div
        v-else-if="model.pattern !== 'none'"
        class="mock-pattern absolute inset-0"
        :class="[`wash-${patternColorId}`, patternClass]"
      />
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
                ? 'accent-ink bg-primary/10 font-medium'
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
            <!-- Панель примерки: акцент, серый тон, заливка, фон, узор, шрифт -->
            <UPopover :content="{ side: 'bottom', align: 'end' }">
              <UButton
                class="hidden lg:inline-flex"
                icon="i-lucide-sliders-horizontal"
                color="neutral"
                variant="ghost"
                aria-label="Настройки примера"
              />

              <template #content>
                <!-- Высокая панель прокручивается внутри, а не вылезает за экран.
                     Поповер живёт в портале на `<body>` и не наследует переменные
                     страницы — плотность передаём ему отдельно, иначе образцы
                     заливки показывали бы цвет непрозрачным. -->
                <div
                  class="max-h-[70vh] w-72 space-y-4 overflow-y-auto p-3.5"
                  :style="{
                    '--mock-fill-alpha': `${fillDensity}%`,
                    '--mock-row-alpha': `${Math.round(fillDensity * 0.72)}%`,
                  }"
                >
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
                          model.accent === a.id ? 'ring-2 ring-inverted/60' : 'ring-1 ring-black/10 dark:ring-white/20',
                        ]"
                        :style="{ backgroundColor: 'var(--ui-primary)' }"
                        :aria-label="a.label"
                        :aria-pressed="model.accent === a.id"
                        :title="a.label"
                        @click="model.accent = a.id"
                      />
                    </div>
                  </div>

                  <!-- Заливка полей: набор зависит от темы, выбор хранится отдельно.
                       Цвет без плотности — плотность ниже, общая для всех цветов. -->
                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">
                      Заливка полей · {{ themeName }} тема
                    </p>
                    <div class="mt-2 flex flex-wrap gap-1">
                      <button
                        v-for="f in fills"
                        :key="f.id"
                        type="button"
                        class="flex items-center gap-1.5"
                        :class="chipClass(fillId === f.id)"
                        :aria-label="f.label"
                        :aria-pressed="fillId === f.id"
                        :title="f.label"
                        @click="selectFill(f.id)"
                      >
                        <span
                          class="fill-swatch size-3 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/25"
                          :class="`fill-${f.id}`"
                        />
                        {{ f.label }}
                      </button>
                    </div>
                  </div>

                  <!-- Плотность заливки: 100% — чистый цвет, ниже — стекло.
                       Одна настройка на любой цвет, своя для каждой темы. -->
                  <div>
                    <div class="flex items-baseline justify-between gap-2">
                      <p class="text-xs font-medium uppercase tracking-wider text-muted">Плотность заливки</p>
                      <span class="text-xs tabular-nums text-muted">{{ fillDensity }}%</span>
                    </div>
                    <USlider
                      v-model="fillDensity"
                      :min="0"
                      :max="100"
                      :step="1"
                      class="mt-2"
                      aria-label="Плотность заливки"
                    />
                    <p class="mt-1 text-xs text-muted">100% — чистый цвет, ниже — стекло</p>
                  </div>

                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Фон</p>
                    <div class="mt-2 flex flex-wrap items-center gap-1">
                      <button
                        v-for="m in bgModes"
                        :key="m.id"
                        type="button"
                        :class="chipClass(model.bg === m.id)"
                        :aria-pressed="model.bg === m.id"
                        @click="model.bg = m.id"
                      >
                        {{ m.label }}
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

                  <!-- Цвет фона: пара цветов текущей темы, ею красится холст. -->
                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">
                      Цвет фона · {{ themeName }} тема
                    </p>
                    <div class="mt-2 flex items-center gap-1">
                      <button
                        v-for="c in bgColors"
                        :key="c.id"
                        type="button"
                        class="rounded-full p-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                        :class="[
                          `wash-${c.id}`,
                          bgColorId === c.id ? 'ring-2 ring-inverted/60' : 'ring-1 ring-black/10 dark:ring-white/20',
                        ]"
                        :aria-label="`Цвет фона: ${c.label}`"
                        :aria-pressed="bgColorId === c.id"
                        :title="c.label"
                        @click="selectBgColor(c.id)"
                      >
                        <span class="wash-swatch block size-4 rounded-full" />
                      </button>
                    </div>
                  </div>

                  <!-- Насыщенность фона: сколько цвета фона подмешивать в холст.
                       «Белый»/«Чёрный» игнорируют ползунок — они дают чистый холст. -->
                  <div>
                    <div class="flex items-baseline justify-between gap-2">
                      <p class="text-xs font-medium uppercase tracking-wider text-muted">Насыщенность фона</p>
                      <span class="text-xs tabular-nums text-muted">{{ bgSaturation }}%</span>
                    </div>
                    <USlider
                      v-model="bgSaturation"
                      :min="0"
                      :max="100"
                      :step="1"
                      class="mt-2"
                      aria-label="Насыщенность фона"
                    />
                    <p class="mt-1 text-xs text-muted">0% — чистый холст темы, 100% — плотный цвет фона</p>
                  </div>

                  <!-- Узор: тип выбирается в режиме «Узор», а цвет и прозрачность
                       показываются только когда узор реально выбран (не «Нет»):
                       иначе панель забита настройками, которые ни на что не влияют. -->
                  <div v-if="model.bg === 'pattern'" class="space-y-3 border-t border-default pt-3">
                    <div>
                      <p class="text-xs font-medium uppercase tracking-wider text-muted">Узор</p>
                      <div class="mt-2 flex flex-wrap gap-1">
                        <button
                          v-for="p in patterns"
                          :key="p.id"
                          type="button"
                          :class="chipClass(model.pattern === p.id)"
                          :aria-pressed="model.pattern === p.id"
                          @click="model.pattern = p.id"
                        >
                          {{ p.label }}
                        </button>
                      </div>
                    </div>

                    <div v-if="model.pattern !== 'none'">
                      <p class="text-xs font-medium uppercase tracking-wider text-muted">Цвет узора</p>
                      <div class="mt-2 flex items-center gap-1">
                        <button
                          v-for="c in patternColors"
                          :key="c.id"
                          type="button"
                          class="rounded-full p-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                          :class="[
                            `wash-${c.id}`,
                            patternColorId === c.id ? 'ring-2 ring-inverted/60' : 'ring-1 ring-black/10 dark:ring-white/20',
                          ]"
                          :aria-label="`Цвет узора: ${c.label}`"
                          :aria-pressed="patternColorId === c.id"
                          :title="c.label"
                          @click="selectPatternColor(c.id)"
                        >
                          <span class="pattern-swatch block size-4 rounded-full" />
                        </button>
                      </div>
                    </div>

                    <div v-if="model.pattern !== 'none'">
                      <div class="flex items-baseline justify-between gap-2">
                        <p class="text-xs font-medium uppercase tracking-wider text-muted">Прозрачность узора</p>
                        <span class="text-xs tabular-nums text-muted">{{ patternAlpha }}%</span>
                      </div>
                      <USlider
                        v-model="patternAlpha"
                        :min="0"
                        :max="100"
                        :step="1"
                        class="mt-2"
                        aria-label="Прозрачность узора"
                      />
                    </div>
                  </div>

                  <div>
                    <p class="text-xs font-medium uppercase tracking-wider text-muted">Шрифт</p>
                    <div class="mt-2 flex flex-wrap gap-1">
                      <button
                        v-for="f in fonts"
                        :key="f.id"
                        type="button"
                        :class="chipClass(model.font === f.id)"
                        :aria-pressed="model.font === f.id"
                        @click="model.font = f.id"
                      >
                        {{ f.label }}
                      </button>
                    </div>
                  </div>

                  <p class="border-t border-default pt-3 text-xs text-muted">
                    Это необязательная примерка: приложение работает на чистых темах по умолчанию.
                    Выбор сохраняется в браузере.
                  </p>

                  <button
                    type="button"
                    class="w-full rounded-lg border border-default px-2 py-1.5 text-xs text-muted transition-colors hover:bg-elevated/70 hover:text-highlighted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                    @click="resetTune()"
                  >
                    Вернуть чистые темы
                  </button>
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
          <section class="glass-panel shrink-0 px-4 py-3.5 sm:px-5 short:py-2.5">
            <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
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
                <UButton icon="i-lucide-play" class="accent-solid">Продолжить</UButton>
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

                    <UBadge
                      v-if="item.state === 'current'"
                      color="primary"
                      variant="subtle"
                      size="sm"
                      class="accent-ink bg-default/85"
                    >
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
