import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain .mjs review helper without type declarations
import { chineseStrings, residualChinese } from '../tools/ui-review/residual-chinese.mjs';

describe('the English review’s fixture-data allowance', () => {
  it('does not let a longer data value excuse a short interface label', () => {
    expect(residualChinese('历史', ['历史版本', '历史章节'])).toEqual(['历史']);
  });

  it('allows a data value shown whole, alone or inside English text', () => {
    expect(residualChinese('剑来', ['剑来'])).toEqual([]);
    expect(residualChinese('Open 剑来 by 烽火戏诸侯', ['剑来', '烽火戏诸侯'])).toEqual([]);
    expect(residualChinese('剑来 · 第一章 惊蛰 · 12/17/2026', ['剑来', '第一章 惊蛰'])).toEqual([]);
  });

  it('reports the Chinese left beside a data value', () => {
    expect(residualChinese('剑来 播放历史', ['剑来'])).toEqual(['播放历史']);
    expect(residualChinese('收藏电影001 已收藏', ['收藏电影001'])).toEqual(['已收藏']);
  });

  it('takes only values, never keys, from a response', () => {
    expect([...chineseStrings({ 历史: '剑来', list: ['a', { title: '惊蛰' }] })].sort()).toEqual(['剑来', '惊蛰']);
  });
});
