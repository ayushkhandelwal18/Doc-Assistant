const ZERO_WIDTH_PATTERN = /[\u200B-\u200D\uFEFF]/g;
const WATERMARK_NOISE_PATTERN = /--+[`,'\-\s]{6,}--+/g;
const ISOLATED_PUNCT_RUN_PATTERN = /(?:^|\s)[`,'\-_]{8,}(?=\s|$)/gm;
const DOT_LEADER_PATTERN = /\.{5,}/g;

export function cleanExtractedPassage(rawText) {
  if (typeof rawText !== 'string') {
    return { text: '', isCorrupted: false, notice: '' };
  }

  let cleaned = rawText
    .replace(/\r\n?/g, '\n')
    .replace(ZERO_WIDTH_PATTERN, '')
    .replace(WATERMARK_NOISE_PATTERN, ' ')
    .replace(ISOLATED_PUNCT_RUN_PATTERN, ' ')
    .replace(DOT_LEADER_PATTERN, ' … ');

  cleaned = cleaned
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line, index, lines) => line.length > 0 || (index > 0 && lines[index - 1].length > 0))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!cleaned) {
    return {
      text: '',
      isCorrupted: true,
      notice: 'No readable text could be extracted from this passage. Refer to the rendered PDF page.',
    };
  }

  const visibleChars = cleaned.replace(/\s+/g, '');
  const replacementCount = (visibleChars.match(/\uFFFD/g) ?? []).length;
  const alnumCount = (visibleChars.match(/[\p{L}\p{N}]/gu) ?? []).length;
  const alnumRatio = visibleChars.length ? alnumCount / visibleChars.length : 0;

  if (replacementCount >= 3 || (visibleChars.length >= 24 && alnumRatio < 0.45)) {
    return {
      text: cleaned,
      isCorrupted: true,
      notice: 'Extracted passage text contains encoding or OCR artefacts. Refer to the rendered PDF page for exact wording.',
    };
  }

  return { text: cleaned, isCorrupted: false, notice: '' };
}

function tokenizeNormalized(text) {
  return (text ?? '')
    .replace(ZERO_WIDTH_PATTERN, '')
    .toLocaleLowerCase()
    .match(/[a-z0-9]+/g) ?? [];
}

function buildPageTokenStream(pageItems) {
  const tokens = [];
  for (let itemIndex = 0; itemIndex < pageItems.length; itemIndex += 1) {
    const raw = String(pageItems[itemIndex]?.str ?? '').replace(ZERO_WIDTH_PATTERN, '');
    const words = raw.toLocaleLowerCase().match(/[a-z0-9]+/g) ?? [];
    for (let wordOffset = 0; wordOffset < words.length; wordOffset += 1) {
      const word = words[wordOffset];
      // Merge simple trailing hyphen splits across adjacent PDF text items (e.g. "pro-" + "tected")
      if (
        wordOffset === 0
        && tokens.length > 0
        && tokens[tokens.length - 1].endsWithHyphen
      ) {
        const prev = tokens[tokens.length - 1];
        prev.word += word;
        prev.itemIndices.push(itemIndex);
        prev.endsWithHyphen = raw.trimEnd().endsWith('-') && words.length === 1;
        continue;
      }
      tokens.push({
        word,
        itemIndices: [itemIndex],
        endsWithHyphen: wordOffset === words.length - 1 && raw.trimEnd().endsWith('-'),
      });
    }
  }
  return tokens;
}

function findPhraseMatches(pageTokens, phraseTokens, minMatchLength) {
  const matchedItemIndices = new Set();
  let matchCount = 0;
  if (phraseTokens.length < minMatchLength || pageTokens.length < minMatchLength) {
    return { matchedItemIndices, matchCount };
  }

  // Prefer longer distinctive n-grams first so boilerplate 4-word overlaps
  // elsewhere on the page do not dilute the specific cited passage highlight.
  const candidateSizes = [6, 5, 4, 3].filter((size) => size >= minMatchLength && size <= phraseTokens.length);
  if (!candidateSizes.length) candidateSizes.push(phraseTokens.length);

  for (const windowSize of candidateSizes) {
    const windows = [];
    for (let start = 0; start <= phraseTokens.length - windowSize; start += 1) {
      windows.push(phraseTokens.slice(start, start + windowSize));
    }

    for (const win of windows) {
      for (let p = 0; p <= pageTokens.length - win.length; p += 1) {
        let allMatch = true;
        for (let k = 0; k < win.length; k += 1) {
          if (pageTokens[p + k].word !== win[k]) {
            allMatch = false;
            break;
          }
        }
        if (allMatch) {
          matchCount += 1;
          for (let k = 0; k < win.length; k += 1) {
            for (const idx of pageTokens[p + k].itemIndices) {
              matchedItemIndices.add(idx);
            }
          }
        }
      }
    }

    if (matchCount > 0) break;
  }

  return { matchedItemIndices, matchCount };
}

function extractTargetPhrases(citationText, searchHint) {
  const hintClean = (searchHint ?? '')
    .replace(/\[[^\]]+,\s*Page\s+\d+\]/gi, ' ')
    .replace(/^\s*(?:[-*•]+|\d+[.)])\s*/gm, '')
    .trim();

  const hintSentences = hintClean
    .split(/[\n.!?]+/)
    .map((segment) => tokenizeNormalized(segment))
    .filter((tokens) => tokens.length >= 3);

  const cleanedPassage = cleanExtractedPassage(citationText).text;
  const passageLines = cleanedPassage
    .split(/\n+/)
    .map((segment) => tokenizeNormalized(segment))
    .filter((tokens) => tokens.length >= 3);

  return { hintSentences, passageLines };
}

export function findMatchingTextIndices(pageItems, citationText, searchHint = '') {
  if (!Array.isArray(pageItems) || pageItems.length === 0) {
    return new Set();
  }

  const pageTokens = buildPageTokenStream(pageItems);
  const { hintSentences, passageLines } = extractTargetPhrases(citationText, searchHint);

  const hintMatches = new Set();
  for (const phrase of hintSentences) {
    const minLen = Math.min(3, phrase.length);
    const { matchedItemIndices } = findPhraseMatches(pageTokens, phrase, minLen);
    for (const idx of matchedItemIndices) hintMatches.add(idx);
  }
  if (hintMatches.size > 0) {
    return hintMatches;
  }

  const passageMatches = new Set();
  for (const phrase of passageLines) {
    const minLen = phrase.length >= 4 ? 4 : 3;
    const { matchedItemIndices } = findPhraseMatches(pageTokens, phrase, minLen);
    for (const idx of matchedItemIndices) passageMatches.add(idx);
  }
  return passageMatches;
}

export function scorePageForCitation(pageItems, citationText, searchHint = '', clauseNumber = null) {
  if (!Array.isArray(pageItems) || pageItems.length === 0) return 0;
  const pageTokens = buildPageTokenStream(pageItems);
  const { hintSentences, passageLines } = extractTargetPhrases(citationText, searchHint);

  let score = 0;
  for (const phrase of hintSentences) {
    const { matchCount } = findPhraseMatches(pageTokens, phrase, Math.min(3, phrase.length));
    score += matchCount * 10;
  }
  for (const phrase of passageLines) {
    const { matchCount } = findPhraseMatches(pageTokens, phrase, phrase.length >= 4 ? 4 : 3);
    score += matchCount * 2;
  }
  if (clauseNumber) {
    const joined = pageItems.map((item) => item?.str ?? '').join(' ');
    if (joined.toLocaleLowerCase().includes(clauseNumber.toLocaleLowerCase())) {
      score += 15;
    }
  }
  return score;
}
