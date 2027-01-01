<script setup lang="ts">
import {
  ACCENT_LABELS,
  FONTS,
  FONT_LABELS,
  GLASS_ALPHA_DEFAULT,
  GLASS_LABELS,
  GLASS_TRANSPARENCY_MAX,
  GLASS_TRANSPARENCY_MIN,
  PALETTES,
  PALETTE_DEFS,
  PALETTE_LABELS,
  PATTERNS,
  PATTERN_LABELS,
  PROFILE_NAME_MAX,
  paletteAccents,
  type ThemeTune,
} from '~/utils/theme-tune';

/**
 * ThemePanel — панель настроек вида и профилей (кнопка в шапке оболочки).
 *
 * Почему `UPopover`, а не страница: вид правят «по ходу», не уходя с экрана, и
 * человеку нужен живой результат — правки применяются к `<html>` сразу
 * (`useThemeProfile.effectiveTune`), поэтому панель работает как витрина самой
 * себя.
 *
 * Модель сжата до курируемых палитр и безопасных правок: набор задаёт заливку,
 * тонировку холста и допустимые акценты для обеих тем, акцент выбирается только
 * из списка набора, узор — цвета набора и фиксированной прозрачности, «стекло» —
 * плотность 55–95% (ползунок «Прозрачность стекла» 5–45%, дефолт 72% / 28%),
 * шрифт — 4 варианта. Свободных ползунков насыщенности/цвета и загрузки фото
 * больше нет: «собрать вырвиглаз» нечем.
 *
 * Модель сохранения — **явное «Сохранить»**, а не автосейв: правки идут в
 * черновик (cookie `theme_draft`), применяются сразу, но на сервер уезжают
 * кнопкой. Черновик не теряется ни при закрытии панели, ни при перезагрузке.
 *
 * Доступность: `aria-pressed` у плиток, кружков и чипов, подписи групп связаны
 * через `aria-labelledby`, зоны клика ≥ 36×36 (`size="lg"` у кнопок,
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
  updateTune,
  refresh,
} = theme;

/**
 * Открытость панели — в `useState`, а не в локальном `ref`.
 *
 * Причина: панель одну на всё приложение, и открыть её должно быть можно не
 * только кнопкой в шапке: в разделе «Настройки» (`/settings`) блок «Внешний вид»
 * показывает ту же панель, а не копию контролов. Ключ общий — `theme:panel-open`,
 * оболочка его сбрасывает при смене маршрута.
 */
const open = useState<boolean>('theme:panel-open', () => false);
/** Что происходит в блоке профилей: обычное состояние, создание, переименование, удаление. */
const mode = ref<'idle' | 'create' | 'rename' | 'delete'>('idle');
const nameInput = ref('');
const localError = ref<string | null>(null);

const errorText = computed(() => localError.value ?? apiError.value);
const atLimit = computed(() => (profiles.value?.length ?? 0) >= limit.value);
const profileCount = computed(() => profiles.value?.length ?? 0);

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

/** Плитки наборов: образец палитры для текущей темы (заливка + холст + акцент). */
const paletteOptions = computed(() => {
  const side = isDark.value ? 'dark' : 'light';
  return PALETTES.map((id) => {
    const def = PALETTE_DEFS[id];
    const fill = def.fill[side];
    const wash = def.wash[side];
    const accent = def.accents[0] ?? 'indigo';
    return {
      id,
      label: PALETTE_LABELS[id] ?? def.label,
      fillClass: fill && fill !== 'theme' ? `fill-${fill}` : '',
      washClass: wash ? `wash-${wash}` : '',
      accentClass: `accent-${accent}`,
    };
  });
});

const patternOptions = PATTERNS.map((id) => ({ id, label: PATTERN_LABELS[id] ?? id }));
const fontOptions = FONTS.map((id) => ({ id, label: FONT_LABELS[id] ?? id }));

function setPalette(id: string): void {
  updateTune({ palette: id });
}

function setAccent(id: string): void {
  updateTune({ accent: id });
}

function setGlass(glass: boolean): void {
  updateTune({ glass });
}

/** Прозрачность стекла — обратная сторона плотности: 28% = `--surface-fill-alpha: 72%`. */
const glassTransparency = computed({
  get: () => 100 - (tune.value.glassAlpha ?? GLASS_ALPHA_DEFAULT),
  set: (value: number) => {
    updateTune({ glassAlpha: 100 - value });
  },
});

/** Одинаковый вид чипа-переключателя и его зона клика (≥ 36px по высоте). */
const chipBase =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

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

// Акценты только из списка текущего набора (подписи — из theme-tune).
const currentAccents = computed(() =>
  [...paletteAccents(tune.value.palette)].map((id) => ({
    id,
    label: ACCENT_LABELS[id] ?? id,
  })),
);
</script>

<template>
  <div>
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
        <!-- Высокая панель прокручивается внутри, а не вылезает за экран. Панель —
             flex-колонка: прокручивается только тело настроек, а подвал с «Сохранить»
             стоит вне скролла и не перекрывает контролы. -->
        <div class="flex max-h-[70vh] w-72 flex-col">
          <!-- `surface-scroll` — тонкая видимая полоса прокрутки: в браузерах с
               overlay-полосами без неё не видно, что панель листается, и панель
               выглядит обрезанной посреди секции. -->
          <div class="surface-scroll min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5">
            <!-- ═══ Профили вида ═══ -->
            <section class="space-y-2" aria-labelledby="theme-profiles-label">
              <div class="flex items-baseline justify-between gap-2">
                <p id="theme-profiles-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                  Профили вида
                </p>
                <span class="text-sm tabular-nums text-muted">{{ profileCount }} из {{ limit }}</span>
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
              <p v-else class="text-sm text-muted">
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
                <label for="theme-profile-name" class="block text-sm text-muted">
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
                <p v-if="mode === 'create'" class="text-sm text-muted">
                  {{ createBaseHint }}
                </p>
              </form>

              <!-- Удаление: подтверждение в самой панели -->
              <div v-else class="space-y-1.5">
                <p class="text-sm text-muted">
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

              <p v-if="atLimit" class="text-sm text-muted">
                Достигнут лимит {{ limit }} профиля — удалите один, чтобы создать новый.
              </p>
            </section>

            <!-- ═══ Набор ═══ -->
            <section
              role="group"
              aria-labelledby="theme-palette-label"
              class="space-y-2 border-t border-default pt-3"
            >
              <p id="theme-palette-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                Набор
              </p>
              <div class="grid grid-cols-2 gap-1.5">
                <button
                  v-for="option in paletteOptions"
                  :key="option.id"
                  type="button"
                  class="flex flex-col overflow-hidden rounded-lg border text-left transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                  :class="tune.palette === option.id
                    ? 'accent-on-soft border-primary bg-primary-soft'
                    : 'border-default hover:bg-elevated'"
                  :aria-label="`Набор: ${option.label}`"
                  :aria-pressed="tune.palette === option.id"
                  @click="setPalette(option.id)"
                >
                  <!-- Образец палитры: холст с тонировкой (если есть) и поверхность
                       с заливкой набора; классы локальны для плитки, глобально
                       ничего не включается. -->
                  <span
                    class="flex h-12 items-center p-1.5"
                    :class="[option.washClass, option.washClass ? 'page-bg-tint' : '', option.accentClass]"
                    :style="option.washClass ? { '--page-bg-tint-mix': '16%' } : undefined"
                  >
                    <span
                      class="surface-panel flex h-7 w-full items-center gap-1.5 rounded-lg px-2"
                      :class="option.fillClass"
                    >
                      <span
                        class="size-2.5 shrink-0 rounded-full"
                        :style="{ backgroundColor: 'var(--ui-primary)' }"
                      />
                      <span class="h-1 w-8 rounded-full bg-inverted/20" />
                    </span>
                  </span>
                  <span
                    class="truncate px-2 py-1 text-sm"
                    :class="tune.palette === option.id ? 'font-medium text-highlighted' : 'text-muted'"
                  >
                    {{ option.label }}
                  </span>
                </button>
              </div>
            </section>

            <!-- ═══ Акцент ═══ -->
            <section
              role="group"
              aria-labelledby="theme-accent-label"
              class="space-y-2 border-t border-default pt-3"
            >
              <p id="theme-accent-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                Основной цвет
              </p>
              <div class="flex flex-wrap items-center gap-1">
                <button
                  v-for="accent in currentAccents"
                  :key="accent.id"
                  type="button"
                  class="flex size-9 items-center justify-center rounded-full transition focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none"
                  :aria-label="`Основной цвет: ${accent.label}`"
                  :aria-pressed="tune.accent === accent.id"
                  :title="accent.label"
                  @click="setAccent(accent.id)"
                >
                  <span
                    class="size-5 rounded-full"
                    :class="[`accent-${accent.id}`, swatchRing(tune.accent === accent.id)]"
                    :style="{ backgroundColor: 'var(--ui-primary)' }"
                  />
                </button>
              </div>
            </section>

            <!-- ═══ Узор ═══ -->
            <section
              role="group"
              aria-labelledby="theme-pattern-label"
              class="space-y-2 border-t border-default pt-3"
            >
              <p id="theme-pattern-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                Узор
              </p>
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
            </section>

            <!-- ═══ Панели: сплошные или стекло (плотность 55–95%) ═══ -->
            <section
              role="group"
              aria-labelledby="theme-glass-label"
              class="space-y-2 border-t border-default pt-3"
            >
              <p id="theme-glass-label" class="text-xs font-medium uppercase tracking-wider text-muted">
                Панели
              </p>
              <div class="flex flex-wrap gap-1">
                <button
                  type="button"
                  :class="chipClass(!tune.glass)"
                  :aria-pressed="!tune.glass"
                  @click="setGlass(false)"
                >
                  {{ GLASS_LABELS.solid }}
                </button>
                <button
                  type="button"
                  :class="chipClass(tune.glass)"
                  :aria-pressed="tune.glass"
                  @click="setGlass(true)"
                >
                  {{ GLASS_LABELS.glass }}
                </button>
              </div>

              <!-- Прозрачность стекла: ползунок 5–45% (плотность 55–95%,
                   прозрачность = 100 − плотность). Виден только при стекле. -->
              <div v-if="tune.glass" class="space-y-1 pt-1">
                <div class="flex items-baseline justify-between gap-2">
                  <p class="text-sm text-muted">Прозрачность стекла</p>
                  <span class="text-sm tabular-nums text-muted">{{ glassTransparency }}%</span>
                </div>
                <USlider
                  v-model="glassTransparency"
                  :min="GLASS_TRANSPARENCY_MIN"
                  :max="GLASS_TRANSPARENCY_MAX"
                  :step="1"
                  aria-label="Прозрачность стекла"
                />
                <p class="text-sm text-muted">
                  28% — как сейчас; выше 45% панели теряют читаемость
                </p>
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
            <p v-if="errorText" role="alert" class="text-sm text-error">{{ errorText }}</p>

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
            <p v-if="dirty" class="text-sm text-muted">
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
            <p v-if="isClean" class="text-sm text-muted">Сейчас — чистые темы продукта.</p>
          </div>
        </div>
      </template>
    </UPopover>
  </div>
</template>
