export type ViewState = {
  centerX: number;
  centerY: number;
  scale: number;
};

export type Status = {
  kind: "ok" | "error";
  message: string;
};

export type Params = Record<string, number>;

export type GraphItem = {
  id: string;
  expr: string;
  color: string;
  thickness: number;
  visible: boolean;
  params: Params;
  paramRanges: Record<string, { min: number; max: number; step: number }>;
  tangent: {
    enabled: boolean;
    x: number;
  };
};

export type PointItem = {
  id: string;
  x: number;
  y: number;
};

export type AppState = {
  graphs: GraphItem[];
  activeId: string;
  xMin: number;
  xMax: number;
  xRangeMode: "viewport" | "custom";
  showGrid: boolean;
  showAxes: boolean;
  snap: boolean;
  showPoints: boolean;
  pointMode: boolean;
  points: PointItem[];
  showIntersections: boolean;
  showMarkers: boolean;
  showLegend: boolean;
  snapStep: number;
  tableStep: number;
  tableCount: number;
  tableRangeMode: "viewport" | "xrange";
  notes: string;
};

export type ProjectFile = {
  version: number;
  state: AppState;
};

export type SavedProject = {
  id: string;
  name: string;
  savedAt: number;
  state: AppState;
};
