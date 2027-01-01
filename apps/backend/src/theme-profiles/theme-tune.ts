/**
 * Настройки вида (`theme_profiles.settings_json`): курируемые палитры и белый список.
 *
 * Одно место, где перечислено всё, что можно выбрать в панели настроек вида:
 * палитры (заливка, тонировка холста и допустимые акценты для светлой и тёмной
 * темы), узоры, шрифты и значения по умолчанию. Зеркало на клиенте —
 * `apps/frontend/app/utils/theme-tune.ts`: списки и правила нормализации должны
 * совпадать один в один, иначе панель покажет выбор, который сервер молча заменит
 * дефолтом.
 *
 * Почему белый список, а не «принимаем что прислали»: значения уезжают прямо в
 * CSS-классы на `<html>` (`accent-teal`, `fill-mist`, `pattern-dots`,
 * `font-rubik`) и в числа процентов (`--surface-fill-alpha: 72%`). Неизвестный
 * id — это класс, которого нет (пустой вид), `NaN` — сломанный CSS. Поэтому
 * чтение **всегда** отдаёт корректный объект: неизвестное значение, отсутствующее
 * поле или битый JSON заменяются дефолтом, а не превращаются в `500`.
 *
 * Модель сжата до пяти полей (`palette`, `accent`, `pattern`, `glass`, `font`) и
 * плотности стекла `glassAlpha`:
 *   - `palette` — набор, связывающий уже существующие цвета `main.css` в пары
 *     (`fill-*` поверхностей + `wash-*` холста/узора) и задающий допустимые
 *     акценты; новых цветов не выдумываем;
 *   - `accent` — только из списка акцентов палитры (первый — дефолт);
 *   - `pattern` — узор (`none` — выключен), цвет из палитры, прозрачность 0.20;
 *   - `glass` — полупрозрачные панели («стекло»); `glassAlpha` — плотность
 *     заливки стекла, 55–95% (дефолт 72; прозрачность = 100 − плотность);
 *   - `font` — шрифт (`--font-sans`), 4 варианта раздаются `@nuxt/fonts`.
 *
 * `normalizeThemeTune` принимает и старую форму JSON (без миграции БД): палитра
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

/** Длина названия профиля (символов) — как колонка `name varchar(40)`. */
export const PROFILE_NAME_MAX = 40;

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
 * «Чистые темы» — дефолт и точка возврата для кнопки «Вернуть чистые темы».
 */
export const DEFAULT_TUNE: ThemeTune = {
  palette: 'clean',
  accent: 'indigo',
  pattern: 'none',
  glass: false,
  font: 'rubik',
  glassAlpha: GLASS_ALPHA_DEFAULT,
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
 * (тогда остаётся база).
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
 * Слияние присланного (или прочитанного из БД) объекта с базой.
 *
 * Принимает новую форму (`palette`/`accent`/`pattern`/`glass`/`glassAlpha`/`font`)
 * и старую (`fill`/`bgColor`/`fillDensity`/фото/режим фона): старые поля
 * переводятся в палитру и «стекло», остальные отбрасываются. Неизвестные/битые
 * значения заменяются базой (белый список, не строгая валидация).
 *
 * `base` — что подставлять вместо отсутствующих/неизвестных полей: для `POST`
 * это `DEFAULT_TUNE` (чистые темы), для `PATCH` — текущие настройки профиля,
 * чтобы частичное обновление (`{ accent: 'teal' }`) не сбрасывало остальное.
 */
export function normalizeThemeTune(raw: unknown, base: ThemeTune = DEFAULT_TUNE): ThemeTune {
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
 * Настройки из `settings_json` (строка в БД).
 *
 * Битый JSON — не повод отдавать `500`: в БД могла попасть ручная правка,
 * поэтому возвращаем дефолт. Неизвестные/старые поля внутри JSON
 * нормализация переводит в новую форму или отбрасывает.
 */
export function parseThemeTune(settingsJson: string | null | undefined): ThemeTune {
  let parsed: unknown = null;
  if (settingsJson) {
    try {
      parsed = JSON.parse(settingsJson);
    } catch {
      parsed = null;
    }
  }
  // Пустой/битый JSON и неизвестные поля — чистые темы (свежий объект, не
  // ссылка на `DEFAULT_TUNE`: вызывающий может его править перед сохранением).
  return normalizeThemeTune(parsed, DEFAULT_TUNE);
}
