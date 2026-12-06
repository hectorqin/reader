/**
 * Encoding detection for plain-text books.
 *
 * KEEP IN SYNC: this file exists twice, byte for byte —
 * `web/src/formats/text-encoding.ts` and `server/src/indexer/formats/text-encoding.ts`.
 * The server and the client are separate build targets with no shared module,
 * and a TXT the server splits into chapters with one encoding while the client
 * decodes it with another is a book whose table of contents points at the
 * wrong text. A server test compares the two files, so edit one and copy it.
 *
 * This is not a nicety. A large share of Chinese and Japanese TXT libraries on
 * a NAS were produced by desktop tools in the 2000s and are GB18030, Big5 or
 * Shift_JIS (and some Windows tools wrote UTF-16), with no declaration.
 * Decoding those with the wrong codec produces a wall of mojibake — the file
 * becomes unreadable rather than slightly wrong.
 *
 * The order of decisions, and why:
 *
 * 1. **A byte order mark is trusted outright.** It is an explicit declaration.
 *
 * 2. **UTF-16 without a BOM, by its NUL bytes.** Latin text, digits, spaces and
 *    line breaks in UTF-16 are `xx 00` (LE) or `00 xx` (BE), so one byte
 *    position is full of zeros and the other almost never is. This runs before
 *    the UTF-8 check because NUL is valid UTF-8 — ASCII-heavy UTF-16 would
 *    otherwise "pass" as UTF-8 and render as spaced-out garbage. Binary data
 *    has zeros at both positions and is rejected by the balance requirement.
 *
 * 3. **Strict UTF-8.** A byte sequence that decodes as strict UTF-8 is by
 *    construction almost never legacy CJK text, so the check is reliable in
 *    the direction that matters. Every legacy codec is considered only after
 *    it fails.
 *
 * 4. **Among the legacy codecs, pick the decode that reads best.** GB18030,
 *    Big5, Shift_JIS and EUC-KR overlap heavily: the same bytes usually decode
 *    *successfully* under several of them, so "try A, then B" never reaches B.
 *    Each candidate decodes a sample and is scored on what real text looks
 *    like — the most frequent Chinese characters (Simplified and Traditional),
 *    kana for Japanese, the most frequent Hangul syllables for Korean — minus
 *    the damage a wrong codec leaves (replacement and private-use characters,
 *    control codes). UTF-16 without NULs (pure CJK prose) competes here too.
 *    GB18030 wins unless another candidate is clearly better, because it is
 *    what the overwhelming majority of these files are; a Simplified-Chinese
 *    GBK file must decode exactly as it did before this scoring existed.
 *
 * Only the first {@link SAMPLE_BYTES} are examined, so a 20 MB novel costs a
 * handful of 64 KB decodes before the one full decode.
 */

export type TextEncodingName =
  'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030' | 'big5' | 'shift_jis' | 'euc-jp' | 'euc-kr';

export interface DecodedText {
  text: string;
  encoding: TextEncodingName;
  /** True when the chosen encoding is a guess rather than a declaration or valid UTF-8. */
  guessed: boolean;
}

/** How much of the file the heuristics look at. */
export const SAMPLE_BYTES = 64 * 1024;

/**
 * UTF-16 by NUL bytes: the share of code units whose high byte is zero must be
 * at least this, and the share whose low byte is zero at most
 * {@link UTF16_NUL_MAX_OTHER}. Prose in any Latin script clears the first bar
 * by a mile (most code units are ASCII); CJK prose often does not, and is left
 * to the scoring below.
 */
const UTF16_NUL_MIN = 0.2;
const UTF16_NUL_MAX_OTHER = 0.02;
/** Fewer code units than this and the NUL ratio means nothing. */
const UTF16_MIN_UNITS = 8;

/**
 * How much better than GB18030 another legacy candidate has to score to be
 * chosen. Scores are a share of characters, so 0.1 is "one in ten characters
 * reads better". GB18030 is the majority answer and must not lose a coin toss.
 */
const PREFER_GB18030_MARGIN = 0.1;

/**
 * Below this many bytes ≥ 0x80 (roughly two per CJK character) a sample is
 * "short", and a clean GB18030 decode is only overruled by script-specific
 * evidence: kana or common Hangul, which a wrong codec does not produce by
 * luck. Common-Han hits are not enough here — over a few characters they are
 * coincidence: `若隐` (C8 F4 D2 FE) reads as `飛咨` in EUC-JP and `首页介` as
 * `看女썽` in EUC-KR. A short Shift_JIS `こんにちは` or EUC-KR `안녕하세요`
 * still wins; a short Big5 file wins only when its GB18030 decode is damaged
 * (it usually is: Big5 trail bytes 0x40–0x7E land in GB18030's gaps), because
 * a rejected GB18030 decode is evidence on its own and none of this applies.
 */
const SHORT_SAMPLE_HIGH_BYTES = 48;
/**
 * A short winner must hold more kana / common Hangul than GB18030's decode,
 * and at least this many. Kana is strong evidence — GB bytes almost never
 * decode to fullwidth kana elsewhere — while Hangul is weaker: GB2312's Hanzi
 * rows and EUC-KR's Hangul rows share a layout, so a few common syllables can
 * be luck.
 */
const SHORT_MIN_KANA = 2;
const SHORT_MIN_HANGUL = 4;
/**
 * A short Hangul winner must also either read cleanly — at least this share of
 * its non-punctuation characters are common Hangul or common Han, as real
 * short Korean almost always is, whereas a GB2312 collision mixes in rare
 * syllables and Hanja (`等固定版` reads as `된미땍경`, three common syllables
 * out of four) —
 */
const SHORT_READABLE_SHARE = 0.8;
/**
 * — or show Korean word spacing: this many spaces with a Hangul syllable on
 * both sides, which a GB2312 decode landing in the Hangul block almost never
 * has. This covers prose that uses syllables outside the common list.
 */
const SHORT_MIN_HANGUL_WORD_GAPS = 2;

/**
 * EUC-JP over GB18030 for Japanese text needs at least this many common kanji
 * in the EUC-JP decode, and twice as many as the GB18030 decode has.
 */
const EUC_JP_MIN_KANJI = 2;
/** Share of the EUC-JP decode's Han characters that must be common (Japanese or Chinese lists). */
const EUC_JP_MIN_KNOWN_SHARE = 0.8;
/** The GB18030 decode's common-Han share must be below this: at or above it, GB reads as real text. */
const GB_MAX_KNOWN_SHARE_FOR_EUC_JP = 0.5;

/**
 * Share of a decode that may look like damage (weighted) before the candidate
 * is rejected outright, so a wrong codec is never preferred merely because it
 * happens to hit a few common characters.
 */
const MAX_DAMAGE_RATIO = 0.01;

const LEGACY_CANDIDATES: readonly TextEncodingName[] = [
  'gb18030',
  'big5',
  'shift_jis',
  'euc-jp',
  'euc-kr',
  'utf-16le',
  'utf-16be',
];

/**
 * The 400 most frequent Simplified Chinese characters, plus the Traditional
 * forms of those that differ. One set serves both scripts: a Big5 decode can
 * only produce Traditional forms and a GB18030 decode of Simplified text only
 * Simplified ones, while a *wrong* decode lands on characters scattered across
 * the whole repertoire, which rarely hit either list.
 */
const COMMON_HAN = new Set(
  Array.from(
    '的一是不了在人有我他这个们中来上大为和国地到以说时要就出会可也你对生能而子那得于着下自之年过发后作里用道行所然家种事成方多经么去法学如都同现当没动面起看定天分还' +
      '进好小部其些主样理心她本前开但因只从想实日军者意无力它与长把机十民第公此已工使情明性知全三又关点正业外将两高间由问很最重并物手应战向头文体政美相见被利什二等产或' +
      '新己制身果加西斯月话合回特代内信表化老给世位次度门任常先海通教儿原东声提立及比员解水名真论处走义各入几口认条平系气题活尔更别打女变四神总何电数安少报才结反受目太' +
      '量再感建务做接必场件计管期市直德资命山金指克许统区保至队形社便空决治展马科司五基眼书非则听白却界达光放强即像难且权思王象完设式色路记南品住告类求据程北边死张该交' +
      '规万取拉格望觉术领共确传师观清今切院让识候带导争运笑飞风步改收根干造言联持组每济车亲极林服快办议往元英士证近失转夫令准布始怎呢存未远叫台单影具罗字爱击流备兵连调' +
      '這個們來為國說時會對著過發經學現當沒動還進樣開從實軍無長關點業將兩間問應戰頭見產話內給門東聲員論處義認條題爾別變總電數報結務場計資許統區隊決馬書則卻達強難權設' +
      '記類邊張該規覺術領傳師觀讓識帶導爭運飛風聯組濟車親辦議證轉遠單羅愛擊備連調後裡麼於與機體氣種嗎妳',
  ),
);

/**
 * Frequent kanji in modern Japanese prose (Shinjitai forms). Used only to tell
 * EUC-JP from GB18030: the two encode kana identically, so a Japanese text's
 * kanji are the only place the right decode and the wrong one differ —
 * `日本語です` in EUC-JP reads as `泣塑胳です` in GB18030.
 */
const COMMON_KANJI = new Set(
  Array.from(
    '日本語私時間気見言事何会思行人年大出自分手目前今後上下中子学生国長来新話家方物心地道少女男先名明外円朝夜春夏秋冬東西南北' +
      '電車駅売買読書聞食飲休入立住働強弱高安近遠早速白黒赤青色音楽歌映画写真部屋店社員医者病院銀行図館公園旅帰着待持使作送届開閉' +
      '始終続変決考答問題試験練習勉教室校友達兄弟姉妹父母親様君彼僕誰皆供頃番度回最半毎週曜火水木金土月午正元天雨雪風空海山川田町村' +
      '市県都京区路橋場所点数字計算発表情報連絡説明理由意味経関係必要切単便利不有無残念結構丈夫配注準備予定約束紹介案内相談返質窓光' +
      '声顔体足口耳頭髪背胸腕指笑泣怒喜悲楽苦痛死命愛恋夢心配私達' +
      '看守取受付払込引押落止歩走飛乗降急遅静暗明軽重広狭古若多少全部当際実験結果成功失敗勝負戦争平和政治経済産業世界社会文化歴史' +
      '自然動植花草木林森石岩犬猫鳥魚虫肉米茶酒薬味服着靴帽机椅窓門戸壁床鍵紙箱袋傘時計鏡写記録覚忘知識信疑感覚想像夢望願祈守助救',
  ),
);

/** The most frequent Hangul syllables in modern Korean prose. */
const COMMON_HANGUL = new Set(
  Array.from(
    '이다는의에하고을를가지기사한로서리으도자대어아나수인시정그해게있들일적것보상만부전주국장동라니문과성위소원우구화제경진학여생면내년중연와조비무신방실공관마요' +
      '했었습데말때거더안없등또각결러까선음식간물오분발세유새저호모운행입계현통심알개번날된될할던려처영회명미르김외당단받차같점불반술되며야예듯금민집청른본살님' +
      '감합녕았겠드록럼렇많몇봐싶씨엇였왜웠은잘좀쪽찾최커크타터파편표프함향형후히',
  ),
);

/**
 * Decodes a text book, detecting the encoding.
 *
 * Never throws: when nothing decodes cleanly the result is a lenient GB18030
 * decode marked `guessed`, so the UI offers the manual override — a book with
 * a few mangled characters beats an error screen.
 */
export function decodeText(input: Uint8Array): DecodedText {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  const bom = bomOf(bytes);
  if (bom) {
    // Strip the BOM: decoding it into the string leaves a zero-width character
    // at the start of every book, which then breaks chapter-title matching.
    return { text: decodeLenient(bytes.subarray(bom.length), bom.encoding), encoding: bom.encoding, guessed: false };
  }

  const sample = bytes.subarray(0, Math.min(bytes.length, SAMPLE_BYTES));

  const utf16 = detectUtf16ByNuls(sample);
  if (utf16) return { text: decodeLenient(bytes, utf16), encoding: utf16, guessed: true };

  const utf8 = decodeStrictOrNull(bytes, 'utf-8');
  if (utf8 !== null) return { text: utf8, encoding: 'utf-8', guessed: false };

  const encoding = chooseLegacyEncoding(sample);
  return { text: decodeLenient(bytes, encoding), encoding, guessed: true };
}

/** Strict UTF-8 validation. Returns false when any replacement would occur. */
export function isValidUtf8(bytes: Uint8Array): boolean {
  return decodeStrictOrNull(bytes, 'utf-8') !== null;
}

function bomOf(bytes: Uint8Array): { encoding: TextEncodingName; length: number } | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: 'utf-8', length: 3 };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', length: 2 };
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', length: 2 };
  return null;
}

/**
 * UTF-16 without a BOM, recognised by where its zero bytes fall. The decode is
 * then checked for damage (lone surrogates, control codes), which is what
 * keeps a binary file with a lopsided run of zeros from being called text.
 */
export function detectUtf16ByNuls(sample: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const units = Math.floor(sample.length / 2);
  if (units < UTF16_MIN_UNITS) return null;
  let evenNuls = 0;
  let oddNuls = 0;
  for (let index = 0; index < units * 2; index += 2) {
    if (sample[index] === 0) evenNuls += 1;
    if (sample[index + 1] === 0) oddNuls += 1;
  }
  let encoding: 'utf-16le' | 'utf-16be' | null = null;
  if (oddNuls >= UTF16_NUL_MIN * units && evenNuls <= UTF16_NUL_MAX_OTHER * units) encoding = 'utf-16le';
  else if (evenNuls >= UTF16_NUL_MIN * units && oddNuls <= UTF16_NUL_MAX_OTHER * units) encoding = 'utf-16be';
  if (!encoding) return null;
  const text = decodeLenient(sample.subarray(0, units * 2), encoding);
  return scoreDecode(text) === null ? null : encoding;
}

/**
 * Picks the legacy codec whose decode of the sample reads most like real text.
 * See the file comment for why GB18030 is the default and needs beating.
 */
export function chooseLegacyEncoding(sample: Uint8Array): TextEncodingName {
  let gb: DecodeScore | null = null;
  let eucJp: DecodeScore | null = null;
  let best: (DecodeScore & { encoding: TextEncodingName }) | null = null;
  for (const encoding of LEGACY_CANDIDATES) {
    const bytes = encoding.startsWith('utf-16') ? sample.subarray(0, sample.length - (sample.length % 2)) : sample;
    const text = decodeLenientOrNull(bytes, encoding);
    if (text === null) continue;
    const scored = analyseDecode(text);
    if (scored === null) continue;
    if (encoding === 'gb18030') gb = scored;
    if (encoding === 'euc-jp') eucJp = scored;
    if (!best || scored.score > best.score) best = { ...scored, encoding };
  }
  // Another codec has to *beat* GB18030, not merely survive: with GB18030
  // rejected (counted as zero) a candidate still needs positive evidence —
  // common characters, kana, Hangul — or a few bytes of noise that happen to
  // decode as UTF-16 would be called text.
  // Japanese whose kana reads the same under GB18030 (EUC-JP): kana in the GB
  // decode says the text is Japanese — Chinese prose essentially never has
  // it — and the kanji decide which codec reads them as Japanese.
  // Both reads must be weighed, not just the EUC-JP one: GB18030 encodes
  // Japanese too, and `看守です` written by a GB tool must stay GB18030. So
  // EUC-JP has to read its kanji as common Japanese/Chinese *and* GB18030 has
  // to read them as mostly rare characters — the mark of a wrong decode.
  if (
    gb &&
    eucJp &&
    gb.kana >= 1 &&
    eucJp.kana >= gb.kana &&
    eucJp.kanji >= EUC_JP_MIN_KANJI &&
    eucJp.kanji >= 2 * gb.kanji &&
    eucJp.knownHan >= EUC_JP_MIN_KNOWN_SHARE * eucJp.han &&
    gb.knownHan < GB_MAX_KNOWN_SHARE_FOR_EUC_JP * gb.han
  ) {
    return 'euc-jp';
  }
  const gbScore = gb ? gb.score : 0;
  if (!best || best.encoding === 'gb18030' || best.score < gbScore + PREFER_GB18030_MARGIN) return 'gb18030';
  if (gb && countHighBytes(sample) < SHORT_SAMPLE_HIGH_BYTES) {
    const kanaEvidence = best.kana >= SHORT_MIN_KANA && best.kana > gb.kana;
    const hangulEvidence =
      best.hangul >= SHORT_MIN_HANGUL &&
      best.hangul > gb.hangul &&
      (best.good - best.punctuation >= SHORT_READABLE_SHARE * (best.chars - best.punctuation) ||
        best.hangulWordGaps >= SHORT_MIN_HANGUL_WORD_GAPS);
    if (!kanaEvidence && !hangulEvidence) return 'gb18030';
  }
  return best.encoding;
}

function countHighBytes(bytes: Uint8Array): number {
  let count = 0;
  for (const byte of bytes) if (byte >= 0x80) count += 1;
  return count;
}

interface DecodeScore {
  score: number;
  /** Non-ASCII characters in the decode. */
  chars: number;
  /** Of those, kana, common Hangul, common Han or CJK punctuation. */
  good: number;
  /** Of those, kana and common Hangul: script-specific evidence. */
  kana: number;
  hangul: number;
  /** Common Japanese kanji (counted alongside, not instead of, the other classes). */
  kanji: number;
  /** Han characters, and of those the ones in either common list. */
  han: number;
  knownHan: number;
  /** Spaces with a Hangul syllable on both sides: Korean word spacing. */
  hangulWordGaps: number;
  /** Of those, CJK punctuation, which every CJK codec shares. */
  punctuation: number;
}

/**
 * How much a decode reads like CJK text: the share of its non-ASCII
 * characters that are common Han characters, kana, common Hangul syllables or
 * CJK punctuation, minus weighted damage. `null` means "this is not the
 * codec": too much damage for its length.
 *
 * Replacement characters near the end are ignored — the sample is cut at a
 * byte count and may end in the middle of a character.
 */
export function scoreDecode(text: string): number | null {
  const scored = analyseDecode(text);
  return scored === null ? null : scored.score;
}

function analyseDecode(text: string): DecodeScore | null {
  const chars = Array.from(text);
  const tailStart = chars.length - 2;
  let total = 0;
  let good = 0;
  let kana = 0;
  let hangul = 0;
  let hangulWordGaps = 0;
  let kanji = 0;
  let han = 0;
  let knownHan = 0;
  let punctuation = 0;
  let damage = 0;
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]!;
    const code = char.codePointAt(0)!;
    if (code < 0x80) {
      if (code === 0x20 && isHangulSyllable(chars[index - 1]) && isHangulSyllable(chars[index + 1])) {
        hangulWordGaps += 1;
      }
      // Control codes other than whitespace are what binary data, and a UTF-16
      // file read byte-wise, look like.
      if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d && code !== 0x0c) damage += 3;
      continue;
    }
    total += 1;
    if (COMMON_KANJI.has(char)) kanji += 1;
    if (isHan(code)) {
      han += 1;
      if (COMMON_KANJI.has(char) || COMMON_HAN.has(char)) knownHan += 1;
    }
    if (code === 0xfffd) {
      if (index < tailStart) damage += 5;
    } else if (inPrivateUse(code) || (code >= 0x80 && code <= 0x9f)) {
      damage += 3;
    } else if (code >= 0xd800 && code <= 0xdfff) {
      damage += 5;
    } else if (code >= 0xfe30 && code <= 0xfe4f) {
      // Vertical/compatibility forms: the same corner of the tables a wrong
      // codec falls into, and almost never in book prose.
      damage += 2;
    } else if (isKana(code)) {
      good += 1;
      kana += 1;
    } else if (COMMON_HANGUL.has(char)) {
      good += 1;
      hangul += 1;
    } else if (isCjkPunctuation(code)) {
      good += 1;
      punctuation += 1;
    } else if (COMMON_HAN.has(char)) {
      good += 1;
    }
  }
  if (damage > MAX_DAMAGE_RATIO * Math.max(chars.length, 1)) return null;
  if (total === 0) {
    return {
      score: 0,
      chars: 0,
      good: 0,
      kana: 0,
      hangul: 0,
      kanji: 0,
      han: 0,
      knownHan: 0,
      hangulWordGaps: 0,
      punctuation: 0,
    };
  }
  return {
    score: (good - damage) / total,
    chars: total,
    good,
    kana,
    hangul,
    kanji,
    han,
    knownHan,
    hangulWordGaps,
    punctuation,
  };
}

function inPrivateUse(code: number): boolean {
  return (code >= 0xe000 && code <= 0xf8ff) || (code >= 0xf0000 && code <= 0x10fffd);
}

function isHangulSyllable(char: string | undefined): boolean {
  if (char === undefined) return false;
  const code = char.codePointAt(0)!;
  return code >= 0xac00 && code <= 0xd7a3;
}

function isHan(code: number): boolean {
  return (code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf);
}

function isKana(code: number): boolean {
  return code >= 0x3041 && code <= 0x30ff;
}

function isCjkPunctuation(code: number): boolean {
  return (
    (code >= 0x3000 && code <= 0x303f) || // 、。「」《》 and the ideographic space
    (code >= 0xff01 && code <= 0xff5e) || // fullwidth ！，：？ and fullwidth ASCII
    (code >= 0x2010 && code <= 0x2027) // dashes, curly quotes, ellipsis
  );
}

function decodeStrictOrNull(bytes: Uint8Array, encoding: string): string | null {
  try {
    // `fatal: true` is what makes the fallback safe: without it every invalid
    // byte becomes U+FFFD and we would never know the guess was wrong.
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeLenientOrNull(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding).decode(bytes);
  } catch {
    // An engine without this codec (a label `TextDecoder` does not know throws).
    return null;
  }
}

function decodeLenient(bytes: Uint8Array, encoding: string): string {
  const text = decodeLenientOrNull(bytes, encoding);
  if (text !== null) return text;
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}
