/**
 * theme-tune.ts — настройки вида профиля: курируемые палитры и перевод в классы.
 *
 * **Зеркало сервера.** Источник правды — `apps/backend/src/theme-profiles/theme-tune.ts`.
 * Списки палитр, их акценты, узоры, шрифты и значения по умолчанию обязаны
 * совпадать один в один: панель не должна показывать выбор, который сервер молча
 * заменит дефолтом, и наоборот. Дублирование значений здесь осознанное — фронтенд
 * не может импортировать код NestJS-модуля (и не должен); при правке контракта
 * правится **оба** файла.
 *
 * **Не путать с `/preview`.** `pages/preview.vue` держит свою модель и cookie
 * `preview-tune` — он остаётся независимым эталоном макета и этот модуль не
 * импортирует (и наоборот).
 *
 * Зачем белый список: значения уезжают прямо в CSS-классы на `<html>`
 * (`accent-teal`, `fill-mist`, `font-rubik`) и в проценты
 * (`--surface-fill-alpha: 72%`). Неизвестный id — это класс, которого нет
 * (пустой вид), `NaN` — сломанный CSS. Поэтому `normalizeTune` **всегда** отдаёт
 * полный корректный объект: неизвестное/отсутствующее/битое значение заменяется
 * базой (дефолт или текущие настройки профиля).
 *
 * Модель сжата до палитры и трёх безопасных правок:
 *   - `palette` — набор, который сам задаёт заливку поверхностей (`fill-*`),
 *     тонировку холста (`wash-*`) и допустимые акценты для светлой и тёмной темы;
 *   - `accent` — только из списка акцентов выбранной палитры;
 *   - `pattern` — узор (`pattern-*`), цвет берётся из палитры (у `clean` — из
 *     акцента), прозрачность фиксированная (0.20);
 *   - `glass` — панели полупрозрачные («стекло»), `glassAlpha` — плотность
 *     заливки стекла в процентах (55–95, дефолт 72; прозрачность = 100 − плотность);
 *   - `font` — шрифт (`--font-sans`), 4 варианта уже раздаются `@nuxt/fonts`.
 *
 * `normalizeTune` принимает и **старую форму** JSON (без миграции БД): палитра
 * выводится из `fill`/`bgColor`, `glass` — из старой плотности < 100 хотя бы в
 * одной теме, `pattern`/`font` переносятся как были, а фото/`bg`/`bgColor`/
 * `patternColor`/`bgSaturation`/`patternAlpha`/`fillDensity` отбрасываются.
 */

/** Все акценты продукта (классы `accent-*` в `main.css`). */
export const ACCENTS = ['indigo', 'teal', 'green', 'brown', 'orange'] as const;

/** Курируемые палитры (первая — «Чистые темы»). */
export const PALETTES = ['clean', 'mist', 'garden', 'sand', 'lilac', 'graphite'] as const;

export type PaletteId = (typeof PALETTES)[number];

/** Узоры (классы `pattern-*`); `none` — узор выключен. */
export const PATTERNS = ['none', 'dots', 'grid', 'diagonal', 'rings', 'grain'] as const;

/** Шрифты интерфейса (классы `font-*`, семейства раздаёт `@nuxt/fonts`). */
export const FONTS = ['rubik', 'nunito', 'jakarta', 'manrope'] as const;

/** Доля тонирования холста палитрой (`--page-bg-tint-mix`). */
export const TINT_MIX = 16;

/** Прозрачность слоя узора (`--pattern-opacity`). */
export const PATTERN_OPACITY = 0.2;

/** Плотность «стекла» (`--surface-fill-alpha: 72%`) — проверена тестами токенов. */
export const GLASS_ALPHA = 72;

/** Диапазон плотности стекла (55–95%) и дефолт. */
export const GLASS_ALPHA_MIN = 55;
export const GLASS_ALPHA_MAX = 95;
export const GLASS_ALPHA_DEFAULT = 72;

/** Диапазон ползунка «Прозрачность стекла» (5–45%): прозрачность = 100 − плотность. */
export const GLASS_TRANSPARENCY_MIN = 5;
export const GLASS_TRANSPARENCY_MAX = 45;

/** Длина названия профиля (символов) — как колонка `name varchar(40)` на сервере. */
export const PROFILE_NAME_MAX = 40;

/**
 * Сколько профилей может быть у пользователя. Дефолт на случай, если сервер ещё
 * не ответил: настоящий лимит приходит в `GET /api/theme-profiles` полем `limit`
 * и проверяется сервером (`409 PROFILE_LIMIT`), интерфейс только показывает его.
 */
export const PROFILE_LIMIT = 3;

/** Курируемая палитра: заливка, тонировка и акценты для светлой и тёмной темы. */
export interface PaletteDef {
  id: PaletteId;
  label: string;
  /** `fill-*` текущей темы; `null` — без класса, `theme` — тоже без класса. */
  fill: { light: string | null; dark: string | null };
  /** `wash-*` текущей темы; `null` — слоя тонирования нет вовсе (`clean`). */
  wash: { light: string | null; dark: string | null };
  /** Допустимые акценты; первый — дефолт палитры. */
  accents: readonly string[];
}

/**
 * Палитры: связывают уже существующие цвета `main.css` в пары. Новых цветов не
 * выдумываем — только `fill-*`, `wash-*` и `accent-*`.
 */
export const PALETTE_DEFS: Record<PaletteId, PaletteDef> = {
  clean: {
    id: 'clean',
    label: 'Чистые темы',
    fill: { light: null, dark: null },
    wash: { light: null, dark: null },
    accents: ['indigo', 'teal', 'green', 'brown', 'orange'],
  },
  mist: {
    id: 'mist',
    label: 'Дымка',
    fill: { light: 'mist', dark: 'night' },
    wash: { light: 'sky', dark: 'indigo' },
    accents: ['indigo', 'teal', 'brown'],
  },
  garden: {
    id: 'garden',
    label: 'Сад',
    fill: { light: 'mint', dark: 'pine' },
    wash: { light: 'mint', dark: 'pine' },
    accents: ['green', 'teal', 'indigo'],
  },
  sand: {
    id: 'sand',
    label: 'Песок',
    fill: { light: 'sand', dark: 'graphite' },
    wash: { light: 'sand', dark: 'amber' },
    accents: ['brown', 'orange', 'indigo'],
  },
  lilac: {
    id: 'lilac',
    label: 'Сирень',
    fill: { light: 'lilac', dark: 'plum' },
    wash: { light: 'lavender', dark: 'berry' },
    accents: ['indigo', 'orange', 'brown'],
  },
  graphite: {
    id: 'graphite',
    label: 'Графит',
    fill: { light: 'theme', dark: 'graphite' },
    wash: { light: 'graphite', dark: 'graphite' },
    accents: ['indigo', 'teal', 'orange', 'brown'],
  },
};

/** Настройки вида профиля (полный нормализованный объект). */
export interface ThemeTune {
  palette: string;
  accent: string;
  pattern: string;
  glass: boolean;
  font: string;
  /** Плотность заливки стекла, % (55–95, дефолт 72). */
  glassAlpha: number;
}

/**
 * «Чистые темы» — дефолт и точка возврата. В этом состоянии на `<html>` не
 * попадает **ни одного** класса набора и ни одной переменной вида (см.
 * `tuneToHtmlClasses`, `tuneToInlineStyle`, `tuneToBackdrop`): вид задают
 * дефолтные токены `main.css`.
 */
export const DEFAULT_TUNE: ThemeTune = {
  palette: 'clean',
  accent: 'indigo',
  pattern: 'none',
  glass: false,
  font: 'rubik',
  glassAlpha: GLASS_ALPHA_DEFAULT,
};

/** Подписи палитр (панель, сводка и витрина не хранят своих копий). */
export const PALETTE_LABELS: Record<string, string> = Object.fromEntries(
  PALETTES.map((id) => [id, PALETTE_DEFS[id].label]),
);

export const ACCENT_LABELS: Record<string, string> = {
  indigo: 'Индиго',
  teal: 'Бирюзовый',
  green: 'Зелёный',
  brown: 'Коричневый',
  orange: 'Оранжевый',
};

export const PATTERN_LABELS: Record<string, string> = {
  none: 'Нет',
  dots: 'Точки',
  grid: 'Сетка',
  diagonal: 'Диагональ',
  rings: 'Кольца',
  grain: 'Зерно',
};

export const FONT_LABELS: Record<string, string> = {
  rubik: 'Rubik',
  nunito: 'Nunito',
  jakarta: 'Jakarta',
  manrope: 'Manrope',
};

/** Подписи сегмента «Панели» (сплошные / стекло). */
export const GLASS_LABELS: Record<'solid' | 'glass', string> = {
  solid: 'Сплошные',
  glass: 'Стекло',
};

/** Допустимые акценты палитры (неизвестная палитра — список `clean`). */
export function paletteAccents(palette: string): readonly string[] {
  return (PALETTE_DEFS[palette as PaletteId] ?? PALETTE_DEFS.clean).accents;
}

/** Значение из списка или подстановка: неизвестный id не ломает вид. */
function pickId(value: unknown, options: readonly string[], fallback: string): string {
  return typeof value === 'string' && options.includes(value) ? value : fallback;
}

/** Объект из JSON: только «словарь», не массив и не null. */
function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Старые заливки, однозначно говорящие о палитре. */
const LEGACY_FILL_PALETTE: Record<string, PaletteId> = {
  mist: 'mist',
  mint: 'garden',
  sand: 'sand',
  lilac: 'lilac',
};

/** Старые цвета холста, однозначно говорящие о палитре. */
const LEGACY_BG_PALETTE: Record<string, PaletteId> = {
  lavender: 'lilac',
  sky: 'mist',
  graphite: 'graphite',
  plain: 'clean',
};

/**
 * Палитра из старой формы JSON: сначала по `fill`, иначе по `bgColor`.
 *
 * Старые поля хранили выбор отдельно для светлой и тёмной темы, поэтому
 * проверяем обе половины (светлая — первой). Ничего не нашли — `null`
 * (тогда остаётся база: дефолт или текущая палитра профиля при `PATCH`).
 */
function legacyPalette(source: Record<string, unknown>): PaletteId | null {
  const fill = asRecord(source.fill);
  for (const side of ['light', 'dark'] as const) {
    const value = fill[side];
    if (typeof value === 'string' && value in LEGACY_FILL_PALETTE) {
      return LEGACY_FILL_PALETTE[value]!;
    }
  }

  const bgColor = asRecord(source.bgColor);
  for (const side of ['light', 'dark'] as const) {
    const value = bgColor[side];
    if (typeof value === 'string' && value in LEGACY_BG_PALETTE) {
      return LEGACY_BG_PALETTE[value]!;
    }
  }

  return null;
}

/** Старая плотность заливки как число (иначе `null`). */
function legacyPercent(value: unknown): number | null {
  const num = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  return Number.isFinite(num) ? num : null;
}

/**
 * «Стекло» из старой формы: плотность ниже 100% хотя бы в одной теме.
 * Если поля `glass` и старой плотности нет — остаётся база.
 */
function legacyGlass(source: Record<string, unknown>, base: boolean): boolean {
  if (!('fillDensity' in source)) return base;
  const density = asRecord(source.fillDensity);
  let sawValue = false;
  let anyBelow = false;

  for (const side of ['light', 'dark'] as const) {
    const percent = legacyPercent(density[side]);
    if (percent === null) continue;
    sawValue = true;
    if (percent < 100) anyBelow = true;
  }

  return sawValue ? anyBelow : base;
}

/** Плотность стекла из числа или строки с числом; мусор — `fallback`. */
function normalizeGlassAlpha(value: unknown, fallback: number): number {
  const num = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.round(Math.min(GLASS_ALPHA_MAX, Math.max(GLASS_ALPHA_MIN, num)));
}

/**
 * Слияние присланного объекта с базой.
 *
 * Принимает новую форму (`palette`/`accent`/`pattern`/`glass`/`glassAlpha`/`font`)
 * и старую (`fill`/`bgColor`/`fillDensity`/фото/режим фона): старые поля
 * переводятся в палитру и «стекло», остальные отбрасываются. Неизвестные/битые
 * значения заменяются базой (белый список, не строгая валидация).
 *
 * `base` — что подставлять вместо отсутствующих/неизвестных полей: для профиля
 * это `DEFAULT_TUNE`, для `PATCH` — текущие настройки, чтобы частичное
 * обновление (`{ accent: 'teal' }`) не сбрасывало остальное.
 */
export function normalizeTune(raw: unknown, base: ThemeTune = DEFAULT_TUNE): ThemeTune {
  const source = asRecord(raw);

  const palette = typeof source.palette === 'string' && PALETTES.includes(source.palette as PaletteId)
    ? source.palette
    : (legacyPalette(source) ?? pickId(base.palette, PALETTES, DEFAULT_TUNE.palette));

  const allowed = paletteAccents(palette);
  const accentCandidate = source.accent !== undefined ? source.accent : base.accent;
  const accent = pickId(accentCandidate, allowed, allowed[0] ?? DEFAULT_TUNE.accent);

  const pattern = source.pattern !== undefined
    ? pickId(source.pattern, PATTERNS, base.pattern)
    : pickId(base.pattern, PATTERNS, DEFAULT_TUNE.pattern);

  const glass = typeof source.glass === 'boolean'
    ? source.glass
    : source.glass !== undefined
      ? base.glass
      : legacyGlass(source, base.glass);

  const font = source.font !== undefined
    ? pickId(source.font, FONTS, base.font)
    : pickId(base.font, FONTS, DEFAULT_TUNE.font);

  const glassAlpha = normalizeGlassAlpha(
    source.glassAlpha,
    normalizeGlassAlpha(base.glassAlpha, GLASS_ALPHA_DEFAULT),
  );

  return { palette, accent, pattern, glass, font, glassAlpha };
}

/**
 * Классы для `<html>` — то, что сервер проставляет до рендера страницы.
 *
 * «Чистые темы» — пустой список: дефолтный вид целиком задают токены
 * `main.css` (`--surface-fill: var(--ui-bg)` в светлой, `slate-800` в тёмной,
 * `--surface-fill-alpha: 100%`, `--pattern-opacity: 0`). Классы — это
 * **изменение** относительно дефолта, поэтому у чистого тюна их нет вовсе.
 *
 * Почему `accent-indigo` не ставится у `clean` + `indigo`: это дефолтный акцент
 * продукта, а класс `accent-indigo` поднимает `--ui-primary` на ступень светлее
 * (brand-500 против brand-600 в светлой теме). «Чистые темы» обязаны выглядеть
 * ровно как раньше, поэтому дефолт остаётся без класса (то же для шрифта
 * `rubik` — он уже в `@theme`). У остальных палитр акцент ставится всегда, даже
 * `indigo`: набор уже меняет вид, и акцент — часть набора.
 *
 * `fill-*` ставится по палитре текущей темы, кроме `null`/`theme`: явный
 * `theme` и «Как в теме» — это тот же цвет, что дают токены, класс им не нужен.
 *
 * `.surface-glass` включается флагом `glass` (плотность 55–95% из `glassAlpha`,
 * дефолт 72%): CSS не умеет сравнивать проценты, поэтому размытие — отдельный
 * класс (см. `main.css`).
 */
export function tuneToHtmlClasses(tune: ThemeTune, dark: boolean): string[] {
  if (isCleanTune(tune)) return [];

  const palette = PALETTE_DEFS[tune.palette as PaletteId] ?? PALETTE_DEFS.clean;
  const classes: string[] = [];

  if (!(palette.id === 'clean' && tune.accent === DEFAULT_TUNE.accent)) {
    classes.push(`accent-${tune.accent}`);
  }

  const fill = dark ? palette.fill.dark : palette.fill.light;
  if (fill && fill !== 'theme') classes.push(`fill-${fill}`);

  if (tune.font !== DEFAULT_TUNE.font) classes.push(`font-${tune.font}`);
  if (tune.glass) classes.push('surface-glass');

  return classes;
}

/**
 * Числовые переменные вида — в inline-стиль `<html>`.
 *
 * Классы не умеют передавать проценты: доля тонирования холста, плотность
 * «стекла» и прозрачность узора приходят из профиля числами. Строкой, а не
 * объектом: `htmlAttrs.style` в Nuxt/unhead — обычный атрибут.
 *
 * «Чистые темы» — пустая строка: `main.css` уже даёт `--surface-fill-alpha: 100%`
 * и `--pattern-opacity: 0`, а холст чистых тем слоя тонирования не имеет вовсе.
 *
 * `--page-bg-tint-mix` нужен, как только у палитры есть слой тонирования:
 * подстраховка в `main.css` (20%) дала бы чужую для палитры долю 16%.
 */
export function tuneToInlineStyle(tune: ThemeTune, dark: boolean): string {
  if (isCleanTune(tune)) return '';

  const palette = PALETTE_DEFS[tune.palette as PaletteId] ?? PALETTE_DEFS.clean;
  const wash = dark ? palette.wash.dark : palette.wash.light;
  const style: string[] = [];

  if (tune.glass) style.push(`--surface-fill-alpha:${tune.glassAlpha ?? GLASS_ALPHA_DEFAULT}%`);
  if (wash) style.push(`--page-bg-tint-mix:${TINT_MIX}%`);
  if (tune.pattern !== 'none') style.push(`--pattern-opacity:${PATTERN_OPACITY.toFixed(2)}`);

  return style.join(';');
}

/**
 * Слои фона (холст и узор) — то, что рисуется **под** контентом.
 *
 * Почему это не классы на `<html>`: `.pattern` задаёт `opacity` и
 * `pointer-events` — на корне документа это сделало бы полупрозрачной всю
 * страницу, а `.page-bg-tint`/`pattern-*` красят фон самого элемента, который
 * перекрыт непрозрачным `body`. Поэтому на `<html>` едут только классы
 * поверхностей/акцента/шрифта и числа, а холст и узор живут отдельным слоем
 * (`components/ThemeBackdrop.vue`): `pointer-events-none`, без горизонтального
 * скролла, клики не перехватывает.
 *
 * У `clean` слоя тонирования нет вовсе; если у `clean` выбран узор, он берёт
 * цвет из акцента (`--wash-a: var(--ui-primary)` по умолчанию в `main.css`) —
 * без класса `wash-*`.
 */
export interface ThemeBackdrop {
  /** Классы слоя-холста (`page-bg-tint wash-*`) или `null`. */
  tintClass: string | null;
  /** Классы слоя узора (`pattern pattern-* [wash-*]`) или `null`. */
  patternClass: string | null;
}

export function tuneToBackdrop(tune: ThemeTune, dark: boolean): ThemeBackdrop {
  const palette = PALETTE_DEFS[tune.palette as PaletteId] ?? PALETTE_DEFS.clean;
  const wash = dark ? palette.wash.dark : palette.wash.light;
  const pattern = tune.pattern !== 'none';

  const tintClass = wash ? `page-bg-tint wash-${wash}` : null;
  const patternClass = pattern
    ? `pattern pattern-${tune.pattern}${wash ? ` wash-${wash}` : ''}`
    : null;

  return { tintClass, patternClass };
}

/**
 * Настройки равны «чистым темам»: в этом состоянии `<html>` остаётся без классов
 * наборов и без переменных вида — вид задают токены `main.css`.
 */
export function isCleanTune(tune: ThemeTune): boolean {
  // `glassAlpha` не учитывается: при `glass: false` сплошные панели с любым
  // значением плотности — «чистые темы», если совпало остальное.
  return (
    tune.palette === DEFAULT_TUNE.palette
    && tune.accent === DEFAULT_TUNE.accent
    && tune.pattern === DEFAULT_TUNE.pattern
    && tune.glass === DEFAULT_TUNE.glass
    && tune.font === DEFAULT_TUNE.font
  );
}
