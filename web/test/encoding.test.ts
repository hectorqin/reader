import { describe, expect, it } from 'vitest';
import { decodeText, isValidUtf8 } from '../src/formats/text-encoding.ts';
import { big5Bytes, gb18030Bytes, utf8 } from './helpers/fixtures.ts';
import { encodeSample, SAMPLE_TEXTS, type SampleEncoding } from './helpers/text-encoding-samples.ts';
import { loadTxt } from '../src/formats/txt.ts';

/**
 * Encoding detection is the difference between a readable TXT and a screen of
 * replacement characters, and it is the one place where a wrong guess is
 * silently catastrophic rather than merely inconvenient.
 */

describe('UTF-8 validation', () => {
  it('accepts ASCII and multi-byte UTF-8', () => {
    expect(isValidUtf8(utf8('plain ascii'))).toBe(true);
    expect(isValidUtf8(utf8('中文混排 with English'))).toBe(true);
    expect(isValidUtf8(utf8('日本語のテキスト'))).toBe(true);
    expect(isValidUtf8(utf8('emoji 🎉 and combining é'))).toBe(true);
  });

  it('rejects an overlong encoding, which a naive decoder would accept', () => {
    // 0xC0 0xAF is an overlong encoding of '/'. Accepting it is the classic way
    // a validator becomes a security hole in a path-handling context.
    expect(isValidUtf8(new Uint8Array([0xc0, 0xaf]))).toBe(false);
  });

  it('rejects a lone continuation byte and a truncated sequence', () => {
    expect(isValidUtf8(new Uint8Array([0x80]))).toBe(false);
    expect(isValidUtf8(new Uint8Array([0xe4, 0xb8]))).toBe(false);
  });

  it('rejects a surrogate code point encoded in UTF-8', () => {
    // ED A0 80 encodes U+D800, which is not a valid scalar value.
    expect(isValidUtf8(new Uint8Array([0xed, 0xa0, 0x80]))).toBe(false);
  });
});

describe('decodeText', () => {
  it('strips a UTF-8 BOM so it does not leak into the first chapter title', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...utf8('第一章')]);
    const result = decodeText(bytes);
    expect(result.text).toBe('第一章');
    expect(result.text.charCodeAt(0)).not.toBe(0xfeff);
    expect(result.guessed).toBe(false);
  });

  it('detects UTF-16LE from its BOM', () => {
    const le = new Uint8Array([0xff, 0xfe, 0x2d, 0x4e]);
    const result = decodeText(le);
    expect(result.encoding).toBe('utf-16le');
    expect(result.text).toBe('中');
  });

  it('decodes valid UTF-8 without guessing', () => {
    const result = decodeText(utf8('第三章 风起'));
    expect(result.text).toBe('第三章 风起');
    expect(result.guessed).toBe(false);
  });

  it('falls back to GB18030 when the bytes are not valid UTF-8', () => {
    const bytes = gb18030Bytes('第一章 起始');
    // Guard the premise: if these bytes happened to be valid UTF-8 the test
    // would pass without exercising the fallback at all.
    expect(isValidUtf8(bytes)).toBe(false);
    const result = decodeText(bytes);
    expect(result.text).toBe('第一章 起始');
    expect(result.encoding).toBe('gb18030');
    expect(result.guessed).toBe(true);
  });

  it('marks the result as guessed so the UI can offer an override', () => {
    const result = decodeText(gb18030Bytes('测试'));
    expect(result.guessed).toBe(true);
  });

  it('chooses Big5 over GB18030 when GB18030 produces damage and Big5 does not', () => {
    // The whole reason the two candidates are scored instead of tried in order:
    // these bytes also decode "successfully" as GB18030, so a fixed order would
    // never reach Big5.
    const bytes = big5Bytes('第一章 測試內容這是一段中文文本用來判斷亂碼');
    expect(isValidUtf8(bytes)).toBe(false);
    // Guard the premise of the test: GB18030 does decode them without throwing.
    expect(new TextDecoder('gb18030').decode(bytes)).not.toBe('');
    const result = decodeText(bytes);
    expect(result.encoding).toBe('big5');
    expect(result.text).toBe('第一章 測試內容這是一段中文文本用來判斷亂碼');
    expect(result.guessed).toBe(true);
  });

  it('still prefers GB18030 for Simplified bytes, which also decode as Big5', () => {
    // The other half of the same overlap: Simplified GB18030 bytes are accepted
    // by the Big5 decoder too, and are only distinguishable by the damage they
    // produce there. If the scoring were wrong in the other direction the
    // majority of Chinese TXT libraries would break.
    const bytes = gb18030Bytes('第一章 起始');
    const result = decodeText(bytes);
    expect(result.encoding).toBe('gb18030');
    expect(result.text).toBe('第一章 起始');
  });

  it('marks the result as guessed so the UI can offer an override', () => {
    const result = decodeText(gb18030Bytes('测试'));
    expect(result.guessed).toBe(true);
  });

  it('always returns something for undecodable bytes rather than throwing', () => {
    const garbage = new Uint8Array([0x81, 0x82, 0x83, 0xff, 0xfe, 0x00]);
    const result = decodeText(garbage);
    expect(typeof result.text).toBe('string');
  });
});

/**
 * The same samples the server is tested on (`server/test/text-encoding.test.ts`):
 * the client decodes downloaded and offline books itself, and must reach the
 * same answer the server split the chapters with.
 */
describe('decodeText across encodings (#751)', () => {
  const cases: Array<[keyof typeof SAMPLE_TEXTS, SampleEncoding]> = [
    ['simplified', 'gb18030'],
    ['traditional', 'big5'],
    ['japanese', 'shift_jis'],
    ['japanese', 'euc-jp'],
    ['korean', 'euc-kr'],
    ['simplified', 'utf-16le'],
    ['traditional', 'utf-16be'],
    ['english', 'utf-16le'],
    ['english', 'utf-16be'],
  ];
  for (const [sample, encoding] of cases) {
    it(`detects ${sample} text in ${encoding} without a BOM`, () => {
      const result = decodeText(encodeSample(SAMPLE_TEXTS[sample], encoding));
      expect(result.encoding).toBe(encoding);
      expect(result.text).toBe(SAMPLE_TEXTS[sample]);
      expect(result.guessed).toBe(true);
    });
  }

  it('honours and strips a UTF-16BE BOM', () => {
    const result = decodeText(new Uint8Array([0xfe, 0xff, ...encodeSample('第一章', 'utf-16be')]));
    expect(result.encoding).toBe('utf-16be');
    expect(result.text).toBe('第一章');
    expect(result.guessed).toBe(false);
  });

  it('decodes GBK files exactly as a plain GB18030 decode would (regression)', () => {
    for (const text of [
      SAMPLE_TEXTS.simplified,
      SAMPLE_TEXTS.traditional,
      SAMPLE_TEXTS.japanese,
      '第一章 起始',
      '测试',
      '若隐', // C8 F4 D2 FE: also two common-looking characters in EUC-JP
      '回答',
      '若隐若现的',
      '等固定版', // reads as 된미땍경 in EUC-KR: GB2312 and EUC-KR share a layout
      '首页介',
      '辑（均带',
      '具栏、目',
      '撤销旧',
      '看守です', // Japanese written by a GB tool: EUC-JP would read 心便です
      '柔らかな光',
      'これは测试です',
    ]) {
      const bytes = encodeSample(text, 'gb18030');
      const result = decodeText(bytes);
      expect(result.encoding).toBe('gb18030');
      expect(result.text).toBe(new TextDecoder('gb18030').decode(bytes));
    }
  });

  const shortCases: Array<[string, SampleEncoding]> = [
    ['こんにちは', 'shift_jis'],
    ['この本', 'shift_jis'],
    ['その日の朝、私は', 'shift_jis'],
    ['안녕하세요', 'euc-kr'],
    ['감사합니다', 'euc-kr'],
    ['그날 아침, 나는 평소보다 일찍 눈을 떴다.', 'euc-kr'],
    ['日本語です', 'euc-jp'], // kana identical in GB18030; GB reads the kanji as 泣塑胳
    ['私は学生です', 'euc-jp'],
    ['我們來說', 'big5'],
    ['第一章 測試內容這是一段', 'big5'],
  ];
  for (const [text, encoding] of shortCases) {
    it(`still detects short ${encoding} text (under 48 high bytes): ${text}`, () => {
      const bytes = encodeSample(text, encoding);
      expect(bytes.filter((byte) => byte >= 0x80).length).toBeLessThan(48);
      const result = decodeText(bytes);
      expect(result.encoding).toBe(encoding);
      expect(result.text).toBe(text);
    });
  }

  it('reads short pure-kana EUC-JP correctly (its kana bytes are the same in GB18030)', () => {
    expect(decodeText(encodeSample('こんにちは', 'euc-jp')).text).toBe('こんにちは');
  });

  it('lets a manual encoding override the detection', () => {
    const bytes = encodeSample(SAMPLE_TEXTS.japanese, 'shift_jis');
    expect(loadTxt({ bytes, bookId: 'b', fileName: 'a.txt' }).encoding).toBe('shift_jis');
    const forced = loadTxt({ bytes, bookId: 'b', fileName: 'a.txt' }, { encoding: 'gb18030' });
    expect(forced.encoding).toBe('gb18030');
    expect(forced.encodingGuessed).toBe(false);
  });
});
