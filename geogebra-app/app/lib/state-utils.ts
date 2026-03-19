import { DEFAULT_PARAMS, initialState } from "./constants";
import type { AppState, GraphItem, Params } from "./types";

const isNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isParams = (value: unknown): value is Params => {
  if (!value || typeof value !== "object") return false;
  return Object.values(value as Record<string, unknown>).every(isNumber);
};

const isGraphItem = (value: unknown): value is GraphItem => {
  if (!value || typeof value !== "object") return false;
  const item = value as GraphItem;
  return (
    typeof item.id === "string" &&
    typeof item.expr === "string" &&
    typeof item.color === "string" &&
    isNumber(item.thickness) &&
    typeof item.visible === "boolean" &&
    isParams(item.params) &&
    typeof item.paramRanges === "object" &&
    typeof item.tangent?.enabled === "boolean" &&
    isNumber(item.tangent?.x)
  );
};

export const isAppState = (value: unknown): value is AppState => {
  if (!value || typeof value !== "object") return false;
  const state = value as AppState;
  return (
    Array.isArray(state.graphs) &&
    state.graphs.every(isGraphItem) &&
    typeof state.activeId === "string" &&
    isNumber(state.xMin) &&
    isNumber(state.xMax) &&
    (state.xRangeMode === "viewport" || state.xRangeMode === "custom") &&
    typeof state.showGrid === "boolean" &&
    typeof state.showAxes === "boolean" &&
    typeof state.snap === "boolean" &&
    typeof state.showPoints === "boolean" &&
    typeof state.pointMode === "boolean" &&
    Array.isArray(state.points) &&
    state.points.every(
      (point) =>
        point &&
        typeof point.id === "string" &&
        isNumber(point.x) &&
        isNumber(point.y)
    ) &&
    typeof state.showIntersections === "boolean" &&
    typeof state.showMarkers === "boolean" &&
    typeof state.showLegend === "boolean" &&
    isNumber(state.snapStep) &&
    isNumber(state.tableStep) &&
    isNumber(state.tableCount) &&
    (state.tableRangeMode === "viewport" ||
      state.tableRangeMode === "xrange" ||
      state.tableRangeMode === "custom") &&
    typeof state.notes === "string"
  );
};

export const isStateLike = (value: unknown): value is Partial<AppState> => {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<AppState>;
  return Array.isArray(state.graphs) && state.graphs.every(isGraphItem);
};

export const templateParams = (expr: string): Params => {
  if (expr.includes("m*x")) return { m: 1, b: 0 };
  if (expr.includes("a*x^2")) return { a: 1, b: 0, c: 0 };
  if (expr.includes("a*sin")) return { a: 1, b: 1, c: 0, d: 0 };
  if (expr.includes("a*cos")) return { a: 1, b: 1, c: 0, d: 0 };
  if (expr.includes("exp")) return { a: 1, b: 1, c: 0 };
  if (expr.includes("log")) return { a: 1, b: 1, c: 0 };
  if (expr.includes("abs")) return { a: 1, c: 0, d: 0 };
  if (expr.includes("sqrt")) return { a: 1, c: 0, d: 0 };
  return { ...DEFAULT_PARAMS };
};

export const buildParamRanges = (params: Params) => {
  const ranges: Record<string, { min: number; max: number; step: number }> = {};
  Object.keys(params).forEach((key) => {
    ranges[key] = { min: -10, max: 10, step: 0.1 };
  });
  return ranges;
};

export const normalizeState = (value: Partial<AppState>): AppState => {
  const next: AppState = {
    ...initialState,
    ...value,
    graphs: value.graphs ?? initialState.graphs,
    points: value.points ?? [],
  };
  next.graphs = next.graphs.map((graph) => ({
    ...graph,
    paramRanges:
      graph.paramRanges && Object.keys(graph.paramRanges).length > 0
        ? graph.paramRanges
        : buildParamRanges(graph.params),
  }));
  const mode = value.tableRangeMode as AppState["tableRangeMode"] | "custom" | undefined;
  if (mode === "custom") {
    next.tableRangeMode = "xrange";
  } else if (mode === "viewport" || mode === "xrange") {
    next.tableRangeMode = mode;
  }
  return next;
};
