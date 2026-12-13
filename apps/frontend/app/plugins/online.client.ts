/**
 * online.client — держит `useOnline()` в актуальном состоянии (только браузер).
 *
 * Почему плагин, а не `onMounted` на экране: офлайн-режим нужен не одному
 * экрану, а событие `online` может прийти в любой момент (в том числе пока
 * открыт `/cards`). Плагин вешает слушатели один раз, а composable читает
 * `useState` — без дублей обработчиков при каждом переходе.
 *
 * `navigator.onLine` — грубый сигнал (он про «есть интерфейс», а не про
 * доступность сервера), поэтому он не отменяет проверку ошибок сети: офлайн-
 * экран дополнительно падает в снимок из IndexedDB и при живом `onLine`.
 */
export default defineNuxtPlugin(() => {
  const online = useState<boolean>('online', () => true);

  const update = (): void => {
    online.value = navigator.onLine;
  };

  // Сразу после гидрации — фактическое состояние (плагин клиентский).
  update();

  window.addEventListener('online', update);
  window.addEventListener('offline', update);
});
