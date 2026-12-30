import type { CircuitDocument } from '../types/circuit';

/**
 * Computes a deterministic signature of simulation-relevant document state.
 * Pure visual/cosmetic metadata (labelOffset, designatorOffset, valueOffset, lcscOffset,
 * hideDesignator, hideValue, hideLcsc, name, description) is intentionally excluded so
 * dragging labels or renaming a project never triggers redundant solving.
 */
export function computeSimDocSignature(doc: CircuitDocument): string {
  const parts: string[] = [];
  const cfg = doc.simConfig;
  parts.push(
    `cfg:${cfg.mode}|${cfg.tranStop}|${cfg.tranStep}|${cfg.acStartHz}|${cfg.acStopHz}|${cfg.acPointsPerDec}`,
  );
  parts.push('comps:');
  for (let i = 0; i < doc.components.length; i++) {
    const c = doc.components[i];
    parts.push(
      `${c.id},${c.designator},${c.type},${c.x},${c.y},${c.rotation},${c.flipX ? 1 : 0},${JSON.stringify(c.params)}`,
    );
  }
  parts.push('wires:');
  for (let i = 0; i < doc.wires.length; i++) {
    const w = doc.wires[i];
    let pts = '';
    for (let j = 0; j < w.points.length; j++) {
      const p = w.points[j];
      pts += j === 0 ? `${p.x}:${p.y}` : `,${p.x}:${p.y}`;
    }
    parts.push(`${w.id}=${pts}`);
  }
  return parts.join(';');
}
