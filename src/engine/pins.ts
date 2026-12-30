import type { CircuitComponent, ComponentType, Point, Rotation } from '../types/circuit';
import { resolveDynamicIcPins } from '../data/pinouts';
import { COMPONENT_REGISTRY } from './componentRegistry';

export const GRID = 20;

export interface PinDef {
  index: number;
  name: string;
  x: number;
  y: number;
}

/**
 * Single source of truth for pin geometry (derived from COMPONENT_REGISTRY).
 * Both SVG symbol rendering and netlist extraction MUST use this map.
 */
export const PIN_MAP: Record<ComponentType, PinDef[]> = Object.fromEntries(
  (Object.keys(COMPONENT_REGISTRY) as ComponentType[]).map((type) => [
    type,
    COMPONENT_REGISTRY[type].pins,
  ]),
) as Record<ComponentType, PinDef[]>;

export function snapToGrid(value: number, grid: number = GRID): number {
  return Math.round(value / grid) * grid;
}

export function rotateLocalPoint(lx: number, ly: number, rotation: Rotation, flipX?: boolean): Point {
  const x0 = flipX ? -lx : lx;
  const y0 = ly;
  switch (rotation) {
    case 90:
      return { x: -y0, y: x0 };
    case 180:
      return { x: -x0, y: -y0 };
    case 270:
      return { x: y0, y: -x0 };
    case 0:
    default:
      return { x: x0, y: y0 };
  }
}

/**
 * Screen-space horizontal mirror (左右翻转) that works correctly at any rotation angle.
 */
export function flipHorizontalState(
  rotation: Rotation,
  flipX?: boolean,
): { rotation: Rotation; flipX: boolean } {
  return {
    rotation: (((360 - rotation) % 360) as Rotation),
    flipX: !flipX,
  };
}

/**
 * Screen-space vertical mirror (上下翻转) that works correctly at any rotation angle.
 */
export function flipVerticalState(
  rotation: Rotation,
  flipX?: boolean,
): { rotation: Rotation; flipX: boolean } {
  return {
    rotation: (((540 - rotation) % 360) as Rotation),
    flipX: !flipX,
  };
}

export function getComponentPins(
  comp: Pick<CircuitComponent, 'type' | 'lcsc' | 'customPins'>,
): PinDef[] {
  if (comp.type === 'ic_generic') {
    return resolveDynamicIcPins(comp).map((p) => ({
      index: p.index,
      name: `${p.pinNumber}:${p.name}`,
      x: p.x,
      y: p.y,
    }));
  }
  return PIN_MAP[comp.type];
}

export function getPinWorldPos(
  comp: Pick<CircuitComponent, 'type' | 'x' | 'y' | 'rotation' | 'flipX' | 'lcsc' | 'customPins'>,
  pinIndex: number,
): Point {
  const pins = getComponentPins(comp);
  const pin = pins[pinIndex];
  if (!pin) {
    throw new Error(`Invalid pin index ${pinIndex} for component type ${comp.type}`);
  }
  const rotated = rotateLocalPoint(pin.x, pin.y, comp.rotation, comp.flipX);
  return {
    x: Math.round(comp.x + rotated.x),
    y: Math.round(comp.y + rotated.y),
  };
}

export function getAllPinWorldPositions(
  comp: Pick<CircuitComponent, 'type' | 'x' | 'y' | 'rotation' | 'flipX' | 'lcsc' | 'customPins'>,
): Array<{ index: number; name: string; x: number; y: number }> {
  return getComponentPins(comp).map((pin) => {
    const pos = getPinWorldPos(comp, pin.index);
    return { index: pin.index, name: pin.name, x: pos.x, y: pos.y };
  });
}

export function pointKey(x: number, y: number): string {
  return `${Math.round(x)},${Math.round(y)}`;
}

/**
 * Remove consecutive duplicate points and redundant collinear interior points.
 */
export function simplifyWirePolyline(points: Point[]): Point[] {
  const dedup: Point[] = [];
  for (const p of points) {
    const prev = dedup[dedup.length - 1];
    if (!prev || prev.x !== p.x || prev.y !== p.y) {
      dedup.push({ x: p.x, y: p.y });
    }
  }
  if (dedup.length <= 2) return dedup;
  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const collinH = a.y === b.y && b.y === c.y;
    const collinV = a.x === b.x && b.x === c.x;
    if (!collinH && !collinV) {
      out.push(b);
    }
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

/**
 * Drag a single segment of a wire orthogonally while keeping endpoints anchored.
 */
export function dragWireSegment(
  points: Point[],
  segIndex: number,
  dx: number,
  dy: number,
): Point[] {
  if (points.length < 2 || segIndex < 0 || segIndex >= points.length - 1) {
    return points.map((p) => ({ ...p }));
  }
  const pA = points[segIndex];
  const pB = points[segIndex + 1];
  const isHoriz = pA.y === pB.y && pA.x !== pB.x;
  const isVert = pA.x === pB.x && pA.y !== pB.y;

  if (!isHoriz && !isVert) {
    return points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  }

  if (isHoriz) {
    if (dy === 0) return points.map((p) => ({ ...p }));
    const nextY = pA.y + dy;
    const prefix = points.slice(0, segIndex).map((p) => ({ ...p }));
    const suffix = points.slice(segIndex + 2).map((p) => ({ ...p }));
    const startNodes: Point[] =
      segIndex === 0 || points[segIndex - 1].x !== pA.x
        ? [{ x: pA.x, y: pA.y }, { x: pA.x, y: nextY }]
        : [{ x: pA.x, y: nextY }];
    const endNodes: Point[] =
      segIndex + 1 === points.length - 1 || points[segIndex + 2].x !== pB.x
        ? [{ x: pB.x, y: nextY }, { x: pB.x, y: pB.y }]
        : [{ x: pB.x, y: nextY }];
    return simplifyWirePolyline([...prefix, ...startNodes, ...endNodes, ...suffix]);
  }

  if (dx === 0) return points.map((p) => ({ ...p }));
  const nextX = pA.x + dx;
  const prefix = points.slice(0, segIndex).map((p) => ({ ...p }));
  const suffix = points.slice(segIndex + 2).map((p) => ({ ...p }));
  const startNodes: Point[] =
    segIndex === 0 || points[segIndex - 1].y !== pA.y
      ? [{ x: pA.x, y: pA.y }, { x: nextX, y: pA.y }]
      : [{ x: nextX, y: pA.y }];
  const endNodes: Point[] =
    segIndex + 1 === points.length - 1 || points[segIndex + 2].y !== pB.y
      ? [{ x: nextX, y: pB.y }, { x: pB.x, y: pB.y }]
      : [{ x: nextX, y: pB.y }];
  return simplifyWirePolyline([...prefix, ...startNodes, ...endNodes, ...suffix]);
}

export function getDesignatorPrefix(type: ComponentType): string {
  return COMPONENT_REGISTRY[type]?.prefix ?? 'U';
}
