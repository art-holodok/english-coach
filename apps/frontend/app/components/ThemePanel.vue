<script setup lang="ts">
import {
  ACCENTS,
  ACCENT_LABELS,
  BG_COLORS_DARK,
  BG_COLORS_LIGHT,
  BG_MODES,
  BG_MODE_LABELS,
  FILLS_DARK,
  FILLS_LIGHT,
  FILL_LABELS,
  FONTS,
  FONT_LABELS,
  PATTERNS,
  PATTERN_COLORS_DARK,
  PATTERN_COLORS_LIGHT,
  PATTERN_LABELS,
  PHOTO_ACCEPT,
  PROFILE_NAME_MAX,
  bgColorLabel,
  patternVisible,
  type ThemeTune,
} from '~/utils/theme-tune';

/**
 * ThemePanel — панель настроек вида и профилей (кнопка в шапке оболочки).
 *
 * Почему `UPopover`, а не страница: вид правят «по ходу», не уходя с экрана, и
 * человеку нужен живой результат — правки применяются к `<html>` сразу
 * (`useThemeProfile.effectiveTune`), поэтому панель работает как витрина самой
 * себя: пока крутишь ползунок, страница меняется.
 *
 * Композиция перенесена из макета `/preview` (эталон поведения), но
 * `preview.vue` этот компонент **не импортирует** и наоборот: `/preview` остаётся
 * независимым эталоном со своим cookie. Значения наборов живут в
 * `utils/theme-tune.ts` (зеркало серверного белого списка).
 *
 * Модель сохранения — **явное «Сохранить»**, а не автосейв: правки идут в
 * черновик (cookie `theme_draft`), применяются сразу, но на сервер уезжают
 * кнопкой. Черновик не теряется ни при закрытии панели, ни при перезагрузке —
 * это и есть ответ на «правки не должны пропадать», но без «сохранено» на
 * каждый пиксель движения ползунка.
 *
 * Доступность (критерий задачи): `aria-pressed` у кружков и чипов, подписи групп
 * связаны через `aria-labelledby`, зоны клика ≥ 36×36 (`size="lg"` у кнопок,
 * `min-h-9` у чипов), `Escape` закрывает поповер (штатное поведение Nuxt UI).
 */
const theme = useThemeProfile();
const { isDark } = useThemeMode();

const {
  profiles,
  limit,
  activeId,
  activeProfile,
  effectiveTune: tune,
  dirty,
  isClean,
  loading,
  error: apiError,
  selectProfile,
  clearProfile,
  clearDraft,
  saveDraft,
  createProfile,
  renameProfile,
  removeProfile,
  uploadPhoto,
  updateTune,
  refresh,
} = theme;

/**
 * Открытость панели — в `useState`, а не в локальном `ref`.
 *
 * Причина: панель одну на всё приложение, и открыть её должно быть можно не
 * только кнопкой в шапке: в разделе «Настройки» (`/settings`) блок «Внешний вид»
 * показывает ту же панель, а не копию контролов (задача `settings_page_llm_model`).
 * Ключ общий — `theme:panel-open`, оболочка его сбрасывает при смене маршрута.
 */
const open = useState<boolean>('theme:panel-open', () => false);
/** Что происходит в блоке профилей: обычное состояние, создание, переименование, удаление. */
const mode = ref<'idle' | 'create' | 'rename' | 'delete'>('idle');
const nameInput = ref('');
const localError = ref<string | null>(null);
/** Скрытое поле выбора файла: живёт вне поповера (системный диалог его не убивает). */
const photoInput = useTemplateRef<HTMLInputElement>('photo-input');

const errorText = computed(() => localError.value ?? apiError.value);
const atLimit = computed(() => (profiles.value?.length ?? 0) >= limit.value);
const profileCount = computed(() => profiles.value?.length ?? 0);
const themeName = computed(() => (isDark.value ? 'тёмная' : 'светлая'));

/**
 * С какой базы начинается новый профиль — и почему именно так.
 *
 * Пока профиль не выбран, «Создать профиль» сохраняет текущий вид (черновик).
 * Если профиль уже активен — новый начинается с чистых тем: иначе правки прежнего
 * профиля молча уезжали бы в новый («настройки одного профиля переехали в другой»).
 */
const createBaseHint = computed(() => {
  if (activeId.value) {
    return 'Новый профиль начинается с чистых тем — настройки и правки текущего профиля в него не переносятся.';
  }
  return dirty.value
    ? 'В новый профиль попадут текущие настройки вида.'
    : 'Новый профиль начнётся с чистых тем.';
});

/** Набор текущей темы: значения светлой и тёмной хранятся раздельно. */
const fills = computed(() => (isDark.value ? FILLS_DARK : FILLS_LIGHT));
const bgColors = computed(() => (isDark.value ? BG_COLORS_DARK : BG_COLORS_LIGHT));
const patternColors = computed(() => (isDark.value ? PATTERN_COLORS_DARK : PATTERN_COLORS_LIGHT));

const accents = ACCENTS.map((id) => ({ id, label: ACCENT_LABELS[id] ?? id }));
const fillOptions = computed(() => fills.value.map((id) => ({ id, label: FILL_LABELS[id] ?? id })));
const bgColorOptions = computed(() => bgColors.value.map((id) => ({ id, label: bgColorLabel(id, isDark.value) })));
/**
 * Режимы фона в панели — **три**: «Цвет», «Узор», «Фото».
 *
 * Legacy-значение `theme` («холст темы») из списка убрано: при `bgColor: plain`
 * (белый/чёрный) и насыщенности 0% оно рисует то же, что `color`, поэтому
 * выглядело кнопкой-дублем. Само значение остаётся в `BG_MODES`, `normalizeTune`,
 * `DEFAULT_TUNE` («чистые темы») и в серверном зеркале: старые профили читаются и
 * сохраняются без поломки, панель показывает их как «Цвет».
 */
const bgModeOptions = BG_MODES
  .filter((id) => id !== 'theme')
  .map((id) => ({ id, label: BG_MODE_LABELS[id] ?? id }));

/** Чип режима активен: legacy-`theme` подсвечивает «Цвет» — единственный нейтральный режим. */
function bgModeActive(id: string): boolean {
  return tune.value.bg === id || (id === 'color' && tune.value.bg === 'theme');
}

/**
 * Цвет и насыщенность холста видны везде, где холст красится, — включая legacy
 * `theme`: иначе у чистого профиля эти контролы были бы спрятаны, а после клика
 * по «Цвету» появлялись бы скачком.
 */
const bgColorVisible = computed(() => ['theme', 'color', 'pattern'].includes(tune.value.bg));

/**
 * Правка цвета/насыщенности включает тонирование, если холст ещё legacy-`theme`.
 *
 * Иначе контролы были бы видны, но «мёртвыми»: `tuneToBackdrop` для `theme` слоёв
 * не рисует. Переключение незаметно (при `plain` и 0% картинка та же) и сразу
 * показывает результат выбора; на сервер по «Сохранить» уходит уже `bg: 'color'`.
 */
const tintOnEdit = computed<Partial<ThemeTune>>(
  () => (tune.value.bg === 'theme' ? { bg: 'color' } : {}),
);
const patternOptions = PATTERNS.map((id) => ({ id, label: PATTERN_LABELS[id] ?? id }));
const patternColorOptions = computed(() => patternColors.value.map((id) => ({ id, label: bgColorLabel(id, isDark.value) })));
const fontOptions = FONTS.map((id) => ({ id, label: FONT_LABELS[id] ?? id }));

const fillId = computed(() => (isDark.value ? tune.value.fill.dark : tune.value.fill.light));
const bgColorId = computed(() => (isDark.value ? tune.value.bgColor.dark : tune.value.bgColor.light));
const patternColorId = computed(
  () => (isDark.value ? tune.value.patternColor.dark : tune.value.patternColor.light),
);

/**
 * Пара «светлая/тёмная» с заменой текущей половины: одна настройка — одно
 * значение на тему, поэтому правка всегда адресована именно текущей половине.
 */
function withThemeSide<T>(pair: { light: T; dark: T }, value: T): { light: T; dark: T } {
  return isDark.value ? { ...pair, dark: value } : { ...pair, light: value };
}

const fillDensity = computed<number>({
  get: () => (isDark.value ? tune.value.fillDensity.dark : tune.value.fillDensity.light),
  set: (value) => updateTune({ fillDensity: withThemeSide(tune.value.fillDensity, value) }),
});

const bgSaturation = computed<number>({
  get: () => tune.value.bgSaturation,
  set: (value) => updateTune({ bgSaturation: value, ...tintOnEdit.value }),
});

const patternAlpha = computed<number>({
  get: () => tune.value.patternAlpha,
  set: (value) => updateTune({ patternAlpha: value }),
});

function setAccent(id: string): void {
  updateTune({ accent: id });
}

function setFill(id: string): void {
  updateTune({ fill: withThemeSide(tune.value.fill, id) });
}

function setBgColor(id: string): void {
  updateTune({ bgColor: withThemeSide(tune.value.bgColor, id), ...tintOnEdit.value });
}

function setPatternColor(id: string): void {
  updateTune({ patternColor: withThemeSide(tune.value.patternColor, id) });
}

/** Одинаковый вид чипа-переключателя и его зона клика (≥ 36px по высоте). */
const chipBase =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

function chipClass(active: boolean): string {
  return active
    ? `${chipBase} accent-on-soft bg-primary-soft font-medium`
    : `${chipBase} text-muted hover:bg-elevated hover:text-highlighted`;
}

/** Обводка выбранного образца — роль `primary`, без собственных цветов. */
function swatchRing(active: boolean): string {
  return active
    ? 'outline outline-2 outline-offset-2 outline-primary'
    : 'ring-1 ring-black/10 dark:ring-white/25';
}

/** Открытие панели: список профилей мог измениться на другом устройстве. */
watch(open, async (isOpen) => {
  if (!isOpen) return;
  mode.value = 'idle';
  nameInput.value = '';
  localError.value = null;
  await refresh();
});

function startCreate(): void {
  localError.value = null;
  nameInput.value = '';
  mode.value = 'create';
  focusName();
}

/** Выбор профиля закрывает открытые формы: действие относится к прежнему профилю. */
function chooseProfile(id: number): void {
  mode.value = 'idle';
  selectProfile(id);
}

function startRename(): void {
  if (!activeProfile.value) return;
  localError.value = null;
  nameInput.value = activeProfile.value.name;
  mode.value = 'rename';
  focusName();
}

function startDelete(): void {
  if (!activeProfile.value) return;
  localError.value = null;
  mode.value = 'delete';
}

function cancelForm(): void {
  mode.value = 'idle';
  nameInput.value = '';
  localError.value = null;
}

/** Фокус в поле имени: в панели ввод — единственный шаг, не оставляем его «где-то». */
function focusName(): void {
  nextTick(() => {
    if (typeof document === 'undefined') return;
    document.getElementById('theme-profile-name')?.focus();
  });
}

async function submitCreate(): Promise<void> {
  const created = await createProfile(nameInput.value);
  if (created) cancelForm();
}

async function submitRename(): Promise<void> {
  const id = activeId.value;
  if (!id) return;
  const saved = await renameProfile(id, nameInput.value);
  if (saved) cancelForm();
}

async function submitDelete(): Promise<void> {
  const id = activeId.value;
  if (!id) return;
  const removed = await removeProfile(id);
  if (removed) cancelForm();
}

async function save(): Promise<void> {
  localError.value = null;
  await saveDraft();
}

/** «Вернуть чистые темы»: профили остаются, снимается только выбор на устройстве. */
function resetToClean(): void {
  localError.value = null;
  mode.value = 'idle';
  clearProfile();
}

function discardDraft(): void {
  localError.value = null;
  clearDraft();
}

function pickPhoto(): void {
  localError.value = null;
  photoInput.value?.click();
}

async function onPhotoPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;

  const photo = await uploadPhoto(file);
  if (!photo) {
    open.value = true; // системный диалог мог закрыть поповер — возвращаем панель с ошибкой
    return;
  }
  updateTune({ photo, bg: 'image' });
  open.value = true;
}

function removePhoto(): void {
  // Только ссылка: файл на сервере остаётся (на него может ссылаться другой
  // профиль). Режим `image` без фото рисует холст темы — это штатное состояние,
  // поэтому режим фона не переключаем за человека.
  updateTune({ photo: null });
}
</script>

<template>
  <div>
    <!-- Поле выбора фото — вне поповера: системный диалог выбора файла закрывает
         поповер и уничтожил бы содержимое вместе с полем (та же грабля, что в
         `/preview`). Видимое действие — кнопка «Загрузить» внутри панели, поэтому
         само поле скрыто от взгляда и от скринридера (`hidden`, не `sr-only`). -->
    <input
      ref="photo-input"
      type="file"
      :accept="PHOTO_ACCEPT"
      class="hidden"
      @change="onPhotoPicked"
    >

    <UPopover v-model:open="open" :content="{ side: 'bottom', align: 'end' }">
      <UButton
        icon="i-lucide-sliders-horizontal"
        color="neutral"
        variant="ghost"
        size="lg"
        aria-label="Настройки вида"
        title="Настройки вида"
      />

      <template #content>
        <!-- Высокая панель прокручивается внутри, а не вылезает за экран (макет /preview).
             Панель — flex-колонка: прокручивается только тело настроек, а подвал
             с «Сохранить» стоит вне скролла и не перекрывает контролы (раньше был
             `sticky bottom-0` с отрицательными отступами и висел поверх настроек). -->
        <div class="flex max-h-[70vh] w-72 flex-col">
          <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
            <!-- ═══ Профили вида ═══ -->
            <section class="space-y-2" aria-labelledby="theme-profiles-label">
              <div class="flex items-baseline justify-between gap-2">
                <p id="theme-profiles-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                  Профили вида
                </p>
                <span class="text-xs tabular-nums text-muted">{{ profileCount }} из {{ limit }}</span>
              </div>

              <div v-if="profileCount" class="space-y-0.5">
                <button
                  v-for="profile in profiles"
                  :key="profile.id"
                  type="button"
                  class="flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                  :class="activeId === profile.id
                    ? 'accent-on-soft bg-primary-soft font-medium'
                    : 'surface-hover text-muted hover:text-highlighted'"
                  :aria-pressed="activeId === profile.id"
                  @click="chooseProfile(profile.id)"
                >
                  <UIcon
                    :name="activeId === profile.id ? 'i-lucide-check' : 'i-lucide-palette'"
                    class="size-4 shrink-0"
                    aria-hidden="true"
                  />
                  <span class="truncate">{{ profile.name }}</span>
                </button>
              </div>
              <p v-else class="text-xs text-muted">
                Профилей пока нет. Настройте вид ниже и сохраните его как профиль — тогда он
                переедет на другие устройства.
              </p>

              <!-- Обычное состояние: создать / переименовать / удалить -->
              <div v-if="mode === 'idle'" class="flex flex-wrap items-center gap-1">
                <UButton
                  size="lg"
                  color="primary"
                  variant="soft"
                  icon="i-lucide-plus"
                  :disabled="atLimit || loading"
                  @click="startCreate"
                >
                  Создать профиль
                </UButton>
                <UButton
                  v-if="activeId"
                  size="lg"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-pencil"
                  aria-label="Переименовать профиль"
                  title="Переименовать профиль"
                  :disabled="loading"
                  @click="startRename"
                />
                <UButton
                  v-if="activeId"
                  size="lg"
                  color="neutral"
                  variant="ghost"
                  icon="i-lucide-trash-2"
                  aria-label="Удалить профиль"
                  title="Удалить профиль"
                  :disabled="loading"
                  @click="startDelete"
                />
              </div>

              <!-- Создание / переименование: имя прямо в панели, без вложенных окон -->
              <form
                v-else-if="mode === 'create' || mode === 'rename'"
                class="space-y-1.5"
                @submit.prevent="mode === 'create' ? submitCreate() : submitRename()"
              >
                <label for="theme-profile-name" class="block text-xs text-muted">
                  {{ mode === 'create' ? 'Название нового профиля' : 'Новое название' }}
                </label>
                <UInput
                  id="theme-profile-name"
                  v-model="nameInput"
                  size="lg"
                  :maxlength="PROFILE_NAME_MAX"
                  placeholder="Например, «Моя тема»"
                  autocomplete="off"
                  class="w-full"
                />
                <div class="flex items-center gap-1">
                  <UButton type="submit" size="lg" color="primary" :loading="loading">
                    {{ mode === 'create' ? 'Создать' : 'Сохранить' }}
                  </UButton>
                  <UButton size="lg" color="neutral" variant="ghost" @click="cancelForm">
                    Отмена
                  </UButton>
                </div>
                <!-- Основа нового профиля — до нажатия, не после: человек должен
                     знать, что правки текущего профиля с собой не забираются. -->
                <p v-if="mode === 'create'" class="text-xs text-muted">
                  {{ createBaseHint }}
                </p>
              </form>

              <!-- Удаление: подтверждение в самой панели -->
              <div v-else class="space-y-1.5">
                <p class="text-xs text-muted">
                  Удалить профиль «{{ activeProfile?.name }}»? Вид вернётся к чистым темам,
                  остальные профили останутся.
                </p>
                <div class="flex items-center gap-1">
                  <UButton size="lg" color="error" :loading="loading" @click="submitDelete">
                    Удалить
                  </UButton>
                  <UButton size="lg" color="neutral" variant="ghost" @click="cancelForm">
                    Отмена
                  </UButton>
                </div>
              </div>

              <p v-if="atLimit" class="text-xs text-muted">
                Достигнут лимит {{ limit }} профиля — удалите один, чтобы создать новый.
              </p>
            </section>

            <!-- ═══ Основной цвет ═══ -->
            <section
              role="group"
              aria-labelledby="theme-accent-label"
              class="space-y-2 border-t border-default pt-3"
            >
              <p id="theme-accent-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                Основной цвет
              </p>
              <div class="flex items-center gap-1">
                <button
                  v-for="accent in accents"
                  :key="accent.id"
                  type="button"
                  class="flex size-9 items-center justify-center rounded-full transition focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                  :aria-label="`Основной цвет: ${accent.label}`"
                  :aria-pressed="tune.accent === accent.id"
                  :title="accent.label"
                  @click="setAccent(accent.id)"
                >
                  <!-- `indigo` — бренд по умолчанию, поэтому кружок берёт текущий
                       `--ui-primary` без класса (как и сам вид, см. theme-tune.ts). -->
                  <span
                    class="size-5 rounded-full"
                    :class="[accent.id === 'indigo' ? '' : `accent-${accent.id}`, swatchRing(tune.accent === accent.id)]"
                    :style="{ backgroundColor: 'var(--ui-primary)' }"
                  />
                </button>
              </div>
            </section>

            <!-- ═══ Заливка полей + плотность ═══ -->
            <section class="space-y-3 border-t border-default pt-3">
              <div
                role="group"
                aria-labelledby="theme-fill-label"
                class="space-y-2"
              >
                <p id="theme-fill-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                  Заливка полей · {{ themeName }} тема
                </p>
                <div class="flex flex-wrap gap-1">
                  <button
                    v-for="fill in fillOptions"
                    :key="fill.id"
                    type="button"
                    :class="chipClass(fillId === fill.id)"
                    :aria-label="`Заливка полей: ${fill.label}`"
                    :aria-pressed="fillId === fill.id"
                    :title="fill.label"
                    @click="setFill(fill.id)"
                  >
                    <span
                      class="size-3 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/25"
                      :class="`fill-${fill.id}`"
                      :style="{ backgroundColor: 'var(--surface-fill)' }"
                    />
                    {{ fill.label }}
                  </button>
                </div>
              </div>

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
                <p class="mt-1 text-xs text-muted">100% — сплошная поверхность, ниже — стекло</p>
              </div>
            </section>

            <!-- ═══ Фон ═══ -->
            <section class="space-y-3 border-t border-default pt-3">
              <div role="group" aria-labelledby="theme-bg-label" class="space-y-2">
                <p id="theme-bg-label" class="text-xs font-medium uppercase tracking-wider text-muted">Фон</p>
                <div class="flex flex-wrap items-center gap-1">
                  <button
                    v-for="bgMode in bgModeOptions"
                    :key="bgMode.id"
                    type="button"
                    :class="chipClass(bgModeActive(bgMode.id))"
                    :aria-pressed="bgModeActive(bgMode.id)"
                    @click="updateTune({ bg: bgMode.id })"
                  >
                    {{ bgMode.label }}
                  </button>
                  <UButton
                    size="lg"
                    color="neutral"
                    variant="ghost"
                    icon="i-lucide-upload"
                    :disabled="loading"
                    @click="pickPhoto"
                  >
                    Загрузить
                  </UButton>
                  <UButton
                    v-if="tune.photo"
                    size="lg"
                    color="neutral"
                    variant="ghost"
                    icon="i-lucide-x"
                    aria-label="Убрать фото фона"
                    title="Убрать фото фона"
                    @click="removePhoto"
                  />
                </div>
              </div>

              <div v-if="tune.photo" class="flex items-center gap-2">
                <img
                  :src="tune.photo.url"
                  alt="Фото фона профиля"
                  class="size-12 shrink-0 rounded-lg object-cover ring-1 ring-black/10 dark:ring-white/20"
                >
                <p class="text-xs text-muted">Своё фото · до 2 МБ</p>
              </div>
              <p v-else-if="tune.bg === 'image'" class="text-xs text-muted">
                Фото нет — показан холст темы. Подойдёт PNG, JPEG или WebP до 2 МБ.
              </p>

              <!-- Цвет холста: только там, где он что-то красит (цвет, узор и legacy
                   `theme` — у него контролы видны, но правка сразу включает «Цвет»). -->
              <div
                v-if="bgColorVisible"
                role="group"
                aria-labelledby="theme-bg-color-label"
                class="space-y-2"
              >
                <p id="theme-bg-color-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                  Цвет фона · {{ themeName }} тема
                </p>
                <div class="flex flex-wrap items-center gap-1">
                  <button
                    v-for="option in bgColorOptions"
                    :key="option.id"
                    type="button"
                    class="flex size-9 items-center justify-center rounded-full transition focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                    :aria-label="`Цвет фона: ${option.label}`"
                    :aria-pressed="bgColorId === option.id"
                    :title="option.label"
                    @click="setBgColor(option.id)"
                  >
                    <span
                      class="block size-5 rounded-full"
                      :class="[`wash-${option.id}`, swatchRing(bgColorId === option.id)]"
                      :style="{ backgroundImage: 'linear-gradient(135deg, var(--wash-a), var(--wash-b))' }"
                    />
                  </button>
                </div>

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
              </div>

              <!-- Узор: цвет и прозрачность показываем только когда узор выбран —
                   иначе панель забита настройками, которые ни на что не влияют. -->
              <div
                v-if="tune.bg === 'pattern'"
                role="group"
                aria-labelledby="theme-pattern-label"
                class="space-y-2"
              >
                <p id="theme-pattern-label" class="text-xs font-medium uppercase tracking-wider text-muted">Узор</p>
                <div class="flex flex-wrap gap-1">
                  <button
                    v-for="option in patternOptions"
                    :key="option.id"
                    type="button"
                    :class="chipClass(tune.pattern === option.id)"
                    :aria-pressed="tune.pattern === option.id"
                    @click="updateTune({ pattern: option.id })"
                  >
                    {{ option.label }}
                  </button>
                </div>
              </div>

              <div
                v-if="tune.bg === 'pattern' && patternVisible(tune)"
                role="group"
                aria-labelledby="theme-pattern-color-label"
                class="space-y-2"
              >
                <p id="theme-pattern-color-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                  Цвет узора · {{ themeName }} тема
                </p>
                <div class="flex flex-wrap items-center gap-1">
                  <button
                    v-for="option in patternColorOptions"
                    :key="option.id"
                    type="button"
                    class="flex size-9 items-center justify-center rounded-full transition focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                    :aria-label="`Цвет узора: ${option.label}`"
                    :aria-pressed="patternColorId === option.id"
                    :title="option.label"
                    @click="setPatternColor(option.id)"
                  >
                    <span
                      class="block size-5 rounded-full"
                      :class="[`wash-${option.id}`, swatchRing(patternColorId === option.id)]"
                      :style="{ backgroundImage: 'linear-gradient(135deg, var(--wash-a), var(--wash-b))' }"
                    />
                  </button>
                </div>

                <div>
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
            </section>

            <!-- ═══ Шрифт ═══ -->
            <section role="group" aria-labelledby="theme-font-label" class="space-y-2 border-t border-default pt-3">
              <p id="theme-font-label" class="text-xs font-medium uppercase tracking-wider text-muted">Шрифт</p>
              <div class="flex flex-wrap gap-1">
                <button
                  v-for="font in fontOptions"
                  :key="font.id"
                  type="button"
                  :class="chipClass(tune.font === font.id)"
                  :aria-pressed="tune.font === font.id"
                  @click="updateTune({ font: font.id })"
                >
                  {{ font.label }}
                </button>
              </div>
            </section>
          </div>

          <!-- ═══ Сохранение ═══ -->
          <div class="shrink-0 space-y-1.5 border-t border-default bg-default px-3.5 py-3">
            <p v-if="errorText" role="alert" class="text-xs text-error">{{ errorText }}</p>

            <UButton
              block
              size="lg"
              color="primary"
              :loading="loading"
              :disabled="!dirty || !activeId"
              @click="save"
            >
              Сохранить
            </UButton>
            <p v-if="dirty" class="text-xs text-muted">
              {{ activeId
                ? 'Есть несохранённые правки — применяются сразу, на сервер уйдут по «Сохранить».'
                : 'Правки применяются сразу. Создайте профиль, чтобы сохранить их на сервере.' }}
            </p>
            <div v-if="dirty" class="flex items-center gap-1">
              <UButton size="lg" color="neutral" variant="ghost" @click="discardDraft">
                Отменить правки
              </UButton>
            </div>

            <UButton
              block
              size="lg"
              color="neutral"
              variant="ghost"
              icon="i-lucide-sparkles"
              :disabled="isClean"
              @click="resetToClean"
            >
              Вернуть чистые темы
            </UButton>
            <p v-if="isClean" class="text-xs text-muted">Сейчас — чистые темы продукта.</p>
          </div>
        </div>
      </template>
    </UPopover>
  </div>
</template>
