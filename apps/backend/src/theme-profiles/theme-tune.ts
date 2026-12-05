/**
 * Настройки вида (`theme_profiles.settings_json`): белый список значений.
 *
 * Одно место, где перечислено всё, что можно выбрать в панели настроек вида:
 * акценты, наборы заливки полей, цвета фона/узора, режимы фона, узоры, шрифты и
 * границы чисел. Зеркало на клиенте — `apps/frontend/app/utils/theme-tune.ts`
 * (задача `03_theme_profiles_server`, фронтенд-проход): списки должны совпадать
 * один в один, иначе панель покажет выбор, который сервер молча заменит
 * дефолтом.
 *
 * Почему белый список, а не «принимаем что прислали»: значения уезжают прямо в
 * CSS-классы на `<html>` (`accent-teal`, `fill-mist`, `pattern-dots`,
 * `font-rubik`) и в числа процентов (`--surface-fill-alpha: 72%`). Неизвестный
 * id — это класс, которого нет (пустой вид), `NaN` — сломанный CSS. Поэтому
 * чтение **всегда** отдаёт корректный объект: неизвестное значение, отсутствующее
 * поле или битый JSON заменяются дефолтом (как `SettingsService` для
 * `settings.cards.newPerDay`), а не превращаются в `500`.
 *
 * Смысл полей (вид перенесён из `/preview` и `main.css`, задача
 * `02_mockup_surfaces_tokens`):
 *   - `accent` — акцент продукта (кружки в панели), класс `accent-*`;
 *   - `fill` + `fillDensity` — цвет поверхности и её плотность; плотность ниже
 *     100% включает «стекло» (полупрозрачная заливка + размытие), поэтому у
 *     светлой и тёмной темы значения **раздельные**;
 *   - `bg` — режим фона: `theme` (холст как в теме), `color` (тонирование
 *     цветом фона), `pattern` (узор), `image` (своё фото);
 *   - `bgColor` + `bgSaturation` — пара цветов холста и доля подмешивания;
 *   - `pattern` + `patternColor` + `patternAlpha` — узор, его цвет и прозрачность;
 *   - `font` — шрифт (`--font-sans`), 4 варианта уже раздаются `@nuxt/fonts`;
 *   - `photo` — загруженное фото фона (`POST /api/files`): `{ fileId, url }`
 *     либо `null`. Файл хранится отдельно от профиля: удаление профиля фото не
 *     удаляет (на него может ссылаться другой профиль).
 */

/** Акценты продукта (классы `accent-*` в `main.css`). */
export const ACCENTS = ['indigo', 'teal', 'green', 'brown', 'orange'] as const;

/**
 * Наборы заливки полей для светлой темы (классы `fill-*`).
 * `theme` — «как в теме» (поверхность из `--ui-bg`).
 */
export const FILLS_LIGHT = ['theme', 'mist', 'sand', 'mint', 'lilac'] as const;

/**
 * Наборы заливки полей для тёмной темы (классы `fill-*`).
 * `theme` — поверхность текущей темы, `night` — дефолт тёмной темы (`slate-800`).
 */
export const FILLS_DARK = ['theme', 'graphite', 'night', 'pine', 'plum'] as const;

/** Пары цветов холста для светлой темы (классы `wash-*`). */
export const BG_COLORS_LIGHT = ['plain', 'lavender', 'mint', 'sand', 'sky', 'graphite'] as const;

/** Пары цветов холста для тёмной темы (классы `wash-*`). */
export const BG_COLORS_DARK = ['plain', 'indigo', 'pine', 'amber', 'berry', 'graphite'] as const;

/**
 * Цвета узора — те же пары, но без `plain`: узор цветом холста не виден
 * ни в одной теме, поэтому в списке ему не место (так же в `preview.vue`).
 */
export const PATTERN_COLORS_LIGHT = BG_COLORS_LIGHT.filter((id) => id !== 'plain');
export const PATTERN_COLORS_DARK = BG_COLORS_DARK.filter((id) => id !== 'plain');

/**
 * Режимы фона. `theme` — холст как в теме (чистый вид), `color` — тонирование
 * цветом фона, `pattern` — узор поверх холста, `image` — своё фото.
 */
export const BG_MODES = ['theme', 'color', 'pattern', 'image'] as const;

/** Узоры (классы `pattern-*`); `none` — узор выключен. */
export const PATTERNS = ['dots', 'grid', 'diagonal', 'rings', 'grain', 'none'] as const;

/** Шрифты интерфейса (классы `font-*`, семейства раздаёт `@nuxt/fonts`). */
export const FONTS = ['rubik', 'nunito', 'jakarta', 'manrope'] as const;

/** Границы процентов: плотность заливки, насыщенность фона, прозрачность узора. */
export const PERCENT_MIN = 0;
export const PERCENT_MAX = 100;

/** Длина названия профиля (символов) — как колонка `name varchar(40)`. */
export const PROFILE_NAME_MAX = 40;

/** Фото фона профиля: файл в S3 + ссылка на него (`GET /api/files/stream`). */
export interface ThemePhoto {
  fileId: number;
  url: string;
}

/** Настройки вида профиля (полный нормализованный объект). */
export interface ThemeTune {
  accent: string;
  fill: { light: string; dark: string };
  fillDensity: { light: number; dark: number };
  bg: string;
  bgColor: { light: string; dark: string };
  bgSaturation: number;
  pattern: string;
  patternColor: { light: string; dark: string };
  patternAlpha: number;
  font: string;
  photo: ThemePhoto | null;
}

/**
 * «Чистые темы» — дефолт и точка возврата для кнопки «Вернуть чистые темы».
 *
 * Поверхности сплошные (плотность 100%), узора нет, холст как в теме, акцент —
 * фирменный индиго, шрифт продукта Rubik. Значения совпадают с `DEFAULT_TUNE`
 * в `preview.vue`, кроме `bg`: там режимов было два (`pattern`/`image`), а в
 * продукте четыре, и «чистый» режим — `theme` (холст без тонирования и узора).
 */
export const DEFAULT_TUNE: ThemeTune = {
  accent: 'indigo',
  fill: { light: 'theme', dark: 'night' },
  fillDensity: { light: 100, dark: 100 },
  bg: 'theme',
  bgColor: { light: 'plain', dark: 'plain' },
  bgSaturation: 0,
  pattern: 'none',
  patternColor: { light: 'lavender', dark: 'indigo' },
  patternAlpha: 25,
  font: 'rubik',
  photo: null,
};

/** Максимальная длина ссылки на фото: длиннее — мусор, а не адрес файла. */
const PHOTO_URL_MAX = 2048;

/** Значение из списка или подстановка: неизвестный id не ломает вид. */
function pickId(value: unknown, options: readonly string[], fallback: string): string {
  return typeof value === 'string' && options.includes(value) ? value : fallback;
}

/**
 * Проценты приводятся к целому 0–100: ползунок и старый JSON не должны давать
 * `NaN%` или 150% в CSS. Строки с числом принимаем (`"72"` из формы), пустые и
 * нечисловые — подстановка.
 */
function pickPercent(value: unknown, fallback: number): number {
  const num = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim() !== ''
      ? Number(value)
      : Number.NaN;
  if (!Number.isFinite(num)) return fallback;
  return Math.min(PERCENT_MAX, Math.max(PERCENT_MIN, Math.round(num)));
}

/** Объект из JSON: только «словарь», не массив и не null. */
function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * Фото фона: `{ fileId, url }` либо `null`.
 *
 * Нужны оба поля: `fileId` — чтобы файл можно было найти/удалить, `url` — чтобы
 * нарисовать фон без второго запроса. Половина пары бесполезна (файл есть, а
 * рисовать нечего), поэтому такая пара превращается в `null`, а не в битую
 * ссылку.
 */
function pickPhoto(value: unknown, fallback: ThemePhoto | null): ThemePhoto | null {
  if (value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;

  const raw = value as Record<string, unknown>;
  const fileId = typeof raw.fileId === 'number' ? raw.fileId : Number(raw.fileId);
  const url = typeof raw.url === 'string' ? raw.url.trim() : '';

  if (!Number.isInteger(fileId) || fileId <= 0) return null;
  if (!url || url.length > PHOTO_URL_MAX) return null;
  return { fileId, url };
}

/**
 * Слияние присланного (или прочитанного из БД) объекта с базой.
 *
 * `base` — что подставлять вместо отсутствующих/неизвестных полей: для `POST`
 * это `DEFAULT_TUNE` (чистые темы), для `PATCH` — текущие настройки профиля,
 * чтобы частичное обновление (`{ accent: 'teal' }`) не сбрасывало остальное.
 * Вложенные пары (`fill`, `fillDensity`, `bgColor`, `patternColor`) разбираются
 * по половинам: в светлой и тёмной теме наборы разные.
 */
export function normalizeThemeTune(raw: unknown, base: ThemeTune = DEFAULT_TUNE): ThemeTune {
  const source = asRecord(raw);
  const fill = asRecord(source.fill);
  const fillDensity = asRecord(source.fillDensity);
  const bgColor = asRecord(source.bgColor);
  const patternColor = asRecord(source.patternColor);

  return {
    accent: pickId(source.accent, ACCENTS, base.accent),
    fill: {
      light: pickId(fill.light, FILLS_LIGHT, base.fill.light),
      dark: pickId(fill.dark, FILLS_DARK, base.fill.dark),
    },
    fillDensity: {
      light: pickPercent(fillDensity.light, base.fillDensity.light),
      dark: pickPercent(fillDensity.dark, base.fillDensity.dark),
    },
    bg: pickId(source.bg, BG_MODES, base.bg),
    bgColor: {
      light: pickId(bgColor.light, BG_COLORS_LIGHT, base.bgColor.light),
      dark: pickId(bgColor.dark, BG_COLORS_DARK, base.bgColor.dark),
    },
    bgSaturation: pickPercent(source.bgSaturation, base.bgSaturation),
    pattern: pickId(source.pattern, PATTERNS, base.pattern),
    patternColor: {
      light: pickId(patternColor.light, PATTERN_COLORS_LIGHT, base.patternColor.light),
      dark: pickId(patternColor.dark, PATTERN_COLORS_DARK, base.patternColor.dark),
    },
    patternAlpha: pickPercent(source.patternAlpha, base.patternAlpha),
    font: pickId(source.font, FONTS, base.font),
    photo: pickPhoto(source.photo, base.photo),
  };
}

/**
 * Настройки из `settings_json` (строка в БД).
 *
 * Битый JSON — не повод отдавать `500`: в БД могла попасть ручная правка,
 * поэтому возвращаем дефолт (как `SettingsService.parseSection`). Неизвестные
 * поля внутри JSON отбрасываются нормализацией.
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
