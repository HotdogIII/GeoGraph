"use client";

import type { MouseEvent, WheelEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ViewState = {
  centerX: number;
  centerY: number;
  scale: number;
};

type Status = {
  kind: "ok" | "error";
  message: string;
};

type GraphItem = {
  id: string;
  expr: string;
  color: string;
  thickness: number;
  visible: boolean;
};

const DEFAULT_VIEW: ViewState = {
  centerX: 0,
  centerY: 0,
  scale: 60,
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

const buildFunction = (expr: string) => {
  const cleaned = expr
    .replace(/\^/g, "**")
    .replace(/\bpi\b/gi, "PI")
    .replace(/\s+/g, " ");

  // eslint-disable-next-line no-new-func
  return new Function("x", `with (Math) { return ${cleaned}; }`) as (
    x: number
  ) => number;
};

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<ViewState>({ ...DEFAULT_VIEW });
  const draggingRef = useRef(false);
  const lastPointerRef = useRef({ x: 0, y: 0 });
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });

  const [graphs, setGraphs] = useState<GraphItem[]>([
    {
      id: "g1",
      expr: "sin(x)",
      color: "#1f6feb",
      thickness: 2,
      visible: true,
    },
  ]);
  const [activeId, setActiveId] = useState("g1");
  const [xMin, setXMin] = useState(-10);
  const [xMax, setXMax] = useState(10);
  const [xRangeMode, setXRangeMode] = useState<"viewport" | "custom">(
    "viewport"
  );
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [snap, setSnap] = useState(false);
  const [status, setStatus] = useState<Status>({
    kind: "ok",
    message: "Bereit.",
  });
  const [coords, setCoords] = useState({ x: 0, y: 0 });

  const activeGraph = useMemo(
    () => graphs.find((graph) => graph.id === activeId) ?? graphs[0],
    [graphs, activeId]
  );

  const compiledGraphs = useMemo(
    () =>
      graphs.map((graph) => {
        try {
          return { ...graph, fn: buildFunction(graph.expr), error: "" };
        } catch {
          return {
            ...graph,
            fn: null,
            error: "Ausdruck nicht gueltig. Bitte pruefen.",
          };
        }
      }),
    [graphs]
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
    });
  }, [compiledGraphs, showGrid, showAxes, xMin, xMax, xRangeMode]);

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

  const stopDragging = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (snap) {
      viewRef.current = {
        ...viewRef.current,
        centerX: Math.round(viewRef.current.centerX),
        centerY: Math.round(viewRef.current.centerY),
      };
      draw();
    }
  }, [draw, snap]);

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

  const updateGraph = (id: string, patch: Partial<GraphItem>) => {
    setGraphs((prev) =>
      prev.map((graph) => (graph.id === id ? { ...graph, ...patch } : graph))
    );
  };

  const addGraph = () => {
    setGraphs((prev) => {
      const nextId = `g${prev.length + 1}`;
      const nextGraph: GraphItem = {
        id: nextId,
        expr: "x",
        color: "#e08a3c",
        thickness: 2,
        visible: true,
      };
      setActiveId(nextId);
      return [...prev, nextGraph];
    });
  };

  const removeGraph = (id: string) => {
    setGraphs((prev) => {
      const next = prev.filter((graph) => graph.id !== id);
      if (activeId === id && next.length > 0) {
        setActiveId(next[0].id);
      }
      return next;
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
          <button className="btn ghost" type="button" onClick={resetView}>
            Ansicht zuruecksetzen
          </button>
          <button className="btn" type="button" onClick={exportPng}>
            PNG exportieren
          </button>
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
                onClick={() => setActiveId(graph.id)}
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
          <div className="row">
            <div className="field">
              <label htmlFor="xrange">x-Bereich</label>
              <select
                id="xrange"
                value={xRangeMode}
                onChange={(event) =>
                  setXRangeMode(event.target.value as "viewport" | "custom")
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
                onChange={(event) => setXMin(Number(event.target.value))}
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
                onChange={(event) => setXMax(Number(event.target.value))}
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
                onChange={(event) => setShowGrid(event.target.checked)}
              />
              <span>Raster</span>
            </label>
            <label className="toggle">
              <input
                id="showAxes"
                type="checkbox"
                checked={showAxes}
                onChange={(event) => setShowAxes(event.target.checked)}
              />
              <span>Achsen</span>
            </label>
            <label className="toggle">
              <input
                id="snap"
                type="checkbox"
                checked={snap}
                onChange={(event) => setSnap(event.target.checked)}
              />
              <span>Snap auf 1</span>
            </label>
          </div>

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
                  updateGraph(activeGraph.id, { expr: template.expr })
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
              onMouseUp={stopDragging}
              onMouseLeave={stopDragging}
              onContextMenu={(event) => event.preventDefault()}
            />
          </div>
        </section>
      </main>
    </div>
  );
}
