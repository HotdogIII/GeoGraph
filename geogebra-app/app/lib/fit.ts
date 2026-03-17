import { formatNumber } from "./math-utils";

export type FitPoint = { x: number; y: number };

const buildNormalMatrix = (points: FitPoint[], degree: number) => {
  const n = degree + 1;
  const ata: number[][] = Array.from({ length: n }, () =>
    Array.from({ length: n }, () => 0)
  );
  const atb: number[] = Array.from({ length: n }, () => 0);

  points.forEach((pt) => {
    const powers: number[] = Array.from({ length: n }, () => 1);
    for (let i = 1; i < n; i += 1) {
      powers[i] = powers[i - 1] * pt.x;
    }
    for (let row = 0; row < n; row += 1) {
      atb[row] += powers[row] * pt.y;
      for (let col = 0; col < n; col += 1) {
        ata[row][col] += powers[row] * powers[col];
      }
    }
  });

  return { ata, atb };
};

const solveLinearSystem = (matrix: number[][], rhs: number[]) => {
  const n = rhs.length;
  const a = matrix.map((row) => row.slice());
  const b = rhs.slice();

  for (let i = 0; i < n; i += 1) {
    let pivot = i;
    for (let r = i + 1; r < n; r += 1) {
      if (Math.abs(a[r][i]) > Math.abs(a[pivot][i])) {
        pivot = r;
      }
    }
    if (Math.abs(a[pivot][i]) < 1e-12) return null;
    if (pivot !== i) {
      [a[i], a[pivot]] = [a[pivot], a[i]];
      [b[i], b[pivot]] = [b[pivot], b[i]];
    }

    const diag = a[i][i];
    for (let c = i; c < n; c += 1) {
      a[i][c] /= diag;
    }
    b[i] /= diag;

    for (let r = 0; r < n; r += 1) {
      if (r === i) continue;
      const factor = a[r][i];
      for (let c = i; c < n; c += 1) {
        a[r][c] -= factor * a[i][c];
      }
      b[r] -= factor * b[i];
    }
  }
  return b;
};

export const fitPolynomial = (points: FitPoint[], degree: number) => {
  if (points.length < degree + 1) return null;
  const { ata, atb } = buildNormalMatrix(points, degree);
  return solveLinearSystem(ata, atb);
};

export const buildPolynomialExpr = (coeffs: number[]) => {
  const terms: string[] = [];
  coeffs.forEach((coef, idx) => {
    if (!Number.isFinite(coef) || Math.abs(coef) < 1e-12) return;
    const abs = Math.abs(coef);
    const sign = coef < 0 ? "-" : "+";
    const formatted = formatNumber(abs, 1e-4);
    if (idx === 0) {
      terms.push(coef < 0 ? `-${formatted}` : `${formatted}`);
      return;
    }
    const base = idx === 1 ? "x" : `x^${idx}`;
    const factor = abs === 1 ? base : `${formatted}*${base}`;
    terms.push(`${sign} ${factor}`);
  });
  if (terms.length === 0) return "0";
  return terms.join(" ");
};

export const fitExponential = (points: FitPoint[]) => {
  const filtered = points.filter((pt) => pt.y > 0);
  if (filtered.length < 2) return null;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;
  filtered.forEach((pt) => {
    const ly = Math.log(pt.y);
    sumX += pt.x;
    sumY += ly;
    sumXX += pt.x * pt.x;
    sumXY += pt.x * ly;
  });
  const n = filtered.length;
  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-12) return null;
  const b = (n * sumXY - sumX * sumY) / denom;
  const a = Math.exp((sumY - b * sumX) / n);
  return { a, b };
};

export const fitLogarithmic = (points: FitPoint[]) => {
  const filtered = points.filter((pt) => pt.x > 0);
  if (filtered.length < 2) return null;
  let sumU = 0;
  let sumY = 0;
  let sumUU = 0;
  let sumUY = 0;
  filtered.forEach((pt) => {
    const u = Math.log(pt.x);
    sumU += u;
    sumY += pt.y;
    sumUU += u * u;
    sumUY += u * pt.y;
  });
  const n = filtered.length;
  const denom = n * sumUU - sumU * sumU;
  if (Math.abs(denom) < 1e-12) return null;
  const b = (n * sumUY - sumU * sumY) / denom;
  const a = (sumY - b * sumU) / n;
  return { a, b };
};

export const fitSinus = (points: FitPoint[]) => {
  if (points.length < 3) return null;
  const ys = points.map((pt) => pt.y);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const a = (yMax - yMin) / 2 || 1;
  const d = (yMax + yMin) / 2;

  const xs = points.map((pt) => pt.x);
  const span = Math.max(...xs) - Math.min(...xs);
  const b = span > 0 ? (2 * Math.PI) / span : 1;

  const err = (c: number) => {
    let sum = 0;
    points.forEach((pt) => {
      const pred = a * Math.sin(b * pt.x + c) + d;
      const diff = pt.y - pred;
      sum += diff * diff;
    });
    return sum;
  };

  let bestC = 0;
  let bestErr = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 72; i += 1) {
    const c = -Math.PI + (2 * Math.PI * i) / 72;
    const e = err(c);
    if (e < bestErr) {
      bestErr = e;
      bestC = c;
    }
  }

  return { a, b, c: bestC, d };
};
