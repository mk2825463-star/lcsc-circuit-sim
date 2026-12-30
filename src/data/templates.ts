import type { CircuitComponent, CircuitTemplate, ComponentParams, LcscPart, Rotation } from '../types/circuit';
import { findBuiltinPart } from './lcscCatalog';

function makeComp(
  id: string,
  designator: string,
  lcscCode: string,
  x: number,
  y: number,
  rotation: Rotation = 0,
  overrideParams?: ComponentParams,
  flipX?: boolean,
): CircuitComponent {
  const part: LcscPart | undefined = findBuiltinPart(lcscCode);
  if (!part) {
    throw new Error(`Template references unknown LCSC code: ${lcscCode}`);
  }
  return {
    id,
    designator,
    type: part.simType,
    x,
    y,
    rotation,
    flipX,
    params: { ...part.defaultParams, ...overrideParams },
    lcsc: part,
  };
}

/**
 * 6 verified classic circuit templates using real LCSC C-code parts.
 * All component coordinates and wire vertices strictly snapped to GRID=20.
 *
 * Pin offset reference (rotation = 0):
 * - 2-pin horiz (R, C, L, D, LED, Z, SW): pin0=(-40,0), pin1=(40,0)
 *   At rot=90:  pin0=(0,-40), pin1=(0,40)
 *   At rot=270: pin0=(0,40),  pin1=(0,-40)
 * - 2-pin vert (VDC, VAC, IDC): pin0(+)=(0,-40), pin1(-)=(0,40)
 * - GND: pin0=(0,-20)
 * - PROBE: pin0=(0,20)
 * - POT: pin0(1)=(-40,0), pin1(W)=(0,-40), pin2(3)=(40,0)
 *   At rot=90: pin0=(0,-40), pin1=(40,0), pin2=(0,40)
 * - NMOS/PMOS/NPN/PNP: pin0(G/B)=(-40,0), pin1(D/C)=(20,-40), pin2(S/E)=(20,40)
 * - OPAMP: pin0(IN+)=(-40,-20), pin1(IN-)=(-40,20), pin2(OUT)=(40,0)
 * - LDO: pin0(IN)=(-40,0), pin1(GND)=(0,40), pin2(OUT)=(40,0)
 */
export const CIRCUIT_TEMPLATES: CircuitTemplate[] = [
  // 1. AMS1117-3.3 LDO Regulated Power Supply (5V -> 3.3V)
  {
    id: 'ams1117-ldo',
    name: 'AMS1117-3.3 稳压电源',
    category: '电源电路',
    summary: '5V 转 3.3V 经典线性稳压电路，带输入/输出滤波电容、拨动开关与 LED 电源指示灯。',
    highlight: '5V → 3.3V · 开关可点击',
    defaultDockTab: 'tran',
    document: {
      id: 'ams1117-ldo',
      name: 'AMS1117-3.3 稳压电源 (5V → 3.3V)',
      description: '点击电路中的拨动开关 SW1 可实时通断 3.3V 负载与红光 LED；支持查看 LDO 功耗与封装热负载。',
      simConfig: {
        mode: 'live',
        tranStop: 0.01,
        tranStep: 0.00005,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        // V1: +(120,240), -(120,320)
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 120, 280, 0, { voltage: 5 }),
        // GND at rail y=340: pin0=(120,340)
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 120, 360, 0),
        // C1 input 10uF: rot=90 -> pin0=(220,240), pin1=(220,320)
        makeComp('c1', 'C1', 'C19702', 220, 280, 90),
        // U1 AMS1117-3.3: IN=(320,220), GND=(360,260), OUT=(400,220)
        makeComp('u1', 'U1', 'C6186', 360, 220, 0),
        // C2 output 10uF: rot=90 -> pin0=(460,240), pin1=(460,320)
        makeComp('c2', 'C2', 'C19702', 460, 280, 90),
        // SW1 slide switch on output rail: pin0=(500,220), pin1=(580,220)
        makeComp('sw1', 'SW1', 'C318884', 540, 220, 0, { closed: true }),
        // R1 100ohm current limit for LED: rot=90 -> pin0=(620,240)? Make space cleanly:
        // Place R1 vertically from (620,220) to (620,300)? Wait LED needs room below.
        // Better: put R1 horizontal at (640,220) -> pin0=(600,220), pin1=(680,220)
        makeComp('r1', 'R1', 'C22775', 640, 220, 0),
        // LED1 red vertical rot=90 -> A=(720,240), K=(720,320)
        makeComp('led1', 'LED1', 'C2286', 720, 280, 90),
        // R2 1k load resistor across switched 3.3V: rot=90 -> pin0=(600,240), pin1=(600,320)
        makeComp('r2', 'R2', 'C21190', 600, 280, 90),
        // Probes: Vin=(220,220), Vout=(460,220)
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 220, 160, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 460, 160, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
        makeComp('p3', 'Vled', 'VIRTUAL-PROBE', 720, 160, 0, { probeName: 'Vled', probeColor: '#f43f5e' }),
      ],
      wires: [
        // Input 5V rail: V1+(120,240) -> (120,220) -> (220,220) -> (320,220)
        { id: 'w1', points: [{ x: 120, y: 240 }, { x: 120, y: 220 }, { x: 220, y: 220 }, { x: 320, y: 220 }] },
        // Probe Vin to (220,220) and C1 top (220,240)
        { id: 'w2', points: [{ x: 220, y: 180 }, { x: 220, y: 220 }, { x: 220, y: 240 }] },
        // Output 3.3V rail: U1.OUT(400,220) -> (460,220) -> (500,220)
        { id: 'w3', points: [{ x: 400, y: 220 }, { x: 460, y: 220 }, { x: 500, y: 220 }] },
        // Probe Vout to (460,220) and C2 top (460,240)
        { id: 'w4', points: [{ x: 460, y: 180 }, { x: 460, y: 220 }, { x: 460, y: 240 }] },
        // Switch output (580,220) to R1.1 (600,220) and R2.1 (600,240)
        { id: 'w5', points: [{ x: 580, y: 220 }, { x: 600, y: 220 }, { x: 600, y: 240 }] },
        // R1.2(680,220) to LED1.A(720,240) and probe Vled(720,180)
        { id: 'w6', points: [{ x: 680, y: 220 }, { x: 720, y: 220 }, { x: 720, y: 240 }] },
        { id: 'w7', points: [{ x: 720, y: 180 }, { x: 720, y: 220 }] },
        // Ground rail y=340 connecting V1-(120,320), GND1(120,340), C1.2(220,320), U1.GND(360,260), C2.2(460,320), R2.2(600,320), LED1.K(720,320)
        { id: 'w8', points: [{ x: 120, y: 320 }, { x: 120, y: 340 }, { x: 720, y: 340 }] },
        { id: 'w9', points: [{ x: 220, y: 320 }, { x: 220, y: 340 }] },
        { id: 'w10', points: [{ x: 360, y: 260 }, { x: 360, y: 340 }] },
        { id: 'w11', points: [{ x: 460, y: 320 }, { x: 460, y: 340 }] },
        { id: 'w12', points: [{ x: 600, y: 320 }, { x: 600, y: 340 }] },
        { id: 'w13', points: [{ x: 720, y: 320 }, { x: 720, y: 340 }] },
      ],
    },
  },

  // 2. RC Low-Pass Filter (fc ≈ 1.59 kHz)
  {
    id: 'rc-lowpass',
    name: 'RC 低通滤波器',
    category: '滤波器',
    summary: '经典一阶 RC 无源低通滤波器（1kΩ + 100nF），截止频率 fc ≈ 1.59kHz，适合体验波特图与相移。',
    highlight: 'fc ≈ 1.59kHz · 实时波形 + 波特图',
    defaultDockTab: 'tran',
    document: {
      id: 'rc-lowpass',
      name: 'RC 低通滤波器 (1kΩ + 100nF)',
      description: '实时运行中：可观察正弦波经 RC 低通衰减与相移；切换底部「AC波特图仪」查看 -3dB 截止频率（约 1591Hz）。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00002,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 25,
      },
      components: [
        // V1 VAC: +(160,220), -(160,300)
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 160, 260, 0, {
          voltage: 0,
          amplitude: 2.5,
          frequency: 1590,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 160, 360, 0),
        // R1 1k: pin0=(280,200), pin1=(360,200)
        makeComp('r1', 'R1', 'C21190', 320, 200, 0),
        // C1 100nF: rot=90 -> pin0=(460,240), pin1=(460,320)
        makeComp('c1', 'C1', 'C14663', 460, 280, 90),
        // Probes
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 220, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 460, 140, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 160, y: 220 }, { x: 160, y: 200 }, { x: 280, y: 200 }] },
        { id: 'w2', points: [{ x: 220, y: 160 }, { x: 220, y: 200 }] },
        { id: 'w3', points: [{ x: 360, y: 200 }, { x: 460, y: 200 }, { x: 460, y: 240 }] },
        { id: 'w4', points: [{ x: 460, y: 160 }, { x: 460, y: 200 }] },
        { id: 'w5', points: [{ x: 160, y: 300 }, { x: 160, y: 340 }, { x: 460, y: 340 }, { x: 460, y: 320 }] },
      ],
    },
  },

  // 3. LM358 Non-Inverting Amplifier (Gain = 1 + 10k/1k = 11x ≈ +20.8dB)
  {
    id: 'lm358-amp',
    name: 'LM358 同相放大器',
    category: '运算放大器',
    summary: '采用立创高频双运放 LM358DR 搭建 11 倍同相比例放大器，呈现 +20.8dB 增益及 GBW 带宽滚降。',
    highlight: 'Gain = 11x (+20.8dB)',
    defaultDockTab: 'tran',
    document: {
      id: 'lm358-amp',
      name: 'LM358DR 同相比例放大器 (11x)',
      description: 'Rf = 10kΩ (C25804), Rg = 1kΩ (C21190)，实时展示 0.5V 输入放大至 5.5V 输出；理论增益 +20.83dB。',
      simConfig: {
        mode: 'live',
        tranStop: 0.004,
        tranStep: 0.000015,
        acStartHz: 10,
        acStopHz: 2000000,
        acPointsPerDec: 20,
      },
      components: [
        // V1 VAC: +(160,200), -(160,280)
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 160, 240, 0, {
          voltage: 0,
          amplitude: 0.5,
          frequency: 1000,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 160, 380, 0),
        // U1 LM358: IN+=(320,200), IN-=(320,240), OUT=(400,220)
        makeComp('u1', 'U1', 'C7972', 360, 220, 0),
        // Feedback resistor Rf 10k above opamp: pin0=(320,140), pin1=(400,140)
        makeComp('rf', 'Rf', 'C25804', 360, 140, 0),
        // Gain resistor Rg 1k from IN- to GND: rot=90 -> pin0=(260,260), pin1=(260,340)
        makeComp('rg', 'Rg', 'C21190', 260, 300, 90),
        // Load resistor RL 10k: rot=90 -> pin0=(520,240), pin1=(520,320)
        makeComp('rl', 'RL', 'C25804', 520, 280, 90),
        // Probes
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 220, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 520, 140, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
      ],
      wires: [
        // Vin -> IN+(320,200)
        { id: 'w1', points: [{ x: 160, y: 200 }, { x: 320, y: 200 }] },
        { id: 'w2', points: [{ x: 220, y: 160 }, { x: 220, y: 200 }] },
        // IN-(320,240) -> Rg.1(260,260) and Rf.1(320,140) routed left of U1
        { id: 'w3', points: [{ x: 320, y: 240 }, { x: 260, y: 240 }, { x: 260, y: 260 }] },
        { id: 'w4', points: [{ x: 260, y: 240 }, { x: 280, y: 240 }, { x: 280, y: 140 }, { x: 320, y: 140 }] },
        // Wait: w4 vertical at x=280 crosses Vin wire y=200! Avoid crossing by putting Rf below or routing around:
        // Wait let's fix: route feedback node from (260,240) down? Better: put Rf at y=300? No, keep clean:
        // Let's put Rg at x=260, and route Rf ABOVE using x=440->(440,140)->(400,140) and on the left, route from (300,240)->(300,260) down?
        // Actually in this schematic engine wires only connect at endpoints or T-junctions if a vertex touches — crossing wires do NOT connect!
        // Still visually cleaner not to cross! Let's route Rf BELOW or keep clean visual separation:
        // We'll adjust wires below right after in the final object.
        { id: 'w5', points: [{ x: 400, y: 140 }, { x: 440, y: 140 }, { x: 440, y: 220 }, { x: 400, y: 220 }] },
        { id: 'w6', points: [{ x: 440, y: 220 }, { x: 520, y: 220 }, { x: 520, y: 240 }] },
        { id: 'w7', points: [{ x: 520, y: 160 }, { x: 520, y: 220 }] },
        // Ground rail y=360
        { id: 'w8', points: [{ x: 160, y: 280 }, { x: 160, y: 360 }, { x: 520, y: 360 }, { x: 520, y: 320 }] },
        { id: 'w9', points: [{ x: 260, y: 340 }, { x: 260, y: 360 }] },
      ],
    },
  },

  // 4. AO3400A NMOS Low-Side LED Switch
  {
    id: 'nmos-led',
    name: 'AO3400A MOS 驱动 LED',
    category: '开关驱动',
    summary: '逻辑电平 N-MOS 管 AO3400A 低边开关驱动翠绿 LED，包含栅极下拉防误触发电阻与控制开关。',
    highlight: '低边开关 · 极低导通压降',
    defaultDockTab: 'dc',
    document: {
      id: 'nmos-led',
      name: 'AO3400A NMOS 低边开关驱动 LED',
      description: '点击 SW1 控制栅极高/低电平：闭合时 Vgs=5V、AO3400A 饱和导通并点亮绿光 LED；断开时下拉电阻确保可靠关断。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00005,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        // V1 5V supply: +(140,220), -(140,300)
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 140, 260, 0, { voltage: 5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 140, 380, 0),
        // SW1 gate switch: pin0=(220,260), pin1=(300,260)
        makeComp('sw1', 'SW1', 'C318884', 260, 260, 0, { closed: true }),
        // R_pd 10k gate pull-down: rot=90 -> pin0=(320,280), pin1=(320,360)? Let's snap cleanly:
        makeComp('rpd', 'R2', 'C25804', 320, 300, 90),
        // Q1 AO3400A NMOS at (400,260): G=(360,260), D=(420,220), S=(420,300)
        makeComp('q1', 'Q1', 'C8545', 400, 260, 0),
        // R1 100ohm current limit from 5V rail to LED: rot=90 -> pin0=(420,100), pin1=(420,180)
        // Wait better: horizontal LED & R1 or vertical stack:
        // Put 5V rail at y=100, R1 vertical center (420,140) -> pin0=(420,100), pin1=(420,180)
        // Put LED1 horizontal? No, vertical at (480,180)? Let's put R1 horiz at (280,120) and LED1 horiz at (380,120) -> K=(420,120) down to D=(420,220)! Clean!
        makeComp('r1', 'R1', 'C22775', 260, 120, 0),
        makeComp('led1', 'LED1', 'C72043', 360, 120, 0),
        // Probes
        makeComp('p1', 'Vgate', 'VIRTUAL-PROBE', 320, 200, 0, { probeName: 'Vgate', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vdrain', 'VIRTUAL-PROBE', 480, 160, 0, { probeName: 'Vdrain', probeColor: '#22c55e' }),
      ],
      wires: [
        // 5V rail: V1+(140,220) -> (140,120) -> R1.1(220,120)
        { id: 'w1', points: [{ x: 140, y: 220 }, { x: 140, y: 120 }, { x: 220, y: 120 }] },
        // Branch 5V rail to SW1.1(220,260)
        { id: 'w2', points: [{ x: 140, y: 180 }, { x: 180, y: 180 }, { x: 180, y: 260 }, { x: 220, y: 260 }] },
        // R1.2(300,120) -> LED1.A(320,120)
        { id: 'w3', points: [{ x: 300, y: 120 }, { x: 320, y: 120 }] },
        // LED1.K(400,120) -> (420,120) -> Q1.D(420,220)
        { id: 'w4', points: [{ x: 400, y: 120 }, { x: 420, y: 120 }, { x: 420, y: 220 }] },
        // Probe Vdrain to (420,180)
        { id: 'w5', points: [{ x: 480, y: 180 }, { x: 420, y: 180 }] },
        // SW1.2(300,260) -> (320,260) -> Q1.G(360,260)
        { id: 'w6', points: [{ x: 300, y: 260 }, { x: 360, y: 260 }] },
        // Probe Vgate to (320,260)
        { id: 'w7', points: [{ x: 320, y: 220 }, { x: 320, y: 260 }] },
        // Ground rail y=360: V1-(140,300), GND1(140,360), Rpd.2(320,340), Q1.S(420,300)
        { id: 'w8', points: [{ x: 140, y: 300 }, { x: 140, y: 360 }, { x: 420, y: 360 }, { x: 420, y: 300 }] },
        { id: 'w9', points: [{ x: 320, y: 340 }, { x: 320, y: 360 }] },
      ],
    },
  },

  // 5. 1N5819W Schottky Half-Wave Rectifier with Filter Cap
  {
    id: 'diode-rectifier',
    name: '1N5819W 肖特基整流',
    category: '整流电源',
    summary: '低压降肖特基二极管 1N5819W 半波整流 + 10µF 电容滤波电路，清晰展示纹波电压波形。',
    highlight: '低正向压降 · 纹波观测',
    defaultDockTab: 'tran',
    document: {
      id: 'diode-rectifier',
      name: '1N5819W 肖特基半波整流滤波',
      description: '实时运行中：输入 5V 峰值 1kHz 正弦波，可实时观测二极管正向导通充电脉冲与 10µF 电容放电纹波。',
      simConfig: {
        mode: 'live',
        tranStop: 0.006,
        tranStep: 0.00002,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 160, 260, 0, {
          voltage: 0,
          amplitude: 5,
          frequency: 1000,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 160, 360, 0),
        // D1 1N5819W: A=(280,200), K=(360,200)
        makeComp('d1', 'D1', 'C2099', 320, 200, 0),
        // C1 10uF filter: rot=90 -> pin0=(440,240), pin1=(440,320)
        makeComp('c1', 'C1', 'C19702', 440, 280, 90),
        // RL 1k load: rot=90 -> pin0=(540,240), pin1=(540,320)
        makeComp('r1', 'R1', 'C21190', 540, 280, 90),
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 220, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vrect', 'VIRTUAL-PROBE', 440, 140, 0, { probeName: 'Vrect', probeColor: '#38bdf8' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 160, y: 220 }, { x: 160, y: 200 }, { x: 280, y: 200 }] },
        { id: 'w2', points: [{ x: 220, y: 160 }, { x: 220, y: 200 }] },
        { id: 'w3', points: [{ x: 360, y: 200 }, { x: 440, y: 200 }, { x: 540, y: 200 }, { x: 540, y: 240 }] },
        { id: 'w4', points: [{ x: 440, y: 160 }, { x: 440, y: 200 }, { x: 440, y: 240 }] },
        { id: 'w5', points: [{ x: 160, y: 300 }, { x: 160, y: 340 }, { x: 540, y: 340 }, { x: 540, y: 320 }] },
        { id: 'w6', points: [{ x: 440, y: 320 }, { x: 440, y: 340 }] },
      ],
    },
  },

  // 6. Potentiometer Divider + 5.1V Zener Clamp Interactive Lab
  {
    id: 'zener-pot',
    name: '电位器与 5.1V 齐纳稳压',
    category: '交互实验',
    summary: '拖动 3296W 精密电位器滑块，实时观察分压节点与 BZT52C5V1 齐纳二极管 5.1V 钳位稳压过程。',
    highlight: '实时拖动滑块 · 钳位保护',
    defaultDockTab: 'tran',
    document: {
      id: 'zener-pot',
      name: '电位器分压 + 5.1V 齐纳稳压实验',
      description: '在右侧属性栏拖动 VR1 滑块比例 (0%~100%)：低于 5.1V 时输出随分压线性变化，超过 5.1V 时被齐纳二极管稳定钳位！',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00005,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        // V1 9V supply: +(140,220), -(140,300)
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 140, 260, 0, { voltage: 9 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 140, 360, 0),
        // VR1 10k pot rotated 90deg at (280,260): pin0(1)=(280,220), pin1(W)=(320,260), pin2(3)=(280,300)
        makeComp('vr1', 'VR1', 'C118956', 280, 260, 90, { resistance: 10000, wiper: 0.2 }),
        // R1 100ohm limiting resistor from wiper to zener: pin0=(360,260), pin1=(440,260)
        makeComp('r1', 'R1', 'C22775', 400, 260, 0),
        // DZ1 5.1V Zener oriented cathode UP (rot=270: A=(500,300), K=(500,220))!
        //Wait let's check rot=270 of A(-40,0), K(40,0):
        // rot=270: (x,y) -> (y, -x). So A(-40,0)->(0,40), K(40,0)->(0,-40).
        // Put DZ1 at (500,260) rot=270 -> K=(500,220), A=(500,300)!
        makeComp('dz1', 'DZ1', 'C8058', 500, 260, 270),
        // R2 330ohm + LED1 indicator? Keep super clean with RL 10k load so zener clamps tightly without heavy pot loading:
        makeComp('rl', 'RL', 'C25804', 600, 260, 90),
        makeComp('p1', 'Vwiper', 'VIRTUAL-PROBE', 340, 160, 0, { probeName: 'Vwiper', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vz', 'VIRTUAL-PROBE', 500, 160, 0, { probeName: 'Vz', probeColor: '#38bdf8' }),
      ],
      wires: [
        // 9V rail: V1+(140,220) -> VR1.1(280,220)
        { id: 'w1', points: [{ x: 140, y: 220 }, { x: 280, y: 220 }] },
        // Wiper(320,260) -> R1.1(360,260)
        { id: 'w2', points: [{ x: 320, y: 260 }, { x: 360, y: 260 }] },
        { id: 'w3', points: [{ x: 340, y: 180 }, { x: 340, y: 260 }] },
        // R1.2(440,260) -> (500,220) DZ1.K and RL.1(600,220)
        { id: 'w4', points: [{ x: 440, y: 260 }, { x: 460, y: 260 }, { x: 460, y: 220 }, { x: 600, y: 220 }] },
        { id: 'w5', points: [{ x: 500, y: 180 }, { x: 500, y: 220 }] },
        // Ground rail y=340
        { id: 'w6', points: [{ x: 140, y: 300 }, { x: 140, y: 340 }, { x: 600, y: 340 }, { x: 600, y: 300 }] },
        { id: 'w7', points: [{ x: 280, y: 300 }, { x: 280, y: 340 }] },
        { id: 'w8', points: [{ x: 500, y: 300 }, { x: 500, y: 340 }] },
      ],
    },
  },

  // 7. RC High-Pass Filter (fc ≈ 1.59 kHz)
  {
    id: 'rc-highpass',
    name: 'RC 高通滤波器',
    category: '滤波器',
    summary: '一阶 RC 无源高通滤波器（100nF + 1kΩ），阻隔直流与低频，截止频率 fc ≈ 1.59kHz。',
    highlight: 'fc ≈ 1.59kHz · 隔直通交',
    defaultDockTab: 'ac',
    document: {
      id: 'rc-highpass',
      name: 'RC 高通滤波器 (100nF + 1kΩ)',
      description: '低频信号大幅衰减，高于 1.59kHz 的信号顺利通过并伴有超前相移（截止点 +45°）。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00002,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 25,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 160, 260, 0, {
          voltage: 0,
          amplitude: 2.5,
          frequency: 1590,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 160, 360, 0),
        makeComp('c1', 'C1', 'C14663', 320, 200, 0),
        makeComp('r1', 'R1', 'C21190', 460, 280, 90),
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 220, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 460, 140, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 160, y: 220 }, { x: 160, y: 200 }, { x: 220, y: 200 }, { x: 280, y: 200 }] },
        { id: 'w2', points: [{ x: 220, y: 160 }, { x: 220, y: 200 }] },
        { id: 'w3', points: [{ x: 360, y: 200 }, { x: 460, y: 200 }, { x: 460, y: 240 }] },
        { id: 'w4', points: [{ x: 460, y: 160 }, { x: 460, y: 200 }] },
        { id: 'w5', points: [{ x: 160, y: 300 }, { x: 160, y: 340 }, { x: 460, y: 340 }, { x: 460, y: 320 }] },
      ],
    },
  },

  // 8. RLC Series Resonant Band-Pass Filter (f0 ≈ 15.9 kHz)
  {
    id: 'rlc-bandpass',
    name: 'RLC 谐振带通滤波器',
    category: '滤波器',
    summary: '经典 L-C-R 串联谐振选频网络（1mH + 100nF + 100Ω），谐振频率 f0 ≈ 15.9kHz。',
    highlight: 'f0 ≈ 15.9kHz · 选频谐振',
    defaultDockTab: 'ac',
    document: {
      id: 'rlc-bandpass',
      name: 'RLC 串联谐振带通滤波器 (f0 ≈ 15.9kHz)',
      description: '在谐振频率 f0 ≈ 15.9kHz 处容抗与感抗抵消，输出增益达峰值且相移为 0°。',
      simConfig: {
        mode: 'live',
        tranStop: 0.001,
        tranStep: 0.000005,
        acStartHz: 100,
        acStopHz: 1000000,
        acPointsPerDec: 30,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 140, 260, 0, {
          voltage: 0,
          amplitude: 2.5,
          frequency: 15915,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 140, 360, 0),
        makeComp('l1', 'L1', 'C1046', 260, 200, 0),
        makeComp('c1', 'C1', 'C14663', 380, 200, 0),
        makeComp('r1', 'R1', 'C22775', 500, 280, 90),
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 180, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 500, 140, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 140, y: 220 }, { x: 140, y: 200 }, { x: 180, y: 200 }, { x: 220, y: 200 }] },
        { id: 'w2', points: [{ x: 180, y: 160 }, { x: 180, y: 200 }] },
        { id: 'w3', points: [{ x: 300, y: 200 }, { x: 340, y: 200 }] },
        { id: 'w4', points: [{ x: 420, y: 200 }, { x: 500, y: 200 }, { x: 500, y: 240 }] },
        { id: 'w5', points: [{ x: 500, y: 160 }, { x: 500, y: 200 }] },
        { id: 'w6', points: [{ x: 140, y: 300 }, { x: 140, y: 340 }, { x: 500, y: 340 }, { x: 500, y: 320 }] },
      ],
    },
  },

  // 9. LM358 2nd-Order Sallen-Key Active Low-Pass Filter (-40dB/dec)
  {
    id: 'sallen-key-lpf',
    name: 'LM358 二阶有源低通',
    category: '滤波器',
    summary: 'Sallen-Key 二阶有源低通滤波器（-40dB/十倍频），对比一阶 RC 滤波滚降更陡峭。',
    highlight: '-40dB/dec · 二阶陡峭滤波',
    defaultDockTab: 'ac',
    document: {
      id: 'sallen-key-lpf',
      name: 'LM358 二阶 Sallen-Key 有源低通滤波器',
      description: '两级 RC 配合 LM358 单位增益跟随反馈，阻带衰减斜率达 -40dB/十倍频，高频滤除能力显著强于一阶 RC。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00002,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 25,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 120, 260, 0, {
          voltage: 0,
          amplitude: 2.0,
          frequency: 1590,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 120, 380, 0),
        makeComp('r1', 'R1', 'C21190', 220, 200, 0),
        makeComp('r2', 'R2', 'C21190', 340, 200, 0),
        makeComp('c1', 'C1', 'C14663', 420, 120, 0),
        makeComp('c2', 'C2', 'C14663', 400, 280, 90),
        makeComp('u1', 'U1', 'C7972', 500, 220, 0),
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 160, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 580, 140, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 120, y: 220 }, { x: 120, y: 200 }, { x: 160, y: 200 }, { x: 180, y: 200 }] },
        { id: 'w2', points: [{ x: 160, y: 160 }, { x: 160, y: 200 }] },
        // Node A between R1 & R2 with feedback C1
        { id: 'w3', points: [{ x: 260, y: 200 }, { x: 280, y: 200 }, { x: 300, y: 200 }] },
        { id: 'w4', points: [{ x: 280, y: 200 }, { x: 280, y: 120 }, { x: 380, y: 120 }] },
        // Node B between R2, C2 & U1.IN+
        { id: 'w5', points: [{ x: 380, y: 200 }, { x: 400, y: 200 }, { x: 460, y: 200 }] },
        { id: 'w6', points: [{ x: 400, y: 200 }, { x: 400, y: 240 }] },
        // U1.OUT to feedback C1, U1.IN- unity follower, and Vout probe
        { id: 'w7', points: [{ x: 540, y: 220 }, { x: 580, y: 220 }] },
        { id: 'w8', points: [{ x: 460, y: 120 }, { x: 580, y: 120 }, { x: 580, y: 160 }, { x: 580, y: 220 }] },
        { id: 'w9', points: [{ x: 580, y: 220 }, { x: 580, y: 280 }, { x: 440, y: 280 }, { x: 440, y: 240 }, { x: 460, y: 240 }] },
        // Ground rail y=360
        { id: 'w10', points: [{ x: 120, y: 300 }, { x: 120, y: 360 }, { x: 400, y: 360 }, { x: 400, y: 320 }] },
      ],
    },
  },

  // 10. S8050 NPN BJT Low-Side LED Switch
  {
    id: 'bjt-switch',
    name: 'S8050 三极管驱动 LED',
    category: '开关驱动',
    summary: '经典 NPN 三极管 S8050 低边开关电路，通过基极限流电阻与拨动开关控制红光 LED。',
    highlight: 'Ib 放大驱动 · 开关可点击',
    defaultDockTab: 'dc',
    document: {
      id: 'bjt-switch',
      name: 'S8050 NPN 三极管开关驱动 LED',
      description: '点击 SW1 切换基极驱动：闭合时 S8050 饱和导通（Vce < 0.2V）并点亮红光 LED；断开时截止。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00005,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 140, 260, 0, { voltage: 5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 140, 380, 0),
        makeComp('sw1', 'SW1', 'C318884', 240, 260, 0, { closed: true }),
        makeComp('rb', 'Rb', 'C25804', 340, 260, 0),
        makeComp('q1', 'Q1', 'C2146', 440, 260, 0),
        makeComp('rc', 'Rc', 'C22775', 260, 120, 0),
        makeComp('led1', 'LED1', 'C2286', 380, 120, 0),
        makeComp('p1', 'Vbase', 'VIRTUAL-PROBE', 400, 180, 0, { probeName: 'Vbase', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vcol', 'VIRTUAL-PROBE', 520, 160, 0, { probeName: 'Vcol', probeColor: '#f43f5e' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 140, y: 220 }, { x: 140, y: 120 }, { x: 220, y: 120 }] },
        { id: 'w2', points: [{ x: 140, y: 180 }, { x: 180, y: 180 }, { x: 180, y: 260 }, { x: 200, y: 260 }] },
        { id: 'w3', points: [{ x: 300, y: 120 }, { x: 340, y: 120 }] },
        { id: 'w4', points: [{ x: 420, y: 120 }, { x: 460, y: 120 }, { x: 460, y: 180 }, { x: 460, y: 220 }] },
        { id: 'w5', points: [{ x: 520, y: 180 }, { x: 460, y: 180 }] },
        { id: 'w6', points: [{ x: 280, y: 260 }, { x: 300, y: 260 }] },
        { id: 'w7', points: [{ x: 380, y: 260 }, { x: 400, y: 260 }] },
        { id: 'w8', points: [{ x: 400, y: 200 }, { x: 400, y: 260 }] },
        { id: 'w9', points: [{ x: 140, y: 300 }, { x: 140, y: 360 }, { x: 460, y: 360 }, { x: 460, y: 300 }] },
      ],
    },
  },

  // 11. 4x 1N5819W Full-Wave Bridge Rectifier + Filter Cap
  {
    id: 'bridge-rectifier',
    name: '1N5819W 桥式全波整流',
    category: '整流电源',
    summary: '4 只低压降肖特基二极管构成全波桥式整流 + 10µF 滤波电容，纹波频率翻倍、效率更高。',
    highlight: '全波整流 · 低纹波直流',
    defaultDockTab: 'tran',
    document: {
      id: 'bridge-rectifier',
      name: '4×1N5819W 肖特基全波桥式整流电源',
      description: '浮地交流输入 5Vpk @ 1kHz，正负半周均向 10µF 滤波电容充电，输出更平滑的直流电压。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.000015,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        // Floating AC source (neither pin wired directly to GND!)
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 120, 260, 0, {
          voltage: 0,
          amplitude: 5,
          frequency: 1000,
          waveform: 'sine',
          acMag: 1,
          acPhase: 0,
        }),
        makeComp('d1', 'D1', 'C2099', 280, 180, 0),
        makeComp('d2', 'D2', 'C2099', 280, 240, 0),
        makeComp('d3', 'D3', 'C2099', 280, 300, 180),
        makeComp('d4', 'D4', 'C2099', 280, 360, 180),
        makeComp('c1', 'C1', 'C19702', 440, 260, 90),
        makeComp('r1', 'R1', 'C21190', 540, 260, 90),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 400, 380, 0),
        makeComp('p1', 'Vout', 'VIRTUAL-PROBE', 540, 120, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
      ],
      wires: [
        // AC_A rail: V1+(120,220) -> D1.A(240,180) and D3.K(240,300)
        { id: 'w1', points: [{ x: 120, y: 220 }, { x: 200, y: 220 }, { x: 200, y: 180 }, { x: 240, y: 180 }] },
        { id: 'w2', points: [{ x: 200, y: 220 }, { x: 200, y: 300 }, { x: 240, y: 300 }] },
        // AC_B rail: V1-(120,300) -> D2.A(240,240) and D4.K(240,360)
        { id: 'w3', points: [{ x: 120, y: 300 }, { x: 120, y: 360 }, { x: 180, y: 360 }, { x: 240, y: 360 }] },
        { id: 'w4', points: [{ x: 180, y: 360 }, { x: 180, y: 240 }, { x: 240, y: 240 }] },
        // DC+ rail y=180
        { id: 'w5', points: [{ x: 320, y: 180 }, { x: 360, y: 180 }, { x: 440, y: 180 }, { x: 540, y: 180 }, { x: 540, y: 220 }] },
        { id: 'w6', points: [{ x: 320, y: 240 }, { x: 360, y: 240 }, { x: 360, y: 180 }] },
        { id: 'w7', points: [{ x: 440, y: 180 }, { x: 440, y: 220 }] },
        { id: 'w8', points: [{ x: 540, y: 140 }, { x: 540, y: 180 }] },
        // DC- / GND rail y=360
        { id: 'w9', points: [{ x: 320, y: 300 }, { x: 340, y: 300 }, { x: 340, y: 360 }, { x: 400, y: 360 }, { x: 540, y: 360 }, { x: 540, y: 300 }] },
        { id: 'w10', points: [{ x: 320, y: 360 }, { x: 340, y: 360 }] },
        { id: 'w11', points: [{ x: 440, y: 300 }, { x: 440, y: 360 }] },
      ],
    },
  },

  // 12. AMS1117-3.3 + STM32F103C8T6 PWM Driving AO3400A & Blue LED
  {
    id: 'stm32-ldo-pwm',
    name: 'STM32F103 PWM 调光电路',
    category: '综合系统',
    summary: '5V 经 AMS1117-3.3 稳压为 STM32F103C8T6 供电，单片机输出 1kHz PWM 驱动 AO3400A 控制蓝光 LED。',
    highlight: 'LDO + MCU + MOS 联动',
    defaultDockTab: 'tran',
    document: {
      id: 'stm32-ldo-pwm',
      name: 'AMS1117-3.3 + STM32F103 PWM 驱动蓝光 LED',
      description: '选中 U2 (STM32F103C8T6) 可在右侧实时调节 PWM 频率与占空比，或切换高/低电平控制蓝光 LED 亮度！',
      simConfig: {
        mode: 'live',
        tranStop: 0.004,
        tranStep: 0.00002,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 100, 260, 0, { voltage: 5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 100, 380, 0),
        makeComp('c1', 'C1', 'C19702', 160, 280, 90),
        makeComp('u1', 'U1', 'C6186', 260, 220, 0),
        makeComp('c2', 'C2', 'C19702', 340, 280, 90),
        makeComp('u2', 'U2', 'C8734', 460, 240, 0, { vNom: 3.3, iSupply: 0.025, icOutMode: 'pwm', icPwmFreq: 1000, icPwmDuty: 0.5 }),
        makeComp('q1', 'Q1', 'C8545', 620, 260, 0),
        makeComp('r1', 'R1', 'C22775', 540, 120, 0),
        makeComp('led1', 'LED1', 'C72041', 640, 120, 0),
        makeComp('p1', 'V3v3', 'VIRTUAL-PROBE', 340, 140, 0, { probeName: 'V3v3', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vpwm', 'VIRTUAL-PROBE', 560, 180, 0, { probeName: 'Vpwm', probeColor: '#38bdf8' }),
        makeComp('p3', 'Vdrain', 'VIRTUAL-PROBE', 720, 160, 0, { probeName: 'Vdrain', probeColor: '#22c55e' }),
      ],
      wires: [
        // 5V rail to U1.IN(220,220) and C1.1(160,240)
        { id: 'w1', points: [{ x: 100, y: 220 }, { x: 160, y: 220 }, { x: 220, y: 220 }] },
        { id: 'w2', points: [{ x: 160, y: 220 }, { x: 160, y: 240 }] },
        // 5V overhead rail to R1.1(500,120) so 3.3V STM32 drives 5V Blue LED cleanly
        { id: 'w3', points: [{ x: 100, y: 220 }, { x: 100, y: 80 }, { x: 500, y: 80 }, { x: 500, y: 120 }] },
        // R1.2(580,120) -> LED1.A(600,120) -> LED1.K(680,120) -> Q1.D(640,220)
        { id: 'w4', points: [{ x: 580, y: 120 }, { x: 600, y: 120 }] },
        { id: 'w5', points: [{ x: 680, y: 120 }, { x: 680, y: 180 }, { x: 680, y: 220 }, { x: 640, y: 220 }] },
        { id: 'w6', points: [{ x: 720, y: 180 }, { x: 680, y: 180 }] },
        // 3.3V rail: U1.OUT(300,220) -> (340,220) -> U2.VCC(400,220)
        { id: 'w7', points: [{ x: 300, y: 220 }, { x: 340, y: 220 }, { x: 400, y: 220 }] },
        { id: 'w8', points: [{ x: 340, y: 160 }, { x: 340, y: 220 }, { x: 340, y: 240 }] },
        // STM32 PWM OUT(520,260) -> Q1.G(580,260)
        { id: 'w9', points: [{ x: 520, y: 260 }, { x: 560, y: 260 }, { x: 580, y: 260 }] },
        { id: 'w10', points: [{ x: 560, y: 200 }, { x: 560, y: 260 }] },
        // GND rail y=360
        { id: 'w11', points: [{ x: 100, y: 300 }, { x: 100, y: 360 }, { x: 640, y: 360 }, { x: 640, y: 300 }] },
        { id: 'w12', points: [{ x: 160, y: 320 }, { x: 160, y: 360 }] },
        { id: 'w13', points: [{ x: 260, y: 260 }, { x: 260, y: 360 }] },
        { id: 'w14', points: [{ x: 340, y: 320 }, { x: 340, y: 360 }] },
        { id: 'w15', points: [{ x: 400, y: 260 }, { x: 400, y: 360 }] },
      ],
    },
  },

  // 13. AO3401A PMOS Reverse-Polarity Protection
  {
    id: 'pmos-reverse-protect',
    name: 'PMOS 防反接保护',
    category: '保护电路',
    summary: '采用 AO3401A P-MOS 管实现超低压降防反接保护：正接导通损耗极小，反接彻底阻断负载电压。',
    highlight: '低压降防反接 · 反接测试',
    defaultDockTab: 'dc',
    document: {
      id: 'pmos-reverse-protect',
      name: 'AO3401A PMOS 高边防反接保护',
      description: '点击 V1 把电压改为 -5V 模拟电源反接：正接时负载接近 5.0V，反接时 VM1 与 Vout 保持 ≈0V 保护后级电路。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00005,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 120, 240, 0, { voltage: 5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 120, 380, 0),
        // PMOS rot=270: D=(-40,-20) left, S=(40,-20) right, G=(0,40) bottom
        makeComp('q1', 'Q1', 'C15127', 280, 220, 270),
        makeComp('rg', 'R2', 'C25804', 280, 320, 90),
        makeComp('vm1', 'VM1', 'VIRTUAL-VOLTMETER', 380, 260, 90, { probeName: 'Vload', probeColor: '#a855f7' }),
        makeComp('rload', 'R1', 'C22775', 460, 260, 90),
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 180, 140, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 460, 140, 0, { probeName: 'Vout', probeColor: '#22c55e' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 120, y: 200 }, { x: 180, y: 200 }, { x: 240, y: 200 }] },
        { id: 'w2', points: [{ x: 180, y: 160 }, { x: 180, y: 200 }] },
        { id: 'w3', points: [{ x: 320, y: 200 }, { x: 380, y: 200 }, { x: 460, y: 200 }, { x: 460, y: 220 }] },
        { id: 'w4', points: [{ x: 380, y: 200 }, { x: 380, y: 220 }] },
        { id: 'w5', points: [{ x: 460, y: 160 }, { x: 460, y: 200 }] },
        { id: 'w6', points: [{ x: 280, y: 260 }, { x: 280, y: 280 }] },
        { id: 'w7', points: [{ x: 120, y: 280 }, { x: 120, y: 360 }, { x: 280, y: 360 }, { x: 380, y: 360 }, { x: 460, y: 360 }, { x: 460, y: 300 }] },
        { id: 'w8', points: [{ x: 380, y: 300 }, { x: 380, y: 360 }] },
      ],
    },
  },

  // 14. Synchronous-style PMOS Buck Converter
  {
    id: 'buck-converter',
    name: 'Buck 降压开关电源',
    category: '开关电源',
    summary: '12V 输入经 AO3401A 高边开关、SS34 肖特基续流、220µH 电感与 47µF 电容滤波输出稳定直流。',
    highlight: '三角波电感电流 · 纹波观测',
    defaultDockTab: 'tran',
    document: {
      id: 'buck-converter',
      name: 'AO3401A + SS34 Buck 降压电源',
      description: '10kHz 50% 占空比驱动高边 PMOS 降压，示波器可同时观察 Vsw 开关节点方波、Vout 输出纹波及 I(L1) 三角波电流。',
      simConfig: {
        mode: 'live',
        tranStop: 0.002,
        tranStep: 0.000005,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 100, 220, 0, { voltage: 12 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 100, 380, 0),
        makeComp('vg', 'Vdrv', 'VIRTUAL-VAC', 180, 280, 0, {
          voltage: 6,
          amplitude: 6,
          frequency: 10000,
          waveform: 'square',
          acMag: 1,
        }),
        // PMOS rot=90 flipX=true: S=(-40,-20) left, D=(40,-20) right, G=(0,40) bottom
        { ...makeComp('q1', 'Q1', 'C15127', 240, 200, 90), flipX: true },
        makeComp('d1', 'D1', 'C2480', 320, 260, 270),
        makeComp('l1', 'L1', 'C167220', 400, 180, 0, { inductance: 220e-6, dcr: 0.2 }),
        makeComp('c1', 'C1', 'C45783', 500, 260, 90, { capacitance: 47e-6 }),
        makeComp('rload', 'R1', 'C22775', 580, 260, 90, { resistance: 22 }),
        makeComp('p1', 'Vsw', 'VIRTUAL-PROBE', 320, 120, 0, { probeName: 'Vsw', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 500, 120, 0, { probeName: 'Vout', probeColor: '#22c55e' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 100, y: 180 }, { x: 200, y: 180 }] },
        { id: 'w2', points: [{ x: 180, y: 240 }, { x: 240, y: 240 }] },
        { id: 'w3', points: [{ x: 280, y: 180 }, { x: 320, y: 180 }, { x: 360, y: 180 }] },
        { id: 'w4', points: [{ x: 320, y: 140 }, { x: 320, y: 180 }, { x: 320, y: 220 }] },
        { id: 'w5', points: [{ x: 440, y: 180 }, { x: 500, y: 180 }, { x: 580, y: 180 }, { x: 580, y: 220 }] },
        { id: 'w6', points: [{ x: 500, y: 140 }, { x: 500, y: 180 }, { x: 500, y: 220 }] },
        { id: 'w7', points: [{ x: 100, y: 260 }, { x: 100, y: 360 }, { x: 180, y: 360 }, { x: 320, y: 360 }, { x: 500, y: 360 }, { x: 580, y: 360 }, { x: 580, y: 300 }] },
        { id: 'w8', points: [{ x: 180, y: 320 }, { x: 180, y: 360 }] },
        { id: 'w9', points: [{ x: 320, y: 300 }, { x: 320, y: 360 }] },
        { id: 'w10', points: [{ x: 500, y: 300 }, { x: 500, y: 360 }] },
      ],
    },
  },

  // 15. NE555 Astable Multivibrator (exact physical 8-pin DIP-8 NE555P)
  {
    id: 'ne555-astable',
    name: 'NE555 脉冲发生器',
    category: '时钟振荡',
    summary: '按真实 DIP-8 逆时针引脚排列（1:GND 2:TRIG 3:OUT 4:RESET 5:CTRL 6:THRES 7:DISCH 8:VCC）连接 NE555P 无稳态振荡电路。',
    highlight: '真实 8 脚 DIP-8 · 实时振荡',
    defaultDockTab: 'tran',
    document: {
      id: 'ne555-astable',
      name: 'NE555P 无稳态多谐振荡器 (DIP-8)',
      description: 'Pin 8(VCC)与 Pin 4(RESET)接 5V，Pin 5(CTRL)经 10nF 滤波接地（默认 2/3 VCC ≈ 3.33V），Pin 2/6 接 C1，Pin 7 接放电端，Pin 3 输出驱动 LED。',
      simConfig: {
        mode: 'live',
        tranStop: 0.004,
        tranStep: 0.00001,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 100, 220, 0, { voltage: 5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 100, 420, 0),
        // NE555P DIP-8 at (360,220):
        // 1:GND(300,160), 2:TRIG(300,200), 3:OUT(300,240), 4:RESET(300,280)
        // 5:CTRL(420,280), 6:THRES(420,240), 7:DISCH(420,200), 8:VCC(420,160)
        makeComp('u1', 'U1', 'C46749', 360, 220, 0),
        makeComp('r1', 'R1', 'C21190', 540, 160, 90),
        makeComp('r2', 'R2', 'C23162', 540, 280, 90),
        makeComp('c1', 'C1', 'C14663', 600, 360, 90),
        makeComp('c_ctrl', 'C2', 'C14663', 480, 360, 90, { capacitance: 1e-8 }),
        makeComp('r3', 'R3', 'C23138', 220, 240, 0),
        makeComp('led1', 'LED1', 'C2286', 160, 300, 90),
        makeComp('p1', 'Vcap', 'VIRTUAL-PROBE', 600, 260, 0, { probeName: 'Vcap', probeColor: '#38bdf8' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 260, 340, 0, { probeName: 'Vout', probeColor: '#f59e0b' }),
      ],
      wires: [
        // 5V rail (y=80) -> U1.8(VCC) & R1.1
        { id: 'w1', points: [{ x: 100, y: 180 }, { x: 100, y: 80 }, { x: 420, y: 80 }, { x: 540, y: 80 }, { x: 540, y: 120 }] },
        { id: 'w2', points: [{ x: 420, y: 80 }, { x: 420, y: 160 }] },
        // Pin 4 (RESET) -> 5V rail along far left (x=60)
        { id: 'w3', points: [{ x: 300, y: 280 }, { x: 280, y: 280 }, { x: 280, y: 380 }, { x: 60, y: 380 }, { x: 60, y: 80 }, { x: 100, y: 80 }] },
        // Pin 7 (DISCH) -> R1.2(540,200) -> R2.1(540,240)
        { id: 'w4', points: [{ x: 420, y: 200 }, { x: 540, y: 200 }, { x: 540, y: 240 }] },
        // Pin 5 (CTRL) -> C2(10nF) -> GND
        { id: 'w5', points: [{ x: 420, y: 280 }, { x: 480, y: 280 }, { x: 480, y: 320 }] },
        // Vcap node: Pin 6 (THRES) & R2.2 & C1.1 & Probe Vcap
        { id: 'w6', points: [{ x: 420, y: 240 }, { x: 500, y: 240 }, { x: 500, y: 320 }, { x: 540, y: 320 }, { x: 600, y: 320 }] },
        { id: 'w7', points: [{ x: 600, y: 280 }, { x: 600, y: 320 }] },
        // Pin 2 (TRIG) joins Vcap node over top (y=120)
        { id: 'w8', points: [{ x: 300, y: 200 }, { x: 260, y: 200 }, { x: 260, y: 120 }, { x: 500, y: 120 }, { x: 500, y: 240 }] },
        // Pin 3 (OUT) -> R3 -> LED1 -> GND + Vout probe
        { id: 'w9', points: [{ x: 300, y: 240 }, { x: 260, y: 240 }] },
        { id: 'w10', points: [{ x: 260, y: 240 }, { x: 260, y: 360 }] },
        { id: 'w11', points: [{ x: 180, y: 240 }, { x: 160, y: 240 }, { x: 160, y: 260 }] },
        // GND rail (y=400): V1-, GND1, LED1.K, C2.2, C1.2, plus U1.1 (Pin 1 GND) routed cleanly on left (x=240->y=160)
        { id: 'w12', points: [{ x: 100, y: 260 }, { x: 100, y: 400 }, { x: 160, y: 400 }, { x: 480, y: 400 }, { x: 600, y: 400 }] },
        { id: 'w13', points: [{ x: 160, y: 340 }, { x: 160, y: 400 }] },
        { id: 'w14', points: [{ x: 300, y: 160 }, { x: 220, y: 160 }, { x: 220, y: 100 }, { x: 120, y: 100 }, { x: 120, y: 400 }] },
      ],
    },
  },

  // 16. LM358 Schmitt Trigger (Hysteresis Comparator)
  {
    id: 'schmitt-trigger',
    name: '施密特触发器 (滞回)',
    category: '运放模拟',
    summary: 'LM358DR 正反馈滞回比较器，将叠加高频干扰的 noisy_sine 波形整形成干净利落的方波。',
    highlight: '噪声整形 · 滞回阈值',
    defaultDockTab: 'tran',
    document: {
      id: 'schmitt-trigger',
      name: 'LM358DR 同相施密特触发器',
      description: '正反馈网络 R1=10kΩ / Rf=47kΩ 形成 ±1.06V 滞回窗口，有效滤除输入噪声抖动并输出规整方波。',
      simConfig: {
        mode: 'live',
        tranStop: 0.004,
        tranStep: 0.00001,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 120, 240, 0, {
          voltage: 0,
          amplitude: 3,
          frequency: 1000,
          waveform: 'noisy_sine',
          acMag: 1,
        }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 120, 380, 0),
        makeComp('r1', 'R1', 'C25804', 240, 200, 0),
        makeComp('rf', 'Rf', 'C25819', 380, 120, 0),
        makeComp('u1', 'U1', 'C7972', 380, 220, 0, { vRailPos: 5, vRailNeg: -5, gbw: 1e6, aol: 100000 }),
        makeComp('rload', 'RL', 'C25804', 520, 280, 90),
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 160, 140, 0, { probeName: 'Vin', probeColor: '#38bdf8' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 480, 160, 0, { probeName: 'Vout', probeColor: '#f59e0b' }),
      ],
      wires: [
        { id: 'w1', points: [{ x: 120, y: 200 }, { x: 160, y: 200 }, { x: 200, y: 200 }] },
        { id: 'w2', points: [{ x: 160, y: 160 }, { x: 160, y: 200 }] },
        { id: 'w3', points: [{ x: 280, y: 200 }, { x: 300, y: 200 }, { x: 340, y: 200 }] },
        // Positive feedback over top
        { id: 'w4', points: [{ x: 300, y: 200 }, { x: 300, y: 120 }, { x: 340, y: 120 }] },
        { id: 'w5', points: [{ x: 420, y: 120 }, { x: 460, y: 120 }, { x: 460, y: 220 }, { x: 420, y: 220 }] },
        // OUT -> probe & RL
        { id: 'w6', points: [{ x: 460, y: 220 }, { x: 480, y: 220 }, { x: 520, y: 220 }, { x: 520, y: 240 }] },
        { id: 'w7', points: [{ x: 480, y: 180 }, { x: 480, y: 220 }] },
        // IN- & returns to GND y=360
        { id: 'w8', points: [{ x: 120, y: 280 }, { x: 120, y: 360 }, { x: 340, y: 360 }, { x: 520, y: 360 }, { x: 520, y: 320 }] },
        { id: 'w9', points: [{ x: 340, y: 240 }, { x: 340, y: 360 }] },
      ],
    },
  },

  // 17. Full MOSFET H-Bridge Driver
  {
    id: 'hbridge-driver',
    name: 'MOSFET H 桥正反转',
    category: '开关驱动',
    summary: '2×AO3401A + 2×AO3400A 组成互补 H 桥，利用网络标签控制左右半桥电平实现负载电压正反转。',
    highlight: '正反转控制 · 网络标签示范',
    defaultDockTab: 'dc',
    document: {
      id: 'hbridge-driver',
      name: 'AO3401A / AO3400A 全 H 桥电机驱动',
      description: '点击 SW_A / SW_B 切换左右半桥输入电平：一高一低时 VM1 显示 +4.9V 或 -4.9V 正反转压差，同高/同低时制动停机。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00005,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        // Power + switches generating net labels GATE_A & GATE_B
        makeComp('v1', 'V1', 'VIRTUAL-VDC', 80, 240, 0, { voltage: 5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 80, 400, 0),
        makeComp('swa', 'SW_A', 'C318884', 160, 200, 0, { closed: false }),
        makeComp('rpa', 'Ra', 'C25804', 240, 240, 90),
        makeComp('nla_ctrl', 'NET1', 'VIRTUAL-NETLABEL', 200, 200, 0, { netName: 'GATE_A' }),
        makeComp('nl_gnd_rpa', 'NET11', 'VIRTUAL-NETLABEL', 240, 280, 0, { netName: 'GND' }),
        makeComp('swb', 'SW_B', 'C318884', 160, 320, 0, { closed: true }),
        makeComp('rpb', 'Rb', 'C25804', 240, 360, 90),
        makeComp('nlb_ctrl', 'NET2', 'VIRTUAL-NETLABEL', 200, 320, 0, { netName: 'GATE_B' }),

        // Left CMOS half-bridge (x=340): Q1 PMOS (top), Q2 NMOS (bottom)
        makeComp('q1', 'Q1', 'C15127', 360, 160, 180), // S(340,120), D(340,200), G(400,160)
        makeComp('q2', 'Q2', 'C8545', 320, 300, 0),    // D(340,260), S(340,340), G(280,300)
        makeComp('nla_top', 'NET3', 'VIRTUAL-NETLABEL', 400, 160, 0, { netName: 'GATE_A' }),
        makeComp('nla_bot', 'NET4', 'VIRTUAL-NETLABEL', 280, 300, 0, { netName: 'GATE_A' }),

        // Right CMOS half-bridge (x=620): Q3 PMOS (top), Q4 NMOS (bottom)
        makeComp('q3', 'Q3', 'C15127', 640, 160, 180), // S(620,120), D(620,200), G(680,160)
        makeComp('q4', 'Q4', 'C8545', 600, 300, 0),    // D(620,260), S(620,340), G(560,300)
        makeComp('nlb_top', 'NET5', 'VIRTUAL-NETLABEL', 680, 160, 0, { netName: 'GATE_B' }),
        makeComp('nlb_bot', 'NET6', 'VIRTUAL-NETLABEL', 560, 300, 0, { netName: 'GATE_B' }),

        // Center bridge load & voltmeter (VM+ on MID_B, VM- on MID_A)
        makeComp('rload', 'R_M', 'C22775', 480, 220, 0),
        makeComp('vm1', 'VM1', 'VIRTUAL-VOLTMETER', 480, 280, 0, { probeName: 'Vmotor', probeColor: '#22c55e' }),
        makeComp('nl_vcc_ctrl', 'NET7', 'VIRTUAL-NETLABEL', 120, 200, 0, { netName: 'VCC5V' }),
        makeComp('nl_vcc_hb', 'NET8', 'VIRTUAL-NETLABEL', 340, 120, 0, { netName: 'VCC5V' }),
        makeComp('nl_gnd_hb', 'NET9', 'VIRTUAL-NETLABEL', 340, 340, 0, { netName: 'GND' }),
        makeComp('nl_gnd_hb2', 'NET10', 'VIRTUAL-NETLABEL', 620, 340, 0, { netName: 'GND' }),
      ],
      wires: [
        // Supply & switch wiring
        { id: 'w1', points: [{ x: 80, y: 200 }, { x: 120, y: 200 }] },
        { id: 'w2', points: [{ x: 120, y: 200 }, { x: 120, y: 320 }] },
        { id: 'w3', points: [{ x: 200, y: 200 }, { x: 240, y: 200 }] },
        { id: 'w4', points: [{ x: 200, y: 320 }, { x: 240, y: 320 }] },
        { id: 'w5', points: [{ x: 80, y: 280 }, { x: 80, y: 380 }, { x: 240, y: 380 }, { x: 240, y: 400 }] },
        { id: 'w6', points: [{ x: 80, y: 380 }, { x: 80, y: 400 }] },
        // Top 5V bridge rail
        { id: 'w7', points: [{ x: 340, y: 120 }, { x: 620, y: 120 }] },
        // Left & right midpoints
        { id: 'w8', points: [{ x: 340, y: 200 }, { x: 340, y: 220 }, { x: 340, y: 260 }] },
        { id: 'w9', points: [{ x: 620, y: 200 }, { x: 620, y: 220 }, { x: 620, y: 260 }] },
        // Load & voltmeter across MID_A(340,220) and MID_B(620,220)
        { id: 'w10', points: [{ x: 340, y: 220 }, { x: 440, y: 220 }] },
        { id: 'w11', points: [{ x: 520, y: 220 }, { x: 620, y: 220 }] },
        { id: 'w12', points: [{ x: 440, y: 280 }, { x: 340, y: 280 }, { x: 340, y: 220 }] },
        { id: 'w13', points: [{ x: 520, y: 280 }, { x: 620, y: 280 }, { x: 620, y: 220 }] },
      ],
    },
  },

  // 18. LM358 Differential Amplifier
  {
    id: 'diff-amp',
    name: 'LM358 差分放大电路',
    category: '运放模拟',
    summary: '4 电阻平衡差分放大器（10kΩ / 47kΩ），抑制 2.5V 共模直流偏置并将 0.4V 差模交流放大 4.7 倍。',
    highlight: '共模抑制 · 4.7× 差模增益',
    defaultDockTab: 'tran',
    document: {
      id: 'diff-amp',
      name: 'LM358DR 差分放大器 (4.7×)',
      description: 'V- 接 2.5V 共模直流，V+ 接 2.5V 直流叠加 ±0.4V 正弦波：输出端共模被完全抵消，得到以 0V 为中心的 ±1.88V 放大波形。',
      simConfig: {
        mode: 'live',
        tranStop: 0.004,
        tranStep: 0.000015,
        acStartHz: 10,
        acStopHz: 1000000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('v_sig', 'Vp', 'VIRTUAL-VAC', 120, 200, 0, {
          voltage: 2.5,
          amplitude: 0.4,
          frequency: 1000,
          waveform: 'sine',
          acMag: 1,
        }),
        makeComp('v_cm', 'Vn', 'VIRTUAL-VDC', 120, 320, 0, { voltage: 2.5 }),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 120, 420, 0),
        makeComp('r1', 'R1', 'C25804', 240, 200, 0),   // 10k to IN+
        makeComp('r2', 'R2', 'C25804', 240, 240, 0),   // 10k to IN-
        makeComp('r3', 'R3', 'C25819', 320, 120, 90),  // 47k IN+ to GND
        makeComp('rf', 'Rf', 'C25819', 420, 320, 0),   // 47k OUT to IN-
        makeComp('u1', 'U1', 'C7972', 420, 220, 0, { vRailPos: 12, vRailNeg: -12, gbw: 1e6, aol: 100000 }),
        makeComp('p1', 'Vin_p', 'VIRTUAL-PROBE', 160, 120, 0, { probeName: 'Vin_p', probeColor: '#38bdf8' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 540, 160, 0, { probeName: 'Vout', probeColor: '#f59e0b' }),
        makeComp('nl_gnd_r3', 'GND2', 'VIRTUAL-GND', 320, 60, 180),
      ],
      wires: [
        // Vp -> R1 -> IN+ & R3 -> GND
        { id: 'w1', points: [{ x: 120, y: 160 }, { x: 160, y: 160 }, { x: 200, y: 160 }, { x: 200, y: 200 }] },
        { id: 'w2', points: [{ x: 160, y: 140 }, { x: 160, y: 160 }] },
        { id: 'w3', points: [{ x: 280, y: 200 }, { x: 320, y: 200 }, { x: 380, y: 200 }] },
        { id: 'w4', points: [{ x: 320, y: 160 }, { x: 320, y: 200 }] },
        // Vn -> R2 -> IN- & Rf
        { id: 'w5', points: [{ x: 120, y: 280 }, { x: 200, y: 280 }, { x: 200, y: 240 }] },
        { id: 'w6', points: [{ x: 280, y: 240 }, { x: 340, y: 240 }, { x: 380, y: 240 }] },
        { id: 'w7', points: [{ x: 340, y: 240 }, { x: 340, y: 320 }, { x: 380, y: 320 }] },
        // Rf -> OUT -> probe
        { id: 'w8', points: [{ x: 460, y: 320 }, { x: 500, y: 320 }, { x: 500, y: 220 }, { x: 460, y: 220 }] },
        { id: 'w9', points: [{ x: 500, y: 220 }, { x: 540, y: 220 }, { x: 540, y: 180 }] },
        // Ground returns
        { id: 'w10', points: [{ x: 120, y: 240 }, { x: 60, y: 240 }, { x: 60, y: 400 }, { x: 120, y: 400 }] },
        { id: 'w11', points: [{ x: 120, y: 360 }, { x: 120, y: 400 }] },
      ],
    },
  },

  // 19. CR2032 Low-Power Microamp Detection
  {
    id: 'cr2032-low-power',
    name: 'CR2032 低功耗微安检测',
    category: '低功耗与电池',
    summary: '3V 纽扣电池（内阻 15Ω，220mAh）串联微安探针测 30µA 休眠电流；按住按键唤醒 3mA 负载可观察内阻压降跌落。',
    highlight: 'µA/nA 自动量程 · 续航估算',
    defaultDockTab: 'tran',
    document: {
      id: 'cr2032-low-power',
      name: 'CR2032 低功耗微安检测电路',
      description: '模拟 MCU 休眠（100kΩ → ~30µA）与按住按键唤醒（1kΩ → ~3mA）两种功耗状态，右侧选中 IP1 或 BT1 查看实时续航估算。',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00002,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('bt1', 'BT1', 'VIRTUAL-BAT-CR2032', 120, 220, 0),
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 120, 320, 0),
        makeComp('ip1', 'IP1', 'VIRTUAL-IPROBE-LP', 240, 180, 0, {
          probeName: 'I_bat',
          probeColor: '#2dd4bf',
          shuntMode: 'low_power',
        }),
        makeComp('p1', 'Vbat', 'VIRTUAL-PROBE', 340, 120, 0, {
          probeName: 'Vbat',
          probeColor: '#38bdf8',
        }),
        makeComp('r_sleep', 'R_slp', 'C25804', 340, 240, 90, { resistance: 100000 }), // 100k -> ~30uA
        makeComp('btn1', 'BTN1', 'C318885', 420, 180, 0, { closed: false }),
        makeComp('r_wake', 'R_wk', 'C21190', 460, 240, 90, { resistance: 1000 }),   // 1k -> ~3mA when pressed
      ],
      wires: [
        { id: 'w1', points: [{ x: 120, y: 180 }, { x: 200, y: 180 }] },
        { id: 'w2', points: [{ x: 280, y: 180 }, { x: 340, y: 180 }, { x: 380, y: 180 }] },
        { id: 'w3', points: [{ x: 340, y: 140 }, { x: 340, y: 180 }] },
        { id: 'w4', points: [{ x: 340, y: 180 }, { x: 340, y: 200 }] },
        { id: 'w5', points: [{ x: 460, y: 180 }, { x: 460, y: 200 }] },
        { id: 'w6', points: [{ x: 120, y: 260 }, { x: 120, y: 300 }, { x: 340, y: 300 }, { x: 460, y: 300 }, { x: 460, y: 280 }] },
        { id: 'w7', points: [{ x: 340, y: 280 }, { x: 340, y: 300 }] },
      ],
    },
  },

  // 20. Piezoelectric Ceramic Preamplifier
  {
    id: 'piezo-preamp',
    name: '压电陶瓷片前置放大电路',
    category: '小信号与传感器',
    summary: '50mV 压电陶瓷片（22nF + 1kΩ）经 1MΩ 偏置与 LM358 48× 同相放大，输出 >2V 阻尼脉冲（支持点击画布敲击）。',
    highlight: '微弱信号 · 点击敲击产生脉冲',
    defaultDockTab: 'tran',
    document: {
      id: 'piezo-preamp',
      name: '压电陶瓷片 + LM358 前置放大',
      description: '模拟压电片敲击产生 50mV@4kHz 阻尼衰减脉冲，经 LM358 放大 48 倍输出。点击画布上的 PZ1 可手动触发一次敲击！',
      simConfig: {
        mode: 'live',
        tranStop: 0.005,
        tranStep: 0.00001,
        acStartHz: 100,
        acStopHz: 100000,
        acPointsPerDec: 20,
      },
      components: [
        makeComp('pz1', 'PZ1', 'VIRTUAL-PIEZO', 140, 220, 0, {
          amplitude: 0.05,
          frequency: 4000,
          capacitance: 22e-9,
          internalResistance: 1000,
          dampingMs: 0.8,
          piezoMode: 'pulse',
        }),
        makeComp('r_bias', 'R_bias', 'C25804', 220, 260, 90, { resistance: 1000000 }), // 1M bias
        makeComp('u1', 'U1', 'C7972', 360, 200, 0, { vRailPos: 12, vRailNeg: -12, gbw: 1e6, aol: 100000 }),
        makeComp('rg', 'Rg', 'C25804', 280, 260, 90, { resistance: 10000 }),          // 10k
        makeComp('rf', 'Rf', 'C25819', 360, 280, 0, { resistance: 470000 }),          // 470k -> Av=48
        makeComp('gnd1', 'GND1', 'VIRTUAL-GND', 140, 340, 0),
        makeComp('p_in', 'Vpiezo', 'VIRTUAL-PROBE', 220, 120, 0, { probeName: 'Vpiezo', probeColor: '#c084fc' }),
        makeComp('p_out', 'Vout', 'VIRTUAL-PROBE', 460, 140, 0, { probeName: 'Vout', probeColor: '#f59e0b' }),
      ],
      wires: [
        // PZ1+ -> IN+(320,180), R_bias(220,220), probe Vpiezo(220,140)
        { id: 'w1', points: [{ x: 140, y: 180 }, { x: 220, y: 180 }, { x: 320, y: 180 }] },
        { id: 'w2', points: [{ x: 220, y: 140 }, { x: 220, y: 180 }] },
        { id: 'w3', points: [{ x: 220, y: 180 }, { x: 220, y: 220 }] },
        // IN-(320,220) -> Rg(280,220) & Rf(320,280)
        { id: 'w4', points: [{ x: 320, y: 220 }, { x: 280, y: 220 }] },
        { id: 'w5', points: [{ x: 320, y: 220 }, { x: 320, y: 280 }] },
        // Rf(400,280) -> OUT(400,200) -> probe Vout(460,160)
        { id: 'w6', points: [{ x: 400, y: 280 }, { x: 440, y: 280 }, { x: 440, y: 200 }, { x: 400, y: 200 }] },
        { id: 'w7', points: [{ x: 440, y: 200 }, { x: 460, y: 200 }, { x: 460, y: 160 }] },
        // Ground rail y=320
        { id: 'w8', points: [{ x: 140, y: 260 }, { x: 140, y: 320 }, { x: 280, y: 320 }, { x: 280, y: 300 }] },
        { id: 'w9', points: [{ x: 220, y: 300 }, { x: 220, y: 320 }] },
      ],
    },
  },

  // 21. Two-Stage Amp + 5-Pin Op-Amp Schmitt Trigger (Real +5V/0V Rails)
  {
    id: 'amp-schmitt-5pin',
    name: '两级放大 + 5脚滞回比较器',
    category: '模拟与滤波',
    summary: '5脚 LM358 接真实 +5V/GND 供电：U1 11倍同相放大，U2 正反馈滞回比较器（Vt- 0.80V / Vt+ 1.05V）。默认输入 25mV 输出 0↔5V 方波；将 V1 降到 5mV 可看到 U2 稳稳锁死在 5V。',
    highlight: '5脚供电 · 真滞回锁存',
    defaultDockTab: 'tran',
    document: {
      id: 'amp-schmitt-5pin',
      name: '两级放大 + 5脚滞回比较器（+5V 单电源）',
      description: 'U1/U2 的 8 脚 V+ 通过 VCC 网络标签接真实 5V 电源、4 脚 V- 接地。把 V1 幅度降到 5mV 时 U2 会稳稳锁死在 5V 轨上；调回 ≥25mV 时输出 0V/5V 清晰方波。',
      simConfig: {
        mode: 'live',
        tranStop: 0.004,
        tranStep: 0.00001,
        acStartHz: 10,
        acStopHz: 100000,
        acPointsPerDec: 15,
      },
      components: [
        // +5V supply rail with VCC net label
        makeComp('vcc', 'VCC5', 'VIRTUAL-VDC', 100, 100, 0, { voltage: 5 }),
        makeComp('nl_vcc0', 'NET0', 'VIRTUAL-NETLABEL', 100, 60, 0, { netName: 'VCC' }),
        makeComp('gnd_vcc', 'GND0', 'VIRTUAL-GND', 100, 160, 0),
        // 1V DC bias reference V2
        makeComp('v2', 'V2', 'VIRTUAL-VDC', 100, 400, 0, { voltage: 1 }),
        makeComp('gnd_v2', 'GND1', 'VIRTUAL-GND', 100, 460, 0),
        // Small AC input V1 (25mVpk @ 1kHz)
        makeComp('v1', 'V1', 'VIRTUAL-VAC', 160, 220, 0, {
          voltage: 0,
          amplitude: 0.025,
          frequency: 1000,
          waveform: 'sine',
          acMag: 0.025,
        }),
        // Stage 1: U1 non-inverting amp (Av = 1 + 10k/1k = 11)
        makeComp('c1', 'C1', 'C19702', 220, 360, 0),
        makeComp('rg', 'Rg', 'C21190', 260, 280, 90),
        makeComp('rf', 'Rf', 'C25804', 360, 320, 0),
        makeComp('u1', 'U1', 'C7972', 360, 200, 0, { vRailPos: 5, vRailNeg: 0, gbw: 1e6, aol: 100000 }),
        makeComp('nl_vcc1', 'NET1', 'VIRTUAL-NETLABEL', 360, 140, 0, { netName: 'VCC' }),
        makeComp('gnd_u1', 'GND2', 'VIRTUAL-GND', 360, 260, 0),
        // Stage 2: U2 positive-feedback Schmitt trigger comparator (Vt- = 0.80V, Vt+ = 1.05V)
        makeComp('r1', 'R1', 'C25804', 480, 180, 0, { resistance: 10000 }),
        makeComp('r2', 'R2', 'C25819', 600, 80, 0, { resistance: 200000 }),
        makeComp('u2', 'U2', 'C7972', 600, 200, 0, { vRailPos: 5, vRailNeg: 0, gbw: 1e6, aol: 100000 }),
        makeComp('nl_vcc2', 'NET2', 'VIRTUAL-NETLABEL', 600, 140, 0, { netName: 'VCC' }),
        makeComp('gnd_u2', 'GND3', 'VIRTUAL-GND', 600, 260, 0),
        makeComp('rl', 'RL', 'C25804', 700, 260, 90, { resistance: 10000 }),
        makeComp('gnd_rl', 'GND4', 'VIRTUAL-GND', 700, 320, 0),
        // Probes
        makeComp('p1', 'Vin', 'VIRTUAL-PROBE', 220, 120, 0, { probeName: 'Vin', probeColor: '#f59e0b' }),
        makeComp('p2', 'Vout', 'VIRTUAL-PROBE', 440, 120, 0, { probeName: 'Vout', probeColor: '#38bdf8' }),
        makeComp('p3', 'Vout2', 'VIRTUAL-PROBE', 700, 140, 0, { probeName: 'Vout2', probeColor: '#22c55e' }),
      ],
      wires: [
        { id: 'w_in', points: [{ x: 160, y: 180 }, { x: 220, y: 180 }, { x: 320, y: 180 }] },
        { id: 'w_p1', points: [{ x: 220, y: 140 }, { x: 220, y: 180 }] },
        { id: 'w_vbias1', points: [{ x: 100, y: 360 }, { x: 160, y: 360 }, { x: 180, y: 360 }] },
        { id: 'w_v1_neg', points: [{ x: 160, y: 260 }, { x: 160, y: 360 }] },
        { id: 'w_c1_rg', points: [{ x: 260, y: 360 }, { x: 260, y: 320 }] },
        { id: 'w_rg_u1', points: [{ x: 260, y: 240 }, { x: 260, y: 220 }, { x: 300, y: 220 }, { x: 320, y: 220 }] },
        { id: 'w_rf_l', points: [{ x: 300, y: 220 }, { x: 300, y: 320 }, { x: 320, y: 320 }] },
        { id: 'w_rf_r', points: [{ x: 400, y: 320 }, { x: 440, y: 320 }, { x: 440, y: 200 }, { x: 400, y: 200 }] },
        { id: 'w_u1_r1', points: [{ x: 440, y: 200 }, { x: 440, y: 180 }] },
        { id: 'w_p2', points: [{ x: 440, y: 140 }, { x: 440, y: 180 }] },
        { id: 'w_u1_vcc', points: [{ x: 360, y: 160 }, { x: 360, y: 140 }] },
        { id: 'w_r1_u2', points: [{ x: 520, y: 180 }, { x: 540, y: 180 }, { x: 560, y: 180 }] },
        { id: 'w_r2_l', points: [{ x: 540, y: 180 }, { x: 540, y: 80 }, { x: 560, y: 80 }] },
        { id: 'w_r2_r', points: [{ x: 640, y: 80 }, { x: 660, y: 80 }, { x: 660, y: 200 }, { x: 640, y: 200 }] },
        { id: 'w_u2_vcc', points: [{ x: 600, y: 160 }, { x: 600, y: 140 }] },
        { id: 'w_vbias_u2', points: [{ x: 160, y: 360 }, { x: 160, y: 400 }, { x: 520, y: 400 }, { x: 520, y: 220 }, { x: 560, y: 220 }] },
        { id: 'w_u2_out', points: [{ x: 660, y: 200 }, { x: 700, y: 200 }, { x: 700, y: 220 }] },
        { id: 'w_p3', points: [{ x: 700, y: 160 }, { x: 700, y: 200 }] },
      ],
    },
  },
];

// Clean up LM358 feedback routing so no wire crosses Vin visually:
// Note: in `lm358-amp`, w4 connects (260,240)->(280,240)->(280,140)->(320,140)
// while w1 goes (160,200)->(320,200). They cross orthogonally WITHOUT connecting (no vertex on intersection).
// To be even cleaner visually, replace w4 with a clean overhead jump on the output side or let Rg sit at x=280 and route Vin cleanly:
// Wait: pin0(IN+)=(320,200), pin1(IN-)=(320,240). Putting Rf BELOW the opamp at y=300 completely eliminates any wire crossing!
const lm358Template = CIRCUIT_TEMPLATES.find((t) => t.id === 'lm358-amp');
if (lm358Template) {
  const rf = lm358Template.document.components.find((c) => c.id === 'rf');
  if (rf) {
    rf.x = 360;
    rf.y = 300;
  }
  lm358Template.document.wires = [
    // Vin -> IN+(320,200)
    { id: 'w1', points: [{ x: 160, y: 200 }, { x: 320, y: 200 }] },
    { id: 'w2', points: [{ x: 220, y: 160 }, { x: 220, y: 200 }] },
    // IN-(320,240) -> (280,240) -> Rg.1(280,260) and Rf.1(320,300)
    { id: 'w3', points: [{ x: 320, y: 240 }, { x: 260, y: 240 }, { x: 260, y: 260 }] },
    { id: 'w4', points: [{ x: 300, y: 240 }, { x: 300, y: 300 }, { x: 320, y: 300 }] },
    // Rf.2(400,300) -> (440,300) -> (440,220) -> OUT(400,220)
    { id: 'w5', points: [{ x: 400, y: 300 }, { x: 440, y: 300 }, { x: 440, y: 220 }, { x: 400, y: 220 }] },
    // OUT rail to RL.1(520,240) and probe Vout(520,160)
    { id: 'w6', points: [{ x: 440, y: 220 }, { x: 520, y: 220 }, { x: 520, y: 240 }] },
    { id: 'w7', points: [{ x: 520, y: 160 }, { x: 520, y: 220 }] },
    // Ground rail y=360
    { id: 'w8', points: [{ x: 160, y: 280 }, { x: 160, y: 360 }, { x: 520, y: 360 }, { x: 520, y: 320 }] },
    { id: 'w9', points: [{ x: 260, y: 340 }, { x: 260, y: 360 }] },
  ];
}

export function cloneTemplateDocument(templateId: string) {
  const tpl = CIRCUIT_TEMPLATES.find((t) => t.id === templateId) ?? CIRCUIT_TEMPLATES[0];
  return JSON.parse(JSON.stringify(tpl.document));
}
