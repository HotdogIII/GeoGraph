export const findIntersections = (
  f: (x: number) => number,
  g: (x: number) => number,
  minX: number,
  maxX: number,
  samples: number
) => {
  const points: { x: number; y: number }[] = [];
  const step = (maxX - minX) / samples;
  let prevX = minX;
  let prevY = f(prevX) - g(prevX);
  for (let i = 1; i <= samples; i += 1) {
    const x = minX + step * i;
    const y = f(x) - g(x);
    if (Number.isFinite(prevY) && Number.isFinite(y) && prevY * y <= 0) {
      let a = prevX;
      let b = x;
      for (let j = 0; j < 20; j += 1) {
        const mid = (a + b) / 2;
        const diff = f(mid) - g(mid);
        if (!Number.isFinite(diff)) break;
        if (diff === 0) {
          a = mid;
          b = mid;
          break;
        }
        if (prevY * diff <= 0) {
          b = mid;
        } else {
          a = mid;
          prevY = diff;
        }
      }
      const xi = (a + b) / 2;
      const yi = f(xi);
      if (Number.isFinite(yi)) points.push({ x: xi, y: yi });
    }
    prevX = x;
    prevY = y;
  }
  return points;
};

export const findMarkers = (
  f: (x: number) => number,
  minX: number,
  maxX: number,
  samples: number
) => {
  const markers: { x: number; y: number; type: string; a?: number; b?: number }[] = [];
  const step = (maxX - minX) / samples;
  const eps = 1e-6;
  const df = (x: number) => {
    const h = 1e-4 * Math.max(1, Math.abs(x));
    return (f(x + h) - f(x - h)) / (2 * h);
  };
  const d2f = (x: number) => {
    const h = 1e-3 * Math.max(1, Math.abs(x));
    return (f(x + h) - 2 * f(x) + f(x - h)) / (h * h);
  };

  let prevX = minX;
  let prevY = f(prevX);
  let prevDf = df(prevX);
  let prevD2 = d2f(prevX);

  for (let i = 1; i <= samples; i += 1) {
    const x = minX + step * i;
    const y = f(x);
    const d1 = df(x);
    const d2 = d2f(x);

    if (
      Number.isFinite(prevY) &&
      Number.isFinite(y) &&
      (Math.abs(prevY) > eps || Math.abs(y) > eps) &&
      prevY * y <= 0
    ) {
      markers.push({ x, y, type: "root", a: prevX, b: x });
    }
    if (
      Number.isFinite(prevDf) &&
      Number.isFinite(d1) &&
      (Math.abs(prevDf) > eps || Math.abs(d1) > eps) &&
      prevDf * d1 <= 0
    ) {
      markers.push({ x, y: f(x), type: "ext" });
    }
    if (
      Number.isFinite(prevD2) &&
      Number.isFinite(d2) &&
      (Math.abs(prevD2) > eps || Math.abs(d2) > eps) &&
      prevD2 * d2 <= 0
    ) {
      markers.push({ x, y: f(x), type: "infl" });
    }

    prevX = x;
    prevY = y;
    prevDf = d1;
    prevD2 = d2;
  }
  return markers;
};

export const dedupePoints = (
  points: { x: number; y: number }[],
  eps: number
) => {
  const out: { x: number; y: number }[] = [];
  points.forEach((pt) => {
    const exists = out.some(
      (p) => Math.abs(p.x - pt.x) < eps && Math.abs(p.y - pt.y) < eps
    );
    if (!exists) out.push(pt);
  });
  return out;
};

export const dedupeMarkers = (
  markers: { x: number; y: number; type: string }[],
  eps: number
) => {
  const out: { x: number; y: number; type: string }[] = [];
  markers.forEach((m) => {
    const exists = out.some(
      (p) =>
        p.type === m.type &&
        Math.abs(p.x - m.x) < eps &&
        Math.abs(p.y - m.y) < eps
    );
    if (!exists) out.push(m);
  });
  return out;
};

export const refineRoot = (
  f: (x: number) => number,
  a: number,
  b: number,
  iterations = 30
) => {
  let left = a;
  let right = b;
  let fa = f(left);
  let fb = f(right);
  if (!Number.isFinite(fa) || !Number.isFinite(fb)) return null;
  if (fa === 0) return left;
  if (fb === 0) return right;
  if (fa * fb > 0) return null;
  for (let i = 0; i < iterations; i += 1) {
    const mid = (left + right) / 2;
    const fm = f(mid);
    if (!Number.isFinite(fm)) break;
    if (fm === 0) return mid;
    if (fa * fm <= 0) {
      right = mid;
      fb = fm;
    } else {
      left = mid;
      fa = fm;
    }
  }
  return (left + right) / 2;
};

export const refineDerivativeRoot = (
  f: (x: number) => number,
  x0: number,
  iterations = 20
) => {
  let x = x0;
  for (let i = 0; i < iterations; i += 1) {
    const h = 1e-4 * Math.max(1, Math.abs(x));
    const f1 = (f(x + h) - f(x - h)) / (2 * h);
    const f2 = (f(x + h) - 2 * f(x) + f(x - h)) / (h * h);
    if (!Number.isFinite(f1) || !Number.isFinite(f2) || Math.abs(f2) < 1e-8) {
      break;
    }
    x = x - f1 / f2;
  }
  return x;
};
