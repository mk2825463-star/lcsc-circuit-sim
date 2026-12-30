import type { CircuitComponent, CircuitDocument } from '../types/circuit';
import { getAllPinWorldPositions, pointKey } from './pins';
import { resolveDynamicIcPins } from '../data/pinouts';

export interface WireSegment {
  wireId: string;
  segIndex: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  nodeId: number;
}

export interface CompiledComponent {
  comp: CircuitComponent;
  nodes: number[]; // nodeId for each pin index (0 = GND)
}

export interface ProbeInfo {
  compId: string;
  name: string;
  color: string;
  nodeId: number;
}

export interface CompiledNetlist {
  nodeCount: number; // number of non-ground nodes (indexed 1..nodeCount)
  components: CompiledComponent[];
  probes: ProbeInfo[];
  pinKeyToNode: Record<string, number>;
  segments: WireSegment[];
  junctions: Array<{ x: number; y: number; nodeId: number }>;
  warnings: string[];
  hasGround: boolean;
}

class UnionFind {
  private parent = new Map<string, string>();

  add(key: string) {
    if (!this.parent.has(key)) this.parent.set(key, key);
  }

  find(key: string): string {
    this.add(key);
    let root = key;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root)!;
    }
    let curr = key;
    while (curr !== root) {
      const next = this.parent.get(curr)!;
      this.parent.set(curr, root);
      curr = next;
    }
    return root;
  }

  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }

  keys(): string[] {
    return Array.from(this.parent.keys());
  }
}

function pointOnSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): boolean {
  const minX = Math.min(x1, x2) - 1;
  const maxX = Math.max(x1, x2) + 1;
  const minY = Math.min(y1, y2) - 1;
  const maxY = Math.max(y1, y2) + 1;
  if (px < minX || px > maxX || py < minY || py > maxY) return false;
  const cross = (py - y1) * (x2 - x1) - (px - x1) * (y2 - y1);
  return Math.abs(cross) <= 1;
}

export function extractNetlist(doc: CircuitDocument): CompiledNetlist {
  const uf = new UnionFind();
  const warnings: string[] = [];

  // 1. Register all component pin coordinates
  const compPins = doc.components.map((comp) => ({
    comp,
    pins: getAllPinWorldPositions(comp),
  }));

  const allPoints: Array<{ x: number; y: number; key: string }> = [];
  const seenPointKeys = new Set<string>();

  const registerPoint = (x: number, y: number) => {
    const rx = Math.round(x);
    const ry = Math.round(y);
    const key = pointKey(rx, ry);
    uf.add(key);
    if (!seenPointKeys.has(key)) {
      seenPointKeys.add(key);
      allPoints.push({ x: rx, y: ry, key });
    }
    return key;
  };

  for (const { pins } of compPins) {
    for (const p of pins) {
      registerPoint(p.x, p.y);
    }
  }

  // 2. Register all wire vertices and connect consecutive vertices
  const rawSegments: Array<{ wireId: string; segIndex: number; x1: number; y1: number; x2: number; y2: number; k1: string }> = [];
  for (const wire of doc.wires) {
    for (let i = 0; i < wire.points.length; i++) {
      const pt = wire.points[i];
      const k = registerPoint(pt.x, pt.y);
      if (i > 0) {
        const prev = wire.points[i - 1];
        const kPrev = pointKey(prev.x, prev.y);
        uf.union(kPrev, k);
        rawSegments.push({
          wireId: wire.id,
          segIndex: i - 1,
          x1: Math.round(prev.x),
          y1: Math.round(prev.y),
          x2: Math.round(pt.x),
          y2: Math.round(pt.y),
          k1: kPrev,
        });
      }
    }
  }

  // 3. T-junction / mid-segment snap: if any registered pin or wire vertex lies strictly on a wire segment, merge them
  for (const seg of rawSegments) {
    for (const pt of allPoints) {
      if (pointOnSegment(pt.x, pt.y, seg.x1, seg.y1, seg.x2, seg.y2)) {
        uf.union(seg.k1, pt.key);
      }
    }
  }

  // 3b. Union all net_label pins sharing the same normalized netName (wireless connection)
  const netLabelBuckets = new Map<string, string[]>();
  for (const { comp, pins } of compPins) {
    if (comp.type === 'net_label' && pins.length > 0) {
      const name = (comp.params.netName || comp.designator || 'NET').trim().toUpperCase();
      const k = pointKey(pins[0].x, pins[0].y);
      const bucket = netLabelBuckets.get(name);
      if (bucket) bucket.push(k);
      else netLabelBuckets.set(name, [k]);
    }
  }
  for (const keys of netLabelBuckets.values()) {
    for (let i = 1; i < keys.length; i++) {
      uf.union(keys[0], keys[i]);
    }
  }

  // 4. Determine ground root(s)
  const groundRoots = new Set<string>();
  for (const { comp, pins } of compPins) {
    if (comp.type === 'ground' && pins.length > 0) {
      groundRoots.add(uf.find(pointKey(pins[0].x, pins[0].y)));
    } else if (comp.type === 'net_label' && pins.length > 0) {
      const name = (comp.params.netName || comp.designator || '').trim().toUpperCase();
      if (name === 'GND' || name === '0V') {
        groundRoots.add(uf.find(pointKey(pins[0].x, pins[0].y)));
      }
    }
  }

  const hasGround = groundRoots.size > 0;
  if (!hasGround) {
    const firstSource = compPins.find(
      ({ comp }) => comp.type === 'vdc' || comp.type === 'vac' || comp.type === 'battery' || comp.type === 'piezo',
    );
    if (firstSource && firstSource.pins[1]) {
      groundRoots.add(uf.find(pointKey(firstSource.pins[1].x, firstSource.pins[1].y)));
      warnings.push('未检测到 GND 接地符号，已自动将首个电压源负极作为 0V 参考点。');
    } else if (allPoints.length > 0) {
      groundRoots.add(uf.find(allPoints[0].key));
      warnings.push('未检测到 GND 接地符号，请添加参考地以获得准确电位。');
    }
  }

  // 5. Assign contiguous integer node IDs (0 = ground)
  const rootToNode = new Map<string, number>();
  let nextNodeId = 1;
  for (const key of uf.keys()) {
    const root = uf.find(key);
    if (groundRoots.has(root)) {
      rootToNode.set(root, 0);
    } else if (!rootToNode.has(root)) {
      rootToNode.set(root, nextNodeId++);
    }
  }

  const pinKeyToNode: Record<string, number> = {};
  for (const key of uf.keys()) {
    pinKeyToNode[key] = rootToNode.get(uf.find(key)) ?? 0;
  }

  const compiledComponents: CompiledComponent[] = [];
  const probes: ProbeInfo[] = [];

  for (const { comp, pins } of compPins) {
    const nodes = pins.map((p) => pinKeyToNode[pointKey(p.x, p.y)] ?? 0);
    if (comp.type === 'probe') {
      probes.push({
        compId: comp.id,
        name: comp.params.probeName || comp.designator,
        color: comp.params.probeColor || '#38bdf8',
        nodeId: nodes[0] ?? 0,
      });
    } else if (comp.type !== 'ground' && comp.type !== 'net_label') {
      compiledComponents.push({ comp, nodes });
    }
  }

  // Ensure unique probe names
  const nameCount = new Map<string, number>();
  for (const pr of probes) {
    const c = nameCount.get(pr.name) ?? 0;
    nameCount.set(pr.name, c + 1);
    if (c > 0) pr.name = `${pr.name}_${c + 1}`;
  }

  const segments: WireSegment[] = rawSegments.map((seg) => ({
    wireId: seg.wireId,
    segIndex: seg.segIndex,
    x1: seg.x1,
    y1: seg.y1,
    x2: seg.x2,
    y2: seg.y2,
    nodeId: pinKeyToNode[seg.k1] ?? 0,
  }));

  // 6. Compute visual junction dots (>= 3 wire endpoints or pin+mid-segment contacts)
  const degreeMap = new Map<string, { x: number; y: number; count: number; nodeId: number }>();
  const bump = (x: number, y: number, nodeId: number) => {
    const key = pointKey(x, y);
    const entry = degreeMap.get(key);
    if (entry) {
      entry.count += 1;
    } else {
      degreeMap.set(key, { x: Math.round(x), y: Math.round(y), count: 1, nodeId });
    }
  };
  for (const seg of segments) {
    bump(seg.x1, seg.y1, seg.nodeId);
    bump(seg.x2, seg.y2, seg.nodeId);
  }
  // Detect wire-to-wire T-junctions where a wire endpoint lies strictly inside another wire segment
  const seenWirePts = new Set<string>();
  for (const seg of segments) {
    const ends: Array<[number, number]> = [
      [seg.x1, seg.y1],
      [seg.x2, seg.y2],
    ];
    for (const [px, py] of ends) {
      const k = pointKey(px, py);
      if (seenWirePts.has(k)) continue;
      seenWirePts.add(k);
      const nId = pinKeyToNode[k] ?? 0;
      const touchingOtherMid = segments.some(
        (s) =>
          (s.x1 !== px || s.y1 !== py) &&
          (s.x2 !== px || s.y2 !== py) &&
          pointOnSegment(px, py, s.x1, s.y1, s.x2, s.y2),
      );
      if (touchingOtherMid) {
        bump(px, py, nId);
        bump(px, py, nId);
      }
    }
  }
  for (const { comp, pins } of compPins) {
    if (comp.type === 'ground' || comp.type === 'net_label') continue;
    for (const p of pins) {
      const k = pointKey(p.x, p.y);
      const nId = pinKeyToNode[k] ?? 0;
      const touchingSeg = segments.some(
        (s) =>
          (s.x1 !== p.x || s.y1 !== p.y) &&
          (s.x2 !== p.x || s.y2 !== p.y) &&
          pointOnSegment(p.x, p.y, s.x1, s.y1, s.x2, s.y2),
      );
      if (touchingSeg) {
        bump(p.x, p.y, nId);
        bump(p.x, p.y, nId);
      }
    }
  }
  const junctions = Array.from(degreeMap.values())
    .filter((d) => d.count >= 3)
    .map(({ x, y, nodeId }) => ({ x, y, nodeId }));

  return {
    nodeCount: nextNodeId - 1,
    components: compiledComponents,
    probes,
    pinKeyToNode,
    segments,
    junctions,
    warnings,
    hasGround,
  };
}

export function generateSpiceNetlist(doc: CircuitDocument): string {
  const net = extractNetlist(doc);
  const lines: string[] = [
    `* 电路仿真工坊 · Circuit Studio`,
    `* 电路名称: ${doc.name}`,
    `* 导出时间: ${new Date().toISOString()}`,
    '',
  ];

  const models = new Set<string>();
  const subckts = new Map<string, string[]>();
  const nName = (n: number) => (n === 0 ? '0' : `N${n}`);

  for (const { comp, nodes } of net.components) {
    const lcscComment = comp.lcsc?.lcscCode && !comp.lcsc.lcscCode.startsWith('VIRTUAL')
      ? ` ; LCSC ${comp.lcsc.lcscCode} (${comp.lcsc.mpn})`
      : '';
    const p = comp.params;
    switch (comp.type) {
      case 'resistor':
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${p.resistance ?? 1000}${lcscComment}`);
        break;
      case 'potentiometer': {
        const rTot = Math.max(10, p.resistance ?? 10000);
        const w = Math.min(0.99, Math.max(0.01, p.wiper ?? 0.5));
        lines.push(`${comp.designator}_A ${nName(nodes[0])} ${nName(nodes[1])} ${(rTot * w).toFixed(2)}${lcscComment}`);
        lines.push(`${comp.designator}_B ${nName(nodes[1])} ${nName(nodes[2])} ${(rTot * (1 - w)).toFixed(2)}`);
        break;
      }
      case 'capacitor':
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${p.capacitance ?? 1e-7}${lcscComment}`);
        break;
      case 'inductor':
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${p.inductance ?? 1e-5}${lcscComment}`);
        break;
      case 'switch':
      case 'pushbutton':
        lines.push(`R_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${p.closed ? '0.02' : '1e9'}${lcscComment}`);
        break;
      case 'buzzer':
        lines.push(`R_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${Math.max(4, p.resistance ?? 32)}${lcscComment} ; BUZZER`);
        break;
      case 'current_probe':
        lines.push(
          `R_${comp.designator}_SHUNT ${nName(nodes[0])} ${nName(nodes[1])} ${p.shuntMode === 'low_power' ? '1' : '0.01'} ; CURRENT PROBE (${p.shuntMode === 'low_power' ? 'LOW POWER' : 'STD'})`,
        );
        break;
      case 'voltmeter':
        lines.push(`R_${comp.designator}_VM ${nName(nodes[0])} ${nName(nodes[1])} 1e7 ; VOLTMETER`);
        break;
      case 'relay':
        lines.push(`R_${comp.designator}_COIL ${nName(nodes[0])} ${nName(nodes[1])} ${Math.max(10, p.coilResistance ?? 120)}${lcscComment}`);
        lines.push(`* ${comp.designator} CONTACT (COM=${nName(nodes[2])}, NO=${nName(nodes[3])}, VpullIn=${p.vPullIn ?? 3.5}V)`);
        break;
      case 'ne555':
        lines.push(`* ${comp.designator} NE555 DIP-8/SOP-8 (1:GND=${nName(nodes[0])}, 2:TRIG=${nName(nodes[1])}, 3:OUT=${nName(nodes[2])}, 4:RESET=${nName(nodes[3])}, 5:CTRL=${nName(nodes[4])}, 6:THRES=${nName(nodes[5])}, 7:DISCH=${nName(nodes[6])}, 8:VCC=${nName(nodes[7])})${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} ${nName(nodes[3])} ${nName(nodes[4])} ${nName(nodes[5])} ${nName(nodes[6])} ${nName(nodes[7])} NE555_BEHAV`);
        subckts.set('NE555_BEHAV', [
          '.subckt NE555_BEHAV GND TRIG OUT RESET CTRL THRES DISCH VCC',
          'R_TOP VCC CTRL 5k',
          'R_BOT CTRL GND 10k',
          'R_RST VCC RESET 100k',
          'R_OUT OUT GND 10k',
          '.ends NE555_BEHAV',
        ]);
        break;
      case 'vdc':
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} DC ${p.voltage ?? 5}`);
        break;
      case 'vac':
        lines.push(
          `${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} DC ${p.voltage ?? 0} AC ${p.acMag ?? 1} ${p.acPhase ?? 0} SIN(${p.voltage ?? 0} ${p.amplitude ?? 1} ${p.frequency ?? 1000})`,
        );
        break;
      case 'idc':
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} DC ${p.current ?? 0.01}`);
        break;
      case 'battery':
        lines.push(`* ${comp.designator} Battery (${p.voltage ?? 1.5}V, Rint=${p.internalResistance ?? 0.25}Ω, ${p.capacityMah ?? 2000}mAh)`);
        lines.push(`V_${comp.designator}_OC N_${comp.designator}_OC ${nName(nodes[1])} DC ${p.voltage ?? 1.5}`);
        lines.push(`R_${comp.designator}_INT N_${comp.designator}_OC ${nName(nodes[0])} ${Math.max(1e-3, p.internalResistance ?? 0.25)}`);
        break;
      case 'piezo':
        lines.push(`* ${comp.designator} Piezo (${p.amplitude ?? 0.05}V @ ${p.frequency ?? 4000}Hz, Cp=${p.capacitance ?? 22e-9}F, Rs=${p.internalResistance ?? 1000}Ω)`);
        lines.push(`V_${comp.designator}_EMF N_${comp.designator}_1 ${nName(nodes[1])} SIN(0 ${p.amplitude ?? 0.05} ${p.frequency ?? 4000})`);
        lines.push(`R_${comp.designator}_S N_${comp.designator}_1 N_${comp.designator}_2 ${Math.max(1, p.internalResistance ?? 1000)}`);
        lines.push(`C_${comp.designator}_P N_${comp.designator}_2 ${nName(nodes[0])} ${Math.max(1e-12, p.capacitance ?? 22e-9)}`);
        break;
      case 'diode': {
        const m = `D_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${m}${lcscComment}`);
        models.add(`.model ${m} D(Is=${p.is ?? 2.5e-9} N=${p.n ?? 1.75} Rs=0.5)`);
        break;
      }
      case 'led': {
        const m = `LED_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${m}${lcscComment}`);
        models.add(`.model ${m} D(Is=${p.is ?? 1e-19} N=${p.n ?? 1.8} Rs=1.0)`);
        break;
      }
      case 'zener': {
        const m = `DZ_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${m}${lcscComment}`);
        models.add(`.model ${m} D(Is=${p.is ?? 1e-12} N=${p.n ?? 1.1} Bv=${p.vz ?? 5.1} Ibv=5m)`);
        break;
      }
      case 'nmos': {
        const m = `NMOS_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[1])} ${nName(nodes[0])} ${nName(nodes[2])} ${nName(nodes[2])} ${m}${lcscComment}`);
        models.add(`.model ${m} NMOS(Level=1 Vto=${p.vth ?? 1.2} Kp=${p.kp ?? 2.0} Lambda=0.01)`);
        break;
      }
      case 'pmos': {
        const m = `PMOS_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[1])} ${nName(nodes[0])} ${nName(nodes[2])} ${nName(nodes[2])} ${m}${lcscComment}`);
        models.add(`.model ${m} PMOS(Level=1 Vto=-${p.vth ?? 1.2} Kp=${p.kp ?? 2.0} Lambda=0.01)`);
        break;
      }
      case 'npn': {
        const m = `NPN_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[1])} ${nName(nodes[0])} ${nName(nodes[2])} ${m}${lcscComment}`);
        models.add(`.model ${m} NPN(Is=${p.is ?? 1e-14} Bf=${p.beta ?? 160})`);
        break;
      }
      case 'pnp': {
        const m = `PNP_${comp.designator}`;
        lines.push(`${comp.designator} ${nName(nodes[1])} ${nName(nodes[0])} ${nName(nodes[2])} ${m}${lcscComment}`);
        models.add(`.model ${m} PNP(Is=${p.is ?? 1e-14} Bf=${p.beta ?? 160})`);
        break;
      }
      case 'opamp':
        lines.push(`* ${comp.designator} OpAmp (IN+=${nName(nodes[0])}, IN-=${nName(nodes[1])}, OUT=${nName(nodes[2])}, V+=${nName(nodes[3] ?? 0)}, V-=${nName(nodes[4] ?? 0)})${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} ${nName(nodes[3] ?? 0)} ${nName(nodes[4] ?? 0)} OPAMP_BEHAV`);
        subckts.set('OPAMP_BEHAV', [
          '.subckt OPAMP_BEHAV INP INM OUT VP VN',
          'R_IN INP INM 10Meg',
          'E_AMP N_INT 0 VALUE = { LIMIT(1e5*(V(INP)-V(INM)), V(VN), V(VP)) }',
          'R_OUT N_INT OUT 50',
          '.ends OPAMP_BEHAV',
        ]);
        break;
      case 'logic_not':
        lines.push(`* ${comp.designator} ${p.schmitt ? 'Schmitt ' : ''}Inverter (IN=${nName(nodes[0])}, OUT=${nName(nodes[1])}, VCC=${nName(nodes[2])}, Vhigh=${p.vHigh ?? 5}V)${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} LOGIC_NOT`);
        subckts.set('LOGIC_NOT', [
          '.subckt LOGIC_NOT IN OUT VCC',
          'E_INV N_INT 0 VALUE = { V(VCC)*0.5*(1-TANH((V(IN)-0.5*V(VCC))*8)) }',
          'R_OUT N_INT OUT 40',
          '.ends LOGIC_NOT',
        ]);
        break;
      case 'logic_buf':
        lines.push(`* ${comp.designator} ${p.schmitt ? 'Schmitt ' : ''}Buffer (IN=${nName(nodes[0])}, OUT=${nName(nodes[1])}, VCC=${nName(nodes[2])}, Vhigh=${p.vHigh ?? 5}V)${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} LOGIC_BUF`);
        subckts.set('LOGIC_BUF', [
          '.subckt LOGIC_BUF IN OUT VCC',
          'E_BUF N_INT 0 VALUE = { V(VCC)*0.5*(1+TANH((V(IN)-0.5*V(VCC))*8)) }',
          'R_OUT N_INT OUT 40',
          '.ends LOGIC_BUF',
        ]);
        break;
      case 'logic_gate': {
        const gKind = (p.gateKind ?? 'nand').toUpperCase();
        const subName = `LOGIC_${gKind}`;
        lines.push(`* ${comp.designator} ${gKind} Gate (A=${nName(nodes[0])}, B=${nName(nodes[1])}, Y=${nName(nodes[2])}, Vhigh=${p.vHigh ?? 5}V)${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} ${subName}`);
        subckts.set(subName, [
          `.subckt ${subName} A B Y`,
          `R_A A 0 10Meg`,
          `R_B B 0 10Meg`,
          `R_Y Y 0 40`,
          `.ends ${subName}`,
        ]);
        break;
      }
      case 'ldo': {
        const subName = `LDO_${Math.round((p.vOut ?? 3.3) * 10)}`;
        const vNom = (p.vOut ?? 3.3).toFixed(2);
        const vDrp = (p.vDrop ?? 1.1).toFixed(2);
        lines.push(`* ${comp.designator} LDO ${p.vOut ?? 3.3}V (IN=${nName(nodes[0])}, GND=${nName(nodes[1])}, OUT=${nName(nodes[2])})${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} ${subName}`);
        subckts.set(subName, [
          `.subckt ${subName} VIN GND VOUT`,
          `E_REG N_INT GND VALUE = { LIMIT(V(VIN)-V(GND)-${vDrp}, 0, ${vNom}) }`,
          `R_OUT N_INT VOUT 0.2`,
          `.ends ${subName}`,
        ]);
        break;
      }
      case 'dcdc': {
        const mode = (p.dcdcMode ?? 'buck').toUpperCase();
        const subName = `DCDC_${mode}_${Math.round((p.vOut ?? 5.0) * 10)}`;
        const vNom = (p.vOut ?? 5.0).toFixed(2);
        lines.push(`* ${comp.designator} DC-DC ${mode} ${p.vOut ?? 5.0}V (VIN=${nName(nodes[0])}, EN=${nName(nodes[1])}, VOUT=${nName(nodes[2])}, GND=${nName(nodes[3])}, eta=${Math.round((p.efficiency ?? 0.9) * 100)}%)${lcscComment}`);
        lines.push(`X_${comp.designator} ${nName(nodes[0])} ${nName(nodes[1])} ${nName(nodes[2])} ${nName(nodes[3])} ${subName}`);
        subckts.set(subName, [
          `.subckt ${subName} VIN EN VOUT GND`,
          `R_EN VIN EN 100k`,
          `E_SW N_INT GND VALUE = { IF(V(EN)-V(GND)>1, ${vNom}, 0) }`,
          `R_OUT N_INT VOUT 0.15`,
          `.ends ${subName}`,
        ]);
        break;
      }
      case 'ic_generic': {
        const dpins = resolveDynamicIcPins(comp);
        const desc = dpins.map((dp) => `${dp.pinNumber}:${dp.name}=${nName(nodes[dp.index] ?? 0)}`).join(', ');
        lines.push(`* ${comp.designator} IC/MCU (${desc})${lcscComment}`);
        lines.push(`X_${comp.designator} ${dpins.map((dp) => nName(nodes[dp.index] ?? 0)).join(' ')} IC_BEHAV_${dpins.length}P`);
        break;
      }
    }
  }

  if (models.size > 0) {
    lines.push('', '* 器件模型参数', ...Array.from(models));
  }

  if (subckts.size > 0) {
    lines.push('', '* 行为级子电路定义 (可移植至 LTspice / ngspice)');
    for (const block of subckts.values()) {
      lines.push(...block, '');
    }
  }

  const { tranStop, tranStep, acStartHz, acStopHz, acPointsPerDec } = doc.simConfig;
  lines.push(
    '',
    '* 分析指令',
    '.op',
    `.tran ${tranStep} ${tranStop}`,
    `.ac dec ${acPointsPerDec} ${acStartHz} ${acStopHz}`,
    '.end',
  );
  return lines.join('\n');
}
