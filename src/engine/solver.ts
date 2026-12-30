import type {
  ACResult,
  ACTrace,
  CircuitComponent,
  CircuitDocument,
  ComponentTelemetry,
  DCResult,
  SegmentVisualState,
  TransientResult,
  TransientTrace,
  WaveformType,
} from '../types/circuit';
import {
  LinearSolverWorkspace,
  createLinearSolverWorkspace,
  ensureLinearSolverWorkspace,
  solveComplexLinearSystem,
  solveRealLinearSystem,
  solveRealLinearSystemInPlace,
} from './matrix';
import { CompiledNetlist, WireSegment, extractNetlist } from './netlist';
import { getPinWorldPos, pointKey } from './pins';
import { resolveDynamicIcPins } from '../data/pinouts';
import { evaluateComponentSoa } from './soa';
import { computeRms } from './signalAnalysis';

const VT = 0.02585; // Thermal voltage at 300K (V)
const GMIN = 1e-11; // Minimum diagonal conductance to prevent singular nodes
const SWITCH_ON_R = 0.02;
const SWITCH_OFF_R = 1e9;
const OPAMP_RIN = 1e7;
const OPAMP_ROUT = 50;
const LDO_ROUT = 0.2;

interface DiodeEval {
  id: number;
  gd: number;
  ieq: number;
}

/**
 * Numerically safe Shockley diode evaluation.
 * Adapts vCrit dynamically to `is` so high-Vf LEDs (blue/green/white with is ~ 1e-27)
 * reach normal forward conduction cleanly while capping exponential growth above ~1A.
 */
function evalShockley(vd: number, is: number, n: number): DiodeEval {
  const nvt = Math.max(0.01, n * VT);
  const safeIs = Math.max(1e-32, is);
  // Linear continuation starts above If ≈ 0.5 A
  const maxExp = Math.min(85, Math.max(30, Math.log(0.5 / safeIs)));
  const vCrit = maxExp * nvt;
  let id: number;
  let gd: number;
  if (vd <= vCrit) {
    const expVal = Math.exp(Math.max(-50, vd / nvt));
    id = safeIs * (expVal - 1);
    gd = (safeIs / nvt) * expVal;
  } else {
    const expCrit = Math.exp(maxExp);
    gd = (safeIs / nvt) * expCrit;
    id = safeIs * (expCrit - 1) + gd * (vd - vCrit);
  }
  gd = Math.max(gd, 1e-12);
  const ieq = id - gd * vd;
  return { id, gd, ieq };
}

function evalZener(vd: number, is: number, n: number, vz: number): DiodeEval {
  const fwd = evalShockley(vd, is, n);
  // Reverse breakdown modeled as a diode turning on when -vd > vz
  const revV = -vd - vz;
  const rev = evalShockley(revV, 1e-4, 2.0);
  const totalId = fwd.id - rev.id;
  const totalGd = Math.max(1e-12, fwd.gd + rev.gd);
  const ieq = totalId - totalGd * vd;
  return { id: totalId, gd: totalGd, ieq };
}

/**
 * Scalar Newton solver for a Shockley diode in series with resistance Rs:
 *   f(vj) = vj + Rs * Id(vj) - vd = 0
 * Avoids the artificial current saturation of `id / (1 + gd * rs)`.
 */
function evalDiodeWithRs(vd: number, is: number, n: number, rs: number): DiodeEval {
  if (rs <= 1e-9) return evalShockley(vd, is, n);
  const nvt = Math.max(0.01, n * VT);
  const safeIs = Math.max(1e-32, is);
  const vcrit = nvt * Math.log(nvt / (Math.SQRT2 * safeIs));
  let vj = vd > 0 ? Math.min(vd, Math.max(0.2, nvt * Math.log(1 + Math.max(0, vd / rs) / safeIs))) : vd;
  for (let i = 0; i < 16; i++) {
    const ev = evalShockley(vj, safeIs, n);
    const f = vj + rs * ev.id - vd;
    const fp = 1 + rs * ev.gd;
    const step = f / fp;
    const vjNew = pnjlim(vj - step, vj, nvt, vcrit);
    const delta = vjNew - vj;
    vj = vjNew;
    if (Math.abs(delta) < 1e-11 && Math.abs(f) < 1e-10) break;
  }
  const ev = evalShockley(vj, safeIs, n);
  const gdEff = Math.max(1e-12, ev.gd / (1 + ev.gd * rs));
  const idEff = ev.id;
  return { id: idEff, gd: gdEff, ieq: idEff - gdEff * vd };
}

/**
 * Exact scalar Newton solver for a Zener diode in series with resistance Rz.
 */
function evalZenerWithRs(vd: number, is: number, n: number, vz: number, rz: number): DiodeEval {
  if (rz <= 1e-9) return evalZener(vd, is, n, vz);
  let vj = Math.max(-vz - 0.8, Math.min(0.9, vd));
  for (let i = 0; i < 18; i++) {
    const ev = evalZener(vj, is, n, vz);
    const f = vj + rz * ev.id - vd;
    const fp = 1 + rz * ev.gd;
    const step = f / fp;
    vj -= Math.max(-0.5, Math.min(0.5, step));
    if (Math.abs(step) < 1e-11 && Math.abs(f) < 1e-10) break;
  }
  const ev = evalZener(vj, is, n, vz);
  const gdEff = Math.max(1e-12, ev.gd / (1 + ev.gd * rz));
  const idEff = ev.id;
  return { id: idEff, gd: gdEff, ieq: idEff - gdEff * vd };
}

/**
 * SPICE-style logarithmic junction voltage limiter (pnjlim).
 */
function pnjlim(vnew: number, vold: number, vt: number, vcrit: number): number {
  if (vnew > vcrit && Math.abs(vnew - vold) > 2 * vt) {
    if (vold > 0) {
      const arg = 1 + (vnew - vold) / vt;
      return arg > 0 ? vold + vt * Math.log(arg) : vcrit;
    }
    return vt * Math.log(Math.max(1e-12, vnew / vt));
  }
  return vnew;
}

/**
 * Diagnose why an MNA matrix is singular (self-shorted source, parallel voltage sources, etc.).
 */
export function diagnoseSingularCircuit(net: CompiledNetlist): {
  message: string;
  conflictIds: string[];
} {
  const selfShorted: string[] = [];
  const selfShortDes: string[] = [];
  const pairMap = new Map<string, Array<{ id: string; des: string }>>();

  for (const { comp, nodes } of net.components) {
    if (comp.type !== 'vdc' && comp.type !== 'vac') continue;
    const a = nodes[0];
    const b = nodes[1];
    if (a === b) {
      selfShorted.push(comp.id);
      selfShortDes.push(comp.designator);
      continue;
    }
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    const list = pairMap.get(key);
    if (list) list.push({ id: comp.id, des: comp.designator });
    else pairMap.set(key, [{ id: comp.id, des: comp.designator }]);
  }

  if (selfShorted.length > 0) {
    return {
      message: `检测到电压源正负极被直接短路：${selfShortDes.join('、')}。请串入负载电阻或断开短路导线。`,
      conflictIds: selfShorted,
    };
  }

  for (const list of pairMap.values()) {
    if (list.length >= 2) {
      return {
        message: `检测到理想电压源并联冲突：${list.map((x) => x.des).join('、')}。请避免将两个理想电压源直接并联。`,
        conflictIds: list.map((x) => x.id),
      };
    }
  }

  return {
    message: '电路矩阵奇异，请检查是否存在悬空电源环路、短路或缺少接地参考。',
    conflictIds: [],
  };
}

interface MosEval {
  id: number;
  gm: number;
  gds: number;
  ieq: number;
  // effective drain->source polarity sign
}

function evalNMOSForward(vgs: number, vds: number, vth: number, kp: number): { id: number; gm: number; gds: number } {
  const lambda = 0.015;
  const vov = vgs - vth;
  let id = 0;
  let gm = 0;
  let gds = 1e-9;

  if (vov <= 0) {
    // Weak subthreshold leakage smooth tail
    const subScale = 1e-7;
    const expTerm = Math.exp(Math.max(-30, Math.min(0, vov / 0.12)));
    id = subScale * expTerm * (1 + lambda * vds);
    gm = (subScale / 0.12) * expTerm;
    gds = Math.max(1e-9, subScale * expTerm * lambda);
  } else if (vds < vov) {
    // Triode region
    const base = kp * (vov * vds - 0.5 * vds * vds);
    id = base * (1 + lambda * vds);
    gm = kp * vds * (1 + lambda * vds);
    gds = kp * (vov - vds) * (1 + lambda * vds) + base * lambda;
  } else {
    // Saturation region
    const base = 0.5 * kp * vov * vov;
    id = base * (1 + lambda * vds);
    gm = kp * vov * (1 + lambda * vds);
    gds = base * lambda;
  }

  return { id, gm, gds: Math.max(gds, 1e-9) };
}

/**
 * Symmetric C1-continuous Level-1 MOSFET model across vds = 0.
 * When vds < 0, includes symmetric reverse channel conduction + body diode
 * so Newton-Raphson never oscillates across vds = 0.
 */
function evalNMOS(vgs: number, vds: number, vth: number, kp: number): MosEval {
  let id: number;
  let gm: number;
  let gds: number;

  if (vds >= 0) {
    const fwd = evalNMOSForward(vgs, vds, vth, kp);
    id = fwd.id;
    gm = fwd.gm;
    gds = fwd.gds;
  } else {
    const vsd = -vds;
    const vgd = vgs - vds;
    const rev = evalNMOSForward(vgd, vsd, vth, kp);
    const bd = evalShockley(vsd, 1e-12, 1.5);
    id = -(rev.id + bd.id);
    // Exact chain-rule derivatives of id(vgs, vds) = -(f(vgs - vds, -vds) + bd(-vds))
    gm = -rev.gm;
    gds = Math.max(1e-9, rev.gm + rev.gds + bd.gd);
  }

  const ieq = id - gm * vgs - gds * vds;
  return { id, gm, gds, ieq };
}

function getSourceVoltage(comp: CircuitComponent, t: number | null, phaseRadOverride?: number): number {
  const p = comp.params;
  if (comp.type === 'vdc') return p.voltage ?? 5;
  if (comp.type === 'vac') {
    const offset = p.voltage ?? 0;
    if (t === null && phaseRadOverride === undefined) return offset;
    const amp = p.amplitude ?? 1;
    const freq = Math.max(1e-6, p.frequency ?? 1000);
    const wave: WaveformType = p.waveform ?? 'sine';
    const theta = phaseRadOverride !== undefined ? phaseRadOverride : 2 * Math.PI * freq * (t ?? 0);
    const cycles = theta / (2 * Math.PI);
    const phase = cycles % 1;
    const pNorm = phase < 0 ? phase + 1 : phase;
    let s = 0;
    if (wave === 'sine') {
      s = Math.sin(theta);
    } else if (wave === 'square') {
      s = pNorm < 0.5 ? 1 : -1;
    } else if (wave === 'triangle') {
      // triangle -1..1
      s = pNorm < 0.25 ? 4 * pNorm : pNorm < 0.75 ? 2 - 4 * pNorm : 4 * pNorm - 4;
    } else {
      // noisy_sine: low-frequency carrier + 15x high-frequency ripple/noise so RC LPF visibly cleans it
      s = 0.72 * Math.sin(theta) + 0.35 * Math.sin(15 * theta);
    }
    return offset + amp * s;
  }
  return 0;
}

export interface BranchLayout {
  nodeCount: number;
  vSourceBranch: Map<string, number>; // vdc, vac -> branch var index
  inductorBranch: Map<string, number>; // inductor -> branch var index
  opampBranch: Map<string, number>; // opamp output ideal voltage -> branch var index
  ldoBranch: Map<string, number>; // ldo output ideal voltage -> branch var index
  dcdcBranch: Map<string, number>; // dcdc output ideal voltage -> branch var index
  totalSize: number;
}

export function buildBranchLayout(net: CompiledNetlist): BranchLayout {
  let idx = net.nodeCount;
  const vSourceBranch = new Map<string, number>();
  const inductorBranch = new Map<string, number>();
  const opampBranch = new Map<string, number>();
  const ldoBranch = new Map<string, number>();
  const dcdcBranch = new Map<string, number>();

  for (const { comp } of net.components) {
    if (comp.type === 'vdc' || comp.type === 'vac') {
      vSourceBranch.set(comp.id, idx++);
    } else if (comp.type === 'inductor') {
      inductorBranch.set(comp.id, idx++);
    } else if (comp.type === 'opamp') {
      // internal output node? Wait: we stamp Thevenin equivalent directly with Rout
      // using conductance 1/Rout to node OUT! No extra branch needed unless we track current.
      opampBranch.set(comp.id, -1);
    } else if (comp.type === 'ldo') {
      ldoBranch.set(comp.id, idx++);
    } else if (comp.type === 'dcdc') {
      dcdcBranch.set(comp.id, idx++);
    }
  }

  return {
    nodeCount: net.nodeCount,
    vSourceBranch,
    inductorBranch,
    opampBranch,
    ldoBranch,
    dcdcBranch,
    totalSize: idx,
  };
}

type MutableMatrix = number[][] | Float64Array[];
type MutableVector = number[] | Float64Array;

export interface NRWorkspace {
  n: number;
  A: Float64Array[];
  b: Float64Array;
  x: number[];
  nextX: number[];
  linear: LinearSolverWorkspace;
}

export function createNRWorkspace(n = 0): NRWorkspace {
  const safeN = Math.max(0, n | 0);
  return {
    n: safeN,
    A: Array.from({ length: safeN }, () => new Float64Array(safeN)),
    b: new Float64Array(safeN),
    x: new Array<number>(safeN).fill(0),
    nextX: new Array<number>(safeN).fill(0),
    linear: createLinearSolverWorkspace(safeN),
  };
}

export function ensureNRWorkspace(ws: NRWorkspace, n: number): NRWorkspace {
  const safeN = Math.max(0, n | 0);
  if (ws.n !== safeN) {
    ws.n = safeN;
    ws.A = Array.from({ length: safeN }, () => new Float64Array(safeN));
    ws.b = new Float64Array(safeN);
    ws.x = new Array<number>(safeN).fill(0);
    ws.nextX = new Array<number>(safeN).fill(0);
    ensureLinearSolverWorkspace(ws.linear, safeN);
  }
  return ws;
}

export function nodeVal(x: number[], nodeId: number): number {
  return nodeId === 0 ? 0 : (x[nodeId - 1] ?? 0);
}

function stampConductance(A: MutableMatrix, n1: number, n2: number, g: number) {
  if (n1 > 0) A[n1 - 1][n1 - 1] += g;
  if (n2 > 0) A[n2 - 1][n2 - 1] += g;
  if (n1 > 0 && n2 > 0) {
    A[n1 - 1][n2 - 1] -= g;
    A[n2 - 1][n1 - 1] -= g;
  }
}

function stampCurrent(b: MutableVector, nFrom: number, nTo: number, i: number) {
  // Current i flowing from nFrom to nTo
  if (nFrom > 0) b[nFrom - 1] -= i;
  if (nTo > 0) b[nTo - 1] += i;
}

function stampVCCS(A: MutableMatrix, outP: number, outN: number, ctrlP: number, ctrlN: number, gm: number) {
  // Current = gm * (V(ctrlP) - V(ctrlN)) flowing from outP to outN
  if (outP > 0 && ctrlP > 0) A[outP - 1][ctrlP - 1] += gm;
  if (outP > 0 && ctrlN > 0) A[outP - 1][ctrlN - 1] -= gm;
  if (outN > 0 && ctrlP > 0) A[outN - 1][ctrlP - 1] -= gm;
  if (outN > 0 && ctrlN > 0) A[outN - 1][ctrlN - 1] += gm;
}

export interface TransientState {
  dt: number;
  prevX: number[];
  capVoltages: Map<string, number>;
  capCurrents?: Map<string, number>;
  indCurrents: Map<string, number>;
  indVoltages?: Map<string, number>;
  vacPhases?: Map<string, number>;
  ne555Latch?: Map<string, boolean>;
  relayClosed?: Map<string, boolean>;
  schmittState?: Map<string, boolean>;
  opampLatch?: Map<string, boolean>;
  opampPrevOut?: Map<string, number>;
  piezoCapVoltages?: Map<string, number>;
  piezoTapStart?: Map<string, number>;
}

export function getCurrentProbeShuntR(params: CircuitComponent['params']): number {
  return params.shuntMode === 'low_power' ? 1.0 : 0.01;
}

export function getPiezoEmf(comp: CircuitComponent, t: number | null, tapAgeSec?: number): number {
  if (t === null) return 0;
  const p = comp.params;
  const amp = p.amplitude ?? 0.05;
  const freq = Math.max(10, p.frequency ?? 4000);
  const tau = Math.max(0.05, p.dampingMs ?? 0.8) * 1e-3;
  const mode = p.piezoMode ?? 'pulse';

  if (mode === 'sine') {
    return amp * Math.sin(2 * Math.PI * freq * t);
  }
  if (mode === 'tap') {
    if (tapAgeSec !== undefined && tapAgeSec >= 0 && tapAgeSec < tau * 8) {
      return amp * Math.exp(-tapAgeSec / tau) * Math.sin(2 * Math.PI * freq * tapAgeSec);
    }
    return 0;
  }
  // Default 'pulse': periodic damped mechanical tap bursts (plus immediate manual tap override if triggered)
  if (tapAgeSec !== undefined && tapAgeSec >= 0 && tapAgeSec < tau * 6) {
    return amp * Math.exp(-tapAgeSec / tau) * Math.sin(2 * Math.PI * freq * tapAgeSec);
  }
  const period = Math.max(tau * 4.5, 0.002);
  const tLocal = ((t % period) + period) % period;
  return amp * Math.exp(-tLocal / tau) * Math.sin(2 * Math.PI * freq * tLocal);
}

export function updateDynamicComponentStates(
  net: CompiledNetlist,
  x: number[],
  ne555Latch: Map<string, boolean>,
  relayClosed: Map<string, boolean>,
  schmittState?: Map<string, boolean>,
  opampLatch?: Map<string, boolean>,
): void {
  for (const { comp, nodes } of net.components) {
    if (comp.type === 'ne555') {
      // Exact DIP-8/SOP-8: 0:GND, 1:TRIG, 2:OUT, 3:RESET, 4:CTRL, 5:THRES, 6:DISCH, 7:VCC
      const vGnd = nodeVal(x, nodes[0]);
      const vTrig = nodeVal(x, nodes[1]) - vGnd;
      const vReset = nodeVal(x, nodes[3]) - vGnd;
      const vCtrl = nodeVal(x, nodes[4]) - vGnd;
      const vThres = nodeVal(x, nodes[5]) - vGnd;
      const vSup = nodeVal(x, nodes[7]) - vGnd;
      const upperThresh = vCtrl > 0.3 ? vCtrl : (2 * vSup) / 3;
      const lowerThresh = upperThresh * 0.5;
      let q = ne555Latch.get(comp.id) ?? true;
      if (vSup < 2.0 || vReset < 0.7) {
        q = false;
      } else if (vTrig <= lowerThresh) {
        q = true;
      } else if (vThres >= upperThresh) {
        q = false;
      }
      ne555Latch.set(comp.id, q);
    } else if (comp.type === 'relay') {
      const vCoil = Math.abs(nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]));
      const vPullIn = comp.params.vPullIn ?? 3.5;
      const prev = relayClosed.get(comp.id) ?? false;
      const next = prev ? vCoil >= vPullIn * 0.7 : vCoil >= vPullIn;
      relayClosed.set(comp.id, next);
    } else if ((comp.type === 'logic_not' || comp.type === 'logic_buf') && comp.params.schmitt && schmittState) {
      const vVcc = nodeVal(x, nodes[2]);
      const vHigh = vVcc > 0.8 ? vVcc : (comp.params.vHigh ?? 5.0);
      const vtPos = 0.65 * vHigh;
      const vtNeg = 0.35 * vHigh;
      const vIn = nodeVal(x, nodes[0]);
      const prevHigh = schmittState.get(comp.id) ?? (vIn >= 0.5 * vHigh);
      let nextHigh = prevHigh;
      if (vIn >= vtPos) nextHigh = true;
      else if (vIn <= vtNeg) nextHigh = false;
      schmittState.set(comp.id, nextHigh);
    } else if (comp.type === 'opamp' && opampLatch && opampLatch.has(comp.id)) {
      const vDiff = nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]);
      const prev = Boolean(opampLatch.get(comp.id));
      let next = prev;
      if (prev && vDiff < 0) next = false;
      else if (!prev && vDiff > 0) next = true;
      opampLatch.set(comp.id, next);
    }
  }
}

/**
 * Detect op-amps whose feedback loop returns a net positive voltage to (IN+ - IN-).
 * Those act as Schmitt-trigger comparators that latch to the supply rails.
 */
export function detectPositiveFeedbackOpamps(net: CompiledNetlist): Set<string> {
  const result = new Set<string>();
  const n = net.nodeCount;
  if (n <= 0) return result;

  for (const target of net.components) {
    if (target.comp.type !== 'opamp') continue;
    const nP = target.nodes[0];
    const nM = target.nodes[1];
    const nOut = target.nodes[2];
    if (nOut <= 0 || nP === nM) continue;

    const G: number[][] = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (__, j) => (i === j ? 1e-9 : 0)),
    );
    const rhs = new Array<number>(n).fill(0);

    for (const item of net.components) {
      const c = item.comp;
      const ns = item.nodes;
      if (c.id === target.comp.id) {
        stampConductance(G, nOut, 0, 100);
        rhs[nOut - 1] += 100;
        continue;
      }
      if (c.type === 'resistor') {
        stampConductance(G, ns[0], ns[1], 1 / Math.max(1e-4, c.params.resistance ?? 1000));
      } else if (c.type === 'buzzer') {
        stampConductance(G, ns[0], ns[1], 1 / Math.max(4, c.params.resistance ?? 32));
      } else if (c.type === 'potentiometer') {
        const rTot = Math.max(10, c.params.resistance ?? 10000);
        const w = Math.min(0.99, Math.max(0.01, c.params.wiper ?? 0.5));
        stampConductance(G, ns[0], ns[1], 1 / (rTot * w));
        stampConductance(G, ns[1], ns[2], 1 / (rTot * (1 - w)));
      } else if (c.type === 'switch' || c.type === 'pushbutton') {
        stampConductance(G, ns[0], ns[1], 1 / (c.params.closed ? SWITCH_ON_R : SWITCH_OFF_R));
      } else if (c.type === 'current_probe') {
        stampConductance(G, ns[0], ns[1], 1 / getCurrentProbeShuntR(c.params));
      } else if (c.type === 'capacitor') {
        stampConductance(G, ns[0], ns[1], 1e-2);
      } else if (c.type === 'vdc' || c.type === 'vac' || c.type === 'battery') {
        if (ns[0] > 0) stampConductance(G, ns[0], 0, 10);
        if (ns[1] > 0) stampConductance(G, ns[1], 0, 10);
      } else if (c.type === 'opamp' || c.type === 'logic_gate' || c.type === 'ldo' || c.type === 'dcdc') {
        if (ns[2] > 0) stampConductance(G, ns[2], 0, 10);
      } else if (c.type === 'logic_not' || c.type === 'logic_buf') {
        if (ns[1] > 0) stampConductance(G, ns[1], 0, 10);
      }
    }

    const v = solveRealLinearSystem(G, rhs);
    if (!v) continue;
    const vDiff = nodeVal(v, nP) - nodeVal(v, nM);
    if (vDiff > 1e-4) {
      result.add(target.comp.id);
    }
  }

  return result;
}

export function solveInitialOpampLatches(
  net: CompiledNetlist,
  layout: BranchLayout,
  time: number | null,
  opampLatch: Map<string, boolean>,
  initX: number[],
  workspace?: NRWorkspace,
): SolveNRResult {
  const posSet = detectPositiveFeedbackOpamps(net);
  opampLatch.clear();
  if (posSet.size === 0) {
    return solveWithSourceStepping(net, layout, time, initX, null, workspace);
  }
  for (const id of posSet) {
    opampLatch.set(id, true);
  }

  const makeState = (prevX: number[]): TransientState => ({
    dt: 0,
    prevX,
    capVoltages: new Map(),
    indCurrents: new Map(),
    opampLatch,
  });

  let lastRes = solveWithSourceStepping(net, layout, time, initX, makeState(initX), workspace);
  if (!lastRes.ok) return lastRes;

  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (const { comp, nodes } of net.components) {
      if (comp.type !== 'opamp' || !opampLatch.has(comp.id)) continue;
      const vDiff = nodeVal(lastRes.x, nodes[0]) - nodeVal(lastRes.x, nodes[1]);
      const prev = Boolean(opampLatch.get(comp.id));
      if (prev && vDiff < 0) {
        opampLatch.set(comp.id, false);
        changed = true;
      } else if (!prev && vDiff > 0) {
        opampLatch.set(comp.id, true);
        changed = true;
      }
    }
    if (!changed) break;
    const nextRes = solveWithSourceStepping(net, layout, time, lastRes.x, makeState(lastRes.x), workspace);
    if (nextRes.ok) lastRes = nextRes;
  }

  return lastRes;
}

export const CURRENT_TRACE_COLORS = ['#fb7185', '#fbbf24', '#34d399', '#a78bfa', '#38bdf8', '#f97316'];

export function selectCurrentTraceComponents(net: CompiledNetlist): CircuitComponent[] {
  const probes = net.components.filter((c) => c.comp.type === 'current_probe').map((c) => c.comp);
  const others = net.components
    .filter((c) =>
      ['battery', 'inductor', 'led', 'resistor', 'buzzer', 'diode', 'nmos', 'pmos', 'npn', 'pnp', 'ldo', 'dcdc'].includes(
        c.comp.type,
      ),
    )
    .map((c) => c.comp);
  const merged = [...probes];
  for (const c of others) {
    if (merged.length >= 6) break;
    merged.push(c);
  }
  return merged;
}

interface SmoothOpampEval {
  vOut: number;
  dVout_dVdiff: number;
}

function evalOpampDC(vDiff: number, aol: number, vPos: number, vNeg: number): SmoothOpampEval {
  const vMid = 0.5 * (vPos + vNeg);
  if (vPos <= vNeg + 0.05) {
    return { vOut: vMid, dVout_dVdiff: 0 };
  }
  const vSpan = Math.max(0.5, 0.5 * (vPos - vNeg));
  const arg = (aol * vDiff) / vSpan;
  const clamped = Math.max(-25, Math.min(25, arg));
  const th = Math.tanh(clamped);
  const sech2 = 1 - th * th;
  return {
    vOut: vMid + vSpan * th,
    dVout_dVdiff: aol * sech2,
  };
}

interface SmoothLdoEval {
  vTarget: number;
  dVtarget_dVin: number;
}

function softplus(x: number, k: number): { val: number; deriv: number } {
  const kx = k * x;
  if (kx > 30) return { val: x, deriv: 1 };
  if (kx < -30) return { val: 0, deriv: 0 };
  const e = Math.exp(kx);
  return { val: Math.log1p(e) / k, deriv: e / (1 + e) };
}

function evalLdoTarget(vinGnd: number, vOutNom: number, vDrop: number): SmoothLdoEval {
  // Smooth regulation curve:
  // If vin <= 0: 0
  // If 0 < vin < vOutNom + vDrop: tracks vin - vDrop smoothly clamped >= 0
  // If vin >= vOutNom + vDrop: regulates tightly at vOutNom
  const k = 12; // sharpness factor
  const raw = vinGnd - vDrop;
  const spPos = softplus(raw, k);
  const diff = vOutNom - spPos.val;
  const spMin = softplus(diff, k);
  return {
    vTarget: vOutNom - spMin.val,
    dVtarget_dVin: spMin.deriv * spPos.deriv,
  };
}

function clampStep(vNew: number, vOld: number, maxStep: number): number {
  const dv = vNew - vOld;
  if (Math.abs(dv) <= maxStep) return vNew;
  return vOld + Math.sign(dv) * maxStep;
}

interface SolveNRResult {
  ok: boolean;
  converged: boolean;
  iterations: number;
  x: number[];
}

export function solveNewtonRaphson(
  net: CompiledNetlist,
  layout: BranchLayout,
  time: number | null,
  sourceScale: number,
  initialX: number[],
  tranState: TransientState | null,
  maxIter = 90,
  tol = 1e-6,
  workspace?: NRWorkspace,
): SolveNRResult {
  const n = layout.totalSize;
  if (n === 0) return { ok: true, converged: true, iterations: 0, x: [] };

  const ws = workspace ? ensureNRWorkspace(workspace, n) : createNRWorkspace(n);
  const A = ws.A;
  const b = ws.b;
  let x = ws.x;
  let nextX = ws.nextX;
  if (initialX.length === n) {
    for (let i = 0; i < n; i++) x[i] = initialX[i];
  } else {
    x.fill(0);
  }
  let converged = false;
  let iterations = 0;

  for (let iter = 0; iter < maxIter; iter++) {
    iterations = iter + 1;
    for (let i = 0; i < n; i++) A[i].fill(0);
    b.fill(0);

    // GMIN on every real node
    for (let i = 0; i < layout.nodeCount; i++) {
      A[i][i] += GMIN;
    }

    for (const cc of net.components) {
      const { comp, nodes } = cc;
      const p = comp.params;

      switch (comp.type) {
        case 'resistor': {
          const r = Math.max(1e-4, p.resistance ?? 1000);
          stampConductance(A, nodes[0], nodes[1], 1 / r);
          break;
        }
        case 'potentiometer': {
          const rTot = Math.max(10, p.resistance ?? 10000);
          const w = Math.min(0.99, Math.max(0.01, p.wiper ?? 0.5));
          stampConductance(A, nodes[0], nodes[1], 1 / (rTot * w));
          stampConductance(A, nodes[1], nodes[2], 1 / (rTot * (1 - w)));
          break;
        }
        case 'switch':
        case 'pushbutton': {
          const r = p.closed ? SWITCH_ON_R : SWITCH_OFF_R;
          stampConductance(A, nodes[0], nodes[1], 1 / r);
          break;
        }
        case 'buzzer': {
          const r = Math.max(4, p.resistance ?? 32);
          stampConductance(A, nodes[0], nodes[1], 1 / r);
          break;
        }
        case 'current_probe': {
          const rShunt = getCurrentProbeShuntR(p);
          stampConductance(A, nodes[0], nodes[1], 1 / rShunt);
          break;
        }
        case 'voltmeter': {
          stampConductance(A, nodes[0], nodes[1], 1e-7);
          break;
        }
        case 'relay': {
          const rCoil = Math.max(10, p.coilResistance ?? 120);
          stampConductance(A, nodes[0], nodes[1], 1 / rCoil);
          const vCoil = Math.abs(nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]));
          const closed = tranState?.relayClosed?.has(comp.id)
            ? Boolean(tranState.relayClosed.get(comp.id))
            : vCoil >= (p.vPullIn ?? 3.5);
          stampConductance(A, nodes[2], nodes[3], 1 / (closed ? 0.05 : SWITCH_OFF_R));
          break;
        }
        case 'ne555': {
          // Exact DIP-8/SOP-8: 0:GND, 1:TRIG, 2:OUT, 3:RESET, 4:CTRL, 5:THRES, 6:DISCH, 7:VCC
          const nGnd = nodes[0];
          const nTrig = nodes[1];
          const nOut = nodes[2];
          const nReset = nodes[3];
          const nCtrl = nodes[4];
          const nThres = nodes[5];
          const nDisch = nodes[6];
          const nVcc = nodes[7];
          const vSup = nodeVal(x, nVcc) - nodeVal(x, nGnd);
          const vReset = nodeVal(x, nReset) - nodeVal(x, nGnd);
          const iSup = (p.iSupply ?? 0.005) * sourceScale * Math.max(0, Math.min(1, vSup / 2));
          stampConductance(A, nVcc, nGnd, 1e-4);
          stampCurrent(b, nVcc, nGnd, iSup);
          // Real internal 5k / 5k / 5k resistor ladder: VCC -(5k)-> CTRL -(10k)-> GND (sets CTRL = 2/3 VCC)
          stampConductance(A, nVcc, nCtrl, 1 / 5000);
          stampConductance(A, nCtrl, nGnd, 1 / 10000);
          // Weak internal pull-up on RESET (Pin 4) so leaving it unconnected doesn't lock chip in reset
          stampConductance(A, nVcc, nReset, 1 / 100000);
          stampConductance(A, nThres, nGnd, 1e-7);
          stampConductance(A, nTrig, nGnd, 1e-7);
          const powered = vSup >= 2.0 && vReset >= 0.7;
          const q = powered && (tranState?.ne555Latch?.has(comp.id) ? Boolean(tranState.ne555Latch.get(comp.id)) : true);
          // Discharge pin pulls low through ~25Ω when Q=false
          stampConductance(A, nDisch, nGnd, vSup >= 2.0 && !q ? 1 / 25 : 1e-8);
          // Output driver (Rout = 40Ω)
          const gOut = 1 / 40;
          const vTarget = vSup >= 2.0 ? (q ? Math.max(0, vSup - 1.2) : 0.1) : 0;
          stampConductance(A, nOut, nGnd, gOut);
          stampCurrent(b, nGnd, nOut, gOut * vTarget);
          break;
        }
        case 'capacitor': {
          if (tranState && tranState.dt > 0) {
            const c = Math.max(1e-15, p.capacitance ?? 1e-7);
            const vPrev = tranState.capVoltages.get(comp.id) ?? 0;
            const hasPrevI = tranState.capCurrents?.has(comp.id);
            // θ = 0.55 blended trapezoidal/backward-Euler: A-stable yet low numerical damping on high-Q RLC
            const theta = hasPrevI ? 0.55 : 1.0;
            const iPrev = hasPrevI ? (tranState.capCurrents!.get(comp.id) ?? 0) : 0;
            const geq = c / (theta * tranState.dt);
            const ieq = geq * vPrev + ((1 - theta) / theta) * iPrev;
            stampConductance(A, nodes[0], nodes[1], geq);
            // Current ieq flows from n2 to n1 (companion Norton current source)
            stampCurrent(b, nodes[1], nodes[0], ieq);
          } else {
            // Very tiny DC leakage so isolated capacitor nodes don't float badly
            stampConductance(A, nodes[0], nodes[1], 1e-12);
          }
          break;
        }
        case 'inductor': {
          const br = layout.inductorBranch.get(comp.id)!;
          const n1 = nodes[0];
          const n2 = nodes[1];
          const dcr = Math.max(1e-4, p.dcr ?? 0.15);
          if (n1 > 0) {
            A[n1 - 1][br] += 1;
            A[br][n1 - 1] += 1;
          }
          if (n2 > 0) {
            A[n2 - 1][br] -= 1;
            A[br][n2 - 1] -= 1;
          }
          if (tranState && tranState.dt > 0) {
            const l = Math.max(1e-12, p.inductance ?? 1e-5);
            const iPrev = tranState.indCurrents.get(comp.id) ?? 0;
            const hasPrevV = tranState.indVoltages?.has(comp.id);
            const theta = hasPrevV ? 0.55 : 1.0;
            const vLPrev = hasPrevV ? (tranState.indVoltages!.get(comp.id) ?? 0) : 0;
            const rL = l / (theta * tranState.dt);
            const req = dcr + rL;
            A[br][br] -= req;
            b[br] -= rL * iPrev + ((1 - theta) / theta) * vLPrev;
          } else {
            A[br][br] -= dcr;
          }
          break;
        }
        case 'vdc':
        case 'vac': {
          const br = layout.vSourceBranch.get(comp.id)!;
          const phaseOverride = comp.type === 'vac' ? tranState?.vacPhases?.get(comp.id) : undefined;
          const v = getSourceVoltage(comp, time, phaseOverride) * sourceScale;
          const nP = nodes[0];
          const nN = nodes[1];
          if (nP > 0) {
            A[nP - 1][br] += 1;
            A[br][nP - 1] += 1;
          }
          if (nN > 0) {
            A[nN - 1][br] -= 1;
            A[br][nN - 1] -= 1;
          }
          b[br] = v;
          break;
        }
        case 'idc': {
          const i = (p.current ?? 0.01) * sourceScale;
          stampCurrent(b, nodes[0], nodes[1], i);
          break;
        }
        case 'battery': {
          // Realistic voltage source with internal resistance: Norton equivalent (gInt, gInt * vOc)
          const rInt = Math.max(1e-3, p.internalResistance ?? 0.25);
          const gInt = 1 / rInt;
          const vOc = (p.voltage ?? 1.5) * sourceScale;
          stampConductance(A, nodes[0], nodes[1], gInt);
          stampCurrent(b, nodes[1], nodes[0], gInt * vOc);
          break;
        }
        case 'piezo': {
          if (tranState && tranState.dt > 0) {
            const rS = Math.max(1, p.internalResistance ?? 1000);
            const cP = Math.max(1e-12, p.capacitance ?? 22e-9);
            const gEq = 1 / (rS + tranState.dt / cP);
            const vCapPrev = tranState.piezoCapVoltages?.get(comp.id) ?? 0;
            const tapStart = tranState.piezoTapStart?.get(comp.id);
            const tapAge = tapStart !== undefined && time !== null ? time - tapStart : undefined;
            const vEmf = getPiezoEmf(comp, time, tapAge) * sourceScale;
            const vTh = vEmf + vCapPrev;
            stampConductance(A, nodes[0], nodes[1], gEq);
            stampCurrent(b, nodes[1], nodes[0], gEq * vTh);
          } else {
            // Piezo ceramic blocks DC
            stampConductance(A, nodes[0], nodes[1], 1e-9);
          }
          break;
        }
        case 'diode':
        case 'led': {
          const nA = nodes[0];
          const nK = nodes[1];
          const vd = nodeVal(x, nA) - nodeVal(x, nK);
          const is = p.is ?? (comp.type === 'led' ? 1e-19 : 2.5e-9);
          const nId = p.n ?? (comp.type === 'led' ? 1.8 : 1.75);
          const rs = comp.type === 'led' ? 1.2 : 0.4;
          const ev = evalDiodeWithRs(vd, is, nId, rs);
          stampConductance(A, nA, nK, ev.gd);
          stampCurrent(b, nA, nK, ev.ieq);
          break;
        }
        case 'zener': {
          const nA = nodes[0];
          const nK = nodes[1];
          const vd = nodeVal(x, nA) - nodeVal(x, nK);
          const ev = evalZenerWithRs(vd, p.is ?? 1e-12, p.n ?? 1.1, p.vz ?? 5.1, 2.0);
          stampConductance(A, nA, nK, ev.gd);
          stampCurrent(b, nA, nK, ev.ieq);
          break;
        }
        case 'nmos': {
          const nG = nodes[0];
          const nD = nodes[1];
          const nS = nodes[2];
          const vgs = nodeVal(x, nG) - nodeVal(x, nS);
          const vds = nodeVal(x, nD) - nodeVal(x, nS);
          const ev = evalNMOS(vgs, vds, p.vth ?? 1.2, p.kp ?? 2.0);
          stampConductance(A, nD, nS, ev.gds);
          stampVCCS(A, nD, nS, nG, nS, ev.gm);
          stampCurrent(b, nD, nS, ev.ieq);
          break;
        }
        case 'pmos': {
          const nG = nodes[0];
          const nD = nodes[1];
          const nS = nodes[2];
          // Symmetric PMOS: Vsg = Vs - Vg, Vsd = Vs - Vd, current flows S -> D
          const vsg = nodeVal(x, nS) - nodeVal(x, nG);
          const vsd = nodeVal(x, nS) - nodeVal(x, nD);
          const ev = evalNMOS(vsg, vsd, p.vth ?? 1.2, p.kp ?? 2.0);
          stampConductance(A, nS, nD, ev.gds);
          stampVCCS(A, nS, nD, nS, nG, ev.gm);
          stampCurrent(b, nS, nD, ev.ieq);
          break;
        }
        case 'npn': {
          const nB = nodes[0];
          const nC = nodes[1];
          const nE = nodes[2];
          const betaF = Math.max(10, p.beta ?? 160);
          const betaR = 2.0;
          const is = p.is ?? 1e-14;
          const vbe = nodeVal(x, nB) - nodeVal(x, nE);
          const vbc = nodeVal(x, nB) - nodeVal(x, nC);
          const be = evalShockley(vbe, is, 1.05);
          const bc = evalShockley(vbc, is, 1.05);
          const ibF = be.id / betaF;
          const gbe = be.gd / betaF;
          const ieqBE = ibF - gbe * vbe;
          stampConductance(A, nB, nE, gbe);
          stampCurrent(b, nB, nE, ieqBE);

          const gbc = bc.gd / betaR;
          const ibR = bc.id / betaR;
          const ieqBC = ibR - gbc * vbc;
          stampConductance(A, nB, nC, gbc);
          stampCurrent(b, nB, nC, ieqBC);

          // Collector current Ic = be.id - bc.id (asymmetric Ebers-Moll with realistic betaR = 2)
          const ic = be.id - bc.id;
          const ieqC = ic - be.gd * vbe + bc.gd * vbc;
          stampVCCS(A, nC, nE, nB, nE, be.gd);
          stampVCCS(A, nE, nC, nB, nC, bc.gd);
          stampCurrent(b, nC, nE, ieqC);
          break;
        }
        case 'pnp': {
          const nB = nodes[0];
          const nC = nodes[1];
          const nE = nodes[2];
          const betaF = Math.max(10, p.beta ?? 160);
          const betaR = 2.0;
          const is = p.is ?? 1e-14;
          const veb = nodeVal(x, nE) - nodeVal(x, nB);
          const vcb = nodeVal(x, nC) - nodeVal(x, nB);
          const eb = evalShockley(veb, is, 1.05);
          const cb = evalShockley(vcb, is, 1.05);
          const gbe = eb.gd / betaF;
          const ieqEB = eb.id / betaF - gbe * veb;
          stampConductance(A, nE, nB, gbe);
          stampCurrent(b, nE, nB, ieqEB);

          const gbc = cb.gd / betaR;
          const ieqCB = cb.id / betaR - gbc * vcb;
          stampConductance(A, nC, nB, gbc);
          stampCurrent(b, nC, nB, ieqCB);

          const ieqE = eb.id - cb.id - eb.gd * veb + cb.gd * vcb;
          stampVCCS(A, nE, nC, nE, nB, eb.gd);
          stampVCCS(A, nC, nE, nC, nB, cb.gd);
          stampCurrent(b, nE, nC, ieqE);
          break;
        }
        case 'logic_not':
        case 'logic_buf': {
          const nIn = nodes[0];
          const nOut = nodes[1];
          const nVcc = nodes[2];
          const vHighNom = Math.max(0.5, (p.vHigh ?? 5.0) * sourceScale);
          // Proteus-style auto-power fallback: weak 100k bias to vHighNom so leaving VCC floating still works,
          // while wiring VCC to a real rail overrides it cleanly.
          stampConductance(A, nVcc, 0, 1e-5);
          stampCurrent(b, 0, nVcc, 1e-5 * vHighNom);
          stampConductance(A, nIn, 0, 1e-7);

          const vVcc = nodeVal(x, nVcc);
          const vIn = nodeVal(x, nIn);
          let vTarget = 0;
          if (vVcc >= 0.8 * sourceScale) {
            const vHighEff = vVcc;
            const vLow = 0.05 * sourceScale;
            let ratio: number;
            if (p.schmitt && tranState?.schmittState?.has(comp.id)) {
              const inIsHigh = Boolean(tranState.schmittState.get(comp.id));
              ratio = comp.type === 'logic_not' ? (inIsHigh ? 0 : 1) : (inIsHigh ? 1 : 0);
            } else {
              const th = 0.5 * vHighEff;
              const highVal = 0.5 * (1 + Math.tanh((vIn - th) * 8));
              ratio = comp.type === 'logic_not' ? 1 - highVal : highVal;
            }
            vTarget = vLow + (vHighEff - vLow) * ratio;
          }
          const gOut = 1 / 40;
          stampConductance(A, nOut, 0, gOut);
          stampCurrent(b, 0, nOut, gOut * vTarget);
          break;
        }
        case 'logic_gate': {
          const nA = nodes[0];
          const nB = nodes[1];
          const nY = nodes[2];
          const vHigh = Math.max(0.5, (p.vHigh ?? 5.0) * sourceScale);
          const vLow = 0.05 * sourceScale;
          stampConductance(A, nA, 0, 1e-7);
          stampConductance(A, nB, 0, 1e-7);
          const th = 0.5 * vHigh;
          const a = 0.5 * (1 + Math.tanh((nodeVal(x, nA) - th) * 8));
          const bb = 0.5 * (1 + Math.tanh((nodeVal(x, nB) - th) * 8));
          const kind = p.gateKind ?? 'nand';
          let ratio = 1 - a * bb;
          if (kind === 'and') ratio = a * bb;
          else if (kind === 'nand') ratio = 1 - a * bb;
          else if (kind === 'or') ratio = 1 - (1 - a) * (1 - bb);
          else if (kind === 'nor') ratio = (1 - a) * (1 - bb);
          else if (kind === 'xor') ratio = a * (1 - bb) + (1 - a) * bb;
          const gOut = 1 / 40;
          stampConductance(A, nY, 0, gOut);
          stampCurrent(b, 0, nY, gOut * (vLow + (vHigh - vLow) * ratio));
          break;
        }
        case 'opamp': {
          const nP = nodes[0];
          const nM = nodes[1];
          const nOut = nodes[2];
          const nVpos = nodes[3];
          const nVneg = nodes[4];
          const vPosNom = (p.vRailPos ?? 12) * sourceScale;
          const vNegNom = (p.vRailNeg ?? -12) * sourceScale;
          // Auto-power fallback unless user enables strict external supply mode (`requireSupply`)
          if (!p.requireSupply) {
            if (nVpos !== undefined && nVpos > 0) {
              stampConductance(A, nVpos, 0, 1e-6);
              stampCurrent(b, 0, nVpos, 1e-6 * vPosNom);
            }
            if (nVneg !== undefined && nVneg > 0) {
              stampConductance(A, nVneg, 0, 1e-6);
              stampCurrent(b, 0, nVneg, 1e-6 * vNegNom);
            }
          } else {
            if (nVpos !== undefined && nVpos > 0) stampConductance(A, nVpos, 0, 1e-9);
            if (nVneg !== undefined && nVneg > 0) stampConductance(A, nVneg, 0, 1e-9);
          }
          const vPosEff = nVpos !== undefined ? (nVpos > 0 ? nodeVal(x, nVpos) : 0) : vPosNom;
          const vNegEff = nVneg !== undefined ? (nVneg > 0 ? nodeVal(x, nVneg) : 0) : vNegNom;
          const hrPos = Math.max(0, p.vHeadroomPos ?? 0) * sourceScale;
          const hrNeg = Math.max(0, p.vHeadroomNeg ?? 0) * sourceScale;
          const vMaxOut = vPosEff - hrPos;
          const vMinOut = vNegEff + hrNeg;
          // Input impedance
          stampConductance(A, nP, nM, 1 / OPAMP_RIN);
          const gOut = 1 / OPAMP_ROUT;
          stampConductance(A, nOut, 0, gOut);

          const applySlew = (vTarget: number) => {
            const sr = p.slewRateVus ?? 0;
            if (sr > 0 && tranState && tranState.dt > 0 && tranState.opampPrevOut?.has(comp.id)) {
              const prevOut = tranState.opampPrevOut.get(comp.id)!;
              const maxDv = sr * 1e6 * tranState.dt;
              if (vTarget > prevOut + maxDv) return prevOut + maxDv;
              if (vTarget < prevOut - maxDv) return prevOut - maxDv;
            }
            return vTarget;
          };

          if (vPosEff <= vNegEff + 0.05 || vMaxOut <= vMinOut + 0.05) {
            const vMid = 0.5 * (vPosEff + vNegEff);
            stampCurrent(b, 0, nOut, gOut * vMid);
          } else if (tranState?.opampLatch?.has(comp.id)) {
            const rawTarget = tranState.opampLatch.get(comp.id) ? vMaxOut : vMinOut;
            stampCurrent(b, 0, nOut, gOut * applySlew(rawTarget));
          } else {
            const vDiff = nodeVal(x, nP) - nodeVal(x, nM);
            const aol = p.aol ?? 100000;
            const ev = evalOpampDC(vDiff, aol, vMaxOut, vMinOut);
            const sr = p.slewRateVus ?? 0;
            if (sr > 0 && tranState && tranState.dt > 0 && tranState.opampPrevOut?.has(comp.id)) {
              const prevOut = tranState.opampPrevOut.get(comp.id)!;
              const maxDv = sr * 1e6 * tranState.dt;
              if (Math.abs(ev.vOut - prevOut) > maxDv) {
                stampCurrent(b, 0, nOut, gOut * applySlew(ev.vOut));
                break;
              }
            }
            const slope = ev.dVout_dVdiff;
            const iConst = gOut * (ev.vOut - slope * vDiff);
            stampVCCS(A, 0, nOut, nP, nM, gOut * slope);
            stampCurrent(b, 0, nOut, iConst);
          }
          break;
        }
        case 'ldo': {
          const nIn = nodes[0];
          const nGnd = nodes[1];
          const nOut = nodes[2];
          const br = layout.ldoBranch.get(comp.id)!;
          const vInGnd = nodeVal(x, nIn) - nodeVal(x, nGnd);
          const vOutNom = (p.vOut ?? 3.3) * sourceScale;
          const vDrop = p.vDrop ?? 1.1;
          const iq = (p.iq ?? 3e-3) * sourceScale;
          // Quiescent current draw (smoothly goes to 0 when vin <= 0)
          const iqEff = vInGnd > 0.1 ? iq : Math.max(0, vInGnd * iq * 10);
          const giq = 1e-6;
          stampConductance(A, nIn, nGnd, giq);
          stampCurrent(b, nIn, nGnd, iqEff);

          const ev = evalLdoTarget(vInGnd, vOutNom, vDrop);
          // Branch variable br represents current flowing from nOut -> nGnd through internal pass element:
          // Actually let I_out = x[br] be current flowing OUT of LDO pin OUT (from internal regulated source to nOut).
          // KVL: (V(nOut) - V(nGnd)) + LDO_ROUT * I_out = vTarget(Vin - Vgnd)
          // Linearized: V(nOut) - V(nGnd) - dV*V(nIn) + dV*V(nGnd) + LDO_ROUT * I_out = vTarget - dV*vInGnd
          if (nOut > 0) A[nOut - 1][br] += 1;
          if (nIn > 0) A[nIn - 1][br] -= 1; // Mirror output current from IN pin!
          // (The net return current I_out cancels between IN and OUT via the pass element, only Iq goes to GND)

          if (nOut > 0) A[br][nOut - 1] += 1;
          if (nGnd > 0) A[br][nGnd - 1] += ev.dVtarget_dVin - 1;
          if (nIn > 0) A[br][nIn - 1] -= ev.dVtarget_dVin;
          A[br][br] -= LDO_ROUT;
          b[br] = ev.vTarget - ev.dVtarget_dVin * vInGnd;
          break;
        }
        case 'dcdc': {
          // 4-pin Proteus-style switching regulator: 0:VIN, 1:EN, 2:VOUT, 3:GND
          const nIn = nodes[0];
          const nEn = nodes[1];
          const nOut = nodes[2];
          const nGnd = nodes[3];
          const br = layout.dcdcBranch.get(comp.id)!;
          const vInGnd = nodeVal(x, nIn) - nodeVal(x, nGnd);
          const vEnGnd = nodeVal(x, nEn) - nodeVal(x, nGnd);
          const vOutNom = (p.vOut ?? 5.0) * sourceScale;
          const isBoost = (p.dcdcMode ?? 'buck') === 'boost';
          const eta = Math.min(0.98, Math.max(0.5, p.efficiency ?? 0.9));

          // Internal 100kΩ pull-up on EN so floating EN defaults ON; tying EN to GND shuts down output
          stampConductance(A, nIn, nEn, 1e-5);
          stampConductance(A, nEn, nGnd, 1e-7);

          const enFactor = 0.5 * (1 + Math.tanh((vEnGnd - 1.0 * sourceScale) * 6));
          let vTarget = 0;
          let dVdVin = 0;
          if (isBoost) {
            const uvlo = 0.5 * (1 + Math.tanh((vInGnd - 1.8 * sourceScale) * 4));
            const spPass = softplus(vInGnd - vOutNom, 8);
            const vBase = vOutNom + spPass.val;
            vTarget = vBase * uvlo * enFactor;
            dVdVin = spPass.deriv * uvlo * enFactor;
          } else {
            const ev = evalLdoTarget(vInGnd, vOutNom, p.vDrop ?? 0.3);
            vTarget = ev.vTarget * enFactor;
            dVdVin = ev.dVtarget_dVin * enFactor;
          }

          const kRatio =
            vInGnd > 1.0 && enFactor > 0.2
              ? Math.min(8, Math.max(0.05, vTarget / (eta * vInGnd)))
              : 0;
          const iqEff =
            enFactor > 0.2
              ? vInGnd > 0.2
                ? (p.iq ?? 2e-3) * sourceScale
                : 0
              : 1e-5 * sourceScale;
          stampConductance(A, nIn, nGnd, 1e-6);
          stampCurrent(b, nIn, nGnd, iqEff);

          // Exact KCL conservation: +1 (nOut) - kRatio (nIn) + (kRatio - 1) (nGnd) = 0
          if (nOut > 0) A[nOut - 1][br] += 1;
          if (nIn > 0) A[nIn - 1][br] -= kRatio;
          if (nGnd > 0) A[nGnd - 1][br] += kRatio - 1;

          const rOut = enFactor > 0.2 ? 0.08 : 50;
          if (nOut > 0) A[br][nOut - 1] += 1;
          if (nGnd > 0) A[br][nGnd - 1] += dVdVin - 1;
          if (nIn > 0) A[br][nIn - 1] -= dVdVin;
          A[br][br] -= rOut;
          b[br] = vTarget - dVdVin * vInGnd;
          break;
        }
        case 'ic_generic': {
          const dpins = resolveDynamicIcPins(comp);
          const vccIdx = dpins.findIndex((dp) => dp.role === 'vcc');
          const gndIdx = dpins.findIndex((dp) => dp.role === 'gnd');
          const nVcc = vccIdx >= 0 ? (nodes[vccIdx] ?? 0) : 0;
          const nGnd = gndIdx >= 0 ? (nodes[gndIdx] ?? 0) : 0;
          const vGnd = nodeVal(x, nGnd);
          const vSup = vccIdx >= 0 ? nodeVal(x, nVcc) - vGnd : (p.vNom ?? 5.0) * sourceScale;
          const iSupNom = Math.max(0, (p.iSupply ?? 0.02) * sourceScale);
          const scale = Math.max(0, Math.min(1, vSup / 1.5));
          if (vccIdx >= 0 && gndIdx >= 0) {
            stampConductance(A, nVcc, nGnd, 1e-4);
            stampCurrent(b, nVcc, nGnd, iSupNom * scale);
          }

          const vMid = Math.max(0.5, vSup * 0.5);
          const logicHigh = (v: number) => 0.5 * (1 + Math.tanh((v - vMid) * 8));

          for (const dp of dpins) {
            const nPin = nodes[dp.index] ?? 0;
            if (dp.index === vccIdx || dp.index === gndIdx) continue;
            if (dp.role === 'out') {
              const outMode = p.icOutMode ?? 'pwm';
              const duty = Math.min(0.99, Math.max(0.01, p.icPwmDuty ?? 0.5));
              let outRatio = 0;
              if (vSup > 1.2) {
                if (outMode === 'high') outRatio = 1;
                else if (outMode === 'low') outRatio = 0;
                else if (time === null) outRatio = duty;
                else {
                  const f = Math.max(1, p.icPwmFreq ?? 1000);
                  const phase = (time * f) % 1;
                  outRatio = (phase < 0 ? phase + 1 : phase) < duty ? 1 : 0;
                }
              }
              const gOut = 1 / 50;
              stampConductance(A, nPin, nGnd, gOut);
              stampCurrent(b, nGnd, nPin, gOut * Math.max(0, vSup) * outRatio);
            } else if (
              dp.role === 'inv_out' ||
              dp.role === 'buf_out' ||
              dp.role === 'nand_out' ||
              dp.role === 'and_out' ||
              dp.role === 'or_out' ||
              dp.role === 'xor_out'
            ) {
              const inVals = (dp.inputPinIndices ?? []).map((idx) =>
                logicHigh(nodeVal(x, nodes[idx] ?? 0) - vGnd),
              );
              let outRatio = 0;
              if (vSup > 1.2 && inVals.length > 0) {
                if (dp.role === 'inv_out') outRatio = 1 - inVals[0];
                else if (dp.role === 'buf_out') outRatio = inVals[0];
                else if (dp.role === 'and_out') outRatio = inVals.reduce((acc, v) => acc * v, 1);
                else if (dp.role === 'nand_out') outRatio = 1 - inVals.reduce((acc, v) => acc * v, 1);
                else if (dp.role === 'or_out') outRatio = 1 - inVals.reduce((acc, v) => acc * (1 - v), 1);
                else if (dp.role === 'xor_out') {
                  const a = inVals[0];
                  const bb = inVals[1] ?? 0;
                  outRatio = a * (1 - bb) + (1 - a) * bb;
                }
              }
              const gOut = 1 / 40;
              stampConductance(A, nPin, nGnd, gOut);
              stampCurrent(b, nGnd, nPin, gOut * Math.max(0, vSup) * outRatio);
            } else {
              // High-Z input / IO / NC / passive sense
              stampConductance(A, nPin, nGnd, 1e-6);
            }
          }
          break;
        }
      }
    }

    const sol = solveRealLinearSystemInPlace(A, b, ws.linear);
    if (!sol) {
      return { ok: false, converged: false, iterations, x: x.slice() };
    }

    // Damped Newton update: linear/op-amp loops settle fast, persistent nonlinear oscillation uses under-relaxation
    let maxDiff = 0;
    const maxStep = iter < 20 ? 0.5 : 2.0;
    const relax = iter >= 45 ? 0.5 : 1.0;
    for (let i = 0; i < n; i++) {
      const target = sol[i];
      const d = Math.abs(target - x[i]);
      if (d > maxDiff) maxDiff = d;
      if (i < layout.nodeCount) {
        const relaxed = x[i] + relax * (target - x[i]);
        nextX[i] = d > maxStep ? clampStep(relaxed, x[i], maxStep) : relaxed;
      } else {
        nextX[i] = target;
      }
    }

    const tmp = x;
    x = nextX;
    nextX = tmp;
    if (maxDiff < tol) {
      converged = true;
      break;
    }
  }

  return { ok: true, converged, iterations, x: x.slice() };
}

export function buildDCResultFromSolution(
  net: CompiledNetlist,
  layout: BranchLayout,
  x: number[],
  converged: boolean,
  iterations: number,
  extraWarnings: string[],
  time: number | null = null,
  capCurrents?: Map<string, number>,
  vacPhases?: Map<string, number>,
  ne555Latch?: Map<string, boolean>,
  relayClosed?: Map<string, boolean>,
  schmittState?: Map<string, boolean>,
  opampLatch?: Map<string, boolean>,
): DCResult {
  const warnings = [...net.warnings, ...extraWarnings];
  if (!converged) {
    warnings.push('非线性迭代达到上限，结果可能存在轻微误差。');
  }

  const nodeVoltages: Record<number, number> = { 0: 0 };
  for (let i = 1; i <= net.nodeCount; i++) {
    nodeVoltages[i] = x[i - 1] ?? 0;
  }

  const probeVoltages: Record<string, number> = {};
  const probeVoltagesById: Record<string, number> = {};
  const probeNamesById: Record<string, string> = {};
  for (const pr of net.probes) {
    const v = nodeVoltages[pr.nodeId] ?? 0;
    probeVoltages[pr.name] = v;
    probeVoltagesById[pr.compId] = v;
    probeNamesById[pr.compId] = pr.name;
  }

  const components: Record<string, ComponentTelemetry> = {};

  for (const { comp, nodes } of net.components) {
    const p = comp.params;
    const pinV = nodes.map((n) => nodeVoltages[n] ?? 0);
    const maxPowerW = comp.lcsc?.maxPowerW ?? 0.25;
    let pinI = nodes.map(() => 0);
    let current = 0;
    let voltageDrop = pinV.length >= 2 ? pinV[0] - pinV[1] : 0;
    let power = 0;
    let brightness: number | undefined;
    let relayClosedState: boolean | undefined;
    let ne555HighState: boolean | undefined;
    let opampLatchedState: boolean | undefined;

    switch (comp.type) {
      case 'resistor': {
        if (p.resistance !== undefined && p.resistance <= 0) {
          warnings.push(`电阻 ${comp.designator} 阻值设为 0Ω，已按 0.1mΩ 近似求解。`);
        }
        const r = Math.max(1e-4, p.resistance ?? 1000);
        current = (pinV[0] - pinV[1]) / r;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'potentiometer': {
        const rTot = Math.max(10, p.resistance ?? 10000);
        const w = Math.min(0.99, Math.max(0.01, p.wiper ?? 0.5));
        const i1 = (pinV[0] - pinV[1]) / (rTot * w);
        const i2 = (pinV[1] - pinV[2]) / (rTot * (1 - w));
        pinI = [i1, i2 - i1, -i2];
        current = i1;
        voltageDrop = pinV[0] - pinV[2];
        power = Math.abs((pinV[0] - pinV[1]) * i1) + Math.abs((pinV[1] - pinV[2]) * i2);
        break;
      }
      case 'switch':
      case 'pushbutton': {
        const r = p.closed ? SWITCH_ON_R : SWITCH_OFF_R;
        current = (pinV[0] - pinV[1]) / r;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'buzzer': {
        const r = Math.max(4, p.resistance ?? 32);
        current = (pinV[0] - pinV[1]) / r;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'current_probe': {
        const rShunt = getCurrentProbeShuntR(p);
        current = (pinV[0] - pinV[1]) / rShunt;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'voltmeter': {
        voltageDrop = pinV[0] - pinV[1];
        current = voltageDrop / 1e7;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'relay': {
        const rCoil = Math.max(10, p.coilResistance ?? 120);
        const vCoil = pinV[0] - pinV[1];
        const iCoil = vCoil / rCoil;
        const closed = relayClosed?.has(comp.id)
          ? Boolean(relayClosed.get(comp.id))
          : Math.abs(vCoil) >= (p.vPullIn ?? 3.5);
        relayClosedState = closed;
        const iContact = (pinV[2] - pinV[3]) / (closed ? 0.05 : SWITCH_OFF_R);
        pinI = [iCoil, -iCoil, iContact, -iContact];
        current = closed ? Math.abs(iContact) : Math.abs(iCoil);
        voltageDrop = vCoil;
        power = Math.abs(vCoil * iCoil) + Math.abs((pinV[2] - pinV[3]) * iContact);
        break;
      }
      case 'ne555': {
        // Exact DIP-8/SOP-8: 0:GND, 1:TRIG, 2:OUT, 3:RESET, 4:CTRL, 5:THRES, 6:DISCH, 7:VCC
        const vGnd = pinV[0];
        const vSup = pinV[7] - vGnd;
        const vReset = pinV[3] - vGnd;
        const powered = vSup >= 2.0 && vReset >= 0.7;
        const q = powered && (ne555Latch?.has(comp.id) ? Boolean(ne555Latch.get(comp.id)) : true);
        ne555HighState = q;
        const iSup = (p.iSupply ?? 0.005) * Math.max(0, Math.min(1, vSup / 2)) + vSup * 1e-4;
        const iTrig = (pinV[1] - vGnd) * 1e-7;
        const iReset = (pinV[3] - pinV[7]) / 100000;
        const iCtrl = (pinV[4] - vGnd) / 10000 + (pinV[4] - pinV[7]) / 5000;
        const iThres = (pinV[5] - vGnd) * 1e-7;
        const iDisch = (pinV[6] - vGnd) * (vSup >= 2.0 && !q ? 1 / 25 : 1e-8);
        const vTarget = vSup >= 2.0 ? (q ? Math.max(0, vSup - 1.2) : 0.1) : 0;
        const iOut = (vTarget - (pinV[2] - vGnd)) / 40;
        pinI = [-(iSup + iTrig + iThres + iDisch - iOut), iTrig, -iOut, iReset, iCtrl, iThres, iDisch, iSup];
        current = iSup;
        voltageDrop = vSup;
        power = Math.max(0, vSup * iSup + Math.abs(iOut * (vTarget - (pinV[2] - vGnd))));
        break;
      }
      case 'capacitor': {
        const ic = capCurrents?.get(comp.id) ?? 0;
        current = ic;
        pinI = [ic, -ic];
        power = Math.abs(voltageDrop * ic);
        break;
      }
      case 'inductor': {
        const br = layout.inductorBranch.get(comp.id)!;
        current = x[br] ?? 0;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'vdc':
      case 'vac': {
        const br = layout.vSourceBranch.get(comp.id)!;
        // Branch variable is current from + to - INSIDE source? No:
        // KCL at nP added +br -> current leaving nP INTO source is +br.
        const iIntoPlus = x[br] ?? 0;
        current = -iIntoPlus; // positive when supplying power
        pinI = [iIntoPlus, -iIntoPlus];
        const phaseOverride = comp.type === 'vac' ? vacPhases?.get(comp.id) : undefined;
        voltageDrop = getSourceVoltage(comp, time, phaseOverride);
        power = -voltageDrop * iIntoPlus; // supplied power (do not overload virtual sources)
        break;
      }
      case 'idc': {
        current = p.current ?? 0.01;
        pinI = [current, -current];
        power = Math.abs(voltageDrop * current);
        break;
      }
      case 'battery': {
        const rInt = Math.max(1e-3, p.internalResistance ?? 0.25);
        const vOc = p.voltage ?? 1.5;
        const vTerm = pinV[0] - pinV[1];
        const iSupplied = (vOc - vTerm) / rInt;
        current = iSupplied;
        pinI = [-iSupplied, iSupplied];
        voltageDrop = vTerm;
        power = Math.max(0, iSupplied * iSupplied * rInt);
        break;
      }
      case 'piezo': {
        const vTerm = pinV[0] - pinV[1];
        const iPz = capCurrents?.get(comp.id) ?? 0;
        current = iPz;
        pinI = [iPz, -iPz];
        voltageDrop = vTerm;
        power = Math.abs(vTerm * iPz);
        break;
      }
      case 'diode':
      case 'led': {
        const vd = pinV[0] - pinV[1];
        const is = p.is ?? (comp.type === 'led' ? 1e-19 : 2.5e-9);
        const nId = p.n ?? (comp.type === 'led' ? 1.8 : 1.75);
        const rs = comp.type === 'led' ? 1.2 : 0.4;
        const ev = evalDiodeWithRs(vd, is, nId, rs);
        current = ev.id;
        pinI = [current, -current];
        power = Math.max(0, vd * current);
        if (comp.type === 'led') {
          brightness = Math.max(0, Math.min(1, Math.sqrt(Math.max(0, current) / 0.015)));
        }
        break;
      }
      case 'zener': {
        const vd = pinV[0] - pinV[1];
        const ev = evalZenerWithRs(vd, p.is ?? 1e-12, p.n ?? 1.1, p.vz ?? 5.1, 2.0);
        current = ev.id;
        pinI = [current, -current];
        power = Math.abs(vd * current);
        break;
      }
      case 'nmos': {
        const vgs = pinV[0] - pinV[2];
        const vds = pinV[1] - pinV[2];
        const ev = evalNMOS(vgs, vds, p.vth ?? 1.2, p.kp ?? 2.0);
        current = ev.id;
        pinI = [0, ev.id, -ev.id];
        voltageDrop = vds;
        power = Math.abs(vds * ev.id);
        break;
      }
      case 'pmos': {
        const vsg = pinV[2] - pinV[0];
        const vsd = pinV[2] - pinV[1];
        const ev = evalNMOS(vsg, vsd, p.vth ?? 1.2, p.kp ?? 2.0);
        current = ev.id;
        pinI = [0, -ev.id, ev.id];
        voltageDrop = -vsd;
        power = Math.abs(vsd * ev.id);
        break;
      }
      case 'npn': {
        const betaF = Math.max(10, p.beta ?? 160);
        const betaR = 2.0;
        const is = p.is ?? 1e-14;
        const be = evalShockley(pinV[0] - pinV[2], is, 1.05);
        const bc = evalShockley(pinV[0] - pinV[1], is, 1.05);
        const ib = be.id / betaF + bc.id / betaR;
        const ic = be.id - bc.id;
        current = ic;
        pinI = [ib, ic, -(ib + ic)];
        voltageDrop = pinV[1] - pinV[2];
        power = Math.max(0, (pinV[1] - pinV[2]) * ic + (pinV[0] - pinV[2]) * ib);
        break;
      }
      case 'pnp': {
        const betaF = Math.max(10, p.beta ?? 160);
        const betaR = 2.0;
        const is = p.is ?? 1e-14;
        const eb = evalShockley(pinV[2] - pinV[0], is, 1.05);
        const cb = evalShockley(pinV[1] - pinV[0], is, 1.05);
        const ib = eb.id / betaF + cb.id / betaR;
        const ie = eb.id - cb.id;
        current = ie;
        pinI = [-ib, -ie, ib + ie];
        voltageDrop = pinV[2] - pinV[1];
        power = Math.max(0, (pinV[2] - pinV[1]) * ie + (pinV[2] - pinV[0]) * ib);
        break;
      }
      case 'logic_not':
      case 'logic_buf': {
        const vHighNom = Math.max(0.5, p.vHigh ?? 5.0);
        const vVcc = pinV[2] ?? vHighNom;
        let vTarget = 0;
        if (vVcc >= 0.8) {
          const vHighEff = vVcc;
          const vLow = 0.05;
          let ratio: number;
          if (p.schmitt && schmittState?.has(comp.id)) {
            const inIsHigh = Boolean(schmittState.get(comp.id));
            ratio = comp.type === 'logic_not' ? (inIsHigh ? 0 : 1) : (inIsHigh ? 1 : 0);
          } else {
            const highVal = 0.5 * (1 + Math.tanh((pinV[0] - 0.5 * vHighEff) * 8));
            ratio = comp.type === 'logic_not' ? 1 - highVal : highVal;
          }
          vTarget = vLow + (vHighEff - vLow) * ratio;
        }
        const iOut = (vTarget - pinV[1]) / 40;
        current = iOut;
        pinI = [pinV[0] * 1e-7, -iOut, Math.max(0, iOut) + (vVcc - vHighNom) * 1e-5];
        voltageDrop = pinV[1];
        power = Math.abs(iOut * (vTarget - pinV[1]));
        break;
      }
      case 'logic_gate': {
        const vHigh = Math.max(0.5, p.vHigh ?? 5.0);
        const vLow = 0.05;
        const th = 0.5 * vHigh;
        const a = 0.5 * (1 + Math.tanh((pinV[0] - th) * 8));
        const bb = 0.5 * (1 + Math.tanh((pinV[1] - th) * 8));
        const kind = p.gateKind ?? 'nand';
        let ratio = 1 - a * bb;
        if (kind === 'and') ratio = a * bb;
        else if (kind === 'or') ratio = 1 - (1 - a) * (1 - bb);
        else if (kind === 'nor') ratio = (1 - a) * (1 - bb);
        else if (kind === 'xor') ratio = a * (1 - bb) + (1 - a) * bb;
        const vTarget = vLow + (vHigh - vLow) * ratio;
        const iOut = (vTarget - pinV[2]) / 40;
        current = iOut;
        pinI = [pinV[0] * 1e-7, pinV[1] * 1e-7, -iOut];
        voltageDrop = pinV[2];
        power = Math.abs(iOut * (vTarget - pinV[2]));
        break;
      }
      case 'opamp': {
        const vDiff = pinV[0] - pinV[1];
        const vPosEff = nodes[3] !== undefined ? pinV[3] : (p.vRailPos ?? 12);
        const vNegEff = nodes[4] !== undefined ? pinV[4] : (p.vRailNeg ?? -12);
        const vMaxOut = vPosEff - Math.max(0, p.vHeadroomPos ?? 0);
        const vMinOut = vNegEff + Math.max(0, p.vHeadroomNeg ?? 0);
        let vOutTarget: number;
        if (vPosEff <= vNegEff + 0.05 || vMaxOut <= vMinOut + 0.05) {
          vOutTarget = 0.5 * (vPosEff + vNegEff);
        } else if (opampLatch?.has(comp.id)) {
          opampLatchedState = Boolean(opampLatch.get(comp.id));
          vOutTarget = opampLatchedState ? vMaxOut : vMinOut;
        } else {
          vOutTarget = evalOpampDC(vDiff, p.aol ?? 100000, vMaxOut, vMinOut).vOut;
        }
        const iOut = (vOutTarget - pinV[2]) / OPAMP_ROUT;
        const iqOp = vPosEff - vNegEff > 0.5 ? 0.0005 : 0;
        current = iOut;
        pinI = [vDiff / OPAMP_RIN, -vDiff / OPAMP_RIN, -iOut, iqOp + Math.max(0, iOut), -iqOp - Math.max(0, -iOut)];
        voltageDrop = pinV[2];
        power = Math.abs(iOut * (vOutTarget - pinV[2])) + Math.max(0, (vPosEff - vNegEff) * iqOp);
        break;
      }
      case 'ldo': {
        const br = layout.ldoBranch.get(comp.id)!;
        const iOut = -(x[br] ?? 0); // positive when current flows OUT of pin OUT into load
        const vInGnd = pinV[0] - pinV[1];
        const iq = vInGnd > 0.1 ? (p.iq ?? 3e-3) : 0;
        current = iOut;
        pinI = [iOut + iq, -iq, -iOut];
        voltageDrop = pinV[0] - pinV[2];
        power = Math.max(0, (pinV[0] - pinV[2]) * Math.max(0, iOut) + vInGnd * iq);
        break;
      }
      case 'dcdc': {
        const br = layout.dcdcBranch.get(comp.id)!;
        const iOut = -(x[br] ?? 0); // positive when current flows OUT of VOUT into load
        const vInGnd = pinV[0] - pinV[3];
        const vEnGnd = pinV[1] - pinV[3];
        const vOutGnd = pinV[2] - pinV[3];
        const eta = Math.min(0.98, Math.max(0.5, p.efficiency ?? 0.9));
        const enFactor = 0.5 * (1 + Math.tanh((vEnGnd - 1.0) * 6));
        const kRatio =
          vInGnd > 1.0 && enFactor > 0.2
            ? Math.min(8, Math.max(0.05, Math.max(0, vOutGnd) / (eta * vInGnd)))
            : 0;
        const iqEff = enFactor > 0.2 ? (vInGnd > 0.2 ? (p.iq ?? 2e-3) : 0) : 1e-5;
        const iIn = kRatio * Math.max(0, iOut) + iqEff;
        const iEn = (pinV[1] - pinV[0]) * 1e-5;
        const iGnd = -(iIn + iEn - iOut);
        current = iOut;
        pinI = [iIn, iEn, -iOut, iGnd];
        voltageDrop = vOutGnd;
        power = Math.max(0, vInGnd * iIn - vOutGnd * Math.max(0, iOut));
        break;
      }
      case 'ic_generic': {
        const dpins = resolveDynamicIcPins(comp);
        const vccIdx = dpins.findIndex((dp) => dp.role === 'vcc');
        const gndIdx = dpins.findIndex((dp) => dp.role === 'gnd');
        const vGnd = gndIdx >= 0 ? (pinV[gndIdx] ?? 0) : 0;
        const vSup = vccIdx >= 0 ? (pinV[vccIdx] ?? 0) - vGnd : p.vNom ?? 5.0;
        const iSup = (p.iSupply ?? 0.02) * Math.max(0, Math.min(1, vSup / 1.5)) + Math.max(0, vSup) * 1e-4;
        const vMid = Math.max(0.5, vSup * 0.5);
        const logicHigh = (v: number) => 0.5 * (1 + Math.tanh((v - vMid) * 8));

        pinI = dpins.map(() => 0);
        let netGndReturn = 0;
        if (vccIdx >= 0) {
          pinI[vccIdx] = iSup;
          netGndReturn -= iSup;
        }
        for (const dp of dpins) {
          if (dp.index === vccIdx || dp.index === gndIdx) continue;
          const vp = (pinV[dp.index] ?? 0) - vGnd;
          if (dp.role === 'out') {
            const outMode = p.icOutMode ?? 'pwm';
            const duty = Math.min(0.99, Math.max(0.01, p.icPwmDuty ?? 0.5));
            let outRatio = 0;
            if (vSup > 1.2) {
              if (outMode === 'high') outRatio = 1;
              else if (outMode === 'low') outRatio = 0;
              else if (time === null) outRatio = duty;
              else {
                const f = Math.max(1, p.icPwmFreq ?? 1000);
                const phase = (time * f) % 1;
                outRatio = (phase < 0 ? phase + 1 : phase) < duty ? 1 : 0;
              }
            }
            const vTarget = Math.max(0, vSup) * outRatio;
            const iOut = (vTarget - vp) / 50;
            pinI[dp.index] = -iOut;
            netGndReturn += iOut;
          } else if (
            dp.role === 'inv_out' ||
            dp.role === 'buf_out' ||
            dp.role === 'nand_out' ||
            dp.role === 'and_out' ||
            dp.role === 'or_out' ||
            dp.role === 'xor_out'
          ) {
            const inVals = (dp.inputPinIndices ?? []).map((idx) =>
              logicHigh((pinV[idx] ?? 0) - vGnd),
            );
            let outRatio = 0;
            if (vSup > 1.2 && inVals.length > 0) {
              if (dp.role === 'inv_out') outRatio = 1 - inVals[0];
              else if (dp.role === 'buf_out') outRatio = inVals[0];
              else if (dp.role === 'and_out') outRatio = inVals.reduce((acc, v) => acc * v, 1);
              else if (dp.role === 'nand_out') outRatio = 1 - inVals.reduce((acc, v) => acc * v, 1);
              else if (dp.role === 'or_out') outRatio = 1 - inVals.reduce((acc, v) => acc * (1 - v), 1);
              else if (dp.role === 'xor_out') {
                const a = inVals[0];
                const bb = inVals[1] ?? 0;
                outRatio = a * (1 - bb) + (1 - a) * bb;
              }
            }
            const vTarget = Math.max(0, vSup) * outRatio;
            const iOut = (vTarget - vp) / 40;
            pinI[dp.index] = -iOut;
            netGndReturn += iOut;
          } else {
            const iLeak = vp * 1e-6;
            pinI[dp.index] = iLeak;
            netGndReturn -= iLeak;
          }
        }
        if (gndIdx >= 0) {
          pinI[gndIdx] = netGndReturn;
        }
        current = iSup;
        voltageDrop = vSup;
        power = Math.max(0, vSup * iSup);
        break;
      }
    }

    const isVirtual =
      comp.lcsc?.source === 'virtual' ||
      comp.type === 'vdc' ||
      comp.type === 'vac' ||
      comp.type === 'idc' ||
      comp.type === 'current_probe' ||
      comp.type === 'voltmeter';
    const soa = evaluateComponentSoa(comp, voltageDrop, current, power, maxPowerW);
    const overloaded =
      !isVirtual &&
      (power > maxPowerW * 1.05 || soa.voltagePct > 105 || soa.currentPct > 105);

    components[comp.id] = {
      id: comp.id,
      designator: comp.designator,
      type: comp.type,
      pinVoltages: pinV,
      pinCurrents: pinI,
      current,
      voltageDrop,
      power,
      maxPowerW,
      overloaded,
      brightness,
      relayClosed: relayClosedState,
      ne555High: ne555HighState,
      opampLatched: opampLatchedState,
      soa,
    };
  }

  const segments = computeDirectedWireCurrents(net, components, nodeVoltages);

  return {
    ok: true,
    converged,
    iterations,
    warnings,
    nodeVoltages,
    probeVoltages,
    probeVoltagesById,
    probeNamesById,
    components,
    pinKeyToNode: net.pinKeyToNode,
    segments,
  };
}

function pointOnWireSeg(px: number, py: number, s: WireSegment): boolean {
  const minX = Math.min(s.x1, s.x2) - 1;
  const maxX = Math.max(s.x1, s.x2) + 1;
  const minY = Math.min(s.y1, s.y2) - 1;
  const maxY = Math.max(s.y1, s.y2) + 1;
  if (px < minX || px > maxX || py < minY || py > maxY) return false;
  const cross = (py - s.y1) * (s.x2 - s.x1) - (px - s.x1) * (s.y2 - s.y1);
  return Math.abs(cross) <= 1;
}

/**
 * Solves a tiny local resistive Laplacian per electrical net to compute physically
 * accurate signed currents flowing along each wire segment from (x1,y1) -> (x2,y2).
 * Dangling probe branches naturally carry ~0 A.
 */
function computeDirectedWireCurrents(
  net: CompiledNetlist,
  components: Record<string, ComponentTelemetry>,
  nodeVoltages: Record<number, number>,
): SegmentVisualState[] {
  // Collect pin current injections: current leaving component pin INTO wire = -pinCurrent
  const pinInjections = new Map<string, number>();
  for (const { comp } of net.components) {
    const tel = components[comp.id];
    if (!tel) continue;
    for (let i = 0; i < tel.pinCurrents.length; i++) {
      const p = getPinWorldPos(comp, i);
      const k = pointKey(p.x, p.y);
      pinInjections.set(k, (pinInjections.get(k) ?? 0) - tel.pinCurrents[i]);
    }
  }

  // Group wire segments by net nodeId
  const segsByNode = new Map<number, WireSegment[]>();
  for (const seg of net.segments) {
    const arr = segsByNode.get(seg.nodeId);
    if (arr) arr.push(seg);
    else segsByNode.set(seg.nodeId, [seg]);
  }

  const outSegments: SegmentVisualState[] = [];

  for (const [nodeId, nodeSegs] of segsByNode.entries()) {
    if (nodeSegs.length === 0) continue;

    // Collect all vertices on this net (wire endpoints + pin locations touching segments)
    const coordMap = new Map<string, { x: number; y: number }>();
    for (const s of nodeSegs) {
      coordMap.set(pointKey(s.x1, s.y1), { x: s.x1, y: s.y1 });
      coordMap.set(pointKey(s.x2, s.y2), { x: s.x2, y: s.y2 });
    }
    for (const pk of pinInjections.keys()) {
      if ((net.pinKeyToNode[pk] ?? -1) === nodeId && !coordMap.has(pk)) {
        const [xs, ys] = pk.split(',');
        coordMap.set(pk, { x: Number(xs), y: Number(ys) });
      }
    }

    const keys = Array.from(coordMap.keys());
    const idxOf = new Map<string, number>();
    keys.forEach((k, idx) => idxOf.set(k, idx));

    // Subdivide each wire segment at any interior vertex lying on it
    const subEdges: Array<{
      wireId: string;
      segIndex: number;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      a: number;
      b: number;
      g: number;
    }> = [];
    for (const s of nodeSegs) {
      const ptsOnSeg: Array<{ x: number; y: number; k: string; proj: number }> = [];
      const dx = s.x2 - s.x1;
      const dy = s.y2 - s.y1;
      const lenSq = Math.max(1, dx * dx + dy * dy);
      for (const [k, pt] of coordMap.entries()) {
        if (pointOnWireSeg(pt.x, pt.y, s)) {
          const proj = ((pt.x - s.x1) * dx + (pt.y - s.y1) * dy) / lenSq;
          ptsOnSeg.push({ x: pt.x, y: pt.y, k, proj });
        }
      }
      ptsOnSeg.sort((p1, p2) => p1.proj - p2.proj);
      for (let i = 1; i < ptsOnSeg.length; i++) {
        const p1 = ptsOnSeg[i - 1];
        const p2 = ptsOnSeg[i];
        const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (len < 0.5) continue;
        const r = Math.max(1, len) * 1e-3;
        subEdges.push({
          wireId: s.wireId,
          segIndex: s.segIndex,
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
          a: idxOf.get(p1.k)!,
          b: idxOf.get(p2.k)!,
          g: 1 / r,
        });
      }
    }

    const vCount = keys.length;
    if (vCount <= 1 || subEdges.length === 0) {
      for (const s of nodeSegs) {
        outSegments.push({
          wireId: s.wireId,
          segIndex: s.segIndex,
          x1: s.x1,
          y1: s.y1,
          x2: s.x2,
          y2: s.y2,
          nodeId,
          voltage: nodeVoltages[nodeId] ?? 0,
          current: 0,
        });
      }
      continue;
    }

    const n = vCount - 1;
    const A: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const b = new Array<number>(n).fill(0);

    for (let i = 0; i < n; i++) {
      A[i][i] += 1e-9;
    }

    for (const e of subEdges) {
      if (e.a > 0) A[e.a - 1][e.a - 1] += e.g;
      if (e.b > 0) A[e.b - 1][e.b - 1] += e.g;
      if (e.a > 0 && e.b > 0) {
        A[e.a - 1][e.b - 1] -= e.g;
        A[e.b - 1][e.a - 1] -= e.g;
      }
    }

    for (let vi = 1; vi < vCount; vi++) {
      const k = keys[vi];
      b[vi - 1] = pinInjections.get(k) ?? 0;
    }

    const sol = solveRealLinearSystem(A, b);
    const pot = (vi: number) => (vi === 0 || !sol ? 0 : (sol[vi - 1] ?? 0));

    // Emit every subdivided sub-segment with its own exact signed current direction
    for (const e of subEdges) {
      const curr = sol ? (pot(e.a) - pot(e.b)) * e.g : 0;
      outSegments.push({
        wireId: e.wireId,
        segIndex: e.segIndex,
        x1: e.x1,
        y1: e.y1,
        x2: e.x2,
        y2: e.y2,
        nodeId,
        voltage: nodeVoltages[nodeId] ?? 0,
        current: curr,
      });
    }
  }

  return outSegments;
}

export function solveWithSourceStepping(
  net: CompiledNetlist,
  layout: BranchLayout,
  time: number | null,
  initialX: number[],
  tranState: TransientState | null,
  workspace?: NRWorkspace,
): SolveNRResult {
  const direct = solveNewtonRaphson(net, layout, time, 1.0, initialX, tranState, 90, 1e-6, workspace);
  if (direct.ok && direct.converged) return direct;

  // Source stepping fallback: 0.1 -> 0.25 -> 0.5 -> 0.75 -> 1.0
  const steps = [0.1, 0.25, 0.5, 0.75, 1.0];
  let x = new Array<number>(layout.totalSize).fill(0);
  let last: SolveNRResult = direct;
  for (const s of steps) {
    const res = solveNewtonRaphson(net, layout, time, s, x, tranState, 80, 1e-5, workspace);
    if (res.ok) {
      x = res.x;
      last = res;
    }
  }
  return last;
}

export function solveDC(doc: CircuitDocument): DCResult {
  const net = extractNetlist(doc);
  if (net.nodeCount === 0 && net.components.length === 0) {
    return {
      ok: true,
      converged: true,
      iterations: 0,
      warnings: ['画布为空，请从左侧立创元件库添加元件或选择经典电路模板。'],
      nodeVoltages: { 0: 0 },
      probeVoltages: {},
      components: {},
      pinKeyToNode: net.pinKeyToNode,
      segments: [],
    };
  }

  const layout = buildBranchLayout(net);
  const opampLatch = new Map<string, boolean>();
  const res = solveInitialOpampLatches(
    net,
    layout,
    null,
    opampLatch,
    new Array<number>(layout.totalSize).fill(0),
  );
  if (!res.ok) {
    const diag = diagnoseSingularCircuit(net);
    return {
      ok: false,
      converged: false,
      iterations: res.iterations,
      warnings: net.warnings,
      error: diag.message,
      conflictComponentIds: diag.conflictIds,
      nodeVoltages: { 0: 0 },
      probeVoltages: {},
      components: {},
      pinKeyToNode: net.pinKeyToNode,
      segments: [],
    };
  }

  return buildDCResultFromSolution(
    net,
    layout,
    res.x,
    res.converged,
    res.iterations,
    [],
    null,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    opampLatch,
  );
}

export const DEFAULT_MAX_RENDER_POINTS = 1500;

/**
 * Min-max bucket decimation preserving exact peaks/troughs and endpoints across all series.
 * Returns original arrays untouched if `times.length <= maxRenderPoints`.
 */
export function downsampleTransientSeries(
  times: number[],
  seriesList: number[][],
  maxRenderPoints = DEFAULT_MAX_RENDER_POINTS,
): { times: number[]; seriesList: number[][] } {
  const n = times.length;
  const cap = Math.max(4, Math.floor(maxRenderPoints));
  if (n <= cap) {
    return { times, seriesList };
  }

  // Always preserve first and last points; pick min & max index per bucket across all series
  const interiorBuckets = Math.max(1, Math.floor((cap - 2) / 2));
  const interiorLen = n - 2;
  const chosen: number[] = [0];
  const pushUnique = (idx: number) => {
    if (chosen[chosen.length - 1] !== idx) {
      chosen.push(idx);
    }
  };

  for (let b = 0; b < interiorBuckets; b++) {
    const start = 1 + Math.floor((b * interiorLen) / interiorBuckets);
    const end = Math.min(n - 1, 1 + Math.floor(((b + 1) * interiorLen) / interiorBuckets));
    if (start >= end) continue;
    let minIdx = start;
    let maxIdx = start;
    if (seriesList.length > 0) {
      const ref = seriesList[0];
      let minV = ref[start];
      let maxV = ref[start];
      for (let i = start + 1; i < end; i++) {
        const v = ref[i];
        if (v < minV) {
          minV = v;
          minIdx = i;
        }
        if (v > maxV) {
          maxV = v;
          maxIdx = i;
        }
      }
      // Also check secondary traces so narrow spikes on another channel aren't lost
      if (seriesList.length > 1) {
        let bestSpread = Math.abs(maxV - minV);
        for (let s = 1; s < seriesList.length; s++) {
          const ser = seriesList[s];
          let sMin = ser[start];
          let sMax = ser[start];
          let sMinI = start;
          let sMaxI = start;
          for (let i = start + 1; i < end; i++) {
            const v = ser[i];
            if (v < sMin) {
              sMin = v;
              sMinI = i;
            }
            if (v > sMax) {
              sMax = v;
              sMaxI = i;
            }
          }
          const spread = Math.abs(sMax - sMin);
          if (spread > bestSpread * 1.15) {
            bestSpread = spread;
            minIdx = sMinI;
            maxIdx = sMaxI;
          }
        }
      }
    } else {
      minIdx = start;
      maxIdx = end - 1;
    }

    if (minIdx <= maxIdx) {
      pushUnique(minIdx);
      pushUnique(maxIdx);
    } else {
      pushUnique(maxIdx);
      pushUnique(minIdx);
    }
  }

  pushUnique(n - 1);

  const outTimes = new Array<number>(chosen.length);
  for (let i = 0; i < chosen.length; i++) {
    outTimes[i] = times[chosen[i]];
  }
  const outSeries = seriesList.map((ser) => {
    const out = new Array<number>(chosen.length);
    for (let i = 0; i < chosen.length; i++) {
      out[i] = ser[chosen[i]];
    }
    return out;
  });

  return { times: outTimes, seriesList: outSeries };
}

export function solveTransient(
  doc: CircuitDocument,
  options?: { tStop?: number; dt?: number; maxPoints?: number; maxRenderPoints?: number },
): TransientResult {
  const net = extractNetlist(doc);
  const rawStop = options?.tStop ?? doc.simConfig.tranStop;
  const tStop = Number.isFinite(rawStop) && rawStop > 0 ? Math.max(1e-6, rawStop) : 5e-3;
  const rawMax = options?.maxPoints;
  const maxPoints = Number.isFinite(rawMax) && (rawMax as number) >= 10 ? Math.round(rawMax as number) : 600;
  const maxRenderPoints = Math.max(
    100,
    Math.min(2000, Math.round(options?.maxRenderPoints ?? DEFAULT_MAX_RENDER_POINTS)),
  );
  const rawDt = options?.dt ?? doc.simConfig.tranStep;
  let dt = Number.isFinite(rawDt) && rawDt > 0 ? rawDt : tStop / 300;
  if (tStop / dt > maxPoints) {
    dt = tStop / maxPoints;
  }
  const steps = Math.max(10, Math.round(tStop / dt));
  dt = tStop / steps;

  const layout = buildBranchLayout(net);
  const nrWs = createNRWorkspace(layout.totalSize);
  const opampLatch = new Map<string, boolean>();
  const dcStart = solveInitialOpampLatches(
    net,
    layout,
    0,
    opampLatch,
    new Array<number>(layout.totalSize).fill(0),
    nrWs,
  );
  if (!dcStart.ok) {
    return {
      ok: false,
      warnings: net.warnings,
      error: '瞬态分析初始化失败：请检查电路连接与接地。',
      times: [],
      traces: [],
    };
  }

  const probes = net.probes.length > 0
    ? net.probes
    : Array.from({ length: Math.min(4, net.nodeCount) }, (_, idx) => ({
        compId: `node-${idx + 1}`,
        name: `N${idx + 1}`,
        color: ['#38bdf8', '#22c55e', '#f59e0b', '#f43f5e'][idx % 4],
        nodeId: idx + 1,
      }));

  const capVoltages = new Map<string, number>();
  const capCurrents = new Map<string, number>();
  const indCurrents = new Map<string, number>();
  const indVoltages = new Map<string, number>();
  const opampPrevOut = new Map<string, number>();
  const piezoCapVoltages = new Map<string, number>();
  const ne555Latch = new Map<string, boolean>();
  const relayClosed = new Map<string, boolean>();
  const schmittState = new Map<string, boolean>();
  const voltmeters = net.components.filter((c) => c.comp.type === 'voltmeter');
  const currentComps = selectCurrentTraceComponents(net);

  const updateState = (x: number[], stepDt: number, tCur: number) => {
    for (const { comp, nodes } of net.components) {
      if (comp.type === 'capacitor') {
        const vNew = nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]);
        if (stepDt > 0) {
          const c = Math.max(1e-15, comp.params.capacitance ?? 1e-7);
          const vPrev = capVoltages.get(comp.id) ?? vNew;
          const hasPrevI = capCurrents.has(comp.id);
          const theta = hasPrevI ? 0.55 : 1.0;
          const iPrev = hasPrevI ? (capCurrents.get(comp.id) ?? 0) : 0;
          capCurrents.set(comp.id, (c * (vNew - vPrev)) / (theta * stepDt) - ((1 - theta) / theta) * iPrev);
        } else {
          capCurrents.set(comp.id, 0);
        }
        capVoltages.set(comp.id, vNew);
      } else if (comp.type === 'inductor') {
        const br = layout.inductorBranch.get(comp.id)!;
        const iNew = x[br] ?? 0;
        const dcr = Math.max(1e-4, comp.params.dcr ?? 0.15);
        const vInd = nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]) - dcr * iNew;
        indCurrents.set(comp.id, iNew);
        indVoltages.set(comp.id, vInd);
      } else if (comp.type === 'opamp') {
        opampPrevOut.set(comp.id, nodeVal(x, nodes[2]));
      } else if (comp.type === 'piezo' && stepDt > 0) {
        const rS = Math.max(1, comp.params.internalResistance ?? 1000);
        const cP = Math.max(1e-12, comp.params.capacitance ?? 22e-9);
        const gEq = 1 / (rS + stepDt / cP);
        const vCapPrev = piezoCapVoltages.get(comp.id) ?? 0;
        const vEmf = getPiezoEmf(comp, tCur);
        const vTerm = nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]);
        const iPiezo = gEq * (vTerm - (vEmf + vCapPrev));
        piezoCapVoltages.set(comp.id, vCapPrev + (stepDt / cP) * iPiezo);
      }
    }
    updateDynamicComponentStates(net, x, ne555Latch, relayClosed, schmittState, opampLatch);
  };

  let prevX = dcStart.x.slice();
  updateState(prevX, 0, 0);

  const sampleCompCurrent = (comp: CircuitComponent, x: number[], nodes: number[], curDt: number): number => {
    const p = comp.params;
    const v01 = nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]);
    switch (comp.type) {
      case 'resistor':
        return v01 / Math.max(1e-4, p.resistance ?? 1000);
      case 'buzzer':
        return v01 / Math.max(4, p.resistance ?? 32);
      case 'current_probe':
        return v01 / getCurrentProbeShuntR(p);
      case 'battery': {
        const rInt = Math.max(1e-3, p.internalResistance ?? 0.25);
        return ((p.voltage ?? 1.5) - v01) / rInt;
      }
      case 'inductor': {
        const br = layout.inductorBranch.get(comp.id);
        return br !== undefined ? (x[br] ?? 0) : 0;
      }
      case 'led':
      case 'diode': {
        const is = p.is ?? (comp.type === 'led' ? 1e-19 : 2.5e-9);
        const nId = p.n ?? (comp.type === 'led' ? 1.8 : 1.75);
        const rs = comp.type === 'led' ? 1.2 : 0.4;
        return evalDiodeWithRs(v01, is, nId, rs).id;
      }
      case 'nmos': {
        const vgs = nodeVal(x, nodes[0]) - nodeVal(x, nodes[2]);
        const vds = nodeVal(x, nodes[1]) - nodeVal(x, nodes[2]);
        return evalNMOS(vgs, vds, p.vth ?? 1.2, p.kp ?? 2.0).id;
      }
      case 'pmos': {
        const vsg = nodeVal(x, nodes[2]) - nodeVal(x, nodes[0]);
        const vsd = nodeVal(x, nodes[2]) - nodeVal(x, nodes[1]);
        return evalNMOS(vsg, vsd, p.vth ?? 1.2, p.kp ?? 2.0).id;
      }
      case 'ldo': {
        const br = layout.ldoBranch.get(comp.id);
        return br !== undefined ? -(x[br] ?? 0) : 0;
      }
      case 'dcdc': {
        const br = layout.dcdcBranch.get(comp.id);
        return br !== undefined ? -(x[br] ?? 0) : 0;
      }
      case 'npn': {
        const be = evalShockley(nodeVal(x, nodes[0]) - nodeVal(x, nodes[2]), p.is ?? 1e-14, 1.05);
        const bc = evalShockley(nodeVal(x, nodes[0]) - nodeVal(x, nodes[1]), p.is ?? 1e-14, 1.05);
        return be.id - bc.id;
      }
      case 'pnp': {
        const eb = evalShockley(nodeVal(x, nodes[2]) - nodeVal(x, nodes[0]), p.is ?? 1e-14, 1.05);
        const cb = evalShockley(nodeVal(x, nodes[1]) - nodeVal(x, nodes[0]), p.is ?? 1e-14, 1.05);
        return eb.id - cb.id;
      }
      default:
        void curDt;
        return 0;
    }
  };

  const compNodesById = new Map<string, number[]>();
  for (const cc of net.components) compNodesById.set(cc.comp.id, cc.nodes);

  const times: number[] = [0];
  const traceBuffers: number[][] = probes.map((pr) => [nodeVal(prevX, pr.nodeId)]);
  const vmBuffers: number[][] = voltmeters.map((vm) => [
    nodeVal(prevX, vm.nodes[0]) - nodeVal(prevX, vm.nodes[1]),
  ]);
  const currentBuffers: number[][] = currentComps.map((c) => [
    sampleCompCurrent(c, prevX, compNodesById.get(c.id) ?? [], dt),
  ]);

  const state: TransientState = {
    dt,
    prevX,
    capVoltages,
    capCurrents,
    indCurrents,
    indVoltages,
    piezoCapVoltages,
    ne555Latch,
    relayClosed,
    schmittState,
    opampLatch,
    opampPrevOut,
  };

  for (let k = 1; k <= steps; k++) {
    const t = k * dt;
    state.prevX = prevX;
    let stepRes = solveNewtonRaphson(net, layout, t, 1.0, prevX, state, 60, 1e-5, nrWs);
    if (!stepRes.ok || !stepRes.converged) {
      const retry = solveWithSourceStepping(net, layout, t, prevX, state, nrWs);
      if (retry.ok) stepRes = retry;
    }
    if (stepRes.ok) {
      prevX = stepRes.x;
      updateState(prevX, dt, t);
    }
    times.push(t);
    for (let i = 0; i < probes.length; i++) {
      traceBuffers[i].push(nodeVal(prevX, probes[i].nodeId));
    }
    for (let i = 0; i < voltmeters.length; i++) {
      const vm = voltmeters[i];
      vmBuffers[i].push(nodeVal(prevX, vm.nodes[0]) - nodeVal(prevX, vm.nodes[1]));
    }
    for (let i = 0; i < currentComps.length; i++) {
      const c = currentComps[i];
      currentBuffers[i].push(sampleCompCurrent(c, prevX, compNodesById.get(c.id) ?? [], dt));
    }
  }

  const computeStats = (rawValues: number[]) => {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    for (let i = 0; i < rawValues.length; i++) {
      const v = rawValues[i];
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v;
    }
    if (!Number.isFinite(min)) min = 0;
    if (!Number.isFinite(max)) max = 0;
    return {
      stats: { min, max, vpp: max - min, avg: rawValues.length > 0 ? sum / rawValues.length : 0 },
      rms: computeRms(rawValues),
    };
  };

  // Compute exact statistics on full raw samples BEFORE downsampling for rendering
  const probeStats = traceBuffers.map(computeStats);
  const vmStats = vmBuffers.map(computeStats);
  const curStats = currentBuffers.map(computeStats);

  const allSeries = [...traceBuffers, ...vmBuffers, ...currentBuffers];
  const ds = downsampleTransientSeries(times, allSeries, maxRenderPoints);
  const pCount = traceBuffers.length;
  const vCount = vmBuffers.length;

  const traces: TransientTrace[] = [
    ...probes.map((pr, idx) => ({
      name: pr.name,
      color: pr.color,
      nodeId: pr.nodeId,
      values: ds.seriesList[idx],
      stats: probeStats[idx].stats,
      unit: 'V' as const,
      rms: probeStats[idx].rms,
    })),
    ...voltmeters.map((vm, idx) => ({
      name: vm.comp.params.probeName || vm.comp.designator,
      color: vm.comp.params.probeColor || '#a855f7',
      nodeId: -1,
      values: ds.seriesList[pCount + idx],
      stats: vmStats[idx].stats,
      unit: 'V' as const,
      rms: vmStats[idx].rms,
    })),
  ];

  const currentTraces: TransientTrace[] = currentComps.map((c, idx) => ({
    name: c.type === 'current_probe' ? c.params.probeName || c.designator : `I(${c.designator})`,
    color: c.type === 'current_probe' ? c.params.probeColor || '#fb7185' : CURRENT_TRACE_COLORS[idx % CURRENT_TRACE_COLORS.length],
    nodeId: -1,
    values: ds.seriesList[pCount + vCount + idx],
    stats: curStats[idx].stats,
    unit: 'A' as const,
    rms: curStats[idx].rms,
  }));

  return {
    ok: true,
    warnings: net.warnings,
    times: ds.times,
    traces,
    currentTraces,
  };
}

function stampComplexAdmittance(
  Are: number[][],
  Aim: number[][],
  n1: number,
  n2: number,
  gre: number,
  gim: number,
) {
  if (n1 > 0) {
    Are[n1 - 1][n1 - 1] += gre;
    Aim[n1 - 1][n1 - 1] += gim;
  }
  if (n2 > 0) {
    Are[n2 - 1][n2 - 1] += gre;
    Aim[n2 - 1][n2 - 1] += gim;
  }
  if (n1 > 0 && n2 > 0) {
    Are[n1 - 1][n2 - 1] -= gre;
    Aim[n1 - 1][n2 - 1] -= gim;
    Are[n2 - 1][n1 - 1] -= gre;
    Aim[n2 - 1][n1 - 1] -= gim;
  }
}

function stampComplexVCCS(
  Are: number[][],
  Aim: number[][],
  outP: number,
  outN: number,
  ctrlP: number,
  ctrlN: number,
  gmRe: number,
  gmIm: number,
) {
  const add = (r: number, c: number, s: number) => {
    if (r > 0 && c > 0) {
      Are[r - 1][c - 1] += s * gmRe;
      Aim[r - 1][c - 1] += s * gmIm;
    }
  };
  add(outP, ctrlP, 1);
  add(outP, ctrlN, -1);
  add(outN, ctrlP, -1);
  add(outN, ctrlN, 1);
}

export function solveAC(
  doc: CircuitDocument,
  options?: { startHz?: number; stopHz?: number; pointsPerDec?: number },
): ACResult {
  const net = extractNetlist(doc);
  const startHz = Math.max(1e-2, options?.startHz ?? doc.simConfig.acStartHz ?? 10);
  const stopHz = Math.max(startHz * 10, options?.stopHz ?? doc.simConfig.acStopHz ?? 1e6);
  const pointsPerDec = Math.max(5, options?.pointsPerDec ?? doc.simConfig.acPointsPerDec ?? 20);

  const layout = buildBranchLayout(net);
  const dcRes = solveWithSourceStepping(net, layout, null, new Array<number>(layout.totalSize).fill(0), null);
  if (!dcRes.ok) {
    return {
      ok: false,
      warnings: net.warnings,
      error: 'AC 小信号工作点计算失败：请检查电路连接与接地。',
      frequencies: [],
      traces: [],
    };
  }

  const dcX = dcRes.x;
  const probes = net.probes.length > 0
    ? net.probes
    : Array.from({ length: Math.min(3, net.nodeCount) }, (_, idx) => ({
        compId: `node-${idx + 1}`,
        name: `N${idx + 1}`,
        color: ['#38bdf8', '#22c55e', '#f59e0b'][idx % 3],
        nodeId: idx + 1,
      }));

  // Build log-spaced frequency points
  const decades = Math.log10(stopHz / startHz);
  const totalPts = Math.max(10, Math.round(decades * pointsPerDec));
  const frequencies: number[] = [];
  for (let i = 0; i <= totalPts; i++) {
    frequencies.push(startHz * Math.pow(10, (i / totalPts) * decades));
  }

  const hasVac = net.components.some((c) => c.comp.type === 'vac' || c.comp.type === 'piezo');
  const warnings = [...net.warnings];
  if (!hasVac) {
    warnings.push('电路中没有交流信号源 VAC，AC 波特图将激励首个直流电压源 VDC (1V)。');
  }
  if (detectPositiveFeedbackOpamps(net).size > 0) {
    warnings.push('检测到正反馈滞回运放：AC 小信号扫频仅在线性化工作点下有效。');
  }

  const magBuffers: number[][] = probes.map(() => []);
  const phaseBuffers: number[][] = probes.map(() => []);
  const n = layout.totalSize;

  let firstVdcId: string | undefined;
  if (!hasVac) {
    firstVdcId = net.components.find((c) => c.comp.type === 'vdc' || c.comp.type === 'battery')?.comp.id;
  }

  for (const f of frequencies) {
    const omega = 2 * Math.PI * f;
    const Are: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const Aim: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const bre = new Array<number>(n).fill(0);
    const bim = new Array<number>(n).fill(0);

    for (let i = 0; i < layout.nodeCount; i++) {
      Are[i][i] += GMIN;
    }

    for (const { comp, nodes } of net.components) {
      const p = comp.params;
      switch (comp.type) {
        case 'resistor':
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1 / Math.max(1e-4, p.resistance ?? 1000), 0);
          break;
        case 'potentiometer': {
          const rTot = Math.max(10, p.resistance ?? 10000);
          const w = Math.min(0.99, Math.max(0.01, p.wiper ?? 0.5));
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1 / (rTot * w), 0);
          stampComplexAdmittance(Are, Aim, nodes[1], nodes[2], 1 / (rTot * (1 - w)), 0);
          break;
        }
        case 'switch':
        case 'pushbutton':
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1 / (p.closed ? SWITCH_ON_R : SWITCH_OFF_R), 0);
          break;
        case 'buzzer':
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1 / Math.max(4, p.resistance ?? 32), 0);
          break;
        case 'current_probe':
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1 / getCurrentProbeShuntR(p), 0);
          break;
        case 'battery': {
          const gInt = 1 / Math.max(1e-3, p.internalResistance ?? 0.25);
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], gInt, 0);
          if (comp.id === firstVdcId) {
            const nP = nodes[0];
            const nN = nodes[1];
            if (nP > 0) bre[nP - 1] += gInt;
            if (nN > 0) bre[nN - 1] -= gInt;
          }
          break;
        }
        case 'piezo': {
          // Exact series Z = R_s - j/(w*C_p) -> Y = 1/Z
          const rS = Math.max(1, p.internalResistance ?? 1000);
          const cP = Math.max(1e-12, p.capacitance ?? 22e-9);
          const xC = 1 / (omega * cP);
          const denom = rS * rS + xC * xC;
          const gRe = rS / denom;
          const gIm = xC / denom;
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], gRe, gIm);
          const amp = p.amplitude ?? 0.05;
          const nP = nodes[0];
          const nN = nodes[1];
          if (nP > 0) {
            bre[nP - 1] += gRe * amp;
            bim[nP - 1] += gIm * amp;
          }
          if (nN > 0) {
            bre[nN - 1] -= gRe * amp;
            bim[nN - 1] -= gIm * amp;
          }
          break;
        }
        case 'voltmeter':
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1e-7, 0);
          break;
        case 'relay': {
          const vCoil = Math.abs(nodeVal(dcX, nodes[0]) - nodeVal(dcX, nodes[1]));
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 1 / Math.max(10, p.coilResistance ?? 120), 0);
          stampComplexAdmittance(Are, Aim, nodes[2], nodes[3], 1 / (vCoil >= (p.vPullIn ?? 3.5) ? 0.05 : SWITCH_OFF_R), 0);
          break;
        }
        case 'ne555':
          // Exact DIP-8/SOP-8: 0:GND, 1:TRIG, 2:OUT, 3:RESET, 4:CTRL, 5:THRES, 6:DISCH, 7:VCC
          stampComplexAdmittance(Are, Aim, nodes[7], nodes[0], 1e-4, 0);
          stampComplexAdmittance(Are, Aim, nodes[7], nodes[4], 1 / 5000, 0);
          stampComplexAdmittance(Are, Aim, nodes[4], nodes[0], 1 / 10000, 0);
          stampComplexAdmittance(Are, Aim, nodes[7], nodes[3], 1 / 100000, 0);
          stampComplexAdmittance(Are, Aim, nodes[1], nodes[0], 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nodes[5], nodes[0], 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nodes[6], nodes[0], 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nodes[2], nodes[0], 1 / 40, 0);
          break;
        case 'capacitor':
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], 0, omega * Math.max(1e-15, p.capacitance ?? 1e-7));
          break;
        case 'inductor': {
          const br = layout.inductorBranch.get(comp.id)!;
          if (nodes[0] > 0) {
            Are[nodes[0] - 1][br] += 1;
            Are[br][nodes[0] - 1] += 1;
          }
          if (nodes[1] > 0) {
            Are[nodes[1] - 1][br] -= 1;
            Are[br][nodes[1] - 1] -= 1;
          }
          Are[br][br] -= Math.max(1e-4, p.dcr ?? 0.15);
          Aim[br][br] -= omega * Math.max(1e-12, p.inductance ?? 1e-5);
          break;
        }
        case 'vdc':
        case 'vac': {
          const br = layout.vSourceBranch.get(comp.id)!;
          if (nodes[0] > 0) {
            Are[nodes[0] - 1][br] += 1;
            Are[br][nodes[0] - 1] += 1;
          }
          if (nodes[1] > 0) {
            Are[nodes[1] - 1][br] -= 1;
            Are[br][nodes[1] - 1] -= 1;
          }
          if (comp.type === 'vac') {
            const mag = p.acMag ?? 1;
            const rad = ((p.acPhase ?? 0) * Math.PI) / 180;
            bre[br] = mag * Math.cos(rad);
            bim[br] = mag * Math.sin(rad);
          } else if (comp.id === firstVdcId) {
            bre[br] = 1;
            bim[br] = 0;
          }
          break;
        }
        case 'diode':
        case 'led': {
          const vd = nodeVal(dcX, nodes[0]) - nodeVal(dcX, nodes[1]);
          const ev = evalDiodeWithRs(
            vd,
            p.is ?? (comp.type === 'led' ? 1e-19 : 2.5e-9),
            p.n ?? (comp.type === 'led' ? 1.8 : 1.75),
            comp.type === 'led' ? 1.2 : 0.4,
          );
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], ev.gd, 0);
          break;
        }
        case 'zener': {
          const vd = nodeVal(dcX, nodes[0]) - nodeVal(dcX, nodes[1]);
          const ev = evalZenerWithRs(vd, p.is ?? 1e-12, p.n ?? 1.1, p.vz ?? 5.1, 2.0);
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], ev.gd, 0);
          break;
        }
        case 'nmos': {
          const vgs = nodeVal(dcX, nodes[0]) - nodeVal(dcX, nodes[2]);
          const vds = nodeVal(dcX, nodes[1]) - nodeVal(dcX, nodes[2]);
          const ev = evalNMOS(vgs, vds, p.vth ?? 1.2, p.kp ?? 2.0);
          stampComplexAdmittance(Are, Aim, nodes[1], nodes[2], ev.gds, 0);
          stampComplexVCCS(Are, Aim, nodes[1], nodes[2], nodes[0], nodes[2], ev.gm, 0);
          break;
        }
        case 'pmos': {
          const vsg = nodeVal(dcX, nodes[2]) - nodeVal(dcX, nodes[0]);
          const vsd = nodeVal(dcX, nodes[2]) - nodeVal(dcX, nodes[1]);
          const ev = evalNMOS(vsg, vsd, p.vth ?? 1.2, p.kp ?? 2.0);
          stampComplexAdmittance(Are, Aim, nodes[2], nodes[1], ev.gds, 0);
          stampComplexVCCS(Are, Aim, nodes[2], nodes[1], nodes[2], nodes[0], ev.gm, 0);
          break;
        }
        case 'npn': {
          const betaF = Math.max(10, p.beta ?? 160);
          const betaR = 2.0;
          const is = p.is ?? 1e-14;
          const be = evalShockley(nodeVal(dcX, nodes[0]) - nodeVal(dcX, nodes[2]), is, 1.05);
          const bc = evalShockley(nodeVal(dcX, nodes[0]) - nodeVal(dcX, nodes[1]), is, 1.05);
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[2], be.gd / betaF, 0);
          stampComplexAdmittance(Are, Aim, nodes[0], nodes[1], bc.gd / betaR, 0);
          stampComplexVCCS(Are, Aim, nodes[1], nodes[2], nodes[0], nodes[2], be.gd, 0);
          stampComplexVCCS(Are, Aim, nodes[2], nodes[1], nodes[0], nodes[1], bc.gd, 0);
          break;
        }
        case 'pnp': {
          const betaF = Math.max(10, p.beta ?? 160);
          const betaR = 2.0;
          const is = p.is ?? 1e-14;
          const eb = evalShockley(nodeVal(dcX, nodes[2]) - nodeVal(dcX, nodes[0]), is, 1.05);
          const cb = evalShockley(nodeVal(dcX, nodes[1]) - nodeVal(dcX, nodes[0]), is, 1.05);
          stampComplexAdmittance(Are, Aim, nodes[2], nodes[0], eb.gd / betaF, 0);
          stampComplexAdmittance(Are, Aim, nodes[1], nodes[0], cb.gd / betaR, 0);
          stampComplexVCCS(Are, Aim, nodes[2], nodes[1], nodes[2], nodes[0], eb.gd, 0);
          stampComplexVCCS(Are, Aim, nodes[1], nodes[2], nodes[1], nodes[0], cb.gd, 0);
          break;
        }
        case 'logic_not':
        case 'logic_buf':
          stampComplexAdmittance(Are, Aim, nodes[0], 0, 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nodes[1], 0, 1 / 40, 0);
          stampComplexAdmittance(Are, Aim, nodes[2], 0, 1e-5, 0);
          break;
        case 'logic_gate':
          stampComplexAdmittance(Are, Aim, nodes[0], 0, 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nodes[1], 0, 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nodes[2], 0, 1 / 40, 0);
          break;
        case 'opamp': {
          const nP = nodes[0];
          const nM = nodes[1];
          const nOut = nodes[2];
          if (nodes[3] !== undefined && nodes[3] > 0) {
            stampComplexAdmittance(Are, Aim, nodes[3], 0, 1e-6, 0);
          }
          if (nodes[4] !== undefined && nodes[4] > 0) {
            stampComplexAdmittance(Are, Aim, nodes[4], 0, 1e-6, 0);
          }
          stampComplexAdmittance(Are, Aim, nP, nM, 1 / OPAMP_RIN, 0);
          const aol = p.aol ?? 100000;
          const gbw = p.gbw ?? 1e6;
          const fp = Math.max(1, gbw / aol);
          // A(jf) = aol / (1 + j*(f/fp))
          const ratio = f / fp;
          const denom = 1 + ratio * ratio;
          const aRe = aol / denom;
          const aIm = (-aol * ratio) / denom;
          const gOut = 1 / OPAMP_ROUT;
          stampComplexAdmittance(Are, Aim, nOut, 0, gOut, 0);
          stampComplexVCCS(Are, Aim, 0, nOut, nP, nM, gOut * aRe, gOut * aIm);
          break;
        }
        case 'ldo': {
          const nIn = nodes[0];
          const nGnd = nodes[1];
          const nOut = nodes[2];
          const br = layout.ldoBranch.get(comp.id)!;
          const ev = evalLdoTarget(nodeVal(dcX, nIn) - nodeVal(dcX, nGnd), p.vOut ?? 3.3, p.vDrop ?? 1.1);
          if (nOut > 0) Are[nOut - 1][br] += 1;
          if (nIn > 0) Are[nIn - 1][br] -= 1;
          if (nOut > 0) Are[br][nOut - 1] += 1;
          if (nGnd > 0) Are[br][nGnd - 1] += ev.dVtarget_dVin - 1;
          if (nIn > 0) Are[br][nIn - 1] -= ev.dVtarget_dVin;
          Are[br][br] -= LDO_ROUT;
          break;
        }
        case 'dcdc': {
          const nIn = nodes[0];
          const nEn = nodes[1];
          const nOut = nodes[2];
          const nGnd = nodes[3];
          const br = layout.dcdcBranch.get(comp.id)!;
          const vInGnd = nodeVal(dcX, nIn) - nodeVal(dcX, nGnd);
          const vEnGnd = nodeVal(dcX, nEn) - nodeVal(dcX, nGnd);
          const enFactor = 0.5 * (1 + Math.tanh((vEnGnd - 1.0) * 6));
          const isBoost = (p.dcdcMode ?? 'buck') === 'boost';
          const vOutNom = p.vOut ?? 5.0;
          const eta = Math.min(0.98, Math.max(0.5, p.efficiency ?? 0.9));
          stampComplexAdmittance(Are, Aim, nIn, nEn, 1e-5, 0);
          stampComplexAdmittance(Are, Aim, nEn, nGnd, 1e-7, 0);
          stampComplexAdmittance(Are, Aim, nIn, nGnd, 1e-6, 0);
          let dVdVin = 0;
          let vTarget = 0;
          if (isBoost) {
            const uvlo = 0.5 * (1 + Math.tanh((vInGnd - 1.8) * 4));
            const spPass = softplus(vInGnd - vOutNom, 8);
            vTarget = (vOutNom + spPass.val) * uvlo * enFactor;
            dVdVin = spPass.deriv * uvlo * enFactor;
          } else {
            const ev = evalLdoTarget(vInGnd, vOutNom, p.vDrop ?? 0.3);
            vTarget = ev.vTarget * enFactor;
            dVdVin = ev.dVtarget_dVin * enFactor;
          }
          const kRatio =
            vInGnd > 1.0 && enFactor > 0.2
              ? Math.min(8, Math.max(0.05, vTarget / (eta * vInGnd)))
              : 0;
          const rOut = enFactor > 0.2 ? 0.08 : 50;
          if (nOut > 0) Are[nOut - 1][br] += 1;
          if (nIn > 0) Are[nIn - 1][br] -= kRatio;
          if (nGnd > 0) Are[nGnd - 1][br] += kRatio - 1;
          if (nOut > 0) Are[br][nOut - 1] += 1;
          if (nGnd > 0) Are[br][nGnd - 1] += dVdVin - 1;
          if (nIn > 0) Are[br][nIn - 1] -= dVdVin;
          Are[br][br] -= rOut;
          break;
        }
        case 'ic_generic': {
          const dpins = resolveDynamicIcPins(comp);
          const vccIdx = dpins.findIndex((dp) => dp.role === 'vcc');
          const gndIdx = dpins.findIndex((dp) => dp.role === 'gnd');
          const nGnd = gndIdx >= 0 ? (nodes[gndIdx] ?? 0) : 0;
          if (vccIdx >= 0 && gndIdx >= 0) {
            stampComplexAdmittance(Are, Aim, nodes[vccIdx] ?? 0, nGnd, 1e-4, 0);
          }
          for (const dp of dpins) {
            if (dp.index === vccIdx || dp.index === gndIdx) continue;
            const nPin = nodes[dp.index] ?? 0;
            const isOut = dp.role === 'out' || dp.role.endsWith('_out');
            stampComplexAdmittance(Are, Aim, nPin, nGnd, isOut ? 1 / 40 : 1e-6, 0);
          }
          break;
        }
      }
    }

    const sol = solveComplexLinearSystem(Are, Aim, bre, bim);
    for (let i = 0; i < probes.length; i++) {
      const nid = probes[i].nodeId;
      if (!sol || nid === 0) {
        magBuffers[i].push(-120);
        phaseBuffers[i].push(0);
      } else {
        const vr = sol.re[nid - 1] ?? 0;
        const vi = sol.im[nid - 1] ?? 0;
        const mag = Math.hypot(vr, vi);
        magBuffers[i].push(20 * Math.log10(Math.max(mag, 1e-8)));
        phaseBuffers[i].push((Math.atan2(vi, vr) * 180) / Math.PI);
      }
    }
  }

  const traces: ACTrace[] = probes.map((pr, idx) => {
    const magDb = magBuffers[idx];
    const phaseDeg = phaseBuffers[idx];
    const lowFreqGainDb = magDb[0] ?? 0;
    const targetDb = lowFreqGainDb - 3.0103;
    let cutoffHz: number | undefined;
    for (let i = 1; i < magDb.length; i++) {
      if (magDb[i - 1] >= targetDb && magDb[i] < targetDb) {
        const frac = (targetDb - magDb[i - 1]) / (magDb[i] - magDb[i - 1]);
        const logF = Math.log10(frequencies[i - 1]) + frac * (Math.log10(frequencies[i]) - Math.log10(frequencies[i - 1]));
        cutoffHz = Math.pow(10, logF);
        break;
      }
    }
    return {
      name: pr.name,
      color: pr.color,
      nodeId: pr.nodeId,
      magDb,
      phaseDeg,
      cutoffHz,
      lowFreqGainDb,
    };
  });

  return {
    ok: true,
    warnings,
    frequencies,
    traces,
  };
}
