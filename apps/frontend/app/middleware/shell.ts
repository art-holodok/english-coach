import { useAuth } from '~/composables/useAuth';

/**
 * middleware/shell — включает оболочку приложения (`layouts/app.vue`) для того,
 * кто уже вошёл. Гость на тех же страницах видит прежний публичный вид.
 *
 * Работает и на сервере (SSR), и на клиенте: на сервере авторизация видна по
 * httpOnly-cookie `auth_token`, на клиенте — по видимому флагу `auth_logged_in`
 * (та же логика, что в `middleware/auth.ts`, секрета в флаге нет).
 *
 * Лейаут задаётся middleware, а не страницей: один и тот же маршрут (`/`,
 * `/design`) должен выглядеть по-разному до и после входа.
 *
 * Пользователя дозагружаем здесь же (`/api/auth/me`): оболочке нужны логин и
 * роль — без них в рейле не будет ни имени, ни пункта «Админка». Ошибка загрузки
 * (протухшая cookie) значит «не вошёл» — остаётся публичный вид.
 */
export default defineNuxtRouteMiddleware(async () => {
  const { token, loggedInFlag, user, fetchUser } = useAuth();

  const hasSignal = import.meta.server
    ? !!token.value
    : loggedInFlag.value === '1';

  if (!hasSignal && !user.value) return;

  if (!user.value) {
    await fetchUser();
  }

  if (user.value) {
    setPageLayout('app');
  }
});
