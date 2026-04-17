"use client";

import type { ChangeEvent, MouseEvent, TouchEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_PARAMS,
  DEFAULT_VIEW,
  FUNCTION_HINTS,
  FUNCTION_TEMPLATES,
  LIBRARY_KEY,
  PROJECT_VERSION,
  STORAGE_KEY,
  initialState,
} from "./lib/constants";
import {
  buildScope,
  clampCount,
  compileExpression,
  extractVariables,
  formatNumber,
  formatParseError,
  niceNumber,
  niceStep,
  tokenizeExpr,
} from "./lib/math-utils";
import {
  dedupeMarkers,
  dedupePoints,
  findIntersections,
  findMarkers,
  refineDerivativeRoot,
  refineRoot,
} from "./lib/analysis";
import type {
  AppState,
  GraphItem,
  PointItem,
  ProjectFile,
  SavedProject,
  Status,
  ViewState,
} from "./lib/types";
import {
  isAppState,
  isStateLike,
  buildParamRanges,
  normalizeState,
  templateParams,
} from "./lib/state-utils";
import {
  buildPolynomialExpr,
  fitExponential,
  fitLogarithmic,
  fitPolynomial,
  fitSinus,
} from "./lib/fit";

export default function GraphApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fullscreenRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);
  const viewRef = useRef<ViewState>({ ...DEFAULT_VIEW });
  const draggingRef = useRef(false);
  const movedRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const rafRef = useRef<number | null>(null);
  const legendRef = useRef<{ x: number; y: number; w: number; h: number; rowH: number; ids: string[] } | null>(null);
  const legendColorTargetRef = useRef<string | null>(null);
  const drawRef = useRef<() => void>(() => undefined);
  const paramOverlayRef = useRef<HTMLDivElement | null>(null);
  const termsOverlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    type: "param" | "terms";
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const historyRef = useRef<AppState[]>([]);
  const futureRef = useRef<AppState[]>([]);

  const [appState, setAppState] = useState<AppState>(initialState);
  const [status, setStatus] = useState<Status>({
    kind: "ok",
    message: "Bereit.",
  });
  const [coords, setCoords] = useState({ x: 0, y: 0 });
  const [viewTick, setViewTick] = useState(0);
  const [projectName, setProjectName] = useState("Projekt");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isTableOpen, setIsTableOpen] = useState(false);
  const [showFullscreenParams, setShowFullscreenParams] = useState(true);
  const [showFullscreenTerms, setShowFullscreenTerms] = useState(true);
  const [paramPos, setParamPos] = useState({ x: 12, y: 12 });
  const [termsPos, setTermsPos] = useState<{ x: number | null; y: number }>({
    x: null,
    y: 12,
  });
  const [fitType, setFitType] = useState<
    "linear" | "quadratic" | "cubic" | "exponential" | "logarithmic" | "sinus"
  >("quadratic");
  const [library, setLibrary] = useState<SavedProject[]>(() => {
    try {
      const raw = localStorage.getItem(LIBRARY_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as SavedProject[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const getNextGraphId = useCallback((existing: GraphItem[]) => {
    let max = 0;
    const used = new Set(existing.map((graph) => graph.id));
    existing.forEach((graph) => {
      const match = /^g(\d+)$/.exec(graph.id);
      if (match) {
        const num = Number(match[1]);
        if (Number.isFinite(num) && num > max) max = num;
      }
    });
    let candidate = `g${max + 1}`;
    while (used.has(candidate)) {
      max += 1;
      candidate = `g${max + 1}`;
    }
    return candidate;
  }, []);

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
    showIntersections,
    showMarkers,
    snapStep,
    tableStep,
    tableCount,
    tableRangeMode,
    notes,
  } = appState;

  const activeGraph = useMemo(
    () => graphs.find((graph) => graph.id === activeId) ?? graphs[0] ?? null,
    [graphs, activeId]
  );

  const validateExpression = useCallback((expr: string) => {
    const raw = expr.trim();
    if (!raw) return "Bitte einen Ausdruck eingeben.";
    if (/[+\-*/^]\s*[+\-*/^]/.test(raw)) {
      return "Ungueltiger Ausdruck: Zwei Rechenzeichen hintereinander.";
    }
    return "";
  }, []);

  const syntaxTokens = useMemo(
    () => tokenizeExpr(activeGraph?.expr ?? ""),
    [activeGraph?.expr]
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

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      drawRef.current();
    });
  }, []);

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

  const updateParamRange = useCallback(
    (id: string, key: string, range: { min: number; max: number; step: number }) => {
      let min = range.min;
      let max = range.max;
      if (min >= max) {
        max = min + 1;
      }
      const nextRange = { min, max, step: Math.max(0.01, range.step || 0.1) };
      commit((prev) => ({
        ...prev,
        graphs: prev.graphs.map((graph) =>
          graph.id === id
            ? {
                ...graph,
                paramRanges: { ...graph.paramRanges, [key]: nextRange },
              }
            : graph
        ),
      }));
    },
    [commit]
  );

  const applyTemplate = useCallback(
    (expr: string) => {
      if (!activeGraph) return;
      const params = templateParams(expr);
      updateGraph(activeGraph.id, {
        expr,
        params,
        paramRanges: buildParamRanges(params),
      });
    },
    [activeGraph, updateGraph]
  );

  const syncGraphParams = useCallback((graph: GraphItem) => {
    const vars = extractVariables(graph.expr);
    const nextParams: Record<string, number> = { ...graph.params };
    const nextRanges: Record<string, { min: number; max: number; step: number }> = {
      ...(graph.paramRanges ?? {}),
    };

    vars.forEach((name) => {
      if (nextParams[name] === undefined) nextParams[name] = 1;
      if (!nextRanges[name]) nextRanges[name] = { min: -10, max: 10, step: 0.1 };
    });

    Object.keys(nextParams).forEach((key) => {
      if (!vars.includes(key)) delete nextParams[key];
    });
    Object.keys(nextRanges).forEach((key) => {
      if (!vars.includes(key)) delete nextRanges[key];
    });

    return { ...graph, params: nextParams, paramRanges: nextRanges };
  }, []);

  const compiledGraphs = useMemo(
    () =>
      graphs.map((graph) => {
        const derivedGraph = syncGraphParams(graph);
        const validationError = validateExpression(derivedGraph.expr);
        if (validationError) {
          return {
            ...derivedGraph,
            fn: null,
            error: validationError,
          };
        }
        try {
          const compiled = compileExpression(derivedGraph.expr);
          const fn = (x: number) => compiled(buildScope(x, derivedGraph.params));
          return { ...derivedGraph, fn, error: "" };
        } catch (error) {
          return {
            ...derivedGraph,
            fn: null,
            error: formatParseError(error),
          };
        }
      }),
    [graphs, syncGraphParams, validateExpression]
  );

  const activeGraphError =
    compiledGraphs.find((graph) => graph.id === activeGraph?.id)?.error ?? "";
  const graphErrorById = useMemo(() => {
    const out: Record<string, string> = {};
    compiledGraphs.forEach((graph) => {
      if (graph.error) out[graph.id] = graph.error;
    });
    return out;
  }, [compiledGraphs]);

  useEffect(() => {
    if (graphs.length === 0) return;
    const nextGraphs = graphs.map(syncGraphParams);
    const changed = nextGraphs.some((graph, idx) => {
      const current = graphs[idx];
      const paramsKeys = Object.keys(current.params);
      const nextParamsKeys = Object.keys(graph.params);
      if (paramsKeys.length !== nextParamsKeys.length) return true;
      if (paramsKeys.some((key) => current.params[key] !== graph.params[key])) {
        return true;
      }
      const rangeKeys = Object.keys(current.paramRanges || {});
      const nextRangeKeys = Object.keys(graph.paramRanges || {});
      if (rangeKeys.length !== nextRangeKeys.length) return true;
      return rangeKeys.some((key) => {
        const a = current.paramRanges[key];
        const b = graph.paramRanges[key];
        return !a || !b || a.min !== b.min || a.max !== b.max || a.step !== b.step;
      });
    });
    if (changed) {
      setAppState((prev) => ({ ...prev, graphs: nextGraphs }));
    }
  }, [graphs, syncGraphParams]);

  const addGraph = useCallback(() => {
    commit((prev) => {
      const nextId = getNextGraphId(prev.graphs);
      const nextGraph: GraphItem = {
        id: nextId,
        expr: "x",
        color: "#e08a3c",
        thickness: 2,
        visible: true,
        params: { ...DEFAULT_PARAMS },
        paramRanges: buildParamRanges(DEFAULT_PARAMS),
        tangent: { enabled: false, x: 0 },
      };
      return {
        ...prev,
        graphs: [...prev.graphs, nextGraph],
        activeId: nextId,
      };
    });
  }, [commit, getNextGraphId]);

  const removeGraph = useCallback(
    (id: string) => {
      commit((prev) => {
        const next = prev.graphs.filter((graph) => graph.id !== id);
          const nextActive =
            prev.activeId === id
              ? next.length > 0
                ? next[0].id
                : ""
              : prev.activeId;
        return {
          ...prev,
          graphs: next,
          activeId: nextActive,
        };
      });
    },
    [commit]
  );

  const handleLegendColorChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const targetId = legendColorTargetRef.current;
      if (!targetId) return;
      updateGraph(targetId, { color: event.target.value });
      legendColorTargetRef.current = null;
    },
    [updateGraph]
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

  useEffect(() => {
    const handleChange = () => {
      setIsFullscreen(document.fullscreenElement === fullscreenRef.current);
    };
    document.addEventListener("fullscreenchange", handleChange);
    return () => document.removeEventListener("fullscreenchange", handleChange);
  }, []);

  useEffect(() => {
    const onMove = (event: globalThis.MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      const ref =
        drag.type === "param" ? paramOverlayRef.current : termsOverlayRef.current;
      const rect = ref?.getBoundingClientRect();
      const width = rect?.width ?? 0;
      const height = rect?.height ?? 0;
      const maxX = Math.max(0, window.innerWidth - width - 8);
      const maxY = Math.max(0, window.innerHeight - height - 8);
      const nextX = Math.min(maxX, Math.max(0, drag.originX + dx));
      const nextY = Math.min(maxY, Math.max(0, drag.originY + dy));
      if (drag.type === "param") {
        setParamPos({ x: nextX, y: nextY });
      } else {
        setTermsPos({ x: nextX, y: nextY });
      }
    };
    const onUp = () => {
      dragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const startDrag = useCallback(
    (type: "param" | "terms", event: React.MouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const rect =
        type === "param"
          ? paramOverlayRef.current?.getBoundingClientRect()
          : termsOverlayRef.current?.getBoundingClientRect();
      const originX =
        type === "param"
          ? paramPos.x
          : termsPos.x ?? (rect?.left ?? 0);
      const originY =
        type === "param"
          ? paramPos.y
          : termsPos.y ?? (rect?.top ?? 0);
      dragRef.current = {
        type,
        startX: event.clientX,
        startY: event.clientY,
        originX,
        originY,
      };
      if (type === "terms" && termsPos.x === null) {
        setTermsPos({ x: originX, y: originY });
      }
    },
    [paramPos.x, termsPos.x, termsPos.y]
  );

  const toggleFullscreen = useCallback(() => {
    const target = fullscreenRef.current;
    if (!target) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void target.requestFullscreen();
    }
  }, []);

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

    const visibleRangeX = rect.width / scale;
    const targetLabelPx = 90;
    let tickStep = niceNumber(targetLabelPx / scale, true);
    const maxAbsX = Math.max(
      Math.abs(centerX - midX / scale),
      Math.abs(centerX + midX / scale)
    );
    const sampleLabel = formatNumber(maxAbsX, tickStep);
    const labelTargetPx = Math.max(70, sampleLabel.length * 7 + 18);
    const minStep = niceNumber(labelTargetPx / scale, true);
    if (minStep > tickStep) tickStep = minStep;

    if (showGrid) {
      const step = tickStep;
      const minorStep = step / 5;
      const drawMinor = minorStep * scale >= 8;
      const startX = Math.floor((centerX - midX / scale) / step) * step;
      const endX = Math.ceil((centerX + midX / scale) / step) * step;
      const startY = Math.floor((centerY - midY / scale) / step) * step;
      const endY = Math.ceil((centerY + midY / scale) / step) * step;

      if (drawMinor) {
        ctx.strokeStyle = "rgba(30, 34, 50, 0.04)";
        ctx.lineWidth = 1;
        const startXMinor =
          Math.floor((centerX - midX / scale) / minorStep) * minorStep;
        const endXMinor =
          Math.ceil((centerX + midX / scale) / minorStep) * minorStep;
        const startYMinor =
          Math.floor((centerY - midY / scale) / minorStep) * minorStep;
        const endYMinor =
          Math.ceil((centerY + midY / scale) / minorStep) * minorStep;

        for (let x = startXMinor; x <= endXMinor; x += minorStep) {
          const sx = (x - centerX) * scale + midX;
          ctx.beginPath();
          ctx.moveTo(sx, 0);
          ctx.lineTo(sx, rect.height);
          ctx.stroke();
        }

        for (let y = startYMinor; y <= endYMinor; y += minorStep) {
          const sy = midY - (y - centerY) * scale;
          ctx.beginPath();
          ctx.moveTo(0, sy);
          ctx.lineTo(rect.width, sy);
          ctx.stroke();
        }
      }

      ctx.strokeStyle = "rgba(30, 34, 50, 0.1)";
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

    const axisX = midY + centerY * scale;
    const axisY = midX - centerX * scale;

    if (showAxes) {
      ctx.strokeStyle = "rgba(24, 28, 42, 0.5)";
      ctx.lineWidth = 1.5;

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

    const axisXVisible = axisX >= 12 && axisX <= rect.height - 18;
    const axisYVisible = axisY >= 18 && axisY <= rect.width - 12;
    const labelY = showAxes && axisXVisible ? axisX + 6 : axisX < 12 ? 6 : rect.height - 18;
    const labelX = showAxes && axisYVisible ? axisY - 6 : axisY < 18 ? 12 : rect.width - 6;

    ctx.fillStyle = "rgba(24, 28, 42, 0.75)";
    ctx.font = "12px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = axisXVisible ? "top" : axisX < 12 ? "top" : "bottom";

    const startLabelX =
      Math.floor((centerX - midX / scale) / tickStep) * tickStep;
    const endLabelX =
      Math.ceil((centerX + midX / scale) / tickStep) * tickStep;
    for (let x = startLabelX; x <= endLabelX; x += tickStep) {
      if (Math.abs(x) < tickStep * 0.4) continue;
      const sx = (x - centerX) * scale + midX;
      if (sx < 12 || sx > rect.width - 12) continue;
      ctx.fillText(formatNumber(x, tickStep), sx, labelY);
    }

    ctx.textAlign = axisYVisible ? "right" : axisY < 18 ? "left" : "right";
    ctx.textBaseline = "middle";
    const startLabelY =
      Math.floor((centerY - midY / scale) / tickStep) * tickStep;
    const endLabelY =
      Math.ceil((centerY + midY / scale) / tickStep) * tickStep;
    for (let y = startLabelY; y <= endLabelY; y += tickStep) {
      if (Math.abs(y) < tickStep * 0.4) continue;
      const sy = midY - (y - centerY) * scale;
      if (sy < 12 || sy > rect.height - 12) continue;
      ctx.fillText(formatNumber(y, tickStep), labelX, sy);
    }

    const drawLabel = (px: number, py: number, text: string, color = "#141622") => {
      ctx.save();
      ctx.font = "11px 'Space Grotesk', sans-serif";
      const paddingX = 5;
      const height = 16;
      const metrics = ctx.measureText(text);
      const width = metrics.width + paddingX * 2;
      let x = px + 10;
      let y = py - height - 8;
      if (x + width > rect.width - 4) x = px - width - 10;
      if (y < 4) y = py + 8;
      ctx.fillStyle = "rgba(255, 255, 255, 0.88)";
      ctx.strokeStyle = "rgba(20, 22, 34, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(text, x + paddingX, y + height / 2);
      ctx.restore();
    };
    const intersections: { x: number; y: number }[] = [];
    if (showIntersections) {
      for (let i = 0; i < compiledGraphs.length; i += 1) {
        for (let j = i + 1; j < compiledGraphs.length; j += 1) {
          const gi = compiledGraphs[i];
          const gj = compiledGraphs[j];
          if (!gi.visible || !gj.visible || !gi.fn || !gj.fn) continue;
          intersections.push(
            ...findIntersections(gi.fn, gj.fn, visibleMinX, visibleMaxX, Math.max(80, Math.floor(rect.width / 8)))
          );
        }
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

      if (showMarkers) {
        const rawMarkers = findMarkers(
          graph.fn,
          visibleMinX,
          visibleMaxX,
          Math.max(80, Math.floor(rect.width / 8))
        );
        const refinedMarkers = rawMarkers.map((marker) => {
          if (
            marker.type === "root" &&
            marker.a !== undefined &&
            marker.b !== undefined
          ) {
            const refinedX = refineRoot(graph.fn, marker.a, marker.b);
            if (refinedX !== null) {
              const y = graph.fn(refinedX);
              if (Number.isFinite(y)) return { ...marker, x: refinedX, y };
            }
          }
          if (marker.type === "ext") {
            const refinedX = refineDerivativeRoot(graph.fn, marker.x);
            const y = graph.fn(refinedX);
            if (Number.isFinite(y)) return { ...marker, x: refinedX, y };
          }
          return marker;
        });
        const markers = dedupeMarkers(
          refinedMarkers.filter(
            (marker) => Number.isFinite(marker.x) && Number.isFinite(marker.y)
          ),
          4 / scale
        );
        markers.forEach((marker) => {
          const px = (marker.x - centerX) * scale + midX;
          const py = midY - (marker.y - centerY) * scale;
          ctx.fillStyle =
            marker.type === "root"
              ? "#1f6feb"
              : marker.type === "ext"
                ? "#e08a3c"
                : "#6dd8c5";
          ctx.beginPath();
          ctx.arc(px, py, 3.5, 0, Math.PI * 2);
          ctx.fill();
        });
        markers.slice(0, 8).forEach((marker) => {
          const px = (marker.x - centerX) * scale + midX;
          const py = midY - (marker.y - centerY) * scale;
          const kind =
            marker.type === "root"
              ? "N"
              : marker.type === "ext"
                ? "E"
                : "W";
          const label = `${kind}(${formatNumber(marker.x, tickStep)}, ${formatNumber(marker.y, tickStep)})`;
          drawLabel(px, py, label, "#141622");
        });
      }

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

    const intersectionPoints = dedupePoints(intersections, 4 / scale);
    if (intersectionPoints.length > 0) {
      ctx.fillStyle = "#141622";
      intersectionPoints.forEach((pt) => {
        const px = (pt.x - centerX) * scale + midX;
        const py = midY - (pt.y - centerY) * scale;
        ctx.beginPath();
        ctx.arc(px, py, 3.5, 0, Math.PI * 2);
        ctx.fill();
      });
      intersectionPoints.slice(0, 8).forEach((pt, idx) => {
        const px = (pt.x - centerX) * scale + midX;
        const py = midY - (pt.y - centerY) * scale;
        const label = `S${idx + 1}(${formatNumber(pt.x, tickStep)}, ${formatNumber(pt.y, tickStep)})`;
        drawLabel(px, py, label, "#141622");
      });
    }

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

    legendRef.current = null;
  }, [
    compiledGraphs,
    showGrid,
    showAxes,
    xMin,
    xMax,
    xRangeMode,
    showPoints,
    points,
    showIntersections,
    showMarkers,
    graphs,
  ]);

  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  useEffect(() => {
    scheduleDraw();
  }, [scheduleDraw, compiledGraphs]);

  useEffect(() => {
    const handleResize = () => scheduleDraw();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [scheduleDraw]);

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

  const zoomAt = useCallback(
    (clientX: number, clientY: number, deltaY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const { centerX, centerY, scale } = viewRef.current;
      const mouseX = clientX - rect.left;
      const mouseY = clientY - rect.top;
      const worldX = (mouseX - rect.width / 2) / scale + centerX;
      const worldY = (rect.height / 2 - mouseY) / scale + centerY;

      const direction = deltaY > 0 ? 0.9 : 1.1;
      const nextScale = scale * direction;
      const nextCenterX = worldX - (mouseX - rect.width / 2) / nextScale;
      const nextCenterY = worldY - (rect.height / 2 - mouseY) / nextScale;

      viewRef.current = {
        centerX: nextCenterX,
        centerY: nextCenterY,
        scale: nextScale,
      };
      setViewTick((value) => value + 1);
      scheduleDraw();
    },
    [scheduleDraw]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      if (event.deltaY === 0) return;
      zoomAt(event.clientX, event.clientY, event.deltaY);
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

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
      scheduleDraw();
    },
    [scheduleDraw, updateCoords]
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
        x = Math.round(x / snapStep) * snapStep;
        y = Math.round(y / snapStep) * snapStep;
      }
      const point: PointItem = {
        id: `p${Date.now()}`,
        x,
        y,
      };
      commit((prev) => ({ ...prev, points: [...prev.points, point] }));
    },
    [commit, snap, snapStep]
  );

  const handlePointerUp = useCallback(
    (event: MouseEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const { centerX, scale } = viewRef.current;
      const worldX =
        (event.clientX - rect.left - rect.width / 2) / scale + centerX;

      let consumed = false;
      if (!movedRef.current) {
        const legend = legendRef.current;
        if (legend) {
          const lx = event.clientX - rect.left;
          const ly = event.clientY - rect.top;
          if (
            lx >= legend.x &&
            lx <= legend.x + legend.w &&
            ly >= legend.y &&
            ly <= legend.y + legend.h
          ) {
            const idx = Math.floor((ly - (legend.y + 10)) / legend.rowH);
            if (idx >= 0 && idx < legend.ids.length) {
              const graphId = legend.ids[idx];
              const graph = graphs.find((g) => g.id === graphId);
              if (graph) {
                const squareX = legend.x + 10;
                const squareY = legend.y + 10 + idx * legend.rowH;
                const inColorSquare =
                  lx >= squareX &&
                  lx <= squareX + 10 &&
                  ly >= squareY &&
                  ly <= squareY + 10;
                if (inColorSquare) {
                  legendColorTargetRef.current = graph.id;
                  if (colorInputRef.current) {
                    colorInputRef.current.value = graph.color;
                    colorInputRef.current.click();
                  }
                } else {
                  updateGraph(graph.id, { visible: !graph.visible });
                }
                consumed = true;
              }
            }
          }
        }
      }

      if (!consumed) {
        if (pointMode && !movedRef.current) {
          addPointAt(event.clientX, event.clientY);
        } else if (
          activeGraph &&
          activeGraph.tangent.enabled &&
          !movedRef.current &&
          !pointMode
        ) {
          updateGraph(activeGraph.id, {
            tangent: { ...activeGraph.tangent, x: worldX },
          });
        }
      }

      if (movedRef.current) {
        setViewTick((value) => value + 1);
      }

      draggingRef.current = false;
      if (snap) {
        viewRef.current = {
          ...viewRef.current,
          centerX: Math.round(viewRef.current.centerX / snapStep) * snapStep,
          centerY: Math.round(viewRef.current.centerY / snapStep) * snapStep,
        };
        scheduleDraw();
      }
    },
    [
      activeGraph,
      addPointAt,
      graphs,
      pointMode,
      snap,
      snapStep,
      scheduleDraw,
      updateGraph,
    ]
  );

  const handleTouchStart = useCallback((event: TouchEvent<HTMLCanvasElement>) => {
    if (event.touches.length === 1) {
      draggingRef.current = true;
      movedRef.current = false;
      lastPointerRef.current = {
        x: event.touches[0].clientX,
        y: event.touches[0].clientY,
      };
    }
  }, []);

  const handleTouchMove = useCallback(
    (event: TouchEvent<HTMLCanvasElement>) => {
      if (event.touches.length === 1) {
        handlePointerMove({
          clientX: event.touches[0].clientX,
          clientY: event.touches[0].clientY,
        } as unknown as MouseEvent<HTMLCanvasElement>);
      }
      if (event.touches.length === 2) {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const [t1, t2] = Array.from(event.touches);
        const dx = t1.clientX - t2.clientX;
        const dy = t1.clientY - t2.clientY;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const centerX = (t1.clientX + t2.clientX) / 2;
        const centerY = (t1.clientY + t2.clientY) / 2;
        const { scale, centerX: cx, centerY: cy } = viewRef.current;
        const worldX = (centerX - rect.left - rect.width / 2) / scale + cx;
        const worldY = (rect.height / 2 - (centerY - rect.top)) / scale + cy;
        const nextScale = scale * (dist / 160);
        viewRef.current = {
          centerX: worldX - (centerX - rect.left - rect.width / 2) / nextScale,
          centerY: worldY - (rect.height / 2 - (centerY - rect.top)) / nextScale,
          scale: nextScale,
        };
        scheduleDraw();
      }
    },
    [handlePointerMove, scheduleDraw]
  );

  const handleTouchEnd = useCallback(
    (event: TouchEvent<HTMLCanvasElement>) => {
      if (event.touches.length === 0) {
        if (movedRef.current) {
          setViewTick((value) => value + 1);
        }
        draggingRef.current = false;
      }
    },
    [setViewTick]
  );

  const resetView = () => {
    viewRef.current = { ...DEFAULT_VIEW };
    setViewTick((value) => value + 1);
    scheduleDraw();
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
        const resolveState = (value: AppState | Partial<AppState>) =>
          normalizeState(value);
        if ("version" in parsed && "state" in parsed) {
          if (parsed.version !== PROJECT_VERSION) {
            setStatus({
              kind: "error",
              message: "Import fehlgeschlagen: Version nicht unterstuetzt.",
            });
            return;
          }
          if (isAppState(parsed.state)) {
            nextState = resolveState(parsed.state);
          } else if (isStateLike(parsed.state)) {
            nextState = resolveState(parsed.state);
          }
        } else if (isAppState(parsed)) {
          nextState = resolveState(parsed);
        } else if (isStateLike(parsed)) {
          nextState = resolveState(parsed);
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
      if (isAppState(parsed)) {
        setAppState(normalizeState(parsed));
      } else if (isStateLike(parsed)) {
        setAppState(normalizeState(parsed));
      } else {
        setStatus({ kind: "error", message: "Projekt ungueltig." });
        return;
      }
      historyRef.current = [];
      futureRef.current = [];
      setStatus({ kind: "ok", message: "Projekt geladen." });
    } catch {
      setStatus({ kind: "error", message: "Laden fehlgeschlagen." });
    }
  };

  const saveToLibrary = () => {
    const entry: SavedProject = {
      id: `lib-${Date.now()}`,
      name: projectName.trim() || "Projekt",
      savedAt: Date.now(),
      state: appState,
    };
    const next = [entry, ...library].slice(0, 20);
    setLibrary(next);
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(next));
  };

  const loadFromLibrary = (entry: SavedProject) => {
    if (isAppState(entry.state)) {
      setAppState(normalizeState(entry.state));
    } else if (isStateLike(entry.state)) {
      setAppState(normalizeState(entry.state));
    } else {
      setStatus({ kind: "error", message: "Projekt ungueltig." });
      return;
    }
    historyRef.current = [];
    futureRef.current = [];
    setStatus({ kind: "ok", message: "Projekt geladen." });
  };

  const removeFromLibrary = (id: string) => {
    const next = library.filter((item) => item.id !== id);
    setLibrary(next);
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(next));
  };

  const tableRows = useMemo(() => {
    void viewTick;
    if (!activeGraph || !activeGraph.expr) return [] as { x: number; y: number }[];
    const compiled = compiledGraphs.find((g) => g.id === activeGraph.id)?.fn;
    if (!compiled) return [];
    const count = clampCount(tableCount);
    const step = tableStep > 0 ? tableStep : 0.5;
    let minX: number;
    let maxX: number;
    if (tableRangeMode === "xrange" && xRangeMode === "custom") {
      minX = xMin;
      maxX = xMax;
    } else {
      const { centerX, scale } = viewRef.current;
      const width = sizeRef.current.w || 800;
      minX = centerX - (width / 2) / scale;
      maxX = centerX + (width / 2) / scale;
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX >= maxX) {
      return [];
    }
    const maxRows = Math.min(count, Math.floor((maxX - minX) / step) + 1);
    const rows: { x: number; y: number }[] = [];
    for (let i = 0; i < maxRows; i += 1) {
      const x = minX + i * step;
      const y = compiled(x);
      if (Number.isFinite(y)) rows.push({ x, y });
    }
    return rows;
  }, [
    activeGraph,
    compiledGraphs,
    tableCount,
    tableStep,
    tableRangeMode,
    xRangeMode,
    xMin,
    xMax,
    viewTick,
  ]);

  const exportCsv = () => {
    const lines = ["x,y"];
    tableRows.forEach((row) => {
      lines.push(`${row.x},${row.y}`);
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "geograph-table.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const fitDegree =
    fitType === "linear"
      ? 1
      : fitType === "quadratic"
        ? 2
        : fitType === "cubic"
          ? 3
          : null;
  const minFitPoints =
    fitType === "linear"
      ? 2
      : fitType === "quadratic"
        ? 3
        : fitType === "cubic"
          ? 4
          : fitType === "sinus"
            ? 3
            : 2;

  const applyFit = () => {
    if (!activeGraph) return;
    if (points.length < minFitPoints) {
      setStatus({
        kind: "error",
        message: `Bitte mindestens ${minFitPoints} Punkte setzen.`,
      });
      return;
    }
    let expr = "";
    if (fitType === "exponential") {
      const result = fitExponential(points);
      if (!result) {
        setStatus({
          kind: "error",
          message: "Exponentiell: Bitte nur y > 0 Punkte setzen.",
        });
        return;
      }
      expr = `${formatNumber(result.a, 1e-4)}*exp(${formatNumber(result.b, 1e-4)}*x)`;
    } else if (fitType === "logarithmic") {
      const result = fitLogarithmic(points);
      if (!result) {
        setStatus({
          kind: "error",
          message: "Logarithmus: Bitte nur x > 0 Punkte setzen.",
        });
        return;
      }
      const bAbs = formatNumber(Math.abs(result.b), 1e-4);
      const sign = result.b < 0 ? "-" : "+";
      expr = `${formatNumber(result.a, 1e-4)} ${sign} ${bAbs}*log(x)`;
    } else if (fitType === "sinus") {
      const result = fitSinus(points);
      if (!result) {
        setStatus({
          kind: "error",
          message: "Sinus: Bitte mindestens 3 Punkte setzen.",
        });
        return;
      }
      const a = formatNumber(result.a, 1e-4);
      const b = formatNumber(result.b, 1e-4);
      const c = formatNumber(result.c, 1e-4);
      const d = formatNumber(result.d, 1e-4);
      expr = `${a}*sin(${b}*x + ${c}) + ${d}`;
    } else {
      if (fitDegree === null) {
        setStatus({
          kind: "error",
          message: "Kurvenfit fehlgeschlagen: Typ nicht unterstuetzt.",
        });
        return;
      }
      const coeffs = fitPolynomial(points, fitDegree);
      if (!coeffs) {
        setStatus({
          kind: "error",
          message: "Kurvenfit fehlgeschlagen: Punkte sind ungueltig.",
        });
        return;
      }
      expr = buildPolynomialExpr(coeffs);
    }
    updateGraph(activeGraph.id, {
      expr,
      params: { ...DEFAULT_PARAMS },
      paramRanges: buildParamRanges(DEFAULT_PARAMS),
    });
    setStatus({
      kind: "ok",
      message: `Kurvenfit (${fitType}) erstellt.`,
    });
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
          <input
            ref={colorInputRef}
            className="file-input"
            type="color"
            onChange={handleLegendColorChange}
          />
        </div>
      </header>

      <main
        className={`layout ${isSidebarOpen ? "" : "sidebar-collapsed"}`}
        data-testid="layout"
      >
        <section className={`panel ${isSidebarOpen ? "" : "collapsed"}`}>
          <div className="panel-header">
            <div className="panel-title">Graphen</div>
            <div className="panel-help">
              Mehrere Funktionen gleichzeitig anzeigen und verwalten.
            </div>
          </div>
          <div className="graph-list" data-testid="graph-list">
            {graphs.length === 0 ? (
              <div className="note">Noch kein Graph. Fuege einen hinzu.</div>
            ) : (
              graphs.map((graph, index) => (
                <button
                  key={graph.id}
                  type="button"
                  className={`graph-item ${
                    graph.id === activeId ? "active" : ""
                  }`}
                  data-testid="graph-item"
                  onClick={() =>
                    commit((prev) => ({ ...prev, activeId: graph.id }))
                  }
                >
                  <span
                    className="graph-dot"
                    style={{ background: graph.color }}
                    aria-hidden="true"
                  />
                  <span className="graph-label">
                    {index + 1}. {graph.expr}
                  </span>
                  {graphErrorById[graph.id] ? (
                    <span
                      className="graph-item-warning"
                      title={graphErrorById[graph.id]}
                      aria-label={graphErrorById[graph.id]}
                    >
                      !
                    </span>
                  ) : (
                    <span className="graph-item-warning graph-item-warning-placeholder" aria-hidden="true" />
                  )}
                  <input
                    className="graph-visible-toggle"
                    type="checkbox"
                    checked={graph.visible}
                    onChange={(event) =>
                      updateGraph(graph.id, { visible: event.target.checked })
                    }
                    onClick={(event) => event.stopPropagation()}
                  />
                  <span
                    className="graph-remove"
                    data-testid="graph-remove"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeGraph(graph.id);
                    }}
                  >
                    Entfernen
                  </span>
                </button>
              ))
            )}
          </div>
          <button
            className="btn ghost full"
            type="button"
            onClick={addGraph}
            data-testid="add-graph"
          >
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
            <div className="expr-input-wrap">
              <input
                id="expr"
                type="text"
                list="expr-hints"
                value={activeGraph?.expr ?? ""}
                onChange={(event) =>
                  activeGraph &&
                  updateGraph(activeGraph.id, { expr: event.target.value })
                }
                spellCheck={false}
                disabled={!activeGraph}
                className={activeGraphError ? "invalid" : ""}
              />
              {activeGraphError && (
                <span
                  className="expr-warning"
                  title={activeGraphError}
                  aria-label={activeGraphError}
                >
                  !
                </span>
              )}
            </div>
            <datalist id="expr-hints">
              {FUNCTION_HINTS.map((hint) => (
                <option key={hint} value={hint} />
              ))}
            </datalist>
          </div>
          <div className="syntax-preview">
            {activeGraph ? (
              syntaxTokens.map((token, idx) => (
                <span key={`${token.type}-${idx}`} className={`tok ${token.type}`}>
                  {token.value}
                </span>
              ))
            ) : (
              <span className="tok text">Kein aktiver Graph.</span>
            )}
          </div>
          <div className="template-row">
            {FUNCTION_TEMPLATES.map((template) => (
              <button
                key={template.id}
                className="btn ghost"
                type="button"
                onClick={() => applyTemplate(template.expr)}
              >
                {template.label}
              </button>
            ))}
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
              disabled={!activeGraph}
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
              disabled={!activeGraph}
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
            {activeGraph ? (
              Object.entries(activeGraph.params).map(([key, value]) => {
                const range = activeGraph.paramRanges?.[key] ?? {
                  min: -10,
                  max: 10,
                  step: 0.1,
                };
                return (
                  <div className="param-block" key={key} data-testid={`param-block-${key}`}>
                    <div className="param-row">
                      <div className="param-label">{key}</div>
                      <input
                        className="param-range"
                        type="range"
                        min={range.min}
                        max={range.max}
                        step={range.step}
                        value={value}
                        data-testid={`param-range-${key}`}
                        onChange={(event) =>
                          updateParam(activeGraph.id, key, Number(event.target.value))
                        }
                      />
                      <input
                        className="param-input"
                        type="number"
                        step={range.step}
                        value={value}
                        data-testid={`param-value-${key}`}
                        onChange={(event) =>
                          updateParam(activeGraph.id, key, Number(event.target.value))
                        }
                      />
                    </div>
                    <div className="param-bounds">
                      <div className="field">
                        <label className="muted">Min</label>
                        <input
                          type="number"
                          step={0.1}
                          value={range.min}
                          data-testid={`param-min-${key}`}
                          onChange={(event) =>
                            updateParamRange(activeGraph.id, key, {
                              ...range,
                              min: Number(event.target.value),
                            })
                          }
                        />
                      </div>
                      <div className="field">
                        <label className="muted">Max</label>
                        <input
                          type="number"
                          step={0.1}
                          value={range.max}
                          data-testid={`param-max-${key}`}
                          onChange={(event) =>
                            updateParamRange(activeGraph.id, key, {
                              ...range,
                              max: Number(event.target.value),
                            })
                          }
                        />
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="note">Erst einen Graph hinzufuegen.</div>
            )}
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Analyse</div>
            <div className="panel-help">
              Intersections, Marker, Legende, Snap.
            </div>
          </div>
          <div className="toggle-row">
            <label className="toggle">
              <input
                type="checkbox"
                checked={showIntersections}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    showIntersections: event.target.checked,
                  }))
                }
              />
              <span>Schnittpunkte</span>
            </label>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showMarkers}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    showMarkers: event.target.checked,
                  }))
                }
              />
              <span>Marker</span>
            </label>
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
                data-testid="point-mode"
              />
              <span>Punkte setzen</span>
            </label>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="snapstep">Snap-Schritt</label>
              <input
                id="snapstep"
                type="number"
                step={0.1}
                value={snapStep}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    snapStep: Number(event.target.value) || 1,
                  }))
                }
              />
            </div>
            <div className="field">
              <label htmlFor="zoom">Zoom</label>
              <div className="note">
                1u = {formatNumber(viewRef.current.scale, 0.001)} px
              </div>
            </div>
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Kurvenfit</div>
            <div className="panel-help">
              Aus Punkten eine Naeherungsfunktion berechnen.
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="fitType">Funktionstyp</label>
              <select
                id="fitType"
                value={fitType}
                onChange={(event) =>
                  setFitType(
                    event.target.value as
                      | "linear"
                      | "quadratic"
                      | "cubic"
                      | "exponential"
                      | "logarithmic"
                      | "sinus"
                  )
                }
              >
                <option value="linear">Linear</option>
                <option value="quadratic">Quadratisch</option>
                <option value="cubic">Kubisch</option>
                <option value="exponential">Exponentiell</option>
                <option value="logarithmic">Logarithmisch</option>
                <option value="sinus">Sinus</option>
              </select>
            </div>
            <div className="field">
              <label className="muted">Punkte</label>
              <div className="note">
                {points.length} gesetzt, mind. {minFitPoints} noetig
              </div>
            </div>
          </div>
          <button
            className="btn ghost full"
            type="button"
            onClick={applyFit}
            disabled={points.length < minFitPoints}
          >
            Funktion erstellen
          </button>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Wertetabelle</div>
            <div className="panel-help">Aktiver Graph als Tabelle/CSV.</div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="tablestep">Schritt</label>
              <input
                id="tablestep"
                type="number"
                step={0.1}
                value={tableStep}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    tableStep: Number(event.target.value) || 0.5,
                  }))
                }
              />
            </div>
            <div className="field">
              <label htmlFor="tablecount">Anzahl</label>
              <input
                id="tablecount"
                type="number"
                step={1}
                value={tableCount}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    tableCount: clampCount(Number(event.target.value) || 21),
                  }))
                }
              />
            </div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="tablerange">Bereich</label>
              <select
                id="tablerange"
                value={tableRangeMode}
                onChange={(event) =>
                  commit((prev) => ({
                    ...prev,
                    tableRangeMode: event.target.value as "viewport" | "xrange",
                  }))
                }
              >
                <option value="viewport">Ansicht (Zoom)</option>
                <option value="xrange">x-Bereich</option>
              </select>
            </div>
          </div>
          <button className="btn ghost full" type="button" onClick={exportCsv}>
            CSV exportieren
          </button>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Projekt-Bibliothek</div>
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="projectName">Name</label>
              <input
                id="projectName"
                type="text"
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
              />
            </div>
            <div className="field">
              <label className="muted">Aktion</label>
              <button className="btn ghost full" type="button" onClick={saveToLibrary}>
                In Bibliothek speichern
              </button>
            </div>
          </div>
          <div className="library-list">
            {library.length === 0 ? (
              <div className="note">Keine Projekte gespeichert.</div>
            ) : (
              library.map((entry) => (
                <div className="library-item" key={entry.id}>
                  <span>{entry.name}</span>
                  <div className="library-actions">
                    <button
                      className="link-button"
                      type="button"
                      onClick={() => loadFromLibrary(entry)}
                    >
                      Laden
                    </button>
                    <button
                      className="link-button"
                      type="button"
                      onClick={() => removeFromLibrary(entry.id)}
                    >
                      Loeschen
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="panel-divider" />

          <div className="panel-header">
            <div className="panel-title">Notizen</div>
          </div>
          <textarea
            className="notes"
            rows={4}
            value={notes}
            onChange={(event) =>
              commit((prev) => ({ ...prev, notes: event.target.value }))
            }
            placeholder="Notizen zum Projekt..."
          />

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
          <button
            className="btn ghost canvas-toggle canvas-toggle-left"
            type="button"
            onClick={() => setIsSidebarOpen((value) => !value)}
            data-testid="sidebar-toggle"
          >
            {isSidebarOpen ? "Sidebar einklappen" : "Sidebar ausklappen"}
          </button>
          <div className="canvas-toggle-group canvas-toggle-right">
            <button
              className="btn ghost"
              type="button"
              onClick={() => setIsTableOpen((value) => !value)}
              data-testid="table-toggle"
            >
              {isTableOpen ? "Tabelle schließen" : "Tabelle öffnen"}
            </button>
            {graphs.length > 0 && (
              <div className="graph-flyout">
                {graphs.map((graph, index) => (
                  <button
                    key={graph.id}
                    type="button"
                    className={`graph-flyout-item ${
                      graph.id === activeId ? "active" : ""
                    }`}
                    onClick={() =>
                      commit((prev) => ({ ...prev, activeId: graph.id }))
                    }
                  >
                    <span
                      className="graph-dot"
                      style={{ background: graph.color }}
                      aria-hidden="true"
                    />
                    <span className="graph-label">
                      {index + 1}. {graph.expr}
                    </span>
                    {graphErrorById[graph.id] && (
                      <span
                        className="graph-item-warning"
                        title={graphErrorById[graph.id]}
                        aria-label={graphErrorById[graph.id]}
                      >
                        !
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="canvas-shell" ref={fullscreenRef}>
            <canvas
              ref={canvasRef}
              className="graph"
              data-testid="graph-canvas"
              onMouseDown={handlePointerDown}
              onMouseMove={handlePointerMove}
              onMouseUp={handlePointerUp}
              onMouseLeave={handlePointerUp}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onContextMenu={(event) => event.preventDefault()}
            />
            <div className="canvas-overlay">
              <div className="overlay-bottom">
                <div className="coords coords-plain" data-testid="coords-display">
                  x: {formatNumber(coords.x, 1 / viewRef.current.scale)}, y:{" "}
                  {formatNumber(coords.y, 1 / viewRef.current.scale)}
                </div>
              </div>
              <div className="overlay-controls">
                {isFullscreen &&
                  activeGraph &&
                  Object.keys(activeGraph.params).length > 0 && (
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={() => setShowFullscreenParams((value) => !value)}
                  >
                    {showFullscreenParams ? "Slider ausblenden" : "Slider einblenden"}
                  </button>
                )}
                {isFullscreen && graphs.length > 0 && (
                  <button
                    className="btn ghost"
                    type="button"
                    onClick={() => setShowFullscreenTerms((value) => !value)}
                  >
                    {showFullscreenTerms ? "Terme ausblenden" : "Terme einblenden"}
                  </button>
                )}
                {isFullscreen && (
                  <button
                    className="btn ghost"
                    type="button"
                    data-testid="fullscreen-reset"
                    onClick={() => {
                      viewRef.current = { ...DEFAULT_VIEW };
                      setViewTick((value) => value + 1);
                      scheduleDraw();
                      setParamPos({ x: 12, y: 12 });
                      setTermsPos({ x: null, y: 12 });
                    }}
                  >
                    Ansicht zuruecksetzen
                  </button>
                )}
                <button
                  className="btn ghost"
                  type="button"
                  onClick={toggleFullscreen}
                >
                  {isFullscreen ? "Vollbild beenden" : "Vollbild"}
                </button>
              </div>
              {isFullscreen &&
                graphs.length > 0 &&
                showFullscreenTerms && (
                <div
                  className="terms-overlay draggable-overlay"
                  ref={termsOverlayRef}
                  data-testid="terms-overlay"
                  style={
                    termsPos.x === null
                      ? { top: `${termsPos.y}px`, right: "12px" }
                      : { top: `${termsPos.y}px`, left: `${termsPos.x}px` }
                  }
                >
                  <div
                    className="overlay-handle"
                    data-testid="terms-handle"
                    onMouseDown={(event) => startDrag("terms", event)}
                  >
                    Funktionen
                  </div>
                  {graphs.map((graph, index) => (
                    <div
                      key={graph.id}
                      className={`terms-row ${
                        graph.id === activeId ? "active" : ""
                      }`}
                      onClick={() =>
                        commit((prev) => ({ ...prev, activeId: graph.id }))
                      }
                    >
                      <span
                        className="graph-dot"
                        style={{ background: graph.color }}
                        aria-hidden="true"
                      />
                      <span className="graph-label">
                        {index + 1}. {graph.expr}
                      </span>
                      {graphErrorById[graph.id] && (
                        <span
                          className="graph-item-warning"
                          title={graphErrorById[graph.id]}
                          aria-label={graphErrorById[graph.id]}
                        >
                          !
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {isFullscreen &&
                activeGraph &&
                showFullscreenParams &&
                Object.keys(activeGraph.params).length > 0 && (
                <div
                  className="param-overlay draggable-overlay"
                  ref={paramOverlayRef}
                  data-testid="param-overlay"
                  style={{ top: `${paramPos.y}px`, left: `${paramPos.x}px` }}
                >
                  <div
                    className="overlay-handle"
                    data-testid="param-handle"
                    onMouseDown={(event) => startDrag("param", event)}
                  >
                    Parameter
                  </div>
                  {Object.entries(activeGraph.params).map(([key, value]) => {
                    const range = activeGraph.paramRanges?.[key] ?? {
                      min: -10,
                      max: 10,
                      step: 0.1,
                    };
                    return (
                      <div className="param-overlay-row" key={key}>
                        <div className="param-overlay-label">{key}</div>
                        <input
                          type="range"
                          min={range.min}
                          max={range.max}
                          step={range.step}
                          value={value}
                          onChange={(event) =>
                            updateParam(activeGraph.id, key, Number(event.target.value))
                          }
                        />
                        <div className="param-overlay-value">
                          {formatNumber(value, range.step)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          {isTableOpen && (
            <div className="table-panel floating" data-testid="table-panel">
              <div className="panel-header">
                <div className="panel-title">Wertetabelle</div>
                <button
                  className="link-button"
                  type="button"
                  onClick={() => setIsTableOpen(false)}
                >
                  Schließen
                </button>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>x</th>
                      <th>y</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tableRows.map((row, idx) => (
                      <tr key={`${row.x}-${idx}`}>
                        <td>{formatNumber(row.x, tableStep)}</td>
                        <td>{formatNumber(row.y, tableStep)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}















































































