/**
 * Shared TXT encoding test samples.
 *
 * KEEP IN SYNC: byte-identical copy at `web/test/helpers/text-encoding-samples.ts`
 * (checked by `server/test/text-encoding.test.ts`), so the server and the
 * client are tested on exactly the same bytes, just as they decode with exactly
 * the same rules.
 *
 * The bytes are produced by inverting `TextDecoder`: every one- and two-byte
 * sequence is decoded once and the result recorded, which yields the same
 * bytes `iconv -t <encoding>` would for these texts without a dependency.
 */

export type SampleEncoding = 'gb18030' | 'big5' | 'shift_jis' | 'euc-jp' | 'euc-kr' | 'utf-16le' | 'utf-16be';

export const SAMPLE_TEXTS = {
  simplified:
    '第一章 山雨欲来\n\n　　夜色渐深，城外的官道上只剩下一辆马车还在缓缓前行。赶车的老人眯着眼睛，望着远处若隐若现的灯火，' +
    '心里却总觉得有些不安。他已经在这条路上走了三十年，从来没有像今天这样，觉得四周安静得让人害怕。\n' +
    '　　“爷爷，我们什么时候能到？”车厢里传出一个少年的声音。\n' +
    '　　“快了，再过一个时辰就到城门了。”老人回答道，手中的鞭子却握得更紧了。\n',
  traditional:
    '第一章 山雨欲來\n\n　　夜色漸深，城外的官道上只剩下一輛馬車還在緩緩前行。趕車的老人瞇著眼睛，望著遠處若隱若現的燈火，' +
    '心裡卻總覺得有些不安。他已經在這條路上走了三十年，從來沒有像今天這樣，覺得四周安靜得讓人害怕。\n' +
    '　　「爺爺，我們什麼時候能到？」車廂裡傳出一個少年的聲音。\n' +
    '　　「快了，再過一個時辰就到城門了。」老人回答道，手中的鞭子卻握得更緊了。\n',
  japanese:
    '第一章　春の訪れ\n\n　その日の朝、私はいつもより早く目を覚ました。窓の外では小鳥たちが楽しそうに鳴いていて、' +
    '柔らかな光が部屋の中に差し込んでいた。\n「おはよう。今日はずいぶん早いのね」と母が台所から声をかけてきた。\n' +
    '　私は少し照れくさそうに笑って、テーブルの前に座った。今日は新しい学校に通う最初の日だ。\n',
  korean:
    '제1장 봄의 시작\n\n그날 아침, 나는 평소보다 일찍 눈을 떴다. 창밖에서는 작은 새들이 즐겁게 지저귀고 있었고, ' +
    '부드러운 햇살이 방 안으로 들어오고 있었다.\n"좋은 아침이야. 오늘은 꽤 일찍 일어났네." 어머니가 부엌에서 말씀하셨다.\n' +
    '나는 조금 쑥스럽게 웃으며 식탁 앞에 앉았다. 오늘은 새 학교에 가는 첫날이다.\n',
  english:
    'Chapter 1\n\nIt was a bright cold day in April, and the clocks were striking thirteen. ' +
    'The hallway smelt of boiled cabbage and old rag mats.\n',
} as const;

const tables = new Map<string, Map<string, number[]>>();

function tableFor(encoding: string): Map<string, number[]> {
  const cached = tables.get(encoding);
  if (cached) return cached;
  const table = new Map<string, number[]>();
  const record = (bytes: number[]): void => {
    let text: string;
    try {
      text = new TextDecoder(encoding, { fatal: true }).decode(new Uint8Array(bytes));
    } catch {
      return;
    }
    if (Array.from(text).length === 1 && !table.has(text)) table.set(text, bytes);
  };
  for (let byte = 0x80; byte <= 0xff; byte += 1) record([byte]);
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    for (let trail = 0x40; trail <= 0xfe; trail += 1) record([lead, trail]);
  }
  tables.set(encoding, table);
  return table;
}

/** `text` in `encoding`, without a BOM. Throws on a character the codec lacks. */
export function encodeSample(text: string, encoding: SampleEncoding): Uint8Array {
  const out: number[] = [];
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    for (let index = 0; index < text.length; index += 1) {
      const unit = text.charCodeAt(index);
      if (encoding === 'utf-16le') out.push(unit & 0xff, unit >> 8);
      else out.push(unit >> 8, unit & 0xff);
    }
    return new Uint8Array(out);
  }
  const table = tableFor(encoding);
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code < 0x80) {
      out.push(code);
      continue;
    }
    const bytes = table.get(char);
    if (!bytes) throw new Error(`${encoding} cannot encode ${char}`);
    out.push(...bytes);
  }
  return new Uint8Array(out);
}
