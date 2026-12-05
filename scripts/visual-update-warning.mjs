/**
 * Предупреждение перед перезаписью визуальных эталонов.
 *
 * Используется в `npm run test:visual:update`: эталон — это «как приложение
 * выглядит сейчас», и молчаливая перезапись означает «принять любую правку вида,
 * включая случайную». Скрипт ничего не проверяет и ничего не блокирует — он
 * только печатает то, что нужно прочитать до нажатия Enter, и перечисляет файлы,
 * которые будут перезаписаны.
 *
 * Почему отдельный шаг, а не `echo` в npm-скрипте: нужен список эталонов
 * (читаем каталог) и одинаковый текст на любой ОС.
 */
import { readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_DIR = join(__dirname, '..', 'e2e', 'tests', 'design-visual.spec.ts-snapshots');

const snapshots = existsSync(SNAPSHOT_DIR)
  ? readdirSync(SNAPSHOT_DIR).filter((file) => file.endsWith('.png')).sort()
  : [];

console.warn('');
console.warn('⚠️  ОБНОВЛЕНИЕ ВИЗУАЛЬНЫХ ЭТАЛОНОВ (`npm run test:visual:update`)');
console.warn('    Новые картинки станут «правильным видом» — дальше тест будет требовать именно их.');
console.warn('    Делайте это только осознанно: после правки вида, а не чтобы «позеленить» тест.');
console.warn('    Перед коммитом посмотрите diff изображений (git diff --stat и сами .png).');
console.warn(
  snapshots.length
    ? `    Будет перезаписано файлов: ${snapshots.length}\n      ${snapshots.join('\n      ')}`
    : '    Эталонов пока нет — они будут созданы с нуля.',
);
console.warn('');
