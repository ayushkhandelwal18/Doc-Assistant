import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanExtractedPassage,
  findMatchingTextIndices,
  scorePageForCitation,
} from '../src/lib/pdf-highlight.js';

test('cleanExtractedPassage strips DRM watermark noise, zero-width spaces, and dot leaders', () => {
  const dirty = '--``,,,,,``````,,,,,`,`,`,`,,`,-`-`,,`,,`,`,,`--- 5.1\u200b Leadership   and   commitment............2';
  const cleaned = cleanExtractedPassage(dirty);

  assert.equal(cleaned.isCorrupted, false);
  assert.equal(cleaned.text.includes('--``'), false);
  assert.equal(cleaned.text.includes('\u200b'), false);
  assert.equal(cleaned.text.includes('5.1 Leadership and commitment'), true);
});

test('cleanExtractedPassage flags corrupted OCR/encoding output without inventing text', () => {
  const corrupted = '\uFFFD\uFFFD\uFFFD ### @@@ $$$ %%% ^^^ &&& *** ~~~';
  const result = cleanExtractedPassage(corrupted);

  assert.equal(result.isCorrupted, true);
  assert.match(result.notice, /artefacts|Refer to the rendered PDF page/i);
});

test('findMatchingTextIndices highlights exact cited passage phrases without false positives on single stopwords', () => {
  const pageItems = [
    { str: '4.3 Determining the scope' },
    { str: 'The organization shall determine boundaries.' },
    { str: '5.1 Leadership and commitment' },
    { str: 'Top management shall demonstrate leadership and commitment with respect to the information security management system.' },
    { str: '© ISO/IEC 2022 – All rights reserved' },
  ];

  const chunkText = [
    '4.3 Determining the scope',
    '5.1 Leadership and commitment',
    'Top management shall demonstrate leadership and commitment with respect to the information security management system.',
  ].join('\n');

  const indices = findMatchingTextIndices(
    pageItems,
    chunkText,
    '* Top management shall demonstrate leadership and commitment with respect to the information security management system. [dummy dataset, Page 7]',
  );

  assert.equal(indices.has(3), true);
  assert.equal(indices.has(0), false);
  assert.equal(indices.has(4), false);
});

test('scorePageForCitation selects the page inside a multi-page span that matches the cited claim', () => {
  const page7Items = [{ str: '4.1 Understanding the organization and its context' }];
  const page8Items = [{ str: '5.1 Leadership and commitment Top management shall demonstrate leadership and commitment' }];
  const page9Items = [{ str: '5.2 Policy Top management shall establish an information security policy' }];
  const chunkText = '4.1 Understanding\n5.1 Leadership and commitment\nTop management shall demonstrate leadership and commitment\n5.2 Policy';
  const hint = 'Top management shall demonstrate leadership and commitment.';

  const s7 = scorePageForCitation(page7Items, chunkText, hint, '5.1');
  const s8 = scorePageForCitation(page8Items, chunkText, hint, '5.1');
  const s9 = scorePageForCitation(page9Items, chunkText, hint, '5.1');

  assert.ok(s8 > s7 && s8 > s9);
});
