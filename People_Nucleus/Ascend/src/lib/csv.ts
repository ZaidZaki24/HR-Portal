/* ==================================================================== *
 * CSV, parsed properly.
 *
 * Administrators export these files from Excel or Google Sheets, which
 * means real data: competency summaries containing commas, level
 * descriptors containing quotation marks, and the occasional cell with a
 * line break in it. Splitting on "," would corrupt exactly the rows that
 * matter most and do it silently — a shifted column reads as a valid
 * import right up until the diagnostic is written from the wrong field.
 *
 * So this walks the text character by character, per RFC 4180: quoted
 * fields may contain commas, newlines and doubled quotes.
 * ==================================================================== */

export type Row = Record<string, string>;

/** Splits CSV (or TSV) text into rows of raw cells. */
function splitCells(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  // Excel on Windows writes CRLF; a stray \r left on the last cell of every
  // line turns "Free" into "Free\r" and fails an enum check.
  const input = text.replace(/^﻿/, "").replace(/\r\n?/g, "\n");

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (quoted) {
      if (char === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export interface ParsedSheet {
  headers: string[];
  rows: Row[];
}

/**
 * Parses a spreadsheet export into keyed rows.
 *
 * The delimiter is detected rather than assumed: a sheet saved as
 * "tab-delimited text" is a normal thing for someone to hand you, and
 * failing on it with "1 column found" is a poor way to explain the problem.
 */
/**
 * Raw grid — every row as an array of cells, header row included. Used where
 * columns are addressed by position or matched by their own header text
 * (the master framework import), rather than normalised into keyed objects.
 */
export function parseGrid(text: string): string[][] {
  const firstLine = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.split("\t").length > firstLine.split(",").length ? "\t" : ",";
  return splitCells(text, delimiter).filter(
    (row) => row.length > 1 || (row[0] ?? "").trim() !== "",
  );
}

export function parseSheet(text: string): ParsedSheet {
  const firstLine = text.replace(/^﻿/, "").split(/\r?\n/, 1)[0] ?? "";
  const delimiter = firstLine.split("\t").length > firstLine.split(",").length ? "\t" : ",";

  const grid = splitCells(text, delimiter).filter(
    (row) => row.length > 1 || (row[0] ?? "").trim() !== "",
  );
  if (!grid.length) return { headers: [], rows: [] };

  // Header matching is case- and space-insensitive, because "Sub Skills",
  // "subskills" and "subSkills" are the same intent typed by three people.
  const headers = grid[0].map((h) => h.trim());
  const keys = headers.map((h) => h.toLowerCase().replace(/[\s_-]/g, ""));

  const rows = grid.slice(1).map((cells) => {
    const row: Row = {};
    keys.forEach((key, i) => {
      row[key] = (cells[i] ?? "").trim();
    });
    return row;
  });

  return { headers, rows };
}

/** Quotes a cell only where it has to be, so the template stays readable. */
function quote(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toCsv(headers: string[], rows: string[][]): string {
  return [headers, ...rows].map((row) => row.map(quote).join(",")).join("\n");
}

/** Splits a multi-value cell. Semicolons, because commas belong to the CSV. */
export function splitList(value: string): string[] {
  return value
    .split(/[;|\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}
