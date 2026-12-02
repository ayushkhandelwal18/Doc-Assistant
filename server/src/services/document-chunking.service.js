const clausePattern = /^\s*((?:clause|section)\s+\d+(?:\.\d+)*(?:[a-z])?|\d+(?:\.\d+){1,5})(?:[.):\-])?\s+(.+)$/i;

function getClauseNumber(line) {
  return line.match(clausePattern)?.[1]?.trim() ?? null;
}

function isHeading(line) {
  return !isTableRow(line) && (
    Boolean(getClauseNumber(line))
    || (line.length <= 120 && /[A-Z]/.test(line) && line === line.toLocaleUpperCase())
  );
}

function isTableRow(line) {
  return (line.match(/\|/g) ?? []).length >= 2
    || line.split(/\s{2,}/).filter(Boolean).length >= 3;
}

function splitLongText(text, maxCharacters) {
  const pieces = [];
  let remaining = text.trim();

  while (remaining.length > maxCharacters) {
    let splitAt = remaining.lastIndexOf(' ', maxCharacters);
    if (splitAt < maxCharacters * 0.6) splitAt = maxCharacters;
    pieces.push(remaining.slice(0, splitAt).trim());
    remaining = remaining.slice(splitAt).trim();
  }

  if (remaining) pieces.push(remaining);
  return pieces;
}

function makeTableUnits(lines, pageNumber, heading, clauseNumber, maxCharacters) {
  const [header, ...rows] = lines;
  const units = [];
  let currentRows = [];

  for (const row of rows) {
    const candidate = [header, ...currentRows, row].join('\n');
    if (currentRows.length && candidate.length > maxCharacters) {
      units.push({
        text: [header, ...currentRows].join('\n'),
        pageNumber,
        heading,
        clauseNumber,
        isTable: true,
      });
      currentRows = [];
    }

    if (row.length + header.length + 1 > maxCharacters) {
      if (currentRows.length) {
        units.push({
          text: [header, ...currentRows].join('\n'),
          pageNumber,
          heading,
          clauseNumber,
          isTable: true,
        });
        currentRows = [];
      }
      for (const piece of splitLongText(row, Math.max(100, maxCharacters - header.length - 1))) {
        units.push({
          text: `${header}\n${piece}`,
          pageNumber,
          heading,
          clauseNumber,
          isTable: true,
        });
      }
    } else {
      currentRows.push(row);
    }
  }

  if (currentRows.length || units.length === 0) {
    units.push({
      text: [header, ...currentRows].join('\n'),
      pageNumber,
      heading,
      clauseNumber,
      isTable: true,
    });
  }

  return units;
}

function pageUnits(page, maxCharacters) {
  const lines = page.text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const units = [];
  let heading = null;
  let clauseNumber = null;
  let paragraph = [];

  function flushParagraph() {
    if (!paragraph.length) return;
    const text = paragraph.join('\n');
    const pieces = splitLongText(text, maxCharacters);
    for (const piece of pieces) {
      units.push({ text: piece, pageNumber: page.pageNumber, heading, clauseNumber, isTable: false });
    }
    paragraph = [];
  }

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    if (isHeading(line)) {
      flushParagraph();
      heading = line;
      clauseNumber = getClauseNumber(line) ?? clauseNumber;
    }

    if (isTableRow(line)) {
      flushParagraph();
      const tableLines = [line];
      index += 1;
      while (index < lines.length && isTableRow(lines[index])) {
        tableLines.push(lines[index]);
        index += 1;
      }
      units.push(...makeTableUnits(tableLines, page.pageNumber, heading, clauseNumber, maxCharacters));
      continue;
    }

    paragraph.push(line);
    index += 1;
  }

  flushParagraph();
  return units;
}

export function createDocumentChunks(pages, {
  maxCharacters = 4000,
  overlapCharacters = 400,
} = {}) {
  if (!Array.isArray(pages) || !pages.length) {
    throw new Error('PDF extraction returned no pages.');
  }
  if (!Number.isInteger(maxCharacters) || maxCharacters < 200) {
    throw new Error('Chunk size must be at least 200 characters.');
  }
  if (!Number.isInteger(overlapCharacters) || overlapCharacters < 0 || overlapCharacters >= maxCharacters) {
    throw new Error('Chunk overlap must be non-negative and smaller than chunk size.');
  }

  const units = pages.flatMap((page) => pageUnits(page, maxCharacters));
  if (!units.length) {
    throw new Error('PDF contains no extractable text.');
  }

  const chunks = [];
  let currentUnits = [];
  let currentLength = 0;

  function flush() {
    if (!currentUnits.length) return;
    const content = currentUnits.map((unit) => unit.text).join('\n\n').trim();
    const pageNumbers = currentUnits.map((unit) => unit.pageNumber);
    const lastUnit = currentUnits[currentUnits.length - 1];
    chunks.push({
      chunkIndex: chunks.length,
      content,
      pageStart: Math.min(...pageNumbers),
      pageEnd: Math.max(...pageNumbers),
      clauseNumber: [...currentUnits].reverse().find((unit) => unit.clauseNumber)?.clauseNumber ?? null,
      heading: [...currentUnits].reverse().find((unit) => unit.heading)?.heading ?? null,
    });

    const overlap = content.slice(-overlapCharacters).trim();
    currentUnits = overlap
      ? [{
        text: overlap,
        pageNumber: lastUnit.pageNumber,
        heading: lastUnit.heading,
        clauseNumber: lastUnit.clauseNumber,
      }]
      : [];
    currentLength = overlap.length;
  }

  for (const unit of units) {
    const size = unit.text.length + (currentUnits.length ? 2 : 0);
    if (currentUnits.length && currentLength + size > maxCharacters) flush();
    currentUnits.push(unit);
    currentLength += unit.text.length + (currentUnits.length > 1 ? 2 : 0);
  }
  flush();

  return chunks.filter((chunk) => chunk.content.length > 0);
}
