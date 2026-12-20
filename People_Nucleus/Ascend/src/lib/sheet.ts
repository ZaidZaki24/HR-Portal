/* ==================================================================== *
 * A very small spreadsheet, for the "spreadsheet cell" format.
 *
 * Column titles are row 1 and data starts at row 2, as in Excel, so a
 * reference like C4 means what a spreadsheet user expects. A candidate
 * may type a value or a formula; a formula is worked out against the
 * sheet (including their own answers in other blank cells) and judged by
 * the number it produces, so =SUM(B2:B4) and the typed total both count.
 *
 * Supports + - * / ^, parentheses, percentages, cell references, ranges
 * and SUM, AVERAGE, MIN, MAX, COUNT, ROUND, ABS. Shared by the browser
 * (to show the result as it is typed) and the server (to mark it).
 * ==================================================================== */

export interface Sheet {
  columns: string[];
  rows: string[][];
}

export const colLetter = (index: number) => {
  let n = index + 1;
  let out = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

export function parseRef(ref: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]{1,2})\$?(\d{1,3})$/i.exec(ref.trim());
  if (!m) return null;
  const letters = m[1].toUpperCase();
  let col = 0;
  for (const ch of letters) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) };
}

/** A typed cell as a number, when it is one: "12,500", "15%", "PKR 3.2". */
export function asNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const t = raw.trim().replace(/,/g, "").replace(/^(pkr|rs\.?|\$)\s*/i, "");
  if (!t) return null;
  const pct = t.endsWith("%");
  const n = Number(pct ? t.slice(0, -1) : t);
  if (!Number.isFinite(n)) return null;
  return pct ? n / 100 : n;
}

type Getter = (ref: string) => number | null;

/** The raw text in a cell: a header, a data value, or the candidate's input. */
export function cellText(sheet: Sheet, inputs: Record<string, string>, ref: string): string | undefined {
  const at = parseRef(ref);
  if (!at) return undefined;
  const key = `${colLetter(at.col)}${at.row}`;
  if (inputs[key] !== undefined && inputs[key] !== "") return inputs[key];
  if (at.row === 1) return sheet.columns[at.col];
  return sheet.rows[at.row - 2]?.[at.col];
}

/** Evaluates a formula (without the leading "="). Returns null when it cannot. */
export function evaluate(formula: string, get: Getter): number | null {
  let i = 0;
  const src = formula.replace(/\s+/g, "");
  const peek = () => src[i];
  const fail = (): never => {
    throw new Error("bad formula");
  };

  const range = (a: string, b: string): number[] => {
    const p = parseRef(a);
    const q = parseRef(b);
    if (!p || !q) fail();
    const out: number[] = [];
    for (let r = Math.min(p!.row, q!.row); r <= Math.max(p!.row, q!.row); r++) {
      for (let c = Math.min(p!.col, q!.col); c <= Math.max(p!.col, q!.col); c++) {
        const v = get(`${colLetter(c)}${r}`);
        if (v !== null) out.push(v);
      }
    }
    return out;
  };

  const args = (): number[] => {
    const out: number[] = [];
    if (peek() === ")") return out;
    for (;;) {
      const m = /^\$?[A-Z]{1,2}\$?\d{1,3}:\$?[A-Z]{1,2}\$?\d{1,3}/i.exec(src.slice(i));
      if (m) {
        const [a, b] = m[0].split(":");
        out.push(...range(a, b));
        i += m[0].length;
      } else {
        out.push(expr());
      }
      if (peek() === "," || peek() === ";") {
        i++;
        continue;
      }
      return out;
    }
  };

  const FUNCS: Record<string, (v: number[]) => number> = {
    SUM: (v) => v.reduce((s, n) => s + n, 0),
    AVERAGE: (v) => (v.length ? v.reduce((s, n) => s + n, 0) / v.length : fail()),
    AVG: (v) => FUNCS.AVERAGE(v),
    MIN: (v) => (v.length ? Math.min(...v) : fail()),
    MAX: (v) => (v.length ? Math.max(...v) : fail()),
    COUNT: (v) => v.length,
    ABS: (v) => Math.abs(v[0] ?? fail()),
    ROUND: (v) => {
      const p = Math.pow(10, Math.round(v[1] ?? 0));
      return Math.round((v[0] ?? fail()) * p) / p;
    },
  };

  const atom = (): number => {
    const c = peek();
    if (c === "(") {
      i++;
      const v = expr();
      if (peek() !== ")") fail();
      i++;
      return v;
    }
    if (c === "-") {
      i++;
      return -atom();
    }
    if (c === "+") {
      i++;
      return atom();
    }
    const num = /^\d+(\.\d+)?%?|^\.\d+%?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      return asNumber(num[0]) ?? fail();
    }
    const word = /^[A-Z]+/i.exec(src.slice(i));
    if (word) {
      const name = word[0].toUpperCase();
      if (src[i + word[0].length] === "(" && FUNCS[name]) {
        i += word[0].length + 1;
        const v = args();
        if (peek() !== ")") fail();
        i++;
        return FUNCS[name](v);
      }
      const ref = /^\$?[A-Z]{1,2}\$?\d{1,3}/i.exec(src.slice(i));
      if (ref) {
        i += ref[0].length;
        return get(ref[0].replace(/\$/g, "").toUpperCase()) ?? fail();
      }
    }
    return fail();
  };

  const power = (): number => {
    let v = atom();
    while (peek() === "^") {
      i++;
      v = Math.pow(v, atom());
    }
    return v;
  };
  const term = (): number => {
    let v = power();
    while (peek() === "*" || peek() === "/") {
      const op = src[i++];
      const r = power();
      if (op === "/" && r === 0) fail();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  function expr(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = src[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }

  try {
    const v = expr();
    return i === src.length && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * What a cell holds once worked out: a formula's result, a typed number, or
 * text. Formulas may refer to other blank cells the candidate has filled in;
 * a reference loop resolves to nothing rather than running forever.
 */
export function resolveCell(
  sheet: Sheet,
  inputs: Record<string, string>,
  ref: string,
  seen: Set<string> = new Set(),
): number | string | null {
  const key = ref.toUpperCase();
  if (seen.has(key)) return null;
  const raw = cellText(sheet, inputs, key);
  if (raw === undefined || raw === "") return null;
  if (raw.trim().startsWith("=")) {
    const next = new Set(seen).add(key);
    return evaluate(raw.trim().slice(1), (r) => {
      const v = resolveCell(sheet, inputs, r, next);
      return typeof v === "number" ? v : null;
    });
  }
  return asNumber(raw) ?? raw.trim();
}

/** Whether what a cell resolves to matches one of the accepted answers. */
export function cellMatches(resolved: number | string | null, accepted: string[]): boolean {
  if (resolved === null) return false;
  return accepted.some((a) => {
    const n = asNumber(a);
    if (n !== null && typeof resolved === "number") {
      // A rounding difference in the last place is still right.
      const near = (want: number) => Math.abs(resolved - want) <= Math.max(Math.abs(want) * 0.005, 0.0051);
      // "12.5%" may be written as 0.125 (a formula) or as 12.5.
      return near(n) || (a.trim().endsWith("%") && near(n * 100));
    }
    return String(resolved).trim().toLowerCase() === a.trim().toLowerCase();
  });
}
