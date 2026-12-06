import { useApi } from '~/composables/useApi';

/**
 * useAuth — аутентификация на httpOnly cookie (SSR-aware).
 *
 * Два cookie (ставит backend на /api/auth/login):
 *   - `auth_token`     — httpOnly JWT. Браузер отправляет его автоматически
 *     на /api-запросы (same-origin). На сервере (SSR) читается через useCookie
 *     (из заголовков). На КЛИЕНТЕ httpOnly cookie через useCookie НЕ виден —
 *     поэтому для UI-индикаторов используем второй cookie.
 *   - `auth_logged_in` — visible-флаг "1" (без секрета). Читается useCookie
 *     и на сервере, и на клиенте → источник «залогинен?» без сетевого запроса.
 *
 * `user` — реактивный state (useState, гидрируется из SSR). Заполняется
 * fetchUser (валидация через /api/auth/me — cookie отправляется автоматически).
 *
 * Bearer-auth обратно совместим — старые клиенты/e2e работают через заголовок.
 */
const TOKEN_COOKIE = 'auth_token';
const LOGGED_IN_COOKIE = 'auth_logged_in';

interface AuthUser {
  id: number;
  login: string;
  /** Роль приходит из GET /api/auth/me: по ней в оболочке показывается «Админка». */
  role?: 'admin' | 'user';
}

// Состояние — keyed-singleton через useState (один ref на ключ в рамках
// запроса/приложения). Создаётся ЛЕНИВО внутри useAuth(): вызывать Nuxt-
// композаблы на уровне модуля нельзя — нет Nuxt-контекста (SSR упадёт).

export function useAuth() {
  const user = useState<AuthUser | null>('auth:user', () => null);
  const loading = useState<boolean>('auth:loading', () => false);
  const error = useState<string | null>('auth:error', () => null);
  // httpOnly JWT — читается только на сервере (SSR). На клиенте всегда null
  // (httpOnly cookies не видны через document.cookie / useCookie).
  const token = useCookie<string | null>(TOKEN_COOKIE);
  // Visible-флаг «залогинен» — читается и на сервере, и на клиенте.
  const loggedInFlag = useCookie<string | null>(LOGGED_IN_COOKIE);

  const isAuthenticated = computed(
    () => !!user.value || loggedInFlag.value === '1',
  );

  // Админ определяется по роли из /auth/me. Пока пользователь не загружен, роль
  // неизвестна — пункт «Админка» просто не показывается (не мигаем им).
  const isAdmin = computed(() => user.value?.role === 'admin');

  const fetchUser = async () => {
    // Токен есть только на сервере (httpOnly). На клиенте полагаемся на то,
    // что браузер сам отправит cookie с /api-запросом. Поэтому проверяем
    // loggedInFlag (виден везде) — если его нет, запрос /me вернёт 401.
    if (import.meta.server && !token.value) {
      user.value = null;
      return null;
    }
    if (import.meta.client && loggedInFlag.value !== '1') {
      user.value = null;
      return null;
    }
    try {
      user.value = await useApi().request<AuthUser>('/auth/me');
      return user.value;
    } catch {
      user.value = null;
      return null;
    }
  };

  const login = async (data: { login: string; password: string }) => {
    loading.value = true;
    error.value = null;
    // Композабл вида создаём **до** сетевых `await`: `useState`/`useCookie`
    // требуют Nuxt-контекста, а после запроса он на клиенте может быть потерян.
    const theme = useThemeProfile();
    try {
      // /api/auth/login ставит httpOnly auth_token + visible auth_logged_in.
      await useApi().request('/auth/login', { method: 'POST', body: data });
      // useCookie на клиенте не авто-обновляется из Set-Cookie ответа —
      // синхронизируем флаг вручную (browser уже хранит cookie; пишем то же).
      if (import.meta.client) {
        loggedInFlag.value = '1';
      }
      await fetchUser();
      // Профили вида принадлежат пользователю: список в памяти и черновик могли
      // остаться от прошлого аккаунта на этом устройстве. Активный id (cookie
      // `theme_profile`) оставляем — свой профиль вернётся сам, а чужой или
      // удалённый отфильтрует `activeProfile` (настройки берутся из списка).
      // Список ждём до возврата: иначе первый кадр после входа — «чистые темы»
      // с мигающим видом (вспышка на пустом месте).
      theme.resetThemeSession({ keepActive: true });
      await theme.loadProfiles(true);
      return true;
    } catch (e: any) {
      error.value = e?.data?.message || 'Ошибка входа';
      return false;
    } finally {
      loading.value = false;
    }
  };

  const logout = async () => {
    // Сброс темы нужен и при выходе, и при ошибке выхода (сервер мог не ответить):
    // cookie `theme_profile`/`theme_draft` — общие на браузер, поэтому без сброса
    // следующий аккаунт получил бы вид предыдущего. Композабл читает cookie/state,
    // поэтому создаём его **до** `await` (см. комментарий в `login`).
    const theme = useThemeProfile();
    try {
      await useApi().request('/auth/logout', { method: 'POST' });
    } catch {
      // ignore — чистим локально в любом случае
    }
    if (import.meta.client) {
      loggedInFlag.value = null;
    }
    user.value = null;
    theme.resetThemeSession();
    if (import.meta.client) {
      navigateTo('/login');
    }
  };

  return {
    token,
    loggedInFlag,
    user,
    loading,
    error,
    isAuthenticated,
    isAdmin,
    login,
    logout,
    fetchUser,
  };
}