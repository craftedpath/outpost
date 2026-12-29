const SEPARATOR_CELL = /^:?-{3,}:?$/;

function isSeparatorCell(cell) {
  return SEPARATOR_CELL.test(String(cell || "").replace(/\s+/g, ""));
}

function parsePipeCells(segment) {
  const start = segment.indexOf("|");
  if (start === -1) return { prefix: segment, cells: [], suffix: "" };
  const end = segment.lastIndexOf("|");
  return {
    prefix: segment.slice(0, start),
    suffix: segment.slice(end + 1),
    cells: segment.slice(start + 1, end).split("|").map((cell) => cell.trim()),
  };
}

function formatRow(cells) {
  return `| ${cells.join(" | ")} |`;
}

function splitCellsIntoRows(cells, columnCount) {
  const normalized = [];
  for (const cell of cells) {
    if (cell === "" && normalized.length > 0 && normalized.length % columnCount === 0) continue;
    normalized.push(cell);
  }
  const rows = [];
  for (let index = 0; index < normalized.length; index += columnCount) {
    rows.push(normalized.slice(index, index + columnCount));
  }
  return rows.filter((row) => row.some((cell) => cell !== ""));
}

function looksSmashedTable(line) {
  const cells = parsePipeCells(line).cells;
  return cells.some(isSeparatorCell) && cells.some((cell) => cell !== "" && !isSeparatorCell(cell));
}

function expandSmashedTableLine(line) {
  const parsed = parsePipeCells(line);
  const separatorIndex = parsed.cells.findIndex(isSeparatorCell);
  if (separatorIndex === -1) return line;

  let separatorEnd = separatorIndex;
  while (separatorEnd < parsed.cells.length && isSeparatorCell(parsed.cells[separatorEnd])) {
    separatorEnd += 1;
  }
  const columnCount = separatorEnd - separatorIndex;
  if (columnCount < 1) return line;

  let headerCells = parsed.cells.slice(0, separatorIndex);
  let bodyCells = parsed.cells.slice(separatorEnd);
  while (headerCells.length && headerCells[headerCells.length - 1] === "") headerCells.pop();
  while (bodyCells.length && bodyCells[0] === "") bodyCells.shift();

  const parts = [];
  if (parsed.prefix.trim()) parts.push(parsed.prefix.trimEnd());
  for (const row of splitCellsIntoRows(headerCells, columnCount)) parts.push(formatRow(row));
  parts.push(formatRow(parsed.cells.slice(separatorIndex, separatorEnd)));
  for (const row of splitCellsIntoRows(bodyCells, columnCount)) parts.push(formatRow(row));
  if (parsed.suffix.trim()) parts.push(parsed.suffix.trimStart());
  return parts.join("\n");
}

export function normalizeMarkdownTables(text) {
  if (!text || !String(text).includes("|")) return text;
  return String(text)
    .split(/(```[\s\S]*?```)/)
    .map((part, index) => {
      if (index % 2 === 1 || !part.includes("|")) return part;
      return part
        .split("\n")
        .map((line) => (looksSmashedTable(line) ? expandSmashedTableLine(line) : line))
        .join("\n");
    })
    .join("");
}
