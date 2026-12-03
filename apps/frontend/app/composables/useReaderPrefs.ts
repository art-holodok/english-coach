/**
 * Настройки чтения — размер шрифта, интерлиньяж, ширина колонки, засечки.
 *
 * Хранятся в cookie (`reading-prefs`, JSON), а не в localStorage: cookie видит
 * и сервер, и клиент, поэтому страница книги рендерится сразу с нужным кеглем —
 * без «прыжка» текста после гидрации (`DESIGN.md` §7 — та же причина, что у темы).
 *
 * Пределы подобраны под чтение с телефона и ноутбука: колонка не шире 68ch,
 * иначе глаз теряет строку (требование задачи).
 */
export interface ReaderPrefs {
  /** Размер шрифта текста книги, px. */
  fontSize: number;
  /** Межстрочный интервал (множитель). */
  lineHeight: number;
  /** Ширина колонки текста в символах (`ch`). */
  width: number;
  /** Шрифт с засечками вместо Rubik. */
  serif: boolean;
}

/** Ступени размера шрифта для панели настроек. */
export const READER_FONT_SIZES = [16, 18, 20, 22, 24];

/** Варианты межстрочного интервала. */
export const READER_LINE_HEIGHTS = [
  { label: 'Обычный', value: 1.5 },
  { label: 'Свободный', value: 1.7 },
  { label: 'Широкий', value: 1.9 },
];

/** Варианты ширины колонки (в символах). */
export const READER_WIDTHS = [
  { label: 'Узкая', value: 52 },
  { label: 'Обычная', value: 62 },
  { label: 'Широкая', value: 68 },
];

/** Значения по умолчанию: 18px, 1.7, 62ch, без засечек. */
export const READER_DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 18,
  lineHeight: 1.7,
  width: 62,
  serif: false,
};

const COOKIE_NAME = 'reading-prefs';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Приводит значение cookie к полному набору настроек.
 *
 * `useCookie` сам кодирует/декодирует JSON, поэтому обычно здесь уже объект.
 * Строка (старый формат или чужое значение) тоже принимается: лучше взять
 * дефолты, чем упасть на первом рендере.
 */
function normalizePrefs(raw: unknown): ReaderPrefs {
  let value: Partial<ReaderPrefs> | null = null;

  if (raw && typeof raw === 'object') {
    value = raw as Partial<ReaderPrefs>;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      value = JSON.parse(raw) as Partial<ReaderPrefs>;
    } catch {
      value = null;
    }
  }

  if (!value) return { ...READER_DEFAULT_PREFS };

  return {
    fontSize: Number.isFinite(value.fontSize)
      ? Number(value.fontSize)
      : READER_DEFAULT_PREFS.fontSize,
    lineHeight: Number.isFinite(value.lineHeight)
      ? Number(value.lineHeight)
      : READER_DEFAULT_PREFS.lineHeight,
    width: Number.isFinite(value.width) ? Number(value.width) : READER_DEFAULT_PREFS.width,
    serif: value.serif === true,
  };
}

/**
 * Настройки чтения в одном месте: `prefs` — текущее значение, `update` — правка
 * (частичная), `reset` — вернуть дефолты. Один ref на приложение (useState),
 * чтобы панель в читалке и витрина `/design` не расходились.
 */
export function useReaderPrefs() {
  // Значение cookie — объект: `useCookie` сам делает JSON-кодирование при записи
  // и разбор при чтении (`destr`), поэтому строка внутри не нужна.
  const cookie = useCookie<ReaderPrefs | null>(COOKIE_NAME, {
    default: () => null,
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE,
  });

  const prefs = computed<ReaderPrefs>(() => normalizePrefs(cookie.value));

  function update(patch: Partial<ReaderPrefs>): void {
    cookie.value = { ...prefs.value, ...patch };
  }

  function reset(): void {
    cookie.value = { ...READER_DEFAULT_PREFS };
  }

  return { prefs, update, reset };
}
