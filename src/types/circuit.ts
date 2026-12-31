export type ComponentType =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'diode'
  | 'led'
  | 'zener'
  | 'nmos'
  | 'pmos'
  | 'npn'
  | 'pnp'
  | 'opamp'
  | 'logic_not'
  | 'logic_buf'
  | 'logic_gate'
  | 'ldo'
  | 'dcdc'
  | 'ic_generic'
  | 'potentiometer'
  | 'switch'
  | 'pushbutton'
  | 'buzzer'
  | 'ne555'
  | 'relay'
  | 'net_label'
  | 'current_probe'
  | 'voltmeter'
  | 'vdc'
  | 'vac'
  | 'idc'
  | 'battery'
  | 'piezo'
  | 'ground'
  | 'probe';

export type WaveformType = 'sine' | 'square' | 'triangle' | 'noisy_sine';

export interface ComponentParams {
  /** Resistance in Ohms (resistor, potentiometer total) */
  resistance?: number;
  /** Capacitance in Farads */
  capacitance?: number;
  /** Inductance in Henries */
  inductance?: number;
  /** Series DC resistance for inductor (Ohms) */
  dcr?: number;
  /** DC voltage or offset voltage (V) */
  voltage?: number;
  /** AC peak amplitude (V) */
  amplitude?: number;
  /** AC frequency (Hz) */
  frequency?: number;
  /** Waveform shape for vac */
  waveform?: WaveformType;
  /** Small-signal AC sweep magnitude (V) */
  acMag?: number;
  /** Small-signal AC sweep phase (deg) */
  acPhase?: number;
  /** DC current source value (A) */
  current?: number;
  /** Forward voltage estimate (diode / LED) */
  vf?: number;
  /** Saturation current Is (A) */
  is?: number;
  /** Ideality factor n */
  n?: number;
  /** Zener breakdown voltage (V) */
  vz?: number;
  /** LED display color */
  ledColor?: string;
  /** MOSFET threshold voltage Vth (V) */
  vth?: number;
  /** MOSFET transconductance parameter Kp (A/V^2) */
  kp?: number;
  /** MOSFET typical Rds(on) in Ohms */
  rdsOn?: number;
  /** BJT forward current gain beta */
  beta?: number;
  /** Op-amp open-loop DC gain */
  aol?: number;
  /** Op-amp gain-bandwidth product (Hz) */
  gbw?: number;
  /** Op-amp positive supply rail (V) */
  vRailPos?: number;
  /** Op-amp negative supply rail (V) */
  vRailNeg?: number;
  /** Op-amp output headroom below V+ rail (V, e.g. 1.5 for LM358, 0 for rail-to-rail) */
  vHeadroomPos?: number;
  /** Op-amp output headroom above V- rail (V, default 0) */
  vHeadroomNeg?: number;
  /** Op-amp transient slew rate limit (V/µs, 0/undefined = unlimited) */
  slewRateVus?: number;
  /** Require external V+/V- supply connections instead of auto-power fallback */
  requireSupply?: boolean;
  /** Mark capacitor as polarized (electrolytic / tantalum) */
  polarized?: boolean;
  /** LDO regulated output voltage (V) */
  vOut?: number;
  /** LDO dropout voltage (V) */
  vDrop?: number;
  /** LDO/DC-DC quiescent current (A) */
  iq?: number;
  /** DC-DC switching regulator mode */
  dcdcMode?: 'buck' | 'boost';
  /** DC-DC conversion efficiency (0.5..0.98) */
  efficiency?: number;
  /** Potentiometer wiper ratio (0.01 .. 0.99) */
  wiper?: number;
  /** Switch closed state */
  closed?: boolean;
  /** Probe label */
  probeName?: string;
  /** Probe trace color */
  probeColor?: string;
  /** Generic MCU/IC nominal supply voltage (V) */
  vNom?: number;
  /** Generic MCU/IC typical active supply current (A) */
  iSupply?: number;
  /** Generic MCU/IC OUT pin drive mode */
  icOutMode?: 'low' | 'high' | 'pwm';
  /** Generic MCU/IC PWM output frequency (Hz) */
  icPwmFreq?: number;
  /** Generic MCU/IC PWM output duty cycle (0..1) */
  icPwmDuty?: number;
  /** Net label name for wireless node connections */
  netName?: string;
  /** Relay coil resistance in Ohms */
  coilResistance?: number;
  /** Relay pull-in voltage threshold (V) */
  vPullIn?: number;
  /** Optional explicit max voltage rating override (V) */
  maxVoltageV?: number;
  /** Optional explicit max current rating override (A) */
  maxCurrentA?: number;
  /** Component value tolerance percentage (e.g. 1, 5, 10) */
  tolerancePct?: number;
  /** Functional logic gate operation for logic_gate */
  gateKind?: 'and' | 'nand' | 'or' | 'nor' | 'xor';
  /** Enable real Schmitt-trigger hysteresis for logic_not / logic_buf */
  schmitt?: boolean;
  /** Logic HIGH output voltage level (V), e.g. 3.3 or 5.0 */
  vHigh?: number;
  /** Current probe shunt mode: standard (0.01Ω) vs low_power (1Ω for nA/µA) */
  shuntMode?: 'standard' | 'low_power';
  /** Internal series resistance in Ohms (battery, piezo) */
  internalResistance?: number;
  /** Battery nominal capacity in mAh */
  capacityMah?: number;
  /** Battery chemistry preset label */
  batteryKind?: 'aa' | 'cr2032' | 'liion' | '9v';
  /** Piezoelectric ceramic excitation mode */
  piezoMode?: 'pulse' | 'sine' | 'tap';
  /** Piezo damped pulse decay time constant τ (ms) */
  dampingMs?: number;
  /** Incremented each time user clicks/taps piezo to trigger a fresh pulse */
  piezoTapSeq?: number;
}

export type LcscCategory =
  | 'passive'
  | 'diode'
  | 'transistor'
  | 'ic'
  | 'mcu'
  | 'electromechanical'
  | 'source';

export type PinRole =
  | 'vcc'
  | 'gnd'
  | 'in'
  | 'out'
  | 'inv_out'
  | 'buf_out'
  | 'nand_out'
  | 'and_out'
  | 'or_out'
  | 'xor_out'
  | 'io'
  | 'nc'
  | 'passive';

export interface DynamicPinDef {
  index: number;
  pinNumber: string;
  name: string;
  x: number;
  y: number;
  side: 'left' | 'right';
  role: PinRole;
  /** Optional indices of input pins driving this logic output */
  inputPinIndices?: number[];
  desc?: string;
}

export interface PartPinSpec {
  pinNumber: string;
  pinName: string;
  role: string;
  simPinIndex?: number;
}

export interface LcscPart {
  /** LCSC C-code e.g. 'C14663' or 'VIRTUAL' */
  lcscCode: string;
  /** Manufacturer Part Number */
  mpn: string;
  /** Chinese / readable display name */
  name: string;
  /** Manufacturer name */
  manufacturer: string;
  /** Package / footprint e.g. '0603', 'SOT-223' */
  package: string;
  /** Optional explicit pin count if parsed from datasheet/package */
  pinCount?: number;
  /** LCSC subcategory name */
  subcategory: string;
  /** UI category group */
  category: LcscCategory;
  /** Raw description */
  description: string;
  /** Unit price in CNY */
  priceCny: number;
  /** Optional unit price in USD (e.g. Mouser API) */
  priceUsd?: number;
  /** Stock quantity */
  stock: number;
  /** Official MCP stock status label: 有货 / 充足 / 无货 */
  stockStatus?: string;
  /** Official alternative similarity score (0..100) */
  simScore?: number;
  /** Official alternative labels */
  subLabels?: string[];
  /** Package max rated power dissipation (W) */
  maxPowerW: number;
  /** Mapped simulation component type */
  simType: ComponentType;
  /** Default simulation parameters derived from specs */
  defaultParams: ComponentParams;
  /** Datasheet URL if known */
  datasheetUrl?: string;
  /** LCSC product search/detail URL */
  lcscUrl?: string;
  /** Mouser product detail URL if known */
  mouserUrl?: string;
  /** Source origin of the part record */
  source?: 'builtin' | 'live' | 'official' | 'virtual' | 'mouser' | 'spice_import' | 'bom_import';
  /** Whether parameter extraction used fallback estimation */
  estimated?: boolean;
}

export type Rotation = 0 | 90 | 180 | 270;

export interface CircuitComponent {
  id: string;
  designator: string;
  type: ComponentType;
  x: number;
  y: number;
  rotation: Rotation;
  flipX?: boolean;
  /** Optional user-dragged offset for probe readout box */
  labelOffset?: { x: number; y: number };
  /** Independent user-dragged offsets for designator, value, and LCSC badge */
  designatorOffset?: { x: number; y: number };
  valueOffset?: { x: number; y: number };
  lcscOffset?: { x: number; y: number };
  /** Independent visibility toggles for label fields */
  hideDesignator?: boolean;
  hideValue?: boolean;
  hideLcsc?: boolean;
  /** Optional user-edited dynamic pinout override for multi-pin ICs */
  customPins?: DynamicPinDef[];
  params: ComponentParams;
  lcsc?: LcscPart;
}

export interface Point {
  x: number;
  y: number;
}

export interface Wire {
  id: string;
  points: Point[];
}

export type SimMode = 'live' | 'dc' | 'tran' | 'ac';

export interface SimConfig {
  mode: SimMode;
  tranStop: number;
  tranStep: number;
  acStartHz: number;
  acStopHz: number;
  acPointsPerDec: number;
}

export interface CircuitDocument {
  id: string;
  schemaVersion?: number;
  name: string;
  description?: string;
  components: CircuitComponent[];
  wires: Wire[];
  simConfig: SimConfig;
}

export interface SoaAssessment {
  status: 'safe' | 'warning' | 'overload';
  powerPct: number;
  voltagePct: number;
  currentPct: number;
  worstPct: number;
  maxVoltageV: number;
  maxCurrentA: number;
  recommendation: string;
}

export type ReadoutMode = 'stable' | 'peak' | 'instant';

export interface SignalMeterStats {
  avg: number;
  rms: number;
  min: number;
  max: number;
  pp: number;
  peak: number;
  isAc: boolean;
}

export interface ComponentTelemetry {
  id: string;
  designator: string;
  type: ComponentType;
  /** World pin voltages in Volts */
  pinVoltages: number[];
  /** Currents flowing INTO each pin (A) */
  pinCurrents: number[];
  /** Representative branch current magnitude / signed (A) */
  current: number;
  /** Representative voltage drop (V) */
  voltageDrop: number;
  /** Dissipated power (W) */
  power: number;
  /** Max rated power from LCSC package (W) */
  maxPowerW: number;
  /** Whether power exceeds rated package power */
  overloaded: boolean;
  /** Normalized LED brightness 0..1 */
  brightness?: number;
  /** Relay contact live state */
  relayClosed?: boolean;
  /** NE555 output latch state */
  ne555High?: boolean;
  /** Op-amp positive-feedback Schmitt trigger latch state (undefined when linear/open-loop) */
  opampLatched?: boolean;
  /** Derating / Safe Operating Area check */
  soa?: SoaAssessment;
  /** Stabilized substep voltage statistics */
  vStats?: SignalMeterStats;
  /** Stabilized substep current statistics */
  iStats?: SignalMeterStats;
  /** Time-averaged dissipated power (W) */
  pAvg?: number;
}

export interface SegmentVisualState {
  wireId: string;
  segIndex: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  nodeId: number;
  voltage: number;
  /** Estimated visual current along segment from (x1,y1)->(x2,y2) in A */
  current: number;
}

export interface DCResult {
  ok: boolean;
  converged: boolean;
  iterations: number;
  warnings: string[];
  error?: string;
  /** Component IDs involved in a short/parallel-source/singularity conflict */
  conflictComponentIds?: string[];
  /** Node ID -> Voltage (V), node 0 is always 0 */
  nodeVoltages: Record<number, number>;
  /** Named probe label -> Voltage (V) */
  probeVoltages: Record<string, number>;
  /** Probe component ID -> Voltage (V) (immune to duplicate names) */
  probeVoltagesById?: Record<string, number>;
  /** Named probe label -> stabilized substep statistics */
  probeStats?: Record<string, SignalMeterStats>;
  /** Probe component ID -> stabilized substep statistics */
  probeStatsById?: Record<string, SignalMeterStats>;
  /** Probe component ID -> unique resolved display name */
  probeNamesById?: Record<string, string>;
  /** Component ID -> telemetry */
  components: Record<string, ComponentTelemetry>;
  /** Pin world coord key "x,y" -> nodeId */
  pinKeyToNode: Record<string, number>;
  /** Wire segment visual states */
  segments: SegmentVisualState[];
}

export interface TraceStats {
  min: number;
  max: number;
  vpp: number;
  avg: number;
}

export interface TransientTrace {
  name: string;
  color: string;
  nodeId: number;
  values: number[];
  stats: TraceStats;
  unit?: 'V' | 'A';
  rms?: number;
}

export interface TransientResult {
  ok: boolean;
  warnings: string[];
  error?: string;
  times: number[];
  traces: TransientTrace[];
  currentTraces?: TransientTrace[];
}

export interface ACTrace {
  name: string;
  color: string;
  nodeId: number;
  magDb: number[];
  phaseDeg: number[];
  cutoffHz?: number;
  lowFreqGainDb: number;
}

export interface ACResult {
  ok: boolean;
  warnings: string[];
  error?: string;
  frequencies: number[];
  traces: ACTrace[];
}

export interface CircuitTemplate {
  id: string;
  name: string;
  category: string;
  summary: string;
  highlight: string;
  defaultDockTab?: 'tran' | 'ac' | 'dc';
  document: CircuitDocument;
}
