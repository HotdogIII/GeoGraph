import type { AppState, Params, ViewState } from "./types";

export const STORAGE_KEY = "geograph_project_v1";
export const LIBRARY_KEY = "geograph_library_v1";
export const PROJECT_VERSION = 1;

export const DEFAULT_VIEW: ViewState = {
  centerX: 0,
  centerY: 0,
  scale: 80,
};

export const DEFAULT_PARAMS: Params = {
  a: 1,
  b: 1,
  c: 0,
  d: 0,
  m: 1,
};

export const FUNCTION_HINTS = [
  "sin(x)",
  "cos(x)",
  "tan(x)",
  "sqrt(x)",
  "abs(x)",
  "log(x)",
  "exp(x)",
  "pi",
  "e",
];

export const FUNCTION_TEMPLATES = [
  { id: "line", label: "Linear", expr: "m*x + b" },
  { id: "quadratic", label: "Quadratisch", expr: "a*x^2 + b*x + c" },
  { id: "sin", label: "Sinus", expr: "a*sin(b*x + c) + d" },
  { id: "cos", label: "Cosinus", expr: "a*cos(b*x + c) + d" },
  { id: "exp", label: "Exponential", expr: "a*exp(b*x) + c" },
  { id: "log", label: "Logarithmus", expr: "a*log(b*x) + c" },
];

export const initialState: AppState = {
  graphs: [],
  activeId: "",
  xMin: -10,
  xMax: 10,
  xRangeMode: "viewport",
  showGrid: true,
  showAxes: true,
  snap: false,
  showPoints: true,
  pointMode: false,
  points: [],
  showIntersections: true,
  showMarkers: true,
  showLegend: true,
  snapStep: 1,
  tableStep: 0.5,
  tableCount: 21,
  tableRangeMode: "xrange",
  notes: "",
};
