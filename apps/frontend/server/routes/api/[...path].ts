/**
 * Прокси /api/** → backend (Nest).
 *
 * Почему серверный роут, а не routeRules.proxy: routeRules выполняются на этапе
 * сборки, поэтому адрес backend «запекается» в бандл и NUXT_API_BASE на запуске
 * уже не действует. Здесь адрес читается из runtimeConfig в момент запроса —
 * один образ работает локально (127.0.0.1) и в Docker (backend:3001).
 *
 * Проксируются метод, заголовки (включая cookie) и тело; ответ — как есть.
 */
import { getRequestURL, proxyRequest } from 'h3';

export default defineEventHandler((event) => {
  const config = useRuntimeConfig(event);
  const apiBase = String(config.apiBase).replace(/\/$/, '');
  const url = getRequestURL(event);

  // /api/users?x=1 → {apiBase}/users?x=1
  const path = url.pathname.replace(/^\/api/, '');
  return proxyRequest(event, `${apiBase}${path}${url.search}`);
});
