/**
 * theme-tune.ts — настройки вида профиля: белый список значений и перевод в классы.
 *
 * **Зеркало сервера.** Источник правды — `apps/backend/src/theme-profiles/theme-tune.ts`
 * (задача `03_theme_profiles_server`): там те же списки акцентов, наборов заливки,
 * цветов фона/узора, режимов фона, узоров, шрифтов и те же границы чисел. Списки
 * обязаны совпадать один в один: панель не должна показывать выбор, который сервер
 * молча заменит дефолтом, и наоборот. Дублирование значений здесь осознанное —
 * фронтенд не может импортировать код NestJS-модуля (и не должен); при правке
 * контракта правится **оба** файла.
 *
 * **Не путать с `/preview`.** `pages/preview.vue` держит свою модель (`Tune`,
 * `DEFAULT_TUNE`, `normalizeTune`, `LEGACY_*`) и cookie `preview-tune` — он остаётся
 * независимым эталоном макета и этот модуль не импортирует (и наоборот). Значения
 * наборов в двух местах совпадают по смыслу, но продуктовая модель шире: у режима
 * фона четыре значения (`theme`/`color`/`pattern`/`image`, а не два) и есть фото.
 *
 * Зачем белый список: значения уезжают прямо в CSS-классы на `<html>`
 * (`accent-teal`, `fill-mist`, `font-rubik`) и в проценты
 * (`--surface-fill-alpha: 72%`). Неизвестный id — это класс, которого нет
 * (пустой вид), `NaN` — сломанный CSS. Поэтому `normalizeTune` **всегда** отдаёт
 * полный корректный объект: неизвестное/отсутствующее/битое значение заменяется
 * базой (дефолт или текущие настройки профиля).
 *
 * Смысл полей:
 *   - `accent` — акцент продукта (5 кружков в панели), класс `accent-*`;
 *   - `fill` + `fillDensity` — цвет поверхности и её плотность; плотность ниже
 *     100% включает «стекло» (полупрозрачная заливка + размытие), поэтому у
 *     светлой и тёмной темы значения **раздельные**;
 *   - `bg` — режим фона: `theme` (холст как в теме), `color` (тонирование
 *     цветом фона), `pattern` (узор), `image` (своё фото);
 *   - `bgColor` + `bgSaturation` — пара цветов холста и доля подмешивания;
 *   - `pattern` + `patternColor` + `patternAlpha` — узор, его цвет и прозрачность;
 *   - `font` — шрифт (`--font-sans`), 4 варианта уже раздаются `@nuxt/fonts`;
 *   - `photo` — загруженное фото фона (`POST /api/files`): `{ fileId, url }`
 *     либо `null`.
 */

/** Акценты продукта (классы `accent-*` в `main.css`). */
export const ACCENTS = ['indigo', 'teal', 'green', 'brown', 'orange'] as const;

/** Наборы заливки полей для светлой темы (классы `fill-*`). */
export const FILLS_LIGHT = ['theme', 'mist', 'sand', 'mint', 'lilac'] as const;

/** Наборы заливки полей для тёмной темы (классы `fill-*`). */
export const FILLS_DARK = ['theme', 'graphite', 'night', 'pine', 'plum'] as const;

/** Пары цветов холста для светлой темы (классы `wash-*`). */
export const BG_COLORS_LIGHT = ['plain', 'lavender', 'mint', 'sand', 'sky', 'graphite'] as const;

/** Пары цветов холста для тёмной темы (классы `wash-*`). */
export const BG_COLORS_DARK = ['plain', 'indigo', 'pine', 'amber', 'berry', 'graphite'] as const;

/**
 * Цвета узора — те же пары, но без `plain`: узор цветом холста не виден
 * ни в одной теме (так же в `preview.vue` и на сервере).
 */
export const PATTERN_COLORS_LIGHT = BG_COLORS_LIGHT.filter((id) => id !== 'plain') as string[];
export const PATTERN_COLORS_DARK = BG_COLORS_DARK.filter((id) => id !== 'plain') as string[];

/** Режимы фона: чистый холст темы, тонирование цветом, узор, своё фото. */
export const BG_MODES = ['theme', 'color', 'pattern', 'image'] as const;

/** Узоры (классы `pattern-*`); `none` — узор выключен. */
export const PATTERNS = ['dots', 'grid', 'diagonal', 'rings', 'grain', 'none'] as const;

/** Шрифты интерфейса (классы `font-*`, семейства раздаёт `@nuxt/fonts`). */
export const FONTS = ['rubik', 'nunito', 'jakarta', 'manrope'] as const;

/** Границы процентов: плотность заливки, насыщенность фона, прозрачность узора. */
export const PERCENT_MIN = 0;
export const PERCENT_MAX = 100;

/** Длина названия профиля (символов) — как колонка `name varchar(40)` на сервере. */
export const PROFILE_NAME_MAX = 40;

/**
 * Сколько профилей может быть у пользователя. Дефолт на случай, если сервер ещё
 * не ответил: настоящий лимит приходит в `GET /api/theme-profiles` полем `limit`
 * и проверяется сервером (`409 PROFILE_LIMIT`), интерфейс только показывает его.
 */
export const PROFILE_LIMIT = 3;

/** Лимит размера фото фона — 2 МБ (критерий задачи). Проверяется до отправки. */
export const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

/** Типы фото, которые принимает панель (и сервер: png / jpeg / webp). */
export const PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/** Значение `accept` для поля выбора файла. */
export const PHOTO_ACCEPT = PHOTO_TYPES.join(',');

/** Фото фона профиля: файл на сервере + ссылка на него (`GET /api/files/stream`). */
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
 * «Чистые темы» — дефолт и точка возврата (значения совпадают с `DEFAULT_TUNE`
 * сервера). Поверхности сплошные (плотность 100%), узора нет, холст как в теме,
 * шрифт продукта Rubik, фото нет. В этом состоянии на `<html>` не попадает
 * **ни одного** класса набора и ни одной переменной вида (см. `tuneToHtmlClasses`
 * и `tuneToInlineStyle`): вид задают дефолтные токены `main.css`, поэтому чистые
 * темы выглядят ровно так, как приложение выглядело до кастомизации.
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

/**
 * Подписи для панели. Ключи — те же id, что в списках выше: панель не хранит
 * своих значений, только показывает.
 */
export const ACCENT_LABELS: Record<string, string> = {
  indigo: 'Индиго',
  teal: 'Бирюзовый',
  green: 'Зелёный',
  brown: 'Коричневый',
  orange: 'Оранжевый',
};

export const FILL_LABELS: Record<string, string> = {
  theme: 'Как в теме',
  mist: 'Дымка',
  sand: 'Песок',
  mint: 'Мята',
  lilac: 'Сирень',
  graphite: 'Графит',
  night: 'Ночь',
  pine: 'Хвоя',
  plum: 'Слива',
};

export const BG_MODE_LABELS: Record<string, string> = {
  theme: 'Тема',
  color: 'Цвет',
  pattern: 'Узор',
  image: 'Фото',
};

export const PATTERN_LABELS: Record<string, string> = {
  dots: 'Точки',
  grid: 'Сетка',
  diagonal: 'Диагональ',
  rings: 'Кольца',
  grain: 'Зерно',
  none: 'Нет',
};

export const FONT_LABELS: Record<string, string> = {
  rubik: 'Rubik',
  nunito: 'Nunito',
  jakarta: 'Jakarta',
  manrope: 'Manrope',
};

/**
 * Подпись цвета холста. `plain` — «чистый» цвет: в светлой теме это белый,
 * в тёмной чёрный (одно и то же значение id для двух тем, как в `preview.vue`).
 */
export function bgColorLabel(id: string, dark: boolean): string {
  if (id === 'plain') return dark ? 'Чёрный' : 'Белый';
  const labels: Record<string, string> = {
    lavender: 'Лаванда',
    mint: 'Мята',
    sand: 'Песок',
    sky: 'Небо',
    graphite: 'Графит',
    indigo: 'Индиго',
    pine: 'Хвоя',
    amber: 'Янтарь',
    berry: 'Ягода',
  };
  return labels[id] ?? id;
}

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
 * Нужны оба поля: `fileId` — чтобы файл можно было найти, `url` — чтобы нарисовать
 * фон без второго запроса. Половина пары бесполезна, поэтому превращается в `null`,
 * а не в битую ссылку (та же логика, что на сервере).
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
 * Слияние присланного объекта с базой.
 *
 * `base` — что подставлять вместо отсутствующих/неизвестных полей: для настроек
 * профиля — `DEFAULT_TUNE`, для правки на базе текущего профиля — его текущие
 * значения (тогда частичное обновление не сбрасывает остальное). Вложенные пары
 * (`fill`, `fillDensity`, `bgColor`, `patternColor`) разбираются по половинам:
 * в светлой и тёмной теме наборы разные.
 */
export function normalizeTune(raw: unknown, base: ThemeTune = DEFAULT_TUNE): ThemeTune {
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

/** Плотность заливки текущей темы (0–100). */
export function fillDensityOf(tune: ThemeTune, dark: boolean): number {
  return dark ? tune.fillDensity.dark : tune.fillDensity.light;
}

/** Подстраховочная доля тонирования холста из `main.css` (`--page-bg-tint-mix`). */
const CSS_DEFAULT_TINT_MIX = 20;

/** Виден ли слой узора: только в режиме «узор» и только при выбранном узоре. */
export function patternVisible(tune: ThemeTune): boolean {
  return tune.bg === 'pattern' && tune.pattern !== 'none';
}

/**
 * Классы для `<html>` — то, что сервер проставляет до рендера страницы.
 *
 * «Чистые темы» — пустой список: дефолтный вид целиком задают токены
 * `main.css` (`--surface-fill: var(--ui-bg)` в светлой, `slate-800` в тёмной,
 * `--surface-fill-alpha: 100%`, `--pattern-opacity: 0`). Классы — это
 * **изменение** относительно дефолта, поэтому у чистого тюна их нет вовсе
 * (критерий B9: «активный профиль отсутствует — классы сняты»).
 *
 * Почему `accent-indigo` не ставится: это дефолтный акцент продукта, а класс
 * `accent-indigo` поднимает `--ui-primary` на ступень светлее (brand-500 против
 * brand-600 в светлой теме), и контраст белого текста на залитой кнопке падает
 * ниже AA. «Чистые темы» обязаны выглядеть ровно как раньше, поэтому дефолт
 * остаётся без класса (то же для шрифта `rubik` — он уже в `@theme`).
 *
 * `fill-*` ставится только когда набор отличается от дефолтной поверхности:
 * явный выбор «Как в теме» (`theme`) и дефолт текущей темы (`theme` в светлой,
 * `night` в тёмной) — это тот же цвет, что дают токены, класс им не нужен.
 *
 * `.surface-glass` включается только при плотности ниже 100%: CSS не умеет
 * сравнивать проценты, поэтому размытие — отдельный класс (см. `main.css`).
 */
export function tuneToHtmlClasses(tune: ThemeTune, dark: boolean): string[] {
  if (isCleanTune(tune)) return [];

  const classes: string[] = [];

  if (tune.accent !== DEFAULT_TUNE.accent) classes.push(`accent-${tune.accent}`);

  const fill = dark ? tune.fill.dark : tune.fill.light;
  const defaultFill = dark ? DEFAULT_TUNE.fill.dark : DEFAULT_TUNE.fill.light;
  if (fill !== 'theme' && fill !== defaultFill) classes.push(`fill-${fill}`);

  if (tune.font !== DEFAULT_TUNE.font) classes.push(`font-${tune.font}`);
  if (fillDensityOf(tune, dark) < PERCENT_MAX) classes.push('surface-glass');

  return classes;
}

/**
 * Числовые переменные вида — в inline-стиль `<html>`.
 *
 * Классы не умеют передавать проценты: плотность заливки, прозрачность узора и
 * доля тонирования холста приходят из профиля числами. Строкой, а не объектом:
 * `htmlAttrs.style` в Nuxt/unhead — обычный атрибут.
 *
 * «Чистые темы» — пустая строка: `main.css` уже даёт `--surface-fill-alpha: 100%`
 * и `--pattern-opacity: 0`, а холст темы (`bg: 'theme'`) слоя тонирования не имеет
 * вовсе. Поэтому на `<html>` уезжают только те переменные, чьё значение отлично
 * от CSS-дефолта: сплошная заливка и невидимый узор стилей не получают.
 *
 * `--page-bg-tint-mix` нужен, как только появляется слой тонирования (или доля
 * задана явно): у дефолта профиля она 0%, а в CSS подстраховка 20% — без
 * переменной ползунок «насыщенность 0» давал бы заметный холст.
 */
export function tuneToInlineStyle(tune: ThemeTune, dark: boolean): string {
  if (isCleanTune(tune)) return '';

  const style: string[] = [];
  const density = fillDensityOf(tune, dark);

  if (density !== PERCENT_MAX) style.push(`--surface-fill-alpha:${density}%`);
  if (patternVisible(tune)) style.push(`--pattern-opacity:${(tune.patternAlpha / 100).toFixed(2)}`);
  if (tune.bg !== 'theme' || tune.bgSaturation !== CSS_DEFAULT_TINT_MIX) {
    style.push(`--page-bg-tint-mix:${tune.bgSaturation}%`);
  }

  return style.join(';');
}

/**
 * Слои фона (холст, узор, фото) — то, что рисуется **под** контентом.
 *
 * Почему это не классы на `<html>`: `.pattern` задаёт `opacity` и `pointer-events`
 * — на корне документа это сделало бы полупрозрачной (при `--pattern-opacity: 0`
 * полностью невидимой) всю страницу, а `.page-bg-tint`/`pattern-*` красят фон
 * самого элемента, который перекрыт непрозрачным `body`. Поэтому на `<html>`
 * едут только классы поверхностей/акцента/шрифта и числа, а холст, узор и фото
 * живут отдельным слоем (`components/ThemeBackdrop.vue`): `pointer-events-none`,
 * без горизонтального скролла, клики не перехватывает.
 *
 * Порядок как в макете: холст-тонирование всегда (если выбран), поверх — узор
 * или фото. `bg: 'image'` без загруженного фото — это «холст темы» (ничего не
 * рисуем), а не битая картинка.
 */
export interface ThemeBackdrop {
  /** Классы слоя-холста (`page-bg-tint wash-*`) или `null`. */
  tintClass: string | null;
  /** Классы слоя узора (`pattern pattern-* wash-*`) или `null`. */
  patternClass: string | null;
  /** Адрес фото фона (относительный `/api/files/stream?...`) или `null`. */
  photoUrl: string | null;
}

export function tuneToBackdrop(tune: ThemeTune, dark: boolean): ThemeBackdrop {
  const bgColor = dark ? tune.bgColor.dark : tune.bgColor.light;
  const patternColor = dark ? tune.patternColor.dark : tune.patternColor.light;

  if (tune.bg === 'image') {
    return {
      tintClass: null,
      patternClass: null,
      photoUrl: tune.photo?.url ?? null,
    };
  }

  if (tune.bg === 'color') {
    return { tintClass: `page-bg-tint wash-${bgColor}`, patternClass: null, photoUrl: null };
  }

  if (tune.bg === 'pattern') {
    return {
      tintClass: `page-bg-tint wash-${bgColor}`,
      patternClass: patternVisible(tune) ? `pattern pattern-${tune.pattern} wash-${patternColor}` : null,
      photoUrl: null,
    };
  }

  // `theme` — чистый холст: слоёв нет вовсе.
  return { tintClass: null, patternClass: null, photoUrl: null };
}

/**
 * Настройки равны «чистым темам»: в этом состоянии `<html>` остаётся без классов
 * наборов и без переменных вида — вид задают токены `main.css`.
 */
export function isCleanTune(tune: ThemeTune): boolean {
  return JSON.stringify(tune) === JSON.stringify(DEFAULT_TUNE);
}
