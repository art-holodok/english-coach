import { useApi } from '~/composables/useApi';
import {
  DEFAULT_TUNE,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  PROFILE_LIMIT,
  PROFILE_NAME_MAX,
  fillDensityOf,
  normalizeTune,
  tuneToBackdrop,
  tuneToHtmlClasses,
  tuneToInlineStyle,
  type ThemeBackdrop,
  type ThemePhoto,
  type ThemeTune,
} from '~/utils/theme-tune';

/**
 * useThemeProfile — кастомизация вида в продукте (D30, задача `03_theme_profiles_server`).
 *
 * Как устроено:
 *   - профили вида (до 3) хранятся на сервере (`/api/theme-profiles`) — поэтому
 *     кастомизация переезжает между устройствами;
 *   - **активный профиль выбирается на устройстве**: cookie `theme_profile`
 *     хранит только id. Правка профиля на телефоне подхватится на ноутбуке при
 *     следующем заходе (в этом смысл профилей вместо cookie с настройками);
 *   - невалидный/удалённый id — это «чистые темы» (классов нет), без ошибки в
 *     консоли: профиль мог быть удалён на другом устройстве, это норма;
 *   - несохранённые правки панели (draft) лежат в cookie `theme_draft` — они
 *     применяются сразу и переживают закрытие панели и перезагрузку, пока не
 *     нажато «Сохранить» (либо «Создать профиль», если профиля ещё нет).
 *
 * Почему cookie читаются **и на сервере**: классы вида проставляет SSR
 * (`plugins/theme-profile.ts` через `useHead({ htmlAttrs })`), иначе первый кадр
 * приходил бы «чистым», а после гидрации вид перерисовывался — вспышка и
 * mismatch. Поэтому источник состояния — `useState` (значения SSR приходят в
 * payload), а cookie — только хранилище для следующих заходов.
 *
 * Список профилей грузится один раз на SSR-рендер для авторизованного
 * пользователя (плагин) и принудительно обновляется при открытии панели
 * (`refresh`): так панель видит правки, сделанные на другом устройстве.
 *
 * Профили принадлежат пользователю, а cookie/`useState` — браузеру, поэтому вход
 * и выход аккаунта сбрасывают сессию вида (`resetThemeSession`, см. `useAuth`):
 * иначе второй аккаунт на том же устройстве видел бы вид первого.
 */

/** Профиль вида в ответе API (`settings` — уже нормализованный объект). */
export interface ThemeProfile {
  id: number;
  name: string;
  settings: ThemeTune;
}

/** Черновик правок: к какому профилю относится и что именно изменено. */
interface ThemeDraft {
  /** `null` — правки ещё не превратились в профиль («Сохранить как профиль»). */
  profileId: number | null;
  tune: ThemeTune;
}

/** Cookie активного профиля: на каждом устройстве своя (id, а не настройки). */
const ACTIVE_COOKIE = 'theme_profile';
/** Cookie несохранённых правок: та же пара «профиль + настройки», что в профиле. */
const DRAFT_COOKIE = 'theme_draft';
/** Год — «пока устройство живо»: вид не должен сбрасываться сам. */
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * Cookie профиля и черновика живут год, `path: '/'` (вид нужен на всех
 * страницах) и `sameSite: 'lax'` (как тема и флаг входа). `httpOnly` не нужен и
 * вреден: значения не секретные, а панели нужно их читать.
 */
const COOKIE_OPTIONS = { sameSite: 'lax', path: '/', maxAge: COOKIE_MAX_AGE } as const;

const STATE_ACTIVE = 'theme-profile:active-id';
const STATE_DRAFT = 'theme-profile:draft';
const STATE_LIST = 'theme-profile:list';
const STATE_LIMIT = 'theme-profile:limit';
const STATE_LOADING = 'theme-profile:loading';
const STATE_ERROR = 'theme-profile:error';

/** Id из cookie: положительное целое или `null` (мусор и «-1» — чистые темы). */
function readId(value: unknown): number | null {
  const id = typeof value === 'number' ? value : Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Черновик из cookie: нужны оба поля, иначе править нечего. */
function readDraft(value: unknown): ThemeDraft | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const profileId = raw.profileId === null ? null : readId(raw.profileId);
  if (raw.profileId !== null && profileId === null) return null;
  return { profileId, tune: normalizeTune(raw.tune) };
}

/**
 * Человеческий текст ошибки API: панель показывает фразу, а не тело ответа.
 *
 * Главный случай — `409 PROFILE_LIMIT`: сервер отдаёт код, интерфейс переводит
 * его в «Достигнут лимит 3 профиля» (лимит мог измениться, поэтому число берём
 * из текущего состояния, а не из текста сервера).
 */
function humanError(error: unknown, fallback: string, limit: number): string {
  const e = error as {
    data?: { code?: string; message?: string | string[] };
    status?: number;
    statusCode?: number;
    response?: { status?: number };
  };
  const code = e?.data?.code;
  const status = e?.status ?? e?.statusCode ?? e?.response?.status;

  if (code === 'PROFILE_LIMIT') return `Достигнут лимит ${limit} профиля`;
  if (code === 'THEME_PROFILE_NOT_FOUND' || status === 404) {
    return 'Профиль не найден — возможно, его удалили на другом устройстве';
  }
  if (status === 401) return 'Нужно войти в аккаунт';
  if (status === 400) return `Проверьте название: 1–${PROFILE_NAME_MAX} символов`;
  if (status === 413) return 'Файл больше 2 МБ — уменьшите фото';

  const message = e?.data?.message;
  if (typeof message === 'string' && message.trim()) return message;
  if (Array.isArray(message) && message.length) return message.join(', ');
  return fallback;
}

export function useThemeProfile() {
  const api = useApi();
  const { isDark } = useThemeMode();
  // Признак входа — общий для приложения (`useAuth`): на сервере это httpOnly
  // `auth_token`, на клиенте видимый флаг `auth_logged_in`. Гостю профили не
  // запрашиваем вовсе.
  const { isAuthenticated } = useAuth();
  // httpOnly-токен виден только серверу: на SSR он страховка на случай, если
  // видимый флаг входа почему-то не доехал (тогда список всё равно загрузится).
  const token = useCookie<string | null>('auth_token');

  // Хранилище «на будущие заходы» — cookie. Значение читается и на сервере.
  const activeCookie = useCookie<number | string | null>(ACTIVE_COOKIE, COOKIE_OPTIONS);
  const draftCookie = useCookie<ThemeDraft | null>(DRAFT_COOKIE, COOKIE_OPTIONS);

  // Источник состояния — useState: на SSR заполняется на сервере, клиент получает
  // те же значения из payload (поэтому первый кадр и гидрация совпадают).
  const activeId = useState<number | null>(STATE_ACTIVE, () => readId(activeCookie.value));
  const draft = useState<ThemeDraft | null>(STATE_DRAFT, () => readDraft(draftCookie.value));
  const profiles = useState<ThemeProfile[] | null>(STATE_LIST, () => null);
  const limit = useState<number>(STATE_LIMIT, () => PROFILE_LIMIT);
  const loading = useState<boolean>(STATE_LOADING, () => false);
  const error = useState<string | null>(STATE_ERROR, () => null);

  /**
   * Есть ли смысл запрашивать профили: они принадлежат пользователю и под JWT.
   *
   * Логика входа — из `useAuth` (не своё чтение cookie): иначе на клиенте после
   * входа в этой же сессии собственная копия флага осталась бы старой.
   */
  const canRequest = (): boolean => isAuthenticated.value || (import.meta.server && !!token.value);

  /** Активный профиль или `null` — если id нет, он невалиден или удалён. */
  const activeProfile = computed<ThemeProfile | null>(
    () => profiles.value?.find((profile) => profile.id === activeId.value) ?? null,
  );

  /**
   * Настройки активного профиля. Нет профиля — «чистые темы» (свежая копия
   * дефолта: вызывающий код не должен получить ссылку на общий объект).
   */
  const activeTune = computed<ThemeTune>(() =>
    activeProfile.value ? activeProfile.value.settings : normalizeTune(DEFAULT_TUNE),
  );

  /** Есть ли несохранённые правки именно для текущего профиля (в т.ч. «без профиля»). */
  const dirty = computed(() => !!draft.value && draft.value.profileId === activeId.value);

  /** Что реально нарисовано: черновик важнее сохранённого профиля. */
  const effectiveTune = computed<ThemeTune>(() =>
    dirty.value && draft.value ? draft.value.tune : activeTune.value,
  );

  /** Настройки для панели по текущей теме (светлая/тёмная). */
  const density = computed<number>(() => fillDensityOf(effectiveTune.value, isDark.value));

  /** Классы для `<html>`: их проставляет сервер (плагин) и обновляет клиент. */
  const htmlClasses = computed<string[]>(() => tuneToHtmlClasses(effectiveTune.value, isDark.value));

  /** Числовые переменные вида для `<html>`. */
  const htmlStyle = computed<string>(() => tuneToInlineStyle(effectiveTune.value, isDark.value));

  /** Слои фона под контентом (холст, узор, фото). */
  const backdrop = computed<ThemeBackdrop>(() => tuneToBackdrop(effectiveTune.value, isDark.value));

  /** «Чистые темы»: активного профиля нет и правок нет. */
  const isClean = computed(() => activeId.value === null && !draft.value);

  /**
   * Загрузить список профилей.
   *
   * `force: false` — берём из состояния (на SSR это делает плагин, на клиенте
   * приходит payload: второго запроса нет). `force: true` — панель открылась:
   * список мог измениться на другом устройстве.
   *
   * Ошибки не поднимаем: гость/протухшая сессия — это «профилей нет», а не
   * поломка страницы. Текст ошибки панель покажет сама при действиях.
   */
  async function loadProfiles(force = false): Promise<void> {
    if (profiles.value !== null && !force) return;
    if (!canRequest()) {
      // Не обнуляем уже полученное: на SSR список мог приехать (сервер видит
      // httpOnly-токен), а видимый флаг входа на клиенте может отсутствовать.
      profiles.value = profiles.value ?? [];
      return;
    }

    loading.value = true;
    try {
      const response = await api.request<{ items?: ThemeProfile[]; limit?: number }>(
        '/theme-profiles',
      );
      profiles.value = (response.items ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        settings: normalizeTune(row.settings),
      }));
      if (typeof response.limit === 'number' && response.limit > 0) limit.value = response.limit;

      // Подвисшие cookie: профиль удалили на другом устройстве. Активный id не
      // трогаем (это просто «чистые темы»), а черновик к несуществующему профилю
      // держать незачем — иначе он «всплывёт» при профиле с тем же id.
      if (
        draft.value
        && draft.value.profileId !== null
        && !profiles.value.some((profile) => profile.id === draft.value!.profileId)
      ) {
        clearDraft();
      }
    } catch {
      profiles.value = profiles.value ?? [];
    } finally {
      loading.value = false;
    }
  }

  /** Принудительное обновление (открытие панели). */
  function refresh(): Promise<void> {
    return loadProfiles(true);
  }

  /** Сбросить несохранённые правки (кнопка «Отменить» в панели). */
  function clearDraft(): void {
    draft.value = null;
    draftCookie.value = null;
  }

  /**
   * Сброс сессии вида на этом устройстве (выход из аккаунта, вход другим).
   *
   * Зачем: профили принадлежат пользователю (сервер изолирует их по `user_id`),
   * а cookie `theme_profile`/`theme_draft` и `useState` — общие на браузер. Без
   * сброса второй аккаунт на том же устройстве получал бы список, активный
   * профиль и черновик первого (до первого `refresh()` в панели).
   *
   * `keepActive: true` — оставить выбранный профиль (cookie `theme_profile`): при
   * входе **того же** пользователя вид восстанавливается сам, а чужой/удалённый id
   * отфильтрует `activeProfile` (настройки берём из списка, не из cookie). Сам
   * список всё равно обнуляется и грузится заново — он принадлежит пользователю.
   */
  function resetThemeSession(options: { keepActive?: boolean } = {}): void {
    profiles.value = null;
    if (!options.keepActive) {
      activeId.value = null;
      activeCookie.value = null;
    }
    draft.value = null;
    draftCookie.value = null;
    error.value = null;
    loading.value = false;
    // Лимит приходит в ответе `GET /theme-profiles` — он тоже про пользователя.
    limit.value = PROFILE_LIMIT;
  }

  /**
   * Выбрать активный профиль: cookie id + мгновенное применение.
   *
   * Классы на `<html>` пересчитываются из `activeTune`, поэтому вид меняется в
   * тот же кадр; черновик прежнего профиля отбрасывается (правки не «переезжают»
   * на другой профиль).
   */
  function selectProfile(id: number): void {
    activeId.value = id;
    activeCookie.value = id;
    error.value = null;
    clearDraft();
  }

  /**
   * «Вернуть чистые темы»: активный профиль снимается (cookie удаляется, классы
   * снимаются), сами профили остаются — вернуться можно в любой момент.
   */
  function clearProfile(): void {
    activeId.value = null;
    activeCookie.value = null;
    error.value = null;
    clearDraft();
  }

  /**
   * Правка вида: всегда через нормализацию (панель может прислать полусырой
   * объект — например, число из поля ввода строкой).
   *
   * Правка попадает в черновик и применяется сразу, но на сервер уходит только
   * по «Сохранить» — поэтому её видно, её не жалко отменить, и она не теряется
   * при закрытии панели или перезагрузке (черновик лежит в cookie).
   */
  function updateTune(next: ThemeTune | Partial<ThemeTune>): ThemeTune {
    const tune = normalizeTune({ ...effectiveTune.value, ...next }, effectiveTune.value);
    draft.value = { profileId: activeId.value, tune };
    draftCookie.value = draft.value;
    return tune;
  }

  /** Мелочь для панели: правка одного поля без ручной сборки объекта. */
  function patchTune(part: Partial<ThemeTune>): ThemeTune {
    return updateTune(part);
  }

  /** Заменить профиль в списке свежим ответом сервера. */
  function replaceInList(profile: ThemeProfile): void {
    const normalized: ThemeProfile = {
      id: profile.id,
      name: profile.name,
      settings: normalizeTune(profile.settings),
    };
    const items = profiles.value ?? [];
    const index = items.findIndex((item) => item.id === normalized.id);
    profiles.value = index === -1
      ? [...items, normalized]
      : items.map((item) => (item.id === normalized.id ? normalized : item));
  }

  /** Сохранить черновик в активный профиль (`PATCH`). */
  async function saveDraft(): Promise<boolean> {
    const id = activeId.value;
    const tune = effectiveTune.value;

    if (!id) {
      error.value = 'Сначала создайте профиль — тогда настройки сохранятся на сервере';
      return false;
    }

    loading.value = true;
    error.value = null;
    try {
      const saved = await api.request<ThemeProfile>(`/theme-profiles/${id}`, {
        method: 'PATCH',
        body: { settings: tune },
      });
      replaceInList(saved);
      clearDraft();
      return true;
    } catch (e) {
      error.value = humanError(e, 'Настройки не сохранились — проверьте соединение', limit.value);
      return false;
    } finally {
      loading.value = false;
    }
  }

  /**
   * Создать профиль и сделать его активным.
   *
   * Основа нового профиля:
   *   - профиль ещё не выбран (`activeId === null`) — текущий вид (черновик),
   *     поэтому «покрасил и сохранил» работает и без заранее выбранного профиля;
   *   - профиль уже активен — **чистые темы** (`DEFAULT_TUNE`). Иначе правки
   *     профиля A молча уезжали в новый профиль B, и человек видел «настройки A
   *     переехали в B». В панели это подписано в форме создания.
   *
   * Лимит проверяет сервер; интерфейс дублирует проверку, чтобы не показывать
   * `409` там, где он известен заранее.
   */
  async function createProfile(name: string): Promise<ThemeProfile | null> {
    const trimmed = name.trim();
    if (!trimmed) {
      error.value = 'Введите название профиля';
      return null;
    }
    if (trimmed.length > PROFILE_NAME_MAX) {
      error.value = `Название — до ${PROFILE_NAME_MAX} символов`;
      return null;
    }
    if ((profiles.value?.length ?? 0) >= limit.value) {
      error.value = `Достигнут лимит ${limit.value} профиля`;
      return null;
    }

    // Свежая копия дефолта: отправлять ссылку на общий объект нельзя.
    const base = activeId.value === null ? effectiveTune.value : normalizeTune(DEFAULT_TUNE);

    loading.value = true;
    error.value = null;
    try {
      const created = await api.request<ThemeProfile>('/theme-profiles', {
        method: 'POST',
        body: { name: trimmed, settings: base },
      });
      replaceInList(created);
      activeId.value = created.id;
      activeCookie.value = created.id;
      clearDraft();
      return created;
    } catch (e) {
      error.value = humanError(e, 'Профиль не создался — проверьте соединение', limit.value);
      return null;
    } finally {
      loading.value = false;
    }
  }

  /** Переименовать профиль (`PATCH { name }`). */
  async function renameProfile(id: number, name: string): Promise<boolean> {
    const trimmed = name.trim();
    if (!trimmed) {
      error.value = 'Введите название профиля';
      return false;
    }
    if (trimmed.length > PROFILE_NAME_MAX) {
      error.value = `Название — до ${PROFILE_NAME_MAX} символов`;
      return false;
    }

    loading.value = true;
    error.value = null;
    try {
      const saved = await api.request<ThemeProfile>(`/theme-profiles/${id}`, {
        method: 'PATCH',
        body: { name: trimmed },
      });
      replaceInList(saved);
      return true;
    } catch (e) {
      error.value = humanError(e, 'Не удалось переименовать профиль', limit.value);
      return false;
    } finally {
      loading.value = false;
    }
  }

  /**
   * Удалить профиль. Активный → «чистые темы» (cookie снимается), фото файла
   * не удаляем: на него может ссылаться другой профиль.
   */
  async function removeProfile(id: number): Promise<boolean> {
    loading.value = true;
    error.value = null;
    try {
      await api.request(`/theme-profiles/${id}`, { method: 'DELETE' });
      profiles.value = (profiles.value ?? []).filter((profile) => profile.id !== id);
      if (activeId.value === id) {
        activeId.value = null;
        activeCookie.value = null;
      }
      if (draft.value?.profileId === id) clearDraft();
      return true;
    } catch (e) {
      error.value = humanError(e, 'Профиль не удалился — проверьте соединение', limit.value);
      return false;
    } finally {
      loading.value = false;
    }
  }

  /**
   * Загрузить фото фона: `POST /api/files` (multipart) → `{ fileId, url }`.
   *
   * Проверки до отправки (тип и размер) — чтобы не гонять 5 МБ по сети ради
   * `413`; сервер проверяет те же условия независимо. Ссылка — относительная
   * (`/api/files/stream?fileKey=...`): она не протухает, а доступ к файлу
   * закрывает JWT-cookie, которую браузер отправит сам.
   */
  async function uploadPhoto(file: File): Promise<ThemePhoto | null> {
    if (!PHOTO_TYPES.includes(file.type as (typeof PHOTO_TYPES)[number])) {
      error.value = 'Подойдёт PNG, JPEG или WebP';
      return null;
    }
    if (file.size > PHOTO_MAX_BYTES) {
      error.value = 'Файл больше 2 МБ — уменьшите фото';
      return null;
    }

    loading.value = true;
    error.value = null;
    try {
      const form = new FormData();
      form.append('file', file);
      const uploaded = await api.request<{ fileKey: string; fileId: number }>('/files', {
        method: 'POST',
        body: form,
      });
      return {
        fileId: uploaded.fileId,
        url: `/api/files/stream?fileKey=${encodeURIComponent(uploaded.fileKey)}`,
      };
    } catch (e) {
      error.value = humanError(e, 'Фото не загрузилось — проверьте соединение', limit.value);
      return null;
    } finally {
      loading.value = false;
    }
  }

  /** Убрать фото из настроек (сам файл остаётся на сервере). */
  function clearPhoto(): void {
    updateTune({ photo: null });
  }

  return {
    // состояние
    activeId,
    activeProfile,
    activeTune,
    effectiveTune,
    draft,
    dirty,
    density,
    profiles,
    limit,
    loading,
    error,
    isClean,
    // вид на странице
    htmlClasses,
    htmlStyle,
    backdrop,
    // список профилей
    loadProfiles,
    refresh,
    selectProfile,
    clearProfile,
    // сессия вида на устройстве
    resetThemeSession,
    // правки
    updateTune,
    patchTune,
    clearDraft,
    saveDraft,
    // профили
    createProfile,
    renameProfile,
    removeProfile,
    // фото
    uploadPhoto,
    clearPhoto,
  };
}
