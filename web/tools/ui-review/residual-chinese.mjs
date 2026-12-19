/**
 * Which Chinese in a piece of visible interface text is not fixture data.
 *
 * The English review allows Chinese only where the page shows a value an API
 * response carried (a book title, an author, a media name). The match runs one
 * way: a whole data value must appear inside the text, and is cut out of it;
 * whatever Chinese is left is interface wording that missed translation. Matching
 * the other way (the text's Chinese inside some data value) would let a data
 * value such as 历史版本 excuse a stray 历史 label.
 */
const CJK = /[一-鿿]/;
const CJK_RUNS = /[一-鿿]+/g;

/** @param {string} text @param {Iterable<string>} data @returns {string[]} the runs no data value accounts for */
export function residualChinese(text, data) {
  if (!CJK.test(text)) return [];
  let rest = text;
  const values = [...data].filter((value) => CJK.test(value) && text.includes(value));
  // Longest first, so a title is cut whole before a shorter value inside it.
  for (const value of values.sort((a, b) => b.length - a.length)) rest = rest.split(value).join('\u0000');
  return [...rest.matchAll(CJK_RUNS)].map((match) => match[0]);
}

/** The Chinese-bearing strings of a parsed JSON body (values only, not keys). */
export function chineseStrings(value, into = new Set()) {
  if (typeof value === 'string') {
    if (CJK.test(value)) into.add(value);
  } else if (Array.isArray(value)) for (const item of value) chineseStrings(item, into);
  else if (value && typeof value === 'object') for (const item of Object.values(value)) chineseStrings(item, into);
  return into;
}
