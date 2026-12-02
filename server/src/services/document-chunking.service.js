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

function isPipeTableRow(line) {
  return (line.match(/\|/g) ?? []).length >= 1;
}

function isTableRow(line, nextLine = '') {
  if ((line.match(/\|/g) ?? []).length >= 2) return true;
  if (isPipeTableRow(line) && isPipeTableRow(nextLine)) return true;
  return line.split(/\s{2,}/).filter(Boolean).length >= 3;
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
  // Keep complete tables together in one atomic chunk under normal chunk sizes
  const maxTableCharacters = maxCharacters >= 2000 ? Math.max(maxCharacters, 12_000) : maxCharacters;
  const fullTable = [header, ...rows].join('\n');
  if (fullTable.length <= maxTableCharacters) {
    return [{
      text: fullTable,
      pageNumber,
      heading,
      clauseNumber,
      isTable: true,
      tableHeader: header,
    }];
  }

  const units = [];
  let currentRows = [];

  for (const row of rows) {
    const candidate = [header, ...currentRows, row].join('\n');
    if (currentRows.length && candidate.length > maxTableCharacters) {
      units.push({
        text: [header, ...currentRows].join('\n'),
        pageNumber,
        heading,
        clauseNumber,
        isTable: true,
        tableHeader: header,
      });
      currentRows = [];
    }

    if (row.length + header.length + 1 > maxTableCharacters) {
      if (currentRows.length) {
        units.push({
          text: [header, ...currentRows].join('\n'),
          pageNumber,
          heading,
          clauseNumber,
          isTable: true,
          tableHeader: header,
        });
        currentRows = [];
      }
      for (const piece of splitLongText(row, Math.max(100, maxTableCharacters - header.length - 1))) {
        units.push({
          text: `${header}\n${piece}`,
          pageNumber,
          heading,
          clauseNumber,
          isTable: true,
          tableHeader: header,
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
      tableHeader: header,
    });
  }

  return units;
}

function pageUnits(page, maxCharacters) {
  const isOcr = Boolean(page.isOcr);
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
      units.push({ text: piece, pageNumber: page.pageNumber, heading, clauseNumber, isTable: false, isOcr });
    }
    paragraph = [];
  }

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    const nextLine = lines[index + 1] ?? '';
    if (isHeading(line)) {
      flushParagraph();
      heading = line;
      clauseNumber = getClauseNumber(line) ?? clauseNumber;
    }

    if (isTableRow(line, nextLine)) {
      flushParagraph();
      const tableLines = [line];
      index += 1;
      while (index < lines.length && isTableRow(lines[index], lines[index - 1] ?? '')) {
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

  const rawUnits = pages.flatMap((page) => pageUnits(page, maxCharacters));
  if (!rawUnits.length) {
    throw new Error('PDF contains no extractable text.');
  }

  // Merge cross-page continuations of the same table header up to maxTableCharacters
  const maxTableCharacters = maxCharacters >= 2000 ? Math.max(maxCharacters, 12_000) : maxCharacters;
  const units = [];
  for (const unit of rawUnits) {
    const prev = units[units.length - 1];
    if (
      unit.isTable
      && prev?.isTable
      && prev.tableHeader
      && prev.tableHeader === unit.tableHeader
      && unit.pageNumber <= prev.pageNumber + 1
    ) {
      const bodyRows = unit.text.split('\n').slice(1).join('\n');
      const merged = bodyRows ? `${prev.text}\n${bodyRows}` : prev.text;
      if (merged.length <= maxTableCharacters) {
        prev.text = merged;
        prev.pageEnd = unit.pageNumber;
        continue;
      }
    }
    units.push({ ...unit, pageEnd: unit.pageNumber });
  }

  const chunks = [];
  let currentUnits = [];
  let currentLength = 0;

  function flush({ carryOverlap = true } = {}) {
    if (!currentUnits.length) return;
    const content = currentUnits.map((unit) => unit.text).join('\n\n').trim();
    const pageNumbers = currentUnits.flatMap((unit) => [unit.pageNumber, unit.pageEnd ?? unit.pageNumber]);
    const lastUnit = currentUnits[currentUnits.length - 1];
    chunks.push({
      chunkIndex: chunks.length,
      content,
      pageStart: Math.min(...pageNumbers),
      pageEnd: Math.max(...pageNumbers),
      clauseNumber: [...currentUnits].reverse().find((unit) => unit.clauseNumber)?.clauseNumber ?? null,
      heading: [...currentUnits].reverse().find((unit) => unit.heading)?.heading ?? null,
    });

    const overlap = carryOverlap && overlapCharacters > 0 ? content.slice(-overlapCharacters).trim() : '';
    currentUnits = overlap
      ? [{
        text: overlap,
        pageNumber: lastUnit.pageEnd ?? lastUnit.pageNumber,
        pageEnd: lastUnit.pageEnd ?? lastUnit.pageNumber,
        heading: lastUnit.heading,
        clauseNumber: lastUnit.clauseNumber,
      }]
      : [];
    currentLength = overlap.length;
  }

  for (const unit of units) {
    if (unit.isTable) {
      // Isolate tables in their own complete chunk so table rows never mix with unrelated text
      if (currentUnits.length) flush({ carryOverlap: false });
      currentUnits.push(unit);
      flush({ carryOverlap: false });
      continue;
    }
    const prevUnit = currentUnits[currentUnits.length - 1];
    if (prevUnit && (unit.isOcr || prevUnit.isOcr) && (unit.isOcr !== prevUnit.isOcr || unit.pageNumber !== prevUnit.pageNumber)) {
      // Keep each OCR-scanned page isolated so surrounding filler pages cannot dilute its embedding or page citation
      flush({ carryOverlap: false });
    }
    const size = unit.text.length + (currentUnits.length ? 2 : 0);
    if (currentUnits.length && currentLength + size > maxCharacters) flush({ carryOverlap: !unit.isOcr });
    currentUnits.push(unit);
    currentLength += unit.text.length + (currentUnits.length > 1 ? 2 : 0);
  }
  flush();

  return chunks.filter((chunk) => chunk.content.length > 0);
}
