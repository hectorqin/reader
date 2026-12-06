import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodeTextBuffer } from '../src/indexer/formats/text.ts';
import { SAMPLE_BYTES } from '../src/indexer/formats/text-encoding.ts';
import { encodeSample, SAMPLE_TEXTS, type SampleEncoding } from './helpers/text-encoding-samples.ts';

/**
 * TXT encoding detection (#751). A wrong guess is silently catastrophic — the
 * whole book is mojibake — so every supported encoding has a real-prose sample,
 * and Simplified-Chinese GBK, which is most of the libraries in the wild, is
 * pinned to decode exactly as it always has.
 */

const buf = (bytes: Uint8Array): Buffer => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

describe('TXT encoding detection', () => {
  const cases: Array<[keyof typeof SAMPLE_TEXTS, SampleEncoding]> = [
    ['simplified', 'gb18030'],
    ['traditional', 'big5'],
    ['japanese', 'shift_jis'],
    ['japanese', 'euc-jp'],
    ['korean', 'euc-kr'],
    ['simplified', 'utf-16le'],
    ['simplified', 'utf-16be'],
    ['japanese', 'utf-16le'],
    ['korean', 'utf-16be'],
    ['english', 'utf-16le'],
    ['english', 'utf-16be'],
  ];
  for (const [sample, encoding] of cases) {
    test(`${sample} text in ${encoding} without a BOM is detected`, () => {
      const result = decodeTextBuffer(buf(encodeSample(SAMPLE_TEXTS[sample], encoding)));
      assert.equal(result.encoding, encoding);
      assert.equal(result.text, SAMPLE_TEXTS[sample]);
      assert.equal(result.guessed, true);
    });
  }

  test('a UTF-16BE BOM is honoured and stripped', () => {
    const bytes = Buffer.concat([Buffer.from([0xfe, 0xff]), buf(encodeSample('第一章 起风了', 'utf-16be'))]);
    const result = decodeTextBuffer(bytes);
    assert.equal(result.encoding, 'utf-16be');
    assert.equal(result.text, '第一章 起风了');
    assert.equal(result.guessed, false);
  });

  test('valid UTF-8 Japanese and Korean stay UTF-8', () => {
    for (const text of [SAMPLE_TEXTS.japanese, SAMPLE_TEXTS.korean, SAMPLE_TEXTS.traditional]) {
      const result = decodeTextBuffer(Buffer.from(text, 'utf8'));
      assert.equal(result.encoding, 'utf-8');
      assert.equal(result.text, text);
    }
  });

  test('GBK/GB18030 files decode exactly as before (regression)', () => {
    // The previous rule was "not UTF-8 → GB18030". Every GB18030 input below
    // must still come out byte-for-byte the same as a plain GB18030 decode.
    const inputs = [
      SAMPLE_TEXTS.simplified,
      SAMPLE_TEXTS.traditional, // Traditional characters written by a GBK tool
      SAMPLE_TEXTS.japanese, // GB18030 encodes kana too
      SAMPLE_TEXTS.simplified.repeat(400), // larger than the sample window
      'Chapter 1 第一章 hello world 测试 iPhone 15 Pro Max\n'.repeat(20) + SAMPLE_TEXTS.simplified,
      '第一章 起始',
      '测试',
      '若隐', // C8 F4 D2 FE: also "飛咨" in EUC-JP, two common-looking characters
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
      '龘靐齉齾爩鱻麤龗灪吁丌卅屮'.repeat(5),
    ];
    for (const text of inputs) {
      const bytes = buf(encodeSample(text, 'gb18030'));
      const result = decodeTextBuffer(bytes);
      assert.equal(result.encoding, 'gb18030', text.slice(0, 20));
      assert.equal(result.text, new TextDecoder('gb18030').decode(bytes));
      assert.equal(result.text, text);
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
    test(`short ${encoding} text (under 48 high bytes) is still detected: ${text}`, () => {
      const bytes = buf(encodeSample(text, encoding));
      assert.ok(bytes.filter((byte) => byte >= 0x80).length < 48);
      const result = decodeTextBuffer(bytes);
      assert.equal(result.encoding, encoding);
      assert.equal(result.text, text);
    });
  }

  test('short pure-kana EUC-JP reads correctly (its kana bytes are the same in GB18030)', () => {
    const result = decodeTextBuffer(buf(encodeSample('こんにちは', 'euc-jp')));
    assert.equal(result.text, 'こんにちは');
  });

  test('every short slice of GB18030 Chinese and Japanese prose decodes as before (regression)', () => {
    // A few characters are a few characters' luck in any score; the minimum
    // evidence rules must keep every one of these on the old answer —
    // including Japanese written in GB18030, whose kana EUC-JP shares.
    const chars = Array.from(SAMPLE_TEXTS.simplified + SAMPLE_TEXTS.japanese);
    for (const length of [1, 2, 3, 4, 5, 6, 8, 12, 16, 24, 40]) {
      for (let start = 0; start + length <= chars.length; start += 1) {
        const text = chars.slice(start, start + length).join('');
        const bytes = buf(encodeSample(text, 'gb18030'));
        // The old rule, verbatim: strict UTF-8 if it decodes (`一` is D2 BB,
        // which happens to be valid UTF-8), otherwise GB18030.
        let expected: string;
        try {
          expected = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        } catch {
          expected = new TextDecoder('gb18030').decode(bytes);
        }
        assert.equal(decodeTextBuffer(bytes).text, expected, text);
      }
    }
  });

  test('only the first window decides: bytes after it do not change the guess', () => {
    const head = buf(encodeSample(SAMPLE_TEXTS.traditional.repeat(200), 'big5'));
    assert.ok(head.length > SAMPLE_BYTES);
    const tail = buf(encodeSample(SAMPLE_TEXTS.simplified.repeat(200), 'gb18030'));
    assert.equal(decodeTextBuffer(Buffer.concat([head, tail])).encoding, 'big5');
  });

  test('binary data is never called UTF-16 and never throws', () => {
    let seed = 1;
    const random = Buffer.alloc(8192, 0).map(() => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed >>> 24;
    });
    const zeros = Buffer.alloc(4096, 0);
    for (const bytes of [random, zeros, Buffer.from([0x81, 0x82, 0x83, 0xff, 0xfe, 0x00])]) {
      const result = decodeTextBuffer(bytes);
      assert.equal(typeof result.text, 'string');
      assert.notEqual(result.encoding, 'utf-16le');
      assert.notEqual(result.encoding, 'utf-16be');
    }
  });

  test('server and web share the same detection rules and samples', () => {
    const read = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
    assert.equal(
      read('../src/indexer/formats/text-encoding.ts'),
      read('../../web/src/formats/text-encoding.ts'),
      'server/src/indexer/formats/text-encoding.ts and web/src/formats/text-encoding.ts must be identical',
    );
    assert.equal(
      read('./helpers/text-encoding-samples.ts'),
      read('../../web/test/helpers/text-encoding-samples.ts'),
      'the encoding test samples must be identical on both sides',
    );
  });
});
