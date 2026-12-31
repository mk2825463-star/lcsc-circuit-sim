import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  CircuitComponent,
  CircuitDocument,
  DCResult,
  LcscPart,
  Point,
  ReadoutMode,
  Rotation,
  Wire,
} from '../types/circuit';
import { GRID, dragWireSegment, getComponentPins, getPinWorldPos, snapToGrid } from '../engine/pins';
import { extractNetlist } from '../engine/netlist';
import { formatEngineering } from '../lcsc/parser';
import type { EditorTool } from './TopToolbar';
import {
  type LiveSimStore,
  useOptionalLiveSnapshot,
  useOptionalMeterSnapshot,
} from '../sim/liveStore';
import { useI18n } from '../i18n';
import {
  SchematicComponentLabels,
  SchematicComponentNode,
  SymbolGraphic,
  type LabelField,
} from './symbols';

interface SchematicCanvasProps {
  doc: CircuitDocument;
  tool: EditorTool;
  selectedIds: string[];
  selectedWireIds: string[];
  placingPart: LcscPart | null;
  placeRotation: Rotation;
  placeFlipX?: boolean;
  liveStore?: LiveSimStore;
  isLive?: boolean;
  running: boolean;
  simTime?: number;
  dcResult?: DCResult | null;
  meterResult?: DCResult | null;
  readoutMode?: ReadoutMode;
  onChangeReadoutMode?: (mode: ReadoutMode) => void;
  overlay?: React.ReactNode;
  onSetSelection: (compIds: string[], wireIds: string[]) => void;
  onMoveComponents: (dx: number, dy: number, basePositions: Record<string, Point>, baseWires: Record<string, Point[]>, commit: boolean) => void;
  onMoveLabel: (
    compId: string,
    field: LabelField,
    offset: { x: number; y: number } | undefined,
    commit: boolean,
    origOffset?: { x: number; y: number },
  ) => void;
  onPlaceComponentAt: (x: number, y: number) => void;
  onAddWire: (points: Point[]) => void;
  onUpdateWirePoints: (wireId: string, points: Point[], commit: boolean, origPoints?: Point[]) => void;
  onToggleSwitch: (compId: string) => void;
  onPushbuttonChange: (compId: string, pressed: boolean) => void;
  onTapPiezo?: (compId: string) => void;
  onCancelTool: () => void;
}

function voltageToColor(v: number): string {
  if (!Number.isFinite(v)) return '#64748b';
  if (Math.abs(v) < 0.08) return '#475569';
  if (v > 0) {
    const t = Math.min(1, v / 5);
    if (t < 0.45) return '#10b981';
    if (v > 6) return '#f59e0b';
    return '#22d3ee';
  }
  return '#818cf8';
}

function orthogonalPath(from: Point, to: Point): Point[] {
  if (from.x === to.x || from.y === to.y) return [from, to];
  return [from, { x: to.x, y: from.y }, to];
}

export const SchematicCanvas: React.FC<SchematicCanvasProps> = ({
  doc,
  tool,
  selectedIds,
  selectedWireIds,
  placingPart,
  placeRotation,
  placeFlipX = false,
  liveStore,
  isLive: isLiveProp,
  running,
  simTime: simTimeProp,
  dcResult: dcResultProp,
  meterResult: meterResultProp,
  readoutMode = 'stable',
  onChangeReadoutMode,
  overlay,
  onSetSelection,
  onMoveComponents,
  onMoveLabel,
  onPlaceComponentAt,
  onAddWire,
  onUpdateWirePoints,
  onToggleSwitch,
  onPushbuttonChange,
  onTapPiezo,
  onCancelTool,
}) => {
  const { t } = useI18n();
  const storeLive = useOptionalLiveSnapshot(liveStore);
  const storeMeter = useOptionalMeterSnapshot(liveStore);
  const dcResult = storeLive ? storeLive.dcSnapshot : (dcResultProp ?? null);
  const meterResult = storeMeter ?? meterResultProp ?? null;
  const simTime = storeLive ? storeLive.simTime : (simTimeProp ?? 0);
  const isLive = storeLive ? Boolean(storeLive.dcSnapshot.ok) : Boolean(isLiveProp);
  const svgRef = useRef<SVGSVGElement>(null);
  const [viewBox, setViewBox] = useState({ x: 40, y: 40, w: 860, h: 460 });
  const [cursorWorld, setCursorWorld] = useState<Point>({ x: 0, y: 0 });
  const [wireStart, setWireStart] = useState<Point | null>(null);
  const [selectBox, setSelectBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [activeDragLabel, setActiveDragLabel] = useState<{ compId: string; field: LabelField } | null>(null);
  const activePushbuttonRef = useRef<string | null>(null);

  const dragRef = useRef<{
    kind: 'pan' | 'comp' | 'label' | 'marquee' | 'wire_seg';
    compId?: string;
    wireId?: string;
    segIndex?: number;
    origPoints?: Point[];
    lastPoints?: Point[];
    field?: LabelField;
    origLabelOffset?: { x: number; y: number } | undefined;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    basePositions?: Record<string, Point>;
    baseWires?: Record<string, Point[]>;
    moved: boolean;
  } | null>(null);

  const net = useMemo(() => extractNetlist(doc), [doc]);

  // All pin positions for snapping
  const allPins = useMemo(() => {
    const pts: Point[] = [];
    for (const c of doc.components) {
      const count = getComponentPins(c).length;
      for (let i = 0; i < count; i++) {
        pts.push(getPinWorldPos(c, i));
      }
    }
    return pts;
  }, [doc.components]);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): Point => {
      const svg = svgRef.current;
      if (!svg) return { x: 0, y: 0 };
      const rect = svg.getBoundingClientRect();
      const nx = (clientX - rect.left) / Math.max(1, rect.width);
      const ny = (clientY - rect.top) / Math.max(1, rect.height);
      return {
        x: viewBox.x + nx * viewBox.w,
        y: viewBox.y + ny * viewBox.h,
      };
    },
    [viewBox],
  );

  const snapPoint = useCallback(
    (raw: Point): Point => {
      // First snap to nearby component pin within 14px
      for (const p of allPins) {
        if (Math.hypot(p.x - raw.x, p.y - raw.y) <= 14) {
          return { x: p.x, y: p.y };
        }
      }
      return { x: snapToGrid(raw.x), y: snapToGrid(raw.y) };
    },
    [allPins],
  );

  const fitView = useCallback(() => {
    const svg = svgRef.current;
    const rect = svg?.getBoundingClientRect();
    const aspect = rect && rect.width > 0 && rect.height > 0 ? rect.height / rect.width : 460 / 860;

    if (doc.components.length === 0) {
      const w = 860;
      setViewBox({ x: 0, y: 0, w, h: w * aspect });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const c of doc.components) {
      minX = Math.min(minX, c.x - 75);
      minY = Math.min(minY, c.y - 75);
      maxX = Math.max(maxX, c.x + 75);
      maxY = Math.max(maxY, c.y + 75);
    }
    const contentW = Math.max(480, maxX - minX + 80);
    const contentH = Math.max(260, maxY - minY + 100);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    let w = contentW;
    let h = w * aspect;
    if (h < contentH) {
      h = contentH;
      w = h / aspect;
    }
    setViewBox({ x: cx - w / 2, y: cy - h / 2, w, h });
  }, [doc.components]);

  // Keep SVG viewBox aspect ratio synced to container whenever resized (e.g., dragging bottom dock)
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const syncAspect = () => {
      const rect = svg.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      const aspect = rect.height / rect.width;
      setViewBox((prev) => {
        const nextH = prev.w * aspect;
        if (Math.abs(nextH - prev.h) < 0.5) return prev;
        const cy = prev.y + prev.h / 2;
        return { ...prev, y: cy - nextH / 2, h: nextH };
      });
    };
    syncAspect();
    const ro = new ResizeObserver(syncAspect);
    ro.observe(svg);
    return () => ro.disconnect();
  }, []);

  // Fit on template change
  useEffect(() => {
    fitView();
    setWireStart(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id]);

  // Global Escape & momentary pushbutton release
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWireStart(null);
      }
    };
    // Release active momentary pushbutton globally on mouseup
    const onGlobalMouseUp = () => {
      if (activePushbuttonRef.current) {
        onPushbuttonChange(activePushbuttonRef.current, false);
        activePushbuttonRef.current = null;
      }
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('mouseup', onGlobalMouseUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('mouseup', onGlobalMouseUp);
    };
  }, [onPushbuttonChange]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    const pivot = screenToWorld(e.clientX, e.clientY);
    setViewBox((prev) => {
      const nw = Math.min(3200, Math.max(220, prev.w * factor));
      const nh = Math.min(2000, Math.max(140, prev.h * factor));
      const rx = (pivot.x - prev.x) / prev.w;
      const ry = (pivot.y - prev.y) / prev.h;
      return {
        x: pivot.x - rx * nw,
        y: pivot.y - ry * nh,
        w: nw,
        h: nh,
      };
    });
  };

  const handleSvgMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.button === 2) {
      setWireStart(null);
      onCancelTool();
      return;
    }
    const world = snapPoint(screenToWorld(e.clientX, e.clientY));

    if (e.button === 1) {
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: viewBox.x,
        origY: viewBox.y,
        moved: false,
      };
      return;
    }

    if (placingPart) {
      onPlaceComponentAt(world.x, world.y);
      return;
    }

    if (tool === 'wire') {
      if (!wireStart) {
        setWireStart(world);
      } else {
        if (wireStart.x !== world.x || wireStart.y !== world.y) {
          onAddWire(orthogonalPath(wireStart, world));
        }
        setWireStart(null);
      }
      return;
    }

    // Background left-drag in Select mode draws marquee selection box;
    // Alt/Middle/Space-drag pans canvas.
    if (e.altKey) {
      dragRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: viewBox.x,
        origY: viewBox.y,
        moved: false,
      };
      return;
    }

    const rawWorld = screenToWorld(e.clientX, e.clientY);
    onSetSelection([], []);
    setSelectBox({ x1: rawWorld.x, y1: rawWorld.y, x2: rawWorld.x, y2: rawWorld.y });
    dragRef.current = {
      kind: 'marquee',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: rawWorld.x,
      origY: rawWorld.y,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rawWorld = screenToWorld(e.clientX, e.clientY);
    const snapped = snapPoint(rawWorld);
    setCursorWorld(snapped);

    const drag = dragRef.current;
    if (!drag || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const dxWorld = ((e.clientX - drag.startClientX) / Math.max(1, rect.width)) * viewBox.w;
    const dyWorld = ((e.clientY - drag.startClientY) / Math.max(1, rect.height)) * viewBox.h;
    if (Math.hypot(dxWorld, dyWorld) > 2) drag.moved = true;

    if (drag.kind === 'pan') {
      setViewBox((prev) => ({
        ...prev,
        x: drag.origX - dxWorld,
        y: drag.origY - dyWorld,
      }));
    } else if (drag.kind === 'marquee') {
      setSelectBox({ x1: drag.origX, y1: drag.origY, x2: rawWorld.x, y2: rawWorld.y });
    } else if (drag.kind === 'label' && drag.compId && drag.field) {
      onMoveLabel(
        drag.compId,
        drag.field,
        { x: Math.round(drag.origX + dxWorld), y: Math.round(drag.origY + dyWorld) },
        false,
      );
    } else if (drag.kind === 'comp' && drag.basePositions && drag.baseWires) {
      onMoveComponents(
        snapToGrid(dxWorld),
        snapToGrid(dyWorld),
        drag.basePositions,
        drag.baseWires,
        false,
      );
    } else if (drag.kind === 'wire_seg' && drag.wireId && drag.segIndex !== undefined && drag.origPoints) {
      const nextPts = dragWireSegment(
        drag.origPoints,
        drag.segIndex,
        snapToGrid(dxWorld),
        snapToGrid(dyWorld),
      );
      drag.lastPoints = nextPts;
      onUpdateWirePoints(drag.wireId, nextPts, false);
    }
  };

  const handleMouseUp = () => {
    const drag = dragRef.current;
    if (drag && drag.kind === 'marquee' && selectBox) {
      const minX = Math.min(selectBox.x1, selectBox.x2);
      const maxX = Math.max(selectBox.x1, selectBox.x2);
      const minY = Math.min(selectBox.y1, selectBox.y2);
      const maxY = Math.max(selectBox.y1, selectBox.y2);
      if (maxX - minX > 6 || maxY - minY > 6) {
        const hitComps = doc.components
          .filter((c) => c.x >= minX && c.x <= maxX && c.y >= minY && c.y <= maxY)
          .map((c) => c.id);
        const hitWires = doc.wires
          .filter((w) => w.points.every((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY))
          .map((w) => w.id);
        onSetSelection(hitComps, hitWires);
      }
      setSelectBox(null);
    } else if (drag && drag.kind === 'label' && drag.compId && drag.field && drag.moved) {
      const comp = doc.components.find((c) => c.id === drag.compId);
      if (comp) {
        const curOff =
          drag.field === 'designator'
            ? comp.designatorOffset
            : drag.field === 'value'
              ? comp.valueOffset
              : drag.field === 'lcsc'
                ? comp.lcscOffset
                : comp.labelOffset;
        onMoveLabel(comp.id, drag.field, curOff, true, drag.origLabelOffset);
      }
    } else if (drag && drag.kind === 'comp' && drag.basePositions && drag.baseWires && drag.moved) {
      onMoveComponents(0, 0, drag.basePositions, drag.baseWires, true);
    } else if (drag && drag.kind === 'wire_seg' && drag.moved && drag.wireId && drag.origPoints && drag.lastPoints) {
      onUpdateWirePoints(drag.wireId, drag.lastPoints, true, drag.origPoints);
    }
    setActiveDragLabel(null);
    dragRef.current = null;
  };

  const handleCompMouseDown = (e: React.MouseEvent, comp: CircuitComponent) => {
    e.stopPropagation();
    if (tool === 'wire') return;
    if (placingPart) return;

    if (e.shiftKey) {
      const exists = selectedIds.includes(comp.id);
      const next = exists ? selectedIds.filter((id) => id !== comp.id) : [...selectedIds, comp.id];
      onSetSelection(next, selectedWireIds);
      return;
    }

    const activeCompIds = selectedIds.includes(comp.id) ? selectedIds : [comp.id];
    const activeWireIds = selectedIds.includes(comp.id) ? selectedWireIds : [];
    if (!selectedIds.includes(comp.id)) {
      onSetSelection([comp.id], []);
    }

    const basePositions: Record<string, Point> = {};
    for (const id of activeCompIds) {
      const c = doc.components.find((x) => x.id === id);
      if (c) basePositions[id] = { x: c.x, y: c.y };
    }
    const baseWires: Record<string, Point[]> = {};
    for (const id of activeWireIds) {
      const w = doc.wires.find((x) => x.id === id);
      if (w) baseWires[id] = w.points.map((p) => ({ ...p }));
    }

    dragRef.current = {
      kind: 'comp',
      compId: comp.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: comp.x,
      origY: comp.y,
      basePositions,
      baseWires,
      moved: false,
    };
  };

  const handleLabelMouseDown = (
    e: React.MouseEvent,
    comp: CircuitComponent,
    field: LabelField,
    startOffset: { x: number; y: number },
  ) => {
    if (tool === 'wire' || placingPart) return;
    if (!selectedIds.includes(comp.id)) {
      onSetSelection([comp.id], []);
    }
    const origLabelOffset =
      field === 'designator'
        ? comp.designatorOffset
        : field === 'value'
          ? comp.valueOffset
          : field === 'lcsc'
            ? comp.lcscOffset
            : comp.labelOffset;
    setActiveDragLabel({ compId: comp.id, field });
    dragRef.current = {
      kind: 'label',
      compId: comp.id,
      field,
      origLabelOffset: origLabelOffset ? { ...origLabelOffset } : undefined,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: startOffset.x,
      origY: startOffset.y,
      moved: false,
    };
  };

  const handleLabelDoubleClick = (_e: React.MouseEvent, comp: CircuitComponent, field: LabelField) => {
    onMoveLabel(comp.id, field, undefined, true);
  };

  const handlePushbuttonDown = (compId: string, pressed: boolean) => {
    if (pressed) activePushbuttonRef.current = compId;
    onPushbuttonChange(compId, pressed);
  };

  const handlePinMouseDown = (_e: React.MouseEvent, comp: CircuitComponent, pinIndex: number) => {
    if (placingPart) return;
    const pt = getPinWorldPos(comp, pinIndex);
    if (!wireStart) {
      setWireStart(pt);
    } else {
      if (wireStart.x !== pt.x || wireStart.y !== pt.y) {
        onAddWire(orthogonalPath(wireStart, pt));
      }
      setWireStart(null);
    }
  };

  // Build wire visual voltage lookup (current animation renders exact subdivided segments below)
  const segVisualMap = useMemo(() => {
    const m = new Map<string, { voltage: number }>();
    if (dcResult?.ok) {
      for (const s of dcResult.segments) {
        m.set(`${s.wireId}:${s.segIndex}`, { voltage: s.voltage });
      }
    }
    return m;
  }, [dcResult]);

  const zoomPercent = Math.round((860 / viewBox.w) * 100);

  return (
    <div className="relative flex-1 min-w-0 min-h-0 bg-[#0b0f17] overflow-hidden">
      <svg
        ref={svgRef}
        className={`w-full h-full ${
          tool === 'wire' || placingPart
            ? 'cursor-crosshair'
            : 'cursor-default'
        }`}
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.w} ${viewBox.h}`}
        onWheel={handleWheel}
        onMouseDown={handleSvgMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onContextMenu={(e) => e.preventDefault()}
      >
        <defs>
          <pattern id="eda-grid-small" width={GRID} height={GRID} patternUnits="userSpaceOnUse">
            <circle cx={0} cy={0} r={0.9} fill="#1e293b" />
          </pattern>
          <pattern id="eda-grid-major" width={GRID * 5} height={GRID * 5} patternUnits="userSpaceOnUse">
            <rect width={GRID * 5} height={GRID * 5} fill="url(#eda-grid-small)" />
            <path d={`M ${GRID * 5} 0 L 0 0 0 ${GRID * 5}`} fill="none" stroke="#162033" strokeWidth={1} />
          </pattern>
        </defs>

        {/* Infinite Grid Backdrop */}
        <rect
          x={viewBox.x - 1000}
          y={viewBox.y - 1000}
          width={viewBox.w + 2000}
          height={viewBox.h + 2000}
          fill="url(#eda-grid-major)"
        />

        {/* Wires & Live Voltage/Current Overlays */}
        {doc.wires.map((wire: Wire) => {
          const isSel = selectedWireIds.includes(wire.id);
          return (
            <g key={wire.id}>
              {wire.points.slice(1).map((pt, i) => {
                const prev = wire.points[i];
                const vis = segVisualMap.get(`${wire.id}:${i}`);
                const baseColor = isSel
                  ? '#38bdf8'
                  : isLive && vis
                    ? voltageToColor(vis.voltage)
                    : '#64748b';
                const isHorizSeg = prev.y === pt.y && prev.x !== pt.x;
                const isVertSeg = prev.x === pt.x && prev.y !== pt.y;
                const segCursor =
                  tool === 'select' && !placingPart
                    ? isHorizSeg
                      ? 'cursor-ns-resize'
                      : isVertSeg
                        ? 'cursor-ew-resize'
                        : 'cursor-move'
                    : 'cursor-pointer';
                return (
                  <g
                    key={i}
                    onMouseDown={(e) => {
                      if (tool === 'select' && !placingPart && e.button === 0) {
                        e.stopPropagation();
                        if (e.shiftKey) {
                          const exists = selectedWireIds.includes(wire.id);
                          onSetSelection(
                            selectedIds,
                            exists
                              ? selectedWireIds.filter((id) => id !== wire.id)
                              : [...selectedWireIds, wire.id],
                          );
                        } else {
                          onSetSelection([], [wire.id]);
                          const origPoints = wire.points.map((p) => ({ ...p }));
                          dragRef.current = {
                            kind: 'wire_seg',
                            wireId: wire.id,
                            segIndex: i,
                            origPoints,
                            lastPoints: origPoints,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origX: 0,
                            origY: 0,
                            moved: false,
                          };
                        }
                      }
                    }}
                    className={segCursor}
                  >
                    {/* Generous click hit line */}
                    <line
                      x1={prev.x}
                      y1={prev.y}
                      x2={pt.x}
                      y2={pt.y}
                      stroke="transparent"
                      strokeWidth={12}
                    />
                    <line
                      x1={prev.x}
                      y1={prev.y}
                      x2={pt.x}
                      y2={pt.y}
                      stroke={baseColor}
                      strokeWidth={isSel ? 3 : 2.2}
                      strokeLinecap="round"
                    />
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* Exact Sub-Segment Current Flow Animations */}
        {isLive && running && dcResult?.ok && (
          <g className="pointer-events-none">
            {dcResult.segments.map((s, sIdx) => {
              const mag = Math.abs(s.current);
              if (mag <= 5e-5) return null;
              const flowClass = s.current >= 0 ? 'wire-current-fwd' : 'wire-current-rev';
              const animDuration = Math.max(0.24, 1.9 / (1 + Math.log10(1 + mag * 1000)));
              return (
                <line
                  key={`flow-${s.wireId}-${s.segIndex}-${sIdx}`}
                  x1={s.x1}
                  y1={s.y1}
                  x2={s.x2}
                  y2={s.y2}
                  stroke="#fde047"
                  strokeWidth={2.3}
                  strokeLinecap="round"
                  strokeDasharray="3 9"
                  className={flowClass}
                  style={{ animationDuration: `${animDuration.toFixed(2)}s`, opacity: 0.9 }}
                />
              );
            })}
          </g>
        )}

        {/* Auto Junction Dots */}
        {net.junctions.map((j, idx) => (
          <circle
            key={`j-${idx}`}
            cx={j.x}
            cy={j.y}
            r={3.5}
            fill={isLive && dcResult?.ok ? voltageToColor(dcResult.nodeVoltages[j.nodeId] ?? 0) : '#94a3b8'}
            stroke="#0b0f17"
            strokeWidth={0.8}
          />
        ))}

        {/* Components */}
        {doc.components.map((comp) => (
          <SchematicComponentNode
            key={comp.id}
            comp={comp}
            selected={selectedIds.includes(comp.id)}
            isLive={isLive}
            isConflict={Boolean(dcResult?.conflictComponentIds?.includes(comp.id))}
            telemetry={dcResult?.components[comp.id]}
            meterTelemetry={meterResult?.components[comp.id]}
            readoutMode={readoutMode}
            onMouseDown={handleCompMouseDown}
            onToggleSwitch={onToggleSwitch}
            onPushbuttonChange={handlePushbuttonDown}
            onTapPiezo={onTapPiezo}
            onPinMouseDown={handlePinMouseDown}
          />
        ))}

        {/* Independent Topmost Labels Layer (designator / value / LCSC / probe) */}
        <g className="schematic-labels-layer">
          {doc.components.map((comp) => {
            const probeSource = meterResult ?? dcResult;
            const probeDisplayName =
              comp.type === 'probe'
                ? probeSource?.probeNamesById?.[comp.id] || comp.params.probeName || comp.designator
                : undefined;
            const probeVoltage =
              comp.type === 'probe'
                ? probeSource?.probeVoltagesById?.[comp.id] ??
                  (probeDisplayName ? probeSource?.probeVoltages[probeDisplayName] : undefined)
                : undefined;
            const probeStat =
              comp.type === 'probe'
                ? probeSource?.probeStatsById?.[comp.id] ??
                  (probeDisplayName ? probeSource?.probeStats?.[probeDisplayName] : undefined)
                : undefined;
            return (
              <SchematicComponentLabels
                key={`lbl-${comp.id}`}
                comp={comp}
                isLive={isLive}
                telemetry={dcResult?.components[comp.id]}
                probeDisplayName={probeDisplayName}
                probeVoltage={probeVoltage}
                probeStat={probeStat}
                readoutMode={readoutMode}
                activeDragField={activeDragLabel?.compId === comp.id ? activeDragLabel.field : null}
                onLabelMouseDown={handleLabelMouseDown}
                onLabelDoubleClick={handleLabelDoubleClick}
              />
            );
          })}
        </g>

        {/* Marquee Box Selection Overlay */}
        {selectBox && (
          <rect
            x={Math.min(selectBox.x1, selectBox.x2)}
            y={Math.min(selectBox.y1, selectBox.y2)}
            width={Math.abs(selectBox.x2 - selectBox.x1)}
            height={Math.abs(selectBox.y2 - selectBox.y1)}
            fill="rgba(56,189,248,0.12)"
            stroke="#38bdf8"
            strokeWidth={1.2}
            strokeDasharray="4 3"
            className="pointer-events-none"
          />
        )}

        {/* Active Wire Preview */}
        {wireStart && (
          <g className="pointer-events-none">
            <polyline
              points={orthogonalPath(wireStart, cursorWorld)
                .map((p) => `${p.x},${p.y}`)
                .join(' ')}
              fill="none"
              stroke="#38bdf8"
              strokeWidth={2}
              strokeDasharray="5 4"
            />
            <circle cx={wireStart.x} cy={wireStart.y} r={4} fill="#38bdf8" />
            <circle cx={cursorWorld.x} cy={cursorWorld.y} r={4} fill="none" stroke="#38bdf8" strokeWidth={1.5} />
          </g>
        )}

        {/* Ghost Preview when Placing Part */}
        {placingPart && (
          <g
            transform={`translate(${cursorWorld.x}, ${cursorWorld.y}) rotate(${placeRotation})${placeFlipX ? ' scale(-1,1)' : ''}`}
            opacity={0.65}
            className="pointer-events-none"
          >
            <SymbolGraphic
              type={placingPart.simType}
              params={placingPart.defaultParams}
              lcsc={placingPart}
              strokeColor="#38bdf8"
            />
          </g>
        )}
      </svg>

      {/* Canvas HUD: Status + Warnings */}
      <div className="absolute top-2.5 left-2.5 flex flex-col gap-1.5 pointer-events-none">
        {dcResult?.error && (
          <div className="px-2.5 py-1 rounded bg-rose-950/95 border border-rose-500/50 text-xs text-rose-100">
            {dcResult.error}
          </div>
        )}
        {dcResult?.warnings?.slice(0, 2).map((w, idx) => (
          <div
            key={idx}
            className="px-2.5 py-1 rounded bg-amber-950/95 border border-amber-500/40 text-xs text-amber-100"
          >
            {w}
          </div>
        ))}
      </div>

      {/* Optional Floating Signal Control Overlay */}
      {overlay}

      {/* Top-right Real-time Clock HUD */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-2 pointer-events-none">
        {onChangeReadoutMode && (
          <select
            value={readoutMode}
            onChange={(e) => onChangeReadoutMode(e.target.value as ReadoutMode)}
            title={t('readoutTitle')}
            className="pointer-events-auto bg-[#0f172a]/95 border border-slate-700 text-emerald-300 text-xs font-sans rounded px-2 py-1 focus:outline-none focus:border-emerald-500"
          >
            <option value="stable">{t('readoutStable')}</option>
            <option value="peak">{t('readoutPeak')}</option>
            <option value="instant">{t('readoutInstant')}</option>
          </select>
        )}
        <div
          className={`px-3 py-1 rounded border text-xs font-mono tabular-nums flex items-center gap-1.5 ${
            running
              ? 'bg-[#092119]/95 border-emerald-500/50 text-emerald-200'
              : 'bg-[#2a1a05]/95 border-amber-500/50 text-amber-200'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${running ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`}
          />
          <span className="font-semibold">{running ? 'LIVE' : 'PAUSED'}</span>
          <span className="text-slate-400">·</span>
          <span>t = {formatEngineering(simTime, 's', 3)}</span>
        </div>
      </div>

      {/* Bottom-left Color Legend */}
      <div className="absolute bottom-2.5 left-2.5 px-3 py-1.5 rounded bg-[#0f172a]/95 border border-slate-700 text-xs font-sans text-slate-200 flex items-center gap-3.5 pointer-events-none">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-cyan-400 inline-block rounded-full" /> {t('legendPos')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-slate-400 inline-block rounded-full" /> {t('legendZero')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-indigo-400 inline-block rounded-full" /> {t('legendNeg')}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-yellow-300 inline-block rounded-full" /> {t('legendBi')}
        </span>
      </div>

      {/* Bottom-right Zoom Controls */}
      <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1 bg-[#0f172a]/95 border border-slate-700 rounded p-1">
        <button
          onClick={() =>
            setViewBox((prev) => ({
              x: prev.x - prev.w * 0.1,
              y: prev.y - prev.h * 0.1,
              w: Math.min(3200, prev.w * 1.2),
              h: Math.min(2000, prev.h * 1.2),
            }))
          }
          className="p-1 text-slate-300 hover:text-white rounded hover:bg-slate-800"
          title="缩小"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className="text-xs font-mono text-slate-200 px-1.5 tabular-nums">{zoomPercent}%</span>
        <button
          onClick={() =>
            setViewBox((prev) => ({
              x: prev.x + prev.w * 0.08,
              y: prev.y + prev.h * 0.08,
              w: Math.max(220, prev.w * 0.84),
              h: Math.max(140, prev.h * 0.84),
            }))
          }
          className="p-1 text-slate-300 hover:text-white rounded hover:bg-slate-800"
          title="放大"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={fitView}
          className="p-1 text-slate-300 hover:text-white rounded hover:bg-slate-800"
          title="适配居中"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
