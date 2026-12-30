import type {
  CircuitComponent,
  CircuitDocument,
  DCResult,
  SignalMeterStats,
  TransientResult,
  TransientTrace,
} from '../types/circuit';
import { CompiledNetlist, ProbeInfo, extractNetlist } from './netlist';
import {
  BranchLayout,
  CURRENT_TRACE_COLORS,
  NRWorkspace,
  TransientState,
  buildBranchLayout,
  buildDCResultFromSolution,
  createNRWorkspace,
  diagnoseSingularCircuit,
  getCurrentProbeShuntR,
  getPiezoEmf,
  nodeVal,
  selectCurrentTraceComponents,
  solveInitialOpampLatches,
  solveNewtonRaphson,
  solveWithSourceStepping,
  updateDynamicComponentStates,
} from './solver';
import { computeRms } from './signalAnalysis';

export interface LiveSimSnapshot {
  simTime: number;
  baseSimRate: number;
  dcSnapshot: DCResult;
  liveTranResult: TransientResult;
}

export interface LiveStepStats {
  substepsExecuted: number;
  substepsPlanned: number;
  budgetExceeded: boolean;
}

export const MAX_FRAME_BUDGET_MS = 8;

const MAX_SAMPLES = 240;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}
const MAX_METER_SAMPLES = 256;

function pushRing(buf: number[], value: number, maxLen = MAX_METER_SAMPLES) {
  if (!Number.isFinite(value)) return;
  buf.push(value);
  if (buf.length > maxLen) {
    buf.splice(0, buf.length - maxLen);
  }
}

function computeMeterStats(samples: number[] | undefined, minAcSpan: number): SignalMeterStats | undefined {
  if (!samples || samples.length === 0) return undefined;
  let sum = 0;
  let sumSq = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    sum += v;
    sumSq += v * v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const n = samples.length;
  const avg = sum / n;
  const rms = Math.sqrt(sumSq / n);
  const pp = max - min;
  const peak = Math.max(Math.abs(min), Math.abs(max));
  const absRef = Math.max(Math.abs(avg), rms);
  const isAc = n >= 6 && pp > Math.max(minAcSpan, absRef * 0.05);
  return { avg, rms, min, max, pp, peak, isAc };
}

function computeTopologySignature(doc: CircuitDocument): string {
  const comps = doc.components
    .map((c) => `${c.id}:${c.type}:${c.x},${c.y},${c.rotation},${c.flipX ? 1 : 0}`)
    .sort()
    .join('|');
  const wires = doc.wires
    .map((w) => `${w.id}:${w.points.map((p) => `${p.x},${p.y}`).join(';')}`)
    .sort()
    .join('|');
  return `${doc.id}##${comps}##${wires}`;
}

function computeBaseSimRate(net: CompiledNetlist): number {
  let maxVacFreq = 0;
  let hasNe555 = false;
  for (const { comp } of net.components) {
    if (comp.type === 'vac') {
      const f = Math.max(1e-3, comp.params.frequency ?? 1000);
      if (f > maxVacFreq) maxVacFreq = f;
    } else if (comp.type === 'ic_generic' && (comp.params.icOutMode ?? 'pwm') === 'pwm') {
      const f = Math.max(1, comp.params.icPwmFreq ?? 1000);
      if (f > maxVacFreq) maxVacFreq = f;
    } else if (comp.type === 'ne555') {
      hasNe555 = true;
    }
  }
  if (maxVacFreq > 0) {
    // 1 AC/PWM cycle takes ~2.2 seconds of wall time at 1x speed
    return 0.45 / maxVacFreq;
  }
  if (hasNe555) {
    const cap = net.components.find((c) => c.comp.type === 'capacitor');
    const cVal = Math.max(1e-10, cap?.comp.params.capacitance ?? 1e-7);
    const rs = net.components
      .filter((c) => c.comp.type === 'resistor')
      .map((c) => c.comp.params.resistance ?? 1000)
      .sort((a, b) => a - b);
    const estFreq =
      rs.length >= 2
        ? 1.44 / ((rs[0] + 2 * rs[1]) * cVal)
        : 1200;
    return 0.55 / Math.min(20000, Math.max(10, estFreq));
  }
  // DC circuits advance at 2 ms per real second for smooth RC transients and rolling scope
  return 0.002;
}

function resolveProbes(net: CompiledNetlist): ProbeInfo[] {
  if (net.probes.length > 0) return net.probes;
  return Array.from({ length: Math.min(4, net.nodeCount) }, (_, idx) => ({
    compId: `node-${idx + 1}`,
    name: `N${idx + 1}`,
    color: ['#38bdf8', '#22c55e', '#f59e0b', '#f43f5e'][idx % 4],
    nodeId: idx + 1,
  }));
}

export class LiveSimEngine {
  private net: CompiledNetlist | null = null;
  private layout: BranchLayout | null = null;
  private probes: ProbeInfo[] = [];
  private topologySig = '';
  private x: number[] = [];
  private capVoltages = new Map<string, number>();
  private capCurrents = new Map<string, number>();
  private indCurrents = new Map<string, number>();
  private indVoltages = new Map<string, number>();
  private vacPhases = new Map<string, number>();
  private piezoCapVoltages = new Map<string, number>();
  private piezoTapStart = new Map<string, number>();
  private piezoLastSeq = new Map<string, number>();
  private ne555Latch = new Map<string, boolean>();
  private relayClosed = new Map<string, boolean>();
  private schmittState = new Map<string, boolean>();
  private opampLatch = new Map<string, boolean>();
  private opampPrevOut = new Map<string, number>();
  private voltmeters: Array<{ comp: CircuitComponent; nodes: number[] }> = [];
  private currentComps: CircuitComponent[] = [];
  private simTime = 0;
  private baseSimRate = 0.002;
  private times: number[] = [];
  private traceBuffers: number[][] = [];
  private vmBuffers: number[][] = [];
  private currentBuffers: number[][] = [];
  private probeRings: number[][] = [];
  private compVRings = new Map<string, number[]>();
  private compIRings = new Map<string, number[]>();
  private compPRings = new Map<string, number[]>();
  private lastDC: DCResult | null = null;
  private lastOk = false;
  private lastError: string | undefined;
  private nrWorkspace: NRWorkspace = createNRWorkspace();
  private lastStepStats: LiveStepStats = {
    substepsExecuted: 0,
    substepsPlanned: 0,
    budgetExceeded: false,
  };

  getLastStepStats(): LiveStepStats {
    return { ...this.lastStepStats };
  }

  private resetMeterBuffers() {
    this.probeRings = this.probes.map(() => []);
    this.compVRings.clear();
    this.compIRings.clear();
    this.compPRings.clear();
  }

  private getRing(map: Map<string, number[]>, id: string): number[] {
    let arr = map.get(id);
    if (!arr) {
      arr = [];
      map.set(id, arr);
    }
    return arr;
  }

  private recordSubstepMeterSample(sol: number[]) {
    if (!this.net || !this.layout) return;
    for (let i = 0; i < this.probes.length; i++) {
      if (!this.probeRings[i]) this.probeRings[i] = [];
      pushRing(this.probeRings[i], nodeVal(sol, this.probes[i].nodeId));
    }
    for (const { comp, nodes } of this.net.components) {
      const p = comp.params;
      if (comp.type === 'voltmeter') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), v / 1e7);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs((v * v) / 1e7));
      } else if (comp.type === 'current_probe') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const iVal = v / getCurrentProbeShuntR(p);
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      } else if (comp.type === 'resistor') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const iVal = v / Math.max(1e-6, p.resistance ?? 1000);
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      } else if (comp.type === 'capacitor') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const iVal = this.capCurrents.get(comp.id) ?? 0;
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      } else if (comp.type === 'inductor') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const br = this.layout.inductorBranch.get(comp.id);
        const iVal = br !== undefined ? (sol[br] ?? 0) : 0;
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      } else if (comp.type === 'battery') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const rInt = Math.max(1e-3, p.internalResistance ?? 0.25);
        const iVal = ((p.voltage ?? 1.5) - v) / rInt;
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.max(0, v * iVal));
      } else if (comp.type === 'piezo') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const iVal = this.capCurrents.get(comp.id) ?? 0;
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      } else if (comp.type === 'vdc' || comp.type === 'vac') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const br = this.layout.vSourceBranch.get(comp.id);
        const iVal = br !== undefined ? -(sol[br] ?? 0) : 0;
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      } else if (comp.type === 'idc') {
        const v = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const iVal = p.current ?? 0.01;
        pushRing(this.getRing(this.compVRings, comp.id), v);
        pushRing(this.getRing(this.compIRings, comp.id), iVal);
        pushRing(this.getRing(this.compPRings, comp.id), Math.abs(v * iVal));
      }
    }
  }

  private recordFrameFallbackMeterSamples() {
    if (!this.lastDC) return;
    for (const tel of Object.values(this.lastDC.components)) {
      if (
        tel.type === 'voltmeter' ||
        tel.type === 'current_probe' ||
        tel.type === 'resistor' ||
        tel.type === 'capacitor' ||
        tel.type === 'inductor' ||
        tel.type === 'battery' ||
        tel.type === 'piezo' ||
        tel.type === 'vdc' ||
        tel.type === 'vac' ||
        tel.type === 'idc'
      ) {
        continue;
      }
      pushRing(this.getRing(this.compVRings, tel.id), tel.voltageDrop);
      pushRing(this.getRing(this.compIRings, tel.id), tel.current);
      pushRing(this.getRing(this.compPRings, tel.id), tel.power);
    }
  }

  syncDocument(doc: CircuitDocument, forceReset = false): LiveSimSnapshot {
    const sig = computeTopologySignature(doc);
    const topologyChanged = forceReset || !this.net || sig !== this.topologySig;

    const nextNet = extractNetlist(doc);
    const nextLayout = buildBranchLayout(nextNet);
    const nextProbes = resolveProbes(nextNet);
    this.net = nextNet;
    this.layout = nextLayout;
    this.probes = nextProbes;

    if (topologyChanged) {
      // ONLY compute baseSimRate on topology change or explicit reset so user frequency adjustments
      // immediately speed up or slow down the waveform on screen without being cancelled out!
      this.baseSimRate = computeBaseSimRate(nextNet);
      this.topologySig = sig;
      this.simTime = 0;
      this.capVoltages.clear();
      this.capCurrents.clear();
      this.indCurrents.clear();
      this.indVoltages.clear();
      this.vacPhases.clear();
      this.piezoCapVoltages.clear();
      this.piezoTapStart.clear();
      this.piezoLastSeq.clear();
      this.ne555Latch.clear();
      this.relayClosed.clear();
      this.schmittState.clear();
      this.opampLatch.clear();
      this.opampPrevOut.clear();
      for (const { comp } of nextNet.components) {
        if (comp.type === 'vac') this.vacPhases.set(comp.id, 0);
        if (comp.type === 'piezo') {
          this.piezoLastSeq.set(comp.id, comp.params.piezoTapSeq ?? 0);
        }
      }
      this.voltmeters = nextNet.components.filter((c) => c.comp.type === 'voltmeter');
      this.currentComps = selectCurrentTraceComponents(nextNet);
      this.times = [];
      this.traceBuffers = nextProbes.map(() => []);
      this.vmBuffers = this.voltmeters.map(() => []);
      this.currentBuffers = this.currentComps.map(() => []);
      this.resetMeterBuffers();

      if (nextNet.nodeCount === 0 && nextNet.components.length === 0) {
        this.x = [];
        this.lastOk = true;
        this.lastError = undefined;
        this.lastDC = {
          ok: true,
          converged: true,
          iterations: 0,
          warnings: ['画布为空，请从左侧立创元件库添加元件或选择经典电路模板。'],
          nodeVoltages: { 0: 0 },
          probeVoltages: {},
          components: {},
          pinKeyToNode: nextNet.pinKeyToNode,
          segments: [],
        };
      } else {
        const dcStart = solveInitialOpampLatches(
          nextNet,
          nextLayout,
          0,
          this.opampLatch,
          new Array<number>(nextLayout.totalSize).fill(0),
          this.nrWorkspace,
        );
        if (dcStart.ok) {
          this.x = dcStart.x.slice();
          this.lastOk = true;
          this.lastError = undefined;
          this.updateStoredStates(this.x, 0, false);
          this.lastDC = buildDCResultFromSolution(
            nextNet,
            nextLayout,
            this.x,
            dcStart.converged,
            dcStart.iterations,
            [],
            0,
            this.capCurrents,
            this.vacPhases,
            this.ne555Latch,
            this.relayClosed,
            this.schmittState,
            this.opampLatch,
          );
          this.recordSubstepMeterSample(this.x);
          this.recordFrameFallbackMeterSamples();
          this.recordSample();
        } else {
          const diag = diagnoseSingularCircuit(nextNet);
          this.lastOk = false;
          this.lastError = diag.message;
          this.lastDC = {
            ok: false,
            converged: false,
            iterations: dcStart.iterations,
            warnings: nextNet.warnings,
            error: diag.message,
            conflictComponentIds: diag.conflictIds,
            nodeVoltages: { 0: 0 },
            probeVoltages: {},
            components: {},
            pinKeyToNode: nextNet.pinKeyToNode,
            segments: [],
          };
        }
      }
    } else if (this.lastOk && this.x.length === nextLayout.totalSize) {
      // Pure parameter tweak (e.g., switch toggle, pot drag, frequency/waveform change, piezo tap)
      let onlyPiezoTap = false;
      for (const { comp } of nextNet.components) {
        if (comp.type === 'piezo') {
          const seq = comp.params.piezoTapSeq ?? 0;
          const prevSeq = this.piezoLastSeq.get(comp.id) ?? 0;
          if (seq > prevSeq) {
            this.piezoTapStart.set(comp.id, this.simTime);
            this.piezoLastSeq.set(comp.id, seq);
            onlyPiezoTap = true;
          }
        }
      }
      if (!onlyPiezoTap) {
        this.resetMeterBuffers();
      }
      const state: TransientState = {
        dt: Math.max(1e-7, this.baseSimRate * 0.005),
        prevX: this.x,
        capVoltages: this.capVoltages,
        capCurrents: this.capCurrents,
        indCurrents: this.indCurrents,
        indVoltages: this.indVoltages,
        piezoCapVoltages: this.piezoCapVoltages,
        piezoTapStart: this.piezoTapStart,
        vacPhases: this.vacPhases,
        ne555Latch: this.ne555Latch,
        relayClosed: this.relayClosed,
        schmittState: this.schmittState,
        opampLatch: this.opampLatch,
        opampPrevOut: this.opampPrevOut,
      };
      let stepRes = solveNewtonRaphson(
        nextNet,
        nextLayout,
        this.simTime,
        1.0,
        this.x,
        state,
        60,
        1e-6,
        this.nrWorkspace,
      );
      if (!stepRes.ok || !stepRes.converged) {
        const retry = solveWithSourceStepping(nextNet, nextLayout, this.simTime, this.x, state, this.nrWorkspace);
        if (retry.ok) stepRes = retry;
      }
      if (stepRes.ok) {
        this.x = stepRes.x;
        this.updateStoredStates(this.x, state.dt, true);
        this.lastDC = buildDCResultFromSolution(
          nextNet,
          nextLayout,
          this.x,
          stepRes.converged,
          stepRes.iterations,
          [],
          this.simTime,
          this.capCurrents,
          this.vacPhases,
          this.ne555Latch,
          this.relayClosed,
          this.schmittState,
          this.opampLatch,
        );
        this.recordSubstepMeterSample(this.x);
        this.recordFrameFallbackMeterSamples();
      }
    }

    return this.getSnapshot();
  }

  private updateStoredStates(sol: number[], dt: number, computeCapCurrent: boolean) {
    if (!this.net || !this.layout) return;
    for (const { comp, nodes } of this.net.components) {
      if (comp.type === 'capacitor') {
        const vNew = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
        const vPrev = this.capVoltages.get(comp.id) ?? vNew;
        if (computeCapCurrent && dt > 0) {
          const c = Math.max(1e-15, comp.params.capacitance ?? 1e-7);
          const hasPrevI = this.capCurrents.has(comp.id);
          const theta = hasPrevI ? 0.55 : 1.0;
          const iPrev = hasPrevI ? (this.capCurrents.get(comp.id) ?? 0) : 0;
          this.capCurrents.set(comp.id, (c * (vNew - vPrev)) / (theta * dt) - ((1 - theta) / theta) * iPrev);
        } else {
          this.capCurrents.set(comp.id, 0);
        }
        this.capVoltages.set(comp.id, vNew);
      } else if (comp.type === 'inductor') {
        const br = this.layout.inductorBranch.get(comp.id)!;
        const iNew = sol[br] ?? 0;
        const dcr = Math.max(1e-4, comp.params.dcr ?? 0.15);
        this.indCurrents.set(comp.id, iNew);
        this.indVoltages.set(comp.id, nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]) - dcr * iNew);
      } else if (comp.type === 'opamp') {
        this.opampPrevOut.set(comp.id, nodeVal(sol, nodes[2]));
      } else if (comp.type === 'piezo') {
        if (computeCapCurrent && dt > 0) {
          const rS = Math.max(1, comp.params.internalResistance ?? 1000);
          const cP = Math.max(1e-12, comp.params.capacitance ?? 22e-9);
          const gEq = 1 / (rS + dt / cP);
          const vCapPrev = this.piezoCapVoltages.get(comp.id) ?? 0;
          const tapStart = this.piezoTapStart.get(comp.id);
          const tapAge = tapStart !== undefined ? this.simTime - tapStart : undefined;
          const vEmf = getPiezoEmf(comp, this.simTime, tapAge);
          const vTerm = nodeVal(sol, nodes[0]) - nodeVal(sol, nodes[1]);
          const iPiezo = gEq * (vTerm - (vEmf + vCapPrev));
          this.capCurrents.set(comp.id, iPiezo);
          this.piezoCapVoltages.set(comp.id, vCapPrev + (dt / cP) * iPiezo);
        } else {
          this.capCurrents.set(comp.id, 0);
        }
      }
    }
    updateDynamicComponentStates(
      this.net,
      sol,
      this.ne555Latch,
      this.relayClosed,
      this.schmittState,
      this.opampLatch,
    );
  }

  private recordSample() {
    this.times.push(this.simTime);
    for (let i = 0; i < this.probes.length; i++) {
      if (!this.traceBuffers[i]) this.traceBuffers[i] = [];
      this.traceBuffers[i].push(nodeVal(this.x, this.probes[i].nodeId));
    }
    for (let i = 0; i < this.voltmeters.length; i++) {
      if (!this.vmBuffers[i]) this.vmBuffers[i] = [];
      const vm = this.voltmeters[i];
      this.vmBuffers[i].push(nodeVal(this.x, vm.nodes[0]) - nodeVal(this.x, vm.nodes[1]));
    }
    for (let i = 0; i < this.currentComps.length; i++) {
      if (!this.currentBuffers[i]) this.currentBuffers[i] = [];
      const comp = this.currentComps[i];
      const tel = this.lastDC?.components[comp.id];
      this.currentBuffers[i].push(tel?.current ?? 0);
    }
    if (this.times.length > MAX_SAMPLES) {
      const excess = this.times.length - MAX_SAMPLES;
      this.times.splice(0, excess);
      for (let i = 0; i < this.traceBuffers.length; i++) {
        this.traceBuffers[i].splice(0, excess);
      }
      for (let i = 0; i < this.vmBuffers.length; i++) {
        this.vmBuffers[i].splice(0, excess);
      }
      for (let i = 0; i < this.currentBuffers.length; i++) {
        this.currentBuffers[i].splice(0, excess);
      }
    }
  }

  step(realDeltaSec: number, speedMultiplier = 1, budgetMs = MAX_FRAME_BUDGET_MS): LiveSimSnapshot {
    if (!this.net || !this.layout || !this.lastOk || this.net.components.length === 0) {
      this.lastStepStats = { substepsExecuted: 0, substepsPlanned: 0, budgetExceeded: false };
      return this.getSnapshot();
    }

    const clampedReal = Math.min(0.05, Math.max(0.001, realDeltaSec));
    const totalDt = clampedReal * this.baseSimRate * Math.max(0.05, speedMultiplier);

    let maxVacFreq = 0;
    for (const { comp } of this.net.components) {
      if (comp.type === 'vac') {
        const mult = comp.params.waveform === 'noisy_sine' ? 6 : 1;
        const f = Math.max(1e-3, comp.params.frequency ?? 1000) * mult;
        if (f > maxVacFreq) maxVacFreq = f;
      } else if (comp.type === 'ic_generic' && (comp.params.icOutMode ?? 'pwm') === 'pwm') {
        const f = Math.max(1, comp.params.icPwmFreq ?? 1000);
        if (f > maxVacFreq) maxVacFreq = f;
      } else if (comp.type === 'ne555') {
        const f = 0.55 / Math.max(1e-6, this.baseSimRate);
        if (f > maxVacFreq) maxVacFreq = f;
      } else if (comp.type === 'piezo') {
        const f = Math.max(200, comp.params.frequency ?? 4000);
        if (f > maxVacFreq) maxVacFreq = f;
      }
    }
    const substeps = Math.min(48, Math.max(3, Math.ceil(totalDt * maxVacFreq * 16)));
    const dt = totalDt / substeps;
    let lastConverged = true;
    let lastIters = 1;
    const frameStart = nowMs();
    let executed = 0;
    let budgetExceeded = false;

    const state: TransientState = {
      dt,
      prevX: this.x,
      capVoltages: this.capVoltages,
      capCurrents: this.capCurrents,
      indCurrents: this.indCurrents,
      indVoltages: this.indVoltages,
      piezoCapVoltages: this.piezoCapVoltages,
      piezoTapStart: this.piezoTapStart,
      vacPhases: this.vacPhases,
      ne555Latch: this.ne555Latch,
      relayClosed: this.relayClosed,
      schmittState: this.schmittState,
      opampLatch: this.opampLatch,
      opampPrevOut: this.opampPrevOut,
    };

    for (let s = 0; s < substeps; s++) {
      if (s > 0 && nowMs() - frameStart >= budgetMs) {
        budgetExceeded = true;
        break;
      }
      const nextT = this.simTime + dt;
      for (const { comp } of this.net.components) {
        if (comp.type === 'vac') {
          const freq = Math.max(1e-6, comp.params.frequency ?? 1000);
          const prevPhase = this.vacPhases.get(comp.id) ?? 0;
          this.vacPhases.set(comp.id, prevPhase + 2 * Math.PI * freq * dt);
        }
      }
      state.prevX = this.x;
      let res = solveNewtonRaphson(this.net, this.layout, nextT, 1.0, this.x, state, 55, 1e-5, this.nrWorkspace);
      if (!res.ok || !res.converged) {
        const retry = solveWithSourceStepping(this.net, this.layout, nextT, this.x, state, this.nrWorkspace);
        if (retry.ok) res = retry;
      }
      executed++;
      if (res.ok) {
        this.x = res.x;
        this.simTime = nextT;
        lastConverged = res.converged;
        lastIters = res.iterations;
        this.updateStoredStates(this.x, dt, true);
        this.recordSubstepMeterSample(this.x);
      }
    }

    this.lastStepStats = {
      substepsExecuted: executed,
      substepsPlanned: substeps,
      budgetExceeded,
    };

    this.lastDC = buildDCResultFromSolution(
      this.net,
      this.layout,
      this.x,
      lastConverged,
      lastIters,
      [],
      this.simTime,
      this.capCurrents,
      this.vacPhases,
      this.ne555Latch,
      this.relayClosed,
      this.schmittState,
      this.opampLatch,
    );
    this.recordFrameFallbackMeterSamples();
    this.recordSample();
    return this.getSnapshot();
  }

  getSnapshot(): LiveSimSnapshot {
    const mkTrace = (name: string, color: string, nodeId: number, raw: number[], unit: 'V' | 'A'): TransientTrace => {
      const values = raw.slice();
      let min = Infinity;
      let max = -Infinity;
      let sum = 0;
      for (const v of values) {
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
      }
      if (!Number.isFinite(min)) min = 0;
      if (!Number.isFinite(max)) max = 0;
      return {
        name,
        color,
        nodeId,
        values,
        stats: {
          min,
          max,
          vpp: max - min,
          avg: values.length > 0 ? sum / values.length : 0,
        },
        unit,
        rms: computeRms(values),
      };
    };

    const traces: TransientTrace[] = [
      ...this.probes.map((pr, idx) => mkTrace(pr.name, pr.color, pr.nodeId, this.traceBuffers[idx] ?? [], 'V')),
      ...this.voltmeters.map((vm, idx) =>
        mkTrace(
          vm.comp.params.probeName || vm.comp.designator,
          vm.comp.params.probeColor || '#a855f7',
          -1,
          this.vmBuffers[idx] ?? [],
          'V',
        ),
      ),
    ];

    const currentTraces: TransientTrace[] = this.currentComps.map((comp, idx) =>
      mkTrace(
        comp.type === 'current_probe' ? comp.params.probeName || comp.designator : `I(${comp.designator})`,
        comp.type === 'current_probe'
          ? comp.params.probeColor || '#fb7185'
          : CURRENT_TRACE_COLORS[idx % CURRENT_TRACE_COLORS.length],
        -1,
        this.currentBuffers[idx] ?? [],
        'A',
      ),
    );

    const liveTranResult: TransientResult = {
      ok: this.lastOk,
      warnings: this.net?.warnings ?? [],
      error: this.lastError,
      times: this.times.slice(),
      traces,
      currentTraces,
    };

    const baseDC: DCResult = this.lastDC ?? {
      ok: false,
      converged: false,
      iterations: 0,
      warnings: [],
      error: '仿真未初始化',
      nodeVoltages: { 0: 0 },
      probeVoltages: {},
      components: {},
      pinKeyToNode: {},
      segments: [],
    };

    const probeStats: Record<string, SignalMeterStats> = {};
    const probeStatsById: Record<string, SignalMeterStats> = {};
    const probeVoltagesById: Record<string, number> = {};
    const probeNamesById: Record<string, string> = {};
    for (let i = 0; i < this.probes.length; i++) {
      const pr = this.probes[i];
      const vNow = nodeVal(this.x, pr.nodeId);
      probeVoltagesById[pr.compId] = vNow;
      probeNamesById[pr.compId] = pr.name;
      const st = computeMeterStats(this.probeRings[i], 0.02);
      if (st) {
        probeStats[pr.name] = st;
        probeStatsById[pr.compId] = st;
      }
    }

    const componentsWithStats: DCResult['components'] = {};
    for (const [id, tel] of Object.entries(baseDC.components)) {
      const vStats = computeMeterStats(this.compVRings.get(id), 0.02);
      const iStats = computeMeterStats(this.compIRings.get(id), 1e-9);
      const pArr = this.compPRings.get(id);
      let pAvg: number | undefined;
      if (pArr && pArr.length > 0) {
        let sum = 0;
        for (let k = 0; k < pArr.length; k++) sum += pArr[k];
        pAvg = sum / pArr.length;
      }
      componentsWithStats[id] = {
        ...tel,
        ...(vStats ? { vStats } : {}),
        ...(iStats ? { iStats } : {}),
        ...(pAvg !== undefined ? { pAvg } : {}),
      };
    }

    const dcSnapshot: DCResult = {
      ...baseDC,
      probeVoltagesById,
      probeNamesById,
      probeStats,
      probeStatsById,
      components: componentsWithStats,
    };

    return {
      simTime: this.simTime,
      baseSimRate: this.baseSimRate,
      dcSnapshot,
      liveTranResult,
    };
  }
}
