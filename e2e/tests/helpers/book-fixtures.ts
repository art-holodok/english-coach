/**
 * Фикстуры книг для e2e-тестов чтения (EPUB/FB2) — собираются в памяти.
 *
 * Почему не готовые файлы в `e2e/fixtures/`: EPUB — это zip, а бинарник в
 * репозитории тяжело ревьюить и легко «поправить» руками так, что тест начнёт
 * падать по непонятной причине. Здесь книга — несколько строк разметки, видно
 * ровно то, что парсится.
 *
 * Zip пишется вручную (только store, без сжатия): это ~50 строк и никакой
 * зависимости от `fflate`/`archiver` из бэкенда, у e2e-пакета своих зависимостей
 * нет. `mimetype` кладём первой записью без сжатия — как требует спецификация
 * EPUB, поэтому файл пригоден и для ручной проверки в читалке на телефоне.
 */

/** Текст первой главы — им же проверяем содержимое в читалке. */
export const CHAPTER_ONE_TITLE = 'The First Chapter';
export const CHAPTER_ONE_TEXT = 'First chapter paragraph for the e2e reading test.';
export const CHAPTER_TWO_TITLE = 'The Second Chapter';
export const CHAPTER_TWO_TEXT = 'Second chapter paragraph for the e2e reading test.';
export const FB2_SECTION_ONE_TITLE = 'FB2 First Section';
export const FB2_SECTION_ONE_TEXT = 'First fb2 paragraph for the e2e reading test.';
export const FB2_SECTION_TWO_TITLE = 'FB2 Second Section';
export const FB2_SECTION_TWO_TEXT = 'Second fb2 paragraph for the e2e reading test.';

/**
 * Текст главы для проверки «слово в контексте».
 *
 * Четыре предложения — четыре слова, каждое гарантированно есть в офлайн-словаре
 * koreader-dicts en-ru (`wielded` приходит через словоформу `.syn` → `wield`,
 * остальные — точными headword'ами). Каждое слово стоит в своём предложении,
 * поэтому контекст, который читалка сохранит в `lexemes.context`, детерминирован
 * и равен этому предложению целиком.
 *
 * Наличие слов в словаре проверяет `helpers/dict-fixtures.ts`: если артефакта
 * нет или версия словаря другая, сценарий пропускается, а не падает.
 */
export const LOOKUP_SENTENCES: ReadonlyArray<{ word: string; sentence: string }> = [
  { word: 'wielded', sentence: 'The old king wielded his sword with care.' },
  { word: 'geese', sentence: 'A flock of geese crossed the road at dawn.' },
  { word: 'chapter', sentence: 'The final chapter began with a quiet song.' },
  { word: 'book', sentence: 'The open book lay on the wooden table.' },
];

/** Все предложения подряд одним абзацем — текст главы для UI-сценария. */
export const LOOKUP_CHAPTER_TEXT = LOOKUP_SENTENCES.map((item) => item.sentence).join(' ');

/** Таблица CRC32 (IEEE) — нужна в заголовках zip, тащить ради неё пакет незачем. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  /** Путь внутри архива (`META-INF/container.xml`). */
  name: string;
  /** Содержимое: строка кодируется в UTF-8. */
  data: string | Buffer;
}

/**
 * Собирает zip-архив без сжатия (store).
 *
 * Даты фиксированы (1980-01-01 00:00) — одинаковый вход даёт одинаковые байты,
 * поэтому файл детерминирован и не зависит от часов машины.
 */
export function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // сигнатура локального заголовка
    local.writeUInt16LE(20, 4); // версия распаковки (2.0)
    local.writeUInt16LE(0x0800, 6); // флаг: имена в UTF-8
    local.writeUInt16LE(0, 8); // метод 0 = store
    local.writeUInt16LE(0, 10); // время
    local.writeUInt16LE(0x0021, 12); // дата 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); // размер в архиве
    local.writeUInt32LE(data.length, 22); // исходный размер
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // сигнатура центрального заголовка
    central.writeUInt16LE(20, 4); // версия создателя
    central.writeUInt16LE(20, 6); // версия распаковки
    central.writeUInt16LE(0x0800, 8); // флаг: имена в UTF-8
    central.writeUInt16LE(0, 10); // метод 0 = store
    central.writeUInt16LE(0, 12); // время
    central.writeUInt16LE(0x0021, 14); // дата 1980-01-01
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // номер диска
    central.writeUInt16LE(0, 36); // внутренние атрибуты
    central.writeUInt32LE(0, 38); // внешние атрибуты
    central.writeUInt32LE(offset, 42); // смещение локального заголовка

    locals.push(local, name, data);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }

  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // сигнатура EOCD
  eocd.writeUInt16LE(0, 4); // номер диска
  eocd.writeUInt16LE(0, 6); // диск с центральным каталогом
  eocd.writeUInt16LE(entries.length, 8); // записей на диске
  eocd.writeUInt16LE(entries.length, 10); // всего записей
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16); // смещение центрального каталога
  eocd.writeUInt16LE(0, 20); // комментарий

  return Buffer.concat([...locals, centralDir, eocd]);
}

export interface BookFixtureOptions {
  /** Название книги — в тестах делаем уникальным на прогон. */
  title: string;
  /** Автор (проверяем, что метаданные доехали до библиотеки). */
  author?: string;
  /**
   * Тексты глав вместо стандартных.
   *
   * Нужны сценариям, где важно конкретное содержимое: «слово в контексте»
   * ищет в словаре слова из текста, поэтому фикстура собирается под них.
   * Заголовки глав при этом не меняются.
   */
  chapterTexts?: { first?: string; second?: string };
}

/** XHTML-документ главы: заголовок в `<h1>` (парсер берёт из него имя главы). */
function xhtmlDocument(title: string, heading: string, paragraph: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
  </head>
  <body>
    <h1>${heading}</h1>
    <p>${paragraph}</p>
  </body>
</html>
`;
}

/**
 * Минимальный валидный EPUB 2: mimetype → container.xml → OPF → две главы.
 *
 * Оглавление (`nav.xhtml` с `properties="nav"`) есть намеренно: парсер обязан
 * пропустить его и отдать ровно две главы в порядке spine, а не «первую главу
 * из списка ссылок».
 */
export function buildEpubBook({
  title,
  author = 'E2E Author',
  chapterTexts = {},
}: BookFixtureOptions): Buffer {
  const firstText = chapterTexts.first ?? CHAPTER_ONE_TEXT;
  const secondText = chapterTexts.second ?? CHAPTER_TWO_TEXT;

  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>
`;

  const opf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>${title}</dc:title>
    <dc:creator>${author}</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">urn:uuid:e2e-reading-fixture</dc:identifier>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="chapter1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="chapter2" href="chapter2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="chapter1"/>
    <itemref idref="chapter2"/>
  </spine>
</package>
`;

  const nav = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head>
    <meta charset="utf-8" />
    <title>Contents</title>
  </head>
  <body>
    <nav epub:type="toc">
      <ol>
        <li><a href="chapter1.xhtml">${CHAPTER_ONE_TITLE}</a></li>
        <li><a href="chapter2.xhtml">${CHAPTER_TWO_TITLE}</a></li>
      </ol>
    </nav>
  </body>
</html>
`;

  return buildZip([
    // mimetype строго первой записью и без сжатия — требование спецификации EPUB.
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: 'META-INF/container.xml', data: container },
    { name: 'OEBPS/content.opf', data: opf },
    { name: 'OEBPS/nav.xhtml', data: nav },
    { name: 'OEBPS/chapter1.xhtml', data: xhtmlDocument(CHAPTER_ONE_TITLE, CHAPTER_ONE_TITLE, firstText) },
    { name: 'OEBPS/chapter2.xhtml', data: xhtmlDocument(CHAPTER_TWO_TITLE, CHAPTER_TWO_TITLE, secondText) },
  ]);
}

/** Короткий FB2: метаданные + две секции (каждая секция = глава). */
export function buildFb2Book({ title, author = 'E2E Author' }: BookFixtureOptions): Buffer {
  const [firstName, ...rest] = author.split(' ');
  const lastName = rest.join(' ');

  const xml = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">
  <description>
    <title-info>
      <book-title>${title}</book-title>
      <author>
        <first-name>${firstName}</first-name>
        <last-name>${lastName}</last-name>
      </author>
      <lang>en</lang>
    </title-info>
  </description>
  <body>
    <section>
      <title><p>${FB2_SECTION_ONE_TITLE}</p></title>
      <p>${FB2_SECTION_ONE_TEXT}</p>
    </section>
    <section>
      <title><p>${FB2_SECTION_TWO_TITLE}</p></title>
      <p>${FB2_SECTION_TWO_TEXT}</p>
    </section>
  </body>
</FictionBook>
`;

  return Buffer.from(xml, 'utf8');
}

/**
 * «Битый архив»: расширение `.epub`, но внутри не zip.
 *
 * Первые байты похожи на локальный заголовок zip — файл проходит определениe
 * формата по расширению и падает уже на распаковке (`bad_archive`), а не на
 * проверке типа.
 */
export function buildBrokenEpub(): Buffer {
  return Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from('this is definitely not a zip archive', 'latin1'),
  ]);
}

/** Текстовый файл — неподдерживаемый формат (`unsupported_format`). */
export function buildPlainTextBook(): Buffer {
  return Buffer.from('Just a plain text book, not EPUB and not FB2.\n', 'utf8');
}
