import { create, all } from "mathjs";
import type { Params } from "./types";

const math = create(all);

export const niceStep = (raw: number) => {
  if (raw <= 0) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const scaled = raw / base;
  if (scaled < 1.5) return 1 * base;
  if (scaled < 3.5) return 2 * base;
  if (scaled < 7.5) return 5 * base;
  return 10 * base;
};

export const niceNumber = (range: number, round: boolean) => {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const exponent = Math.floor(Math.log10(range));
  const fraction = range / 10 ** exponent;
  let niceFraction: number;
  if (round) {
    if (fraction < 1.5) niceFraction = 1;
    else if (fraction < 3) niceFraction = 2;
    else if (fraction < 7) niceFraction = 5;
    else niceFraction = 10;
  } else {
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
  }
  return niceFraction * 10 ** exponent;
};

export const decimalsForStep = (step: number) => {
  if (step <= 0) return 2;
  const exp = Math.floor(Math.log10(step));
  return Math.max(0, -exp + 1);
};

export const formatNumber = (value: number, step: number) => {
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e6 || abs < 1e-4)) {
    return value.toExponential(2);
  }
  const decimals = decimalsForStep(step);
  let out = value.toFixed(decimals);
  if (out.includes(".")) {
    out = out.replace(/0+$/, "").replace(/\.$/, "");
  }
  return out;
};

export const normalizeExpr = (expr: string) => {
  const superscriptMap: Record<string, string> = {
    "\u2070": "0",
    "\u00B9": "1",
    "\u00B2": "2",
    "\u00B3": "3",
    "\u2074": "4",
    "\u2075": "5",
    "\u2076": "6",
    "\u2077": "7",
    "\u2078": "8",
    "\u2079": "9",
  };
  let next = expr
    .replace(/[\u005E\u02C6\u2038\u2303\u02C4\u0302]/g, "^")
    .replace(/[\u00D7\u22C5\u2219]/g, "*")
    .replace(/\u00F7/g, "/")
    .replace(/[\u2212\u2013\u2014]/g, "-")
    .replace(/(\d),(\d)/g, "$1.$2");
  next = next
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ß/gi, "ss");
  next = next.replace(/[\u2070\u00B9\u00B2\u00B3\u2074\u2075\u2076\u2077\u2078\u2079]+/g, (match) =>
    `^${match
      .split("")
      .map((ch) => superscriptMap[ch] ?? "")
      .join("")}`
  );
  next = next.replace(/\*\*/g, "^");
  next = next.replace(/\s*\^\s*/g, "^");
  // Fallback for keyboard layouts where '^' is swallowed and users type x2 for x^2.
  next = next.replace(/([a-zA-Z])\s*([0-9]+)/g, "$1^$2");
  next = next.replace(/(\d)([a-zA-Z])/g, "$1*$2");
  next = next.replace(/(\d)\s*\(/g, "$1*(");
  next = next.replace(/\)\s*(\d|[a-zA-Z])/g, ")*$1");
  return next;
};

export const formatParseError = (error: unknown) => {
  if (!error || typeof error !== "object") {
    return "Ausdruck nicht gueltig. Bitte pruefen.";
  }
  const message = String((error as { message?: string }).message ?? "").trim();
  const clean = message.replace(/^Error:\s*/i, "");
  const match = clean.match(/char\s*(\d+)/i);
  if (match) {
    return `Parser-Fehler bei Position ${match[1]}: ${clean}`;
  }
  return `Parser-Fehler: ${clean || "Ausdruck nicht gueltig."}`;
};

export const compileExpression = (expr: string) => {
  const node = math.parse(normalizeExpr(expr));
  const code = node.compile();
  return (scope: Record<string, number>) => code.evaluate(scope) as number;
};

export const buildScope = (x: number, params: Params) => ({
  x,
  pi: Math.PI,
  e: Math.E,
  ...params,
});

export const tokenizeExpr = (expr: string) => {
  const tokens: { value: string; type: string }[] = [];
  const regex =
    /(sin|cos|tan|sqrt|abs|log|exp)|([0-9]+(?:\.[0-9]+)?)|([a-zA-Z_]+)|([+\-*/^()])/g;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  while ((match = regex.exec(expr)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ value: expr.slice(lastIndex, match.index), type: "text" });
    }
    if (match[1]) tokens.push({ value: match[1], type: "fn" });
    else if (match[2]) tokens.push({ value: match[2], type: "num" });
    else if (match[3]) tokens.push({ value: match[3], type: "var" });
    else if (match[4]) tokens.push({ value: match[4], type: "op" });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < expr.length) {
    tokens.push({ value: expr.slice(lastIndex), type: "text" });
  }
  return tokens;
};

export const clampCount = (value: number) => Math.max(5, Math.min(200, value));

export const extractVariables = (expr: string) => {
  const normalized = expr
    .replace(/[\u02C6\u0302]/g, "^")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ß/gi, "ss");
  const reserved = new Set([
    "x",
    "pi",
    "e",
    "sin",
    "cos",
    "tan",
    "sqrt",
    "abs",
    "log",
    "exp",
  ]);
  const vars = new Set<string>();
  tokenizeExpr(normalized).forEach((token) => {
    if (token.type === "var") {
      const name = token.value;
      if (!reserved.has(name)) vars.add(name);
    }
  });
  return Array.from(vars);
};
