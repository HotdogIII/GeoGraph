"use client";

import type { MouseEvent, WheelEvent, ChangeEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { create, all } from "mathjs";

type ViewState = {
  centerX: number;
  centerY: number;
  scale: number;
};

type Status = {
  kind: "ok" | "error";
  message: string;
};

type Params = Record<string, number>;

type GraphItem = {
  id: string;
  expr: string;
  color: string;
  thickness: number;
  visible: boolean;
  params: Params;
  tangent: {
    enabled: boolean;
    x: number;
  };
};

type PointItem = {
  id: string;
  x: number;
  y: number;
};

type AppState = {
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
};

type ProjectFile = {
  version: number;
  state: AppState;
};

const STORAGE_KEY = "geograph_project_v1";
const PROJECT_VERSION = 1;

const math = create(all);

const DEFAULT_VIEW: ViewState = {
  centerX: 0,
  centerY: 0,
  scale: 60,
};

const DEFAULT_PARAMS: Params = {
  a: 1,
  b: 1,
  c: 0,
  d: 0,
  m: 1,
};

const niceStep = (raw: number) => {
  if (raw <= 0) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  const scaled = raw / base;
  if (scaled < 1.5) return 1 * base;
  if (scaled < 3.5) return 2 * base;
  if (scaled < 7.5) return 5 * base;
  return 10 * base;
};

const decimalsForStep = (step: number) => {
  if (step <= 0) return 2;
  const exp = Math.floor(Math.log10(step));
  return Math.max(0, -exp + 1);
};

const formatNumber = (value: number, step: number) => {
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e6 || abs < 1e-4)) {
    return value.toExponential(2);
  }
  const decimals = decimalsForStep(step);
  return value.toFixed(decimals).replace(/\.?0+$/, "");
};

const normalizeExpr = (expr: string) => {
  let next = expr;
  next = next.replace(/(\d)([a-zA-Z])/g, "$1*$2");
  next = next.replace(/(\d)\s*\(/g, "$1*(");
  next = next.replace(/\)\s*(\d|[a-zA-Z])/g, ")*$1");
  next = next.replace(/([a-zA-Z])\s*(\d)/g, "$1*$2");
  return next;
};

const formatParseError = (error: unknown) => {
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

const compileExpression = (expr: string) => {
  const node = math.parse(normalizeExpr(expr));
  const code = node.compile();
  return (scope: Record<string, number>) => code.evaluate(scope) as number;
};

const buildScope = (x: number, params: Params) => ({
  x,
  pi: Math.PI,
  e: Math.E,
  ...params,
});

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
    typeof item.tangent?.enabled === "boolean" &&
    isNumber(item.tangent?.x)
  );
};

const isAppState = (value: unknown): value is AppState => {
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
    )
  );
};

const initialState: AppState = {
  graphs: [
    {
      id: "g1",
      expr: "sin(x)",
      color: "#1f6feb",
      thickness: 2,
      visible: true,
      params: { ...DEFAULT_PARAMS },
      tangent: { enabled: false, x: 0 },
    },
  ],
  activeId: "g1",
  xMin: -10,
  xMax: 10,
  xRangeMode: "viewport",
  showGrid: true,
  showAxes: true,
  snap: false,
  showPoints: true,
  pointMode: false,
  points: [],
};

const templateParams = (expr: string): Params => {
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

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewRef = useRef<ViewState>({ ...DEFAULT_VIEW });
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });

  const historyRef = useRef<AppState[]>([]);
  const futureRef = useRef<AppState[]>([]);

  const [appState, setAppState] = useState<AppState>(initialState);
  const [status, setStatus] = useState<Status>({
    kind: "ok",
    message: "Bereit.",
  });
  const [coords, setCoords] = useState({ x: 0, y: 0 });

  const {
    graphs,
    activeId,
    xMin,
    xMax,
    xRangeMode,
    showGrid,
    showAxes,
    snap,
    showPoints,
    pointMode,
    points,
  } = appState;

  const activeGraph = useMemo(
    () => graphs.find((graph) => graph.id === activeId) ?? graphs[0],
    [graphs, activeId]
  );

  const compiledGraphs = useMemo(
    () =>
      graphs.map((graph) => {
        try {
          const compiled = compileExpression(graph.expr);
          const fn = (x: number) => compiled(buildScope(x, graph.params));
          return { ...graph, fn, error: "" };
        } catch (error) {
          return {
            ...graph,
            fn: null,
            error: formatParseError(error),
          };
        }
      }),
    [graphs]
  );

  const commit = useCallback(
    (updater: (prev: AppState) => AppState, skipHistory?: boolean) => {
      setAppState((prev) => {
        const next = updater(prev);
        if (!skipHistory) {
          historyRef.current = [...historyRef.current, prev];
          futureRef.current = [];
        }
        return next;
      });
    },
    []
  );

  const undo = useCallback(() => {
    setAppState((prev) => {
      const last = historyRef.current.pop();
      if (!last) return prev;
      futureRef.current = [prev, ...futureRef.current];
      return last;
    });
  }, []);

  const redo = useCallback(() => {
    setAppState((prev) => {
      const next = futureRef.current.shift();
      if (!next) return prev;
      historyRef.current = [...historyRef.current, prev];
      return next;
    });
  }, []);

  const updateGraph = useCallback(
    (id: string, patch: Partial<GraphItem>) => {
      commit((prev) => ({
        ...prev,
        graphs: prev.graphs.map((graph) =>
          graph.id === id ? { ...graph, ...patch } : graph
        ),
      }));
    },
    [commit]
  );

  const updateParam = useCallback(
    (id: string, key: string, value: number) => {
      commit((prev) => ({
        ...prev,
        graphs: prev.graphs.map((graph) =>
          graph.id === id
            ? { ...graph, params: { ...graph.params, [key]: value } }
            : graph
        ),
      }));
    },
    [commit]
  );

  const addGraph = useCallback(() => {
    commit((prev) => {
      const nextId = `g${prev.graphs.length + 1}`;
      const nextGraph: GraphItem = {
        id: nextId,
        expr: "x",
        color: "#e08a3c",
        thickness: 2,
        visible: true,
        params: { ...DEFAULT_PARAMS },
        tangent: { enabled: false, x: 0 },
      };
      return {
        ...prev,
        graphs: [...prev.graphs, nextGraph],
        activeId: nextId,
      };
    });
  }, [commit]);

  const removeGraph = useCallback(
    (id: string) => {
      commit((prev) => {
        const next = prev.graphs.filter((graph) => graph.id !== id);
        const nextActive =
          prev.activeId === id && next.length > 0 ? next[0].id : prev.activeId;
        return {
          ...prev,
          graphs: next,
          activeId: nextActive,
        };
      });
    },
    [commit]
  );

  useEffect(() => {
    const firstError = compiledGraphs.find((graph) => graph.error);
    if (firstError?.error) {
      setStatus({
        kind: "error",
        message: `Fehler in ${firstError.expr}: ${firstError.error}`,
      });
      return;
    }
    if (xRangeMode === "custom" && xMin >= xMax) {
      setStatus({
        kind: "error",
        message: "x-Min muss kleiner als x-Max sein.",
      });
      return;
    }
    setStatus({ kind: "ok", message: "Bereit." });
  }, [compiledGraphs, xMin, xMax, xRangeMode]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key === "z") {
        event.preventDefault();
        undo();
        return;
      }
      if (event.ctrlKey && event.key === "y") {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key.toLowerCase() === "t" && activeGraph) {
        event.preventDefault();
        updateGraph(activeGraph.id, {
          tangent: {
            ...activeGraph.tangent,
            enabled: !activeGraph.tangent.enabled,
          },
        });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [activeGraph, redo, undo, updateGraph]);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (
      rect.width !== sizeRef.current.w ||
      rect.height !== sizeRef.current.h ||
      dpr !== sizeRef.current.dpr
    ) {
      sizeRef.current = { w: rect.width, h: rect.height, dpr };
      canvas.width = Math.floor(rect.width * dpr);
      canvas.height = Math.floor(rect.height * dpr);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const { centerX, centerY, scale } = viewRef.current;
    const midX = rect.width / 2;
    const midY = rect.height / 2;

    ctx.fillStyle = "#f6f2ec";
    ctx.fillRect(0, 0, rect.width, rect.height);

    let tickStep = niceStep(90 / scale);
    const maxAbsX = Math.max(
      Math.abs(centerX - midX / scale),
      Math.abs(centerX + midX / scale)
    );
    const sampleLabel = formatNumber(maxAbsX, tickStep);
    const labelTargetPx = Math.max(90, sampleLabel.length * 7 + 22);
    tickStep = niceStep(labelTargetPx / scale);

    if (showGrid) {
      const step = tickStep;
      const startX = Math.floor((centerX - midX / scale) / step) * step;
      const endX = Math.ceil((centerX + midX / scale) / step) * step;
      const startY = Math.floor((centerY - midY / scale) / step) * step;
      const endY = Math.ceil((centerY + midY / scale) / step) * step;

      ctx.strokeStyle = "rgba(30, 34, 50, 0.08)";
      ctx.lineWidth = 1;

      for (let x = startX; x <= endX; x += step) {
        const sx = (x - centerX) * scale + midX;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, rect.height);
        ctx.stroke();
      }

      for (let y = startY; y <= endY; y += step) {
        const sy = midY - (y - centerY) * scale;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(rect.width, sy);
        ctx.stroke();
      }
    }

    if (showAxes) {
      ctx.strokeStyle = "rgba(24, 28, 42, 0.5)";
      ctx.lineWidth = 1.5;

      const axisX = midY + centerY * scale;
      const axisY = midX - centerX * scale;

      ctx.beginPath();
      ctx.moveTo(0, axisX);
      ctx.lineTo(rect.width, axisX);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(axisY, 0);
      ctx.lineTo(axisY, rect.height);
      ctx.stroke();
    }

    if (xRangeMode === "custom" && xMin >= xMax) return;

    const visibleMinX =
      xRangeMode === "custom" ? xMin : centerX - midX / scale;
    const visibleMaxX =
      xRangeMode === "custom" ? xMax : centerX + midX / scale;

    const axisX = midY + centerY * scale;
    const axisY = midX - centerX * scale;

    if (showAxes) {
      ctx.fillStyle = "rgba(24, 28, 42, 0.75)";
      ctx.font = "12px 'Space Grotesk', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";

      const startLabelX =
        Math.floor((centerX - midX / scale) / tickStep) * tickStep;
      const endLabelX =
        Math.ceil((centerX + midX / scale) / tickStep) * tickStep;
      for (let x = startLabelX; x <= endLabelX; x += tickStep) {
        if (Math.abs(x) < tickStep * 0.4) continue;
        const sx = (x - centerX) * scale + midX;
        if (sx < 12 || sx > rect.width - 12) continue;
        ctx.fillText(formatNumber(x, tickStep), sx, axisX + 6);
      }

      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      const startLabelY =
        Math.floor((centerY - midY / scale) / tickStep) * tickStep;
      const endLabelY =
        Math.ceil((centerY + midY / scale) / tickStep) * tickStep;
      for (let y = startLabelY; y <= endLabelY; y += tickStep) {
        if (Math.abs(y) < tickStep * 0.4) continue;
        const sy = midY - (y - centerY) * scale;
        if (sy < 12 || sy > rect.height - 12) continue;
        ctx.fillText(formatNumber(y, tickStep), axisY - 6, sy);
      }
    }

    compiledGraphs.forEach((graph) => {
      if (!graph.visible || !graph.fn) return;

      ctx.strokeStyle = graph.color;
      ctx.lineWidth = graph.thickness;
      ctx.beginPath();

      let started = false;
      const pixelStep = 1;

      for (let px = 0; px <= rect.width; px += pixelStep) {
        const x = (px - midX) / scale + centerX;
        if (x < visibleMinX || x > visibleMaxX) {
          started = false;
          continue;
        }

        let y: number;
        try {
          y = graph.fn(x);
        } catch {
          started = false;
          continue;
        }

        if (!Number.isFinite(y)) {
          started = false;
          continue;
        }

        const py = midY - (y - centerY) * scale;
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }

      ctx.stroke();

      if (graph.tangent.enabled && Number.isFinite(graph.tangent.x)) {
        const tx = graph.tangent.x;
        const h = 1e-4 * Math.max(1, Math.abs(tx));
        try {
          const y0 = graph.fn(tx);
          const y1 = graph.fn(tx + h);
          const y2 = graph.fn(tx - h);
          const slope = (y1 - y2) / (2 * h);
          const lineMinX = visibleMinX;
          const lineMaxX = visibleMaxX;
          const yMin = y0 + slope * (lineMinX - tx);
          const yMax = y0 + slope * (lineMaxX - tx);

          ctx.save();
          ctx.setLineDash([6, 6]);
          ctx.strokeStyle = graph.color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(
            (lineMinX - centerX) * scale + midX,
            midY - (yMin - centerY) * scale
          );
          ctx.lineTo(
            (lineMaxX - centerX) * scale + midX,
            midY - (yMax - centerY) * scale
          );
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = graph.color;
          ctx.beginPath();
          ctx.arc(
            (tx - centerX) * scale + midX,
            midY - (y0 - centerY) * scale,
            4,
            0,
            Math.PI * 2
          );
          ctx.fill();
          ctx.restore();
        } catch {
          // ignore tangent errors
        }
      }
    });

    if (showPoints) {
      ctx.fillStyle = "rgba(20, 22, 34, 0.85)";
      points.forEach((pt) => {
        const px = (pt.x - centerX) * scale + midX;
        const py = midY - (pt.y - centerY) * scale;
        ctx.beginPath();
        ctx.arc(px, py, 4, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }, [
    compiledGraphs,
    showGrid,
    showAxes,
    xMin,
    xMax,
    xRangeMode,
    showPoints,
    points,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  useEffect(() => {
    const handleResize = () => draw();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [draw]);

  const updateCoords = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const { centerX, centerY, scale } = viewRef.current;
      const x = (clientX - rect.left - rect.width / 2) / scale + centerX;
      const y = (rect.height / 2 - (clientY - rect.top)) / scale + centerY;
      setCoords({ x, y });
    },
    [setCoords]
  );

  const handleWheel = useCallback(
    (event: WheelEvent<HTMLCanvasElement>) => {
      event.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const { centerX, centerY, scale } = viewRef.current;
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      const worldX = (mouseX - rect.width / 2) / scale + centerX;
      const worldY = (rect.height / 2 - mouseY) / scale + centerY;

      const direction = event.deltaY > 0 ? 0.9 : 1.1;
      const nextScale = scale * direction;
      const nextCenterX = worldX - (mouseX - rect.width / 2) / nextScale;
      const nextCenterY = worldY - (rect.height / 2 - mouseY) / nextScale;

      viewRef.current = {
        centerX: nextCenterX,
        centerY: nextCenterY,
        scale: nextScale,
      };
      draw();
    },
    [draw]
  );

  const handlePointerDown = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      draggingRef.current = true;
      movedRef.current = false;
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
    },
    []
  );

  const handlePointerMove = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      updateCoords(event.clientX, event.clientY);
      if (!draggingRef.current) return;
      const { centerX, centerY, scale } = viewRef.current;
      const dx = (event.clientX - lastPointerRef.current.x) / scale;
      const dy = (event.clientY - lastPointerRef.current.y) / scale;
      if (Math.abs(dx) > 0.001 || Math.abs(dy) > 0.001) {
        movedRef.current = true;
      }
      viewRef.current = {
        centerX: centerX - dx,
        centerY: centerY + dy,
        scale,
      };
      lastPointerRef.current = { x: event.clientX, y: event.clientY };
      draw();
    },
    [draw, updateCoords]
  );

  const addPointAt = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const { centerX, centerY, scale } = viewRef.current;
      let x = (clientX - rect.left - rect.width / 2) / scale + centerX;
      let y = (rect.height / 2 - (clientY - rect.top)) / scale + centerY;
      if (snap) {
        x = Math.round(x);
        y = Math.round(y);
      }
      const point: PointItem = {
        id: `p${Date.now()}`,
        x,
        y,
      };
      commit((prev) => ({ ...prev, points: [...prev.points, point] }));
    },
    [commit, snap]
  );

  const handlePointerUp = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const { centerX, centerY, scale } = viewRef.current;
      const worldX = (event.clientX - rect.left - rect.width / 2) / scale +
        centerX;

      if (pointMode && !movedRef.current) {
        addPointAt(event.clientX, event.clientY);
      } else if (
        activeGraph?.tangent.enabled &&
        !movedRef.current &&
        !pointMode
      ) {
        updateGraph(activeGraph.id, {
          tangent: { ...activeGraph.tangent, x: worldX },
        });
      }

      draggingRef.current = false;
      if (snap) {
        viewRef.current = {
          ...viewRef.current,
          centerX: Math.round(viewRef.current.centerX),
          centerY: Math.round(viewRef.current.centerY),
        };
        draw();
      }
    },
    [
      activeGraph,
      addPointAt,
      draw,
      pointMode,
      snap,
      updateGraph,
    ]
  );

  const resetView = () => {
    viewRef.current = { ...DEFAULT_VIEW };
    draw();
  };

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL("image/png");
    const link = document.createElement("a");
    link.href = url;
    link.download = "geograph.png";
    link.click();
  };

  const exportProject = () => {
    const payload: ProjectFile = {
      version: PROJECT_VERSION,
      state: appState,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "geograph-project.json";
    link.click();
    URL.revokeObjectURL(url);
  };

  const triggerImport = () => {
    fileInputRef.current?.click();
  };

  const handleImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as
          | ProjectFile
          | AppState;
        let nextState: AppState | null = null;
        if ("version" in parsed && "state" in parsed) {
          if (parsed.version !== PROJECT_VERSION) {
            setStatus({
              kind: "error",
              message: "Import fehlgeschlagen: Version nicht unterstuetzt.",
            });
            return;
          }
          if (isAppState(parsed.state)) {
            nextState = parsed.state;
          }
        } else if (isAppState(parsed)) {
          nextState = parsed;
        }
        if (!nextState) {
          setStatus({
            kind: "error",
            message: "Import fehlgeschlagen: Datei ungueltig.",
          });
          return;
        }
        setAppState(nextState);
        historyRef.current = [];
        futureRef.current = [];
        setStatus({ kind: "ok", message: "Projekt importiert." });
      } catch {
        setStatus({ kind: "error", message: "Import fehlgeschlagen." });
      } finally {
        if (event.target) event.target.value = "";
      }
    };
    reader.readAsText(file);
  };

  const saveProject = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
      setStatus({ kind: "ok", message: "Projekt gespeichert." });
    } catch {
      setStatus({ kind: "error", message: "Speichern fehlgeschlagen." });
    }
  };

  const loadProject = () => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        setStatus({ kind: "error", message: "Kein Projekt gefunden." });
        return;
      }
      const parsed = JSON.parse(raw) as AppState;
      setAppState(parsed);
      historyRef.current = [];
      futureRef.current = [];
      setStatus({ kind: "ok", message: "Projekt geladen." });
    } catch {
      setStatus({ kind: "error", message: "Laden fehlgeschlagen." });
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden="true" />
          <div>
            <div className="title">GeoGraph</div>
            <div className="subtitle">Graphen zuerst. Klar. Schnell.</div>
          </div>
        </div>
        <div className="actions">
          <button className="btn ghost" type="button" onClick={undo}>
            Undo
          </button>
          <button className="btn ghost" type="button" onClick={redo}>
            Redo
          </button>
          <button className="btn ghost" type="button" onClick={saveProject}>
            Speichern
          </button>
          <button className="btn ghost" type="button" onClick={loadProject}>
            Laden
          </button>
          <button className="btn ghost" type="button" onClick={exportProject}>
            Export
          </button>
          <button className="btn ghost" type="button" onClick={triggerImport}>
            Import
          </button>
          <button className="btn ghost" type="button" onClick={resetView}>
            Ansicht zuruecksetzen
          </button>
          <button className="btn" type="button" onClick={exportPng}>
            PNG exportieren
          </button>
          <input
            ref={fileInputRef}
            className="file-input"
            type="file"
            accept="application/json"
            onChange={handleImport}
          />
        </div>
      </header>

      <main className="layout">
        <section className="panel">
          <div className="panel-header">
            <div className="panel-title">Graphen</div>
            <div className="panel-help">
              Mehrere Funktionen gleichzeitig anzeigen und verwalten.
            </div>
          </div>
          <div className="graph-list">
            {graphs.map((graph, index) => (
              <button
                key={graph.id}
                type="button"
                className={`graph-item ${
                  graph.id === activeId ? "active" : ""
                }`}
                onClick={() => commit((prev) => ({ ...prev, activeId: graph.id }))}
              >
                <span
                  className="graph-dot"
                  style={{ background: graph.color }}
                  aria-hidden="true"
                />
                <span className="graph-label">
                  {index + 1}. {graph.expr}
                </span>
                <input
                  type="checkbox"
                  checked={graph.visible}
                  onChange={(event) =>
                    updateGraph(graph.id, { visible: event.target.checked })
                  }
                  onClick={(event) => event.stopPropagation()}
                />
                {graphs.length > 1 && (
                  <span
                    className="graph-remove"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeGraph(graph.id);
                    }}
                  >
                    Entfernen
                  </span>
                )}
              </button>
            ))}
          </div>
          <button className="btn ghost full" type="button" onClick={addGraph}>
            + Graph hinzufuegen
          </button>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Aktiver Graph</div>
            <div className="panel-help">
              Beispiele: <span>sin(x)</span>, <span>x^2 - 3*x + 2</span>,{" "}
              <span>0.5*cos(2*x)</span>
            </div>
          </div>
          <div className="field">
            <label htmlFor="expr">y =</label>
            <input
              id="expr"
              type="text"
              value={activeGraph?.expr ?? ""}
              onChange={(event) =>
                activeGraph &&
                updateGraph(activeGraph.id, { expr: event.target.value })
              }
              spellCheck={false}
            />
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="color">Farbe</label>
              <input
                id="color"
                type="color"
                value={activeGraph?.color ?? "#1f6feb"}
                onChange={(event) =>
                  activeGraph &&
                  updateGraph(activeGraph.id, { color: event.target.value })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="thickness">Linienstaerke</label>
              <input
                id="thickness"
                type="range"
                min={1}
                max={6}
                value={activeGraph?.thickness ?? 2}
                onChange={(event) =>
                  activeGraph &&
                  updateGraph(activeGraph.id, {
                    thickness: Number(event.target.value),
                  })
                }
              />
            </div>
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Parameter</div>
            <div className="panel-help">
              Passe a, b, c, d, m fuer den aktiven Graphen an.
            </div>
          </div>
          <div className="param-list">
            {activeGraph &&
              Object.entries(activeGraph.params).map(([key, value]) => (
                <div className="param-row" key={key}>
                  <div className="param-label">{key}</div>
                  <input
                    className="param-range"
                    type="range"
                    min={-10}
                    max={10}
                    step={0.1}
                    value={value}
                    onChange={(event) =>
                      updateParam(activeGraph.id, key, Number(event.target.value))
                    }
                  />
                  <input
                    className="param-input"
                    type="number"
                    step={0.1}
                    value={value}
                    onChange={(event) =>
                      updateParam(activeGraph.id, key, Number(event.target.value))
                    }
                  />
                </div>
              ))}
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Tangente</div>
            <div className="panel-help">
              Tangente am aktiven Graphen per Klick setzen (Hotkey: T).
            </div>
          </div>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={activeGraph?.tangent.enabled ?? false}
                onChange={(event) =>
                  activeGraph &&
                  updateGraph(activeGraph.id, {
                    tangent: {
                      ...activeGraph.tangent,
                      enabled: event.target.checked,
                    },
                  })
                }
              />
              <span>Tangente zeigen</span>
            </label>
            <div className="field">
              <label htmlFor="tangentX">x0</label>
              <input
                id="tangentX"
                type="number"
                step={0.1}
                value={activeGraph?.tangent.x ?? 0}
                onChange={(event) =>
                  activeGraph &&
                  updateGraph(activeGraph.id, {
                    tangent: {
                      ...activeGraph.tangent,
                      x: Number(event.target.value),
                    },
                  })
                }
              />
            </div>
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">x-Bereich</div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="xrange">x-Bereich</label>
              <select
                id="xrange"
                value={xRangeMode}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    xRangeMode: event.target.value as "viewport" | "custom",
                  }))
                }
              >
                <option value="viewport">Unendlich (sichtbar)</option>
                <option value="custom">Manuell</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="xmin">x-Min</label>
              <input
                id="xmin"
                type="number"
                value={xMin}
                step={1}
                disabled={xRangeMode !== "custom"}
                onChange={(event) =>
                  commit((prev) => ({ ...prev, xMin: Number(event.target.value) }))
                }
              />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="xmax">x-Max</label>
              <input
                id="xmax"
                type="number"
                value={xMax}
                step={1}
                disabled={xRangeMode !== "custom"}
                onChange={(event) =>
                  commit((prev) => ({ ...prev, xMax: Number(event.target.value) }))
                }
              />
            </div>
            <div className="field">
              <label className="muted">Hinweis</label>
              <div className="note">
                Unendlich zeigt immer den kompletten sichtbaren Bereich.
              </div>
            </div>
          </div>

          <div className="toggle-row">
            <label className="toggle">
              <input
                id="showGrid"
                type="checkbox"
                checked={showGrid}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    showGrid: event.target.checked,
                  }))
                }
              />
              <span>Raster</span>
            </label>
            <label className="toggle">
              <input
                id="showAxes"
                type="checkbox"
                checked={showAxes}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    showAxes: event.target.checked,
                  }))
                }
              />
              <span>Achsen</span>
            </label>
            <label className="toggle">
              <input
                id="snap"
                type="checkbox"
                checked={snap}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    snap: event.target.checked,
                  }))
                }
              />
              <span>Snap auf 1</span>
            </label>
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Punkte</div>
            <div className="panel-help">
              Punktmodus aktivieren und mit Klick Punkte setzen.
            </div>
          </div>
          <div className="row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={pointMode}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    pointMode: event.target.checked,
                  }))
                }
              />
              <span>Punktmodus</span>
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showPoints}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    showPoints: event.target.checked,
                  }))
                }
              />
              <span>Punkte anzeigen</span>
            </label>
          </div>
          <div className="point-list">
            {points.length === 0 ? (
              <div className="note">Noch keine Punkte.</div>
            ) : (
              points.map((pt) => (
                <div className="point-item" key={pt.id}>
                  <span>
                    ({formatNumber(pt.x, 0.01)}, {formatNumber(pt.y, 0.01)})
                  </span>
                  <button
                    className="link-button"
                    type="button"
                    onClick={() =>
                      commit((prev) => ({
                        ...prev,
                        points: prev.points.filter((p) => p.id !== pt.id),
                      }))
                    }
                  >
                    Entfernen
                  </button>
                </div>
              ))
            )}
          </div>
          {points.length > 0 && (
            <button
              className="btn ghost full"
              type="button"
              onClick={() => commit((prev) => ({ ...prev, points: [] }))}
            >
              Alle Punkte loeschen
            </button>
          )}

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Beispiele</div>
            <div className="panel-help">Ein Klick setzt den Ausdruck.</div>
          </div>
          <div className="chips">
            {[
              "sin(x)",
              "cos(x) + 0.5*sin(2*x)",
              "x^3 - 4*x",
              "1/(x)",
              "sqrt(abs(x))",
            ].map((example) => (
              <button
                className="chip"
                type="button"
                key={example}
                onClick={() =>
                  activeGraph &&
                  updateGraph(activeGraph.id, { expr: example })
                }
              >
                {example}
              </button>
            ))}
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Vorlagen</div>
            <div className="panel-help">
              Klicke, um eine Funktionsvorlage zu setzen.
            </div>
          </div>
          <div className="chips">
            {[
              { label: "Allg. Sinus", expr: "a*sin(b*(x-c)) + d" },
              { label: "Allg. Cosinus", expr: "a*cos(b*(x-c)) + d" },
              { label: "Quadratisch", expr: "a*x^2 + b*x + c" },
              { label: "Linear", expr: "m*x + b" },
              { label: "Exponential", expr: "a*exp(b*x) + c" },
              { label: "Logarithmus", expr: "a*log(b*x) + c" },
              { label: "Betrag", expr: "a*abs(x-c) + d" },
              { label: "Wurzel", expr: "a*sqrt(x-c) + d" },
            ].map((template) => (
              <button
                className="chip"
                type="button"
                key={template.label}
                onClick={() =>
                  activeGraph &&
                  updateGraph(activeGraph.id, {
                    expr: template.expr,
                    params: templateParams(template.expr),
                  })
                }
              >
                {template.label}
              </button>
            ))}
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Hinweise</div>
            <div className="panel-help">
              Funktionen ohne <span>Math.</span> nutzen: <span>sin</span>,{" "}
              <span>cos</span>, <span>tan</span>, <span>sqrt</span>,{" "}
              <span>abs</span>, <span>log</span>, <span>exp</span>.
            </div>
          </div>
          <div className={`status ${status.kind}`}>{status.message}</div>
        </section>

        <section className="canvas-wrap">
          <div className="canvas-toolbar">
            <div className="hint">Zoomen: Mausrad - Verschieben: Drag</div>
            <div className="coords">
              x: {formatNumber(coords.x, 1 / viewRef.current.scale)}, y:{" "}
              {formatNumber(coords.y, 1 / viewRef.current.scale)}
            </div>
          </div>
          <div className="canvas-shell">
            <canvas
              ref={canvasRef}
              className="graph"
              onWheel={handleWheel}
              onMouseDown={handlePointerDown}
              onMouseMove={handlePointerMove}
              onMouseUp={handlePointerUp}
              onMouseLeave={handlePointerUp}
              onContextMenu={(event) => event.preventDefault()}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
