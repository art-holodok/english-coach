/**
 * Русское согласование числа с существительным — одно правило на всё приложение.
 *
 * «1 слово / 2 слова / 5 слов» и «1 глава / 2 главы / 5 глав» считаются
 * одинаково, чтобы формы не разъезжались между экранами.
 */
export function pluralRu(count: number, one: string, few: string, many: string): string {
  const abs = Math.abs(Math.trunc(count));
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
  return many;
}
