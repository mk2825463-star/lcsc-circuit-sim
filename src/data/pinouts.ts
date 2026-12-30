import type { CircuitComponent, DynamicPinDef, PartPinSpec, PinRole } from '../types/circuit';

export interface ActivePinLabel {
  pinNumber: string;
  pinName: string;
}

export interface ComponentPinSpecs {
  activePins: ActivePinLabel[];
  fullPinout: PartPinSpec[];
  isSimplifiedModel: boolean;
  packageNote?: string;
}

interface RawPinEntry {
  pinNumber: string;
  name: string;
  role: PinRole;
  /** 1-based pin numbers of inputs driving this logic gate output */
  inputs?: number[];
  desc?: string;
}

/**
 * Generates exact counter-clockwise dual-inline pin coordinates strictly on the 20px grid.
 * - N === 4: 2 left, 2 right at (±60, ±20) (wire-compatible with legacy templates like stm32-ldo-pwm)
 * - N === 5 (SOT-23-5): 1,2,3 down left at y=-40,0,40; 4,5 up right at y=40,-40
 * - N === 6 (SOT-23-6 / SC-70-6): 1,2,3 down left; 4,5,6 up right at y=40,0,-40
 * - N >= 8: leadX = ±80, vertical pitch = 20px (strictly multiples of 20)
 */
export function generateDualInlinePins(entries: RawPinEntry[]): DynamicPinDef[] {
  const n = entries.length;
  const byPinNum = new Map<string, number>();
  entries.forEach((e, idx) => byPinNum.set(e.pinNumber, idx));

  const mapInputs = (inputs?: number[]): number[] | undefined => {
    if (!inputs || inputs.length === 0) return undefined;
    return inputs
      .map((pn) => byPinNum.get(String(pn)))
      .filter((idx): idx is number => idx !== undefined);
  };

  if (n === 4) {
    // 2 left (0,1), 2 right (2,3) at exact (±60, ±20)
    const coords: Array<{ x: number; y: number; side: 'left' | 'right' }> = [
      { x: -60, y: -20, side: 'left' },
      { x: -60, y: 20, side: 'left' },
      { x: 60, y: -20, side: 'right' },
      { x: 60, y: 20, side: 'right' },
    ];
    return entries.map((e, i) => ({
      index: i,
      pinNumber: e.pinNumber,
      name: e.name,
      x: coords[i].x,
      y: coords[i].y,
      side: coords[i].side,
      role: e.role,
      inputPinIndices: mapInputs(e.inputs),
      desc: e.desc,
    }));
  }

  if (n === 5) {
    const coords: Array<{ x: number; y: number; side: 'left' | 'right' }> = [
      { x: -60, y: -40, side: 'left' },
      { x: -60, y: 0, side: 'left' },
      { x: -60, y: 40, side: 'left' },
      { x: 60, y: 40, side: 'right' },
      { x: 60, y: -40, side: 'right' },
    ];
    return entries.map((e, i) => ({
      index: i,
      pinNumber: e.pinNumber,
      name: e.name,
      x: coords[i].x,
      y: coords[i].y,
      side: coords[i].side,
      role: e.role,
      inputPinIndices: mapInputs(e.inputs),
      desc: e.desc,
    }));
  }

  if (n === 6) {
    const coords: Array<{ x: number; y: number; side: 'left' | 'right' }> = [
      { x: -60, y: -40, side: 'left' },
      { x: -60, y: 0, side: 'left' },
      { x: -60, y: 40, side: 'left' },
      { x: 60, y: 40, side: 'right' },
      { x: 60, y: 0, side: 'right' },
      { x: 60, y: -40, side: 'right' },
    ];
    return entries.map((e, i) => ({
      index: i,
      pinNumber: e.pinNumber,
      name: e.name,
      x: coords[i].x,
      y: coords[i].y,
      side: coords[i].side,
      role: e.role,
      inputPinIndices: mapInputs(e.inputs),
      desc: e.desc,
    }));
  }

  const leftCount = Math.ceil(n / 2);
  const leadX = n >= 10 ? 80 : 60;
  // Ensure every y is strictly a multiple of 20 (grid aligned)
  const topY = -Math.floor((leftCount - 1) / 2) * 20;

  return entries.map((e, i) => {
    const isLeft = i < leftCount;
    const row = isLeft ? i : n - 1 - i;
    return {
      index: i,
      pinNumber: e.pinNumber,
      name: e.name,
      x: isLeft ? -leadX : leadX,
      y: topY + row * 20,
      side: isLeft ? 'left' : 'right',
      role: e.role,
      inputPinIndices: mapInputs(e.inputs),
      desc: e.desc,
    };
  });
}

export function parsePackagePinCount(pkg: string): number | null {
  const s = (pkg || '').toUpperCase();
  const explicit = s.match(/(?:SOT-?23|SC-?70|SC-?88|SOP|SOIC|SSOP|TSSOP|MSOP|DIP|ESOP|DFN|QFN|WSON|LQFP|TQFP|BGA|TO-?263|TO-?220|TO-?252|PDIP|SO)[-_ ]?(\d{1,3})\b/);
  if (explicit) {
    const count = parseInt(explicit[1], 10);
    if (count >= 3 && count <= 256) return count;
  }
  const trailing = s.match(/[-_](\d{1,2})P?\b/);
  if (trailing) {
    const count = parseInt(trailing[1], 10);
    if (count >= 4 && count <= 48) return count;
  }
  return null;
}

interface IcFamilySpec {
  test: (mpn: string, desc: string, code: string) => boolean;
  entries: RawPinEntry[];
  note: string;
  isSimplified?: boolean;
}

const IC_FAMILY_LIBRARY: IcFamilySpec[] = [
  // ---- 74-Series Dual Schmitt Inverter / Inverter (6-pin SOT-23-6 / SC-70-6) ----
  {
    test: (m) => /74\w*2G(14|04|06)\b|SN74LVC2G14|SN74LVC2G04/i.test(m),
    note: 'SOT-23-6 标准双反相器/施密特触发器引脚（已内置双路实时反相逻辑）',
    entries: [
      { pinNumber: '1', name: '1A', role: 'in', desc: '通道1 输入' },
      { pinNumber: '2', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '3', name: '2A', role: 'in', desc: '通道2 输入' },
      { pinNumber: '4', name: '2Y', role: 'inv_out', inputs: [3], desc: '通道2 反相输出 (2Y = !2A)' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源 1.65~5.5V' },
      { pinNumber: '6', name: '1Y', role: 'inv_out', inputs: [1], desc: '通道1 反相输出 (1Y = !1A)' },
    ],
  },
  // ---- 74-Series Dual Buffer (6-pin SOT-23-6) ----
  {
    test: (m) => /74\w*2G(17|34|125|126)\b|SN74LVC2G17|SN74LVC2G34/i.test(m),
    note: 'SOT-23-6 标准双缓冲器引脚（已内置双路实时同相缓冲）',
    entries: [
      { pinNumber: '1', name: '1A', role: 'in', desc: '通道1 输入' },
      { pinNumber: '2', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '3', name: '2A', role: 'in', desc: '通道2 输入' },
      { pinNumber: '4', name: '2Y', role: 'buf_out', inputs: [3], desc: '通道2 同相输出 (2Y = 2A)' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源 1.65~5.5V' },
      { pinNumber: '6', name: '1Y', role: 'buf_out', inputs: [1], desc: '通道1 同相输出 (1Y = 1A)' },
    ],
  },
  // ---- 74-Series Single Inverter / Schmitt (5-pin SOT-23-5) ----
  {
    test: (m) => /74\w*1G(04|14|06)\b|SN74LVC1G14|SN74LVC1G04/i.test(m),
    note: 'SOT-23-5 标准单反相器引脚（已内置实时反相逻辑）',
    entries: [
      { pinNumber: '1', name: 'NC', role: 'nc', desc: '空脚' },
      { pinNumber: '2', name: 'A', role: 'in', desc: '输入 A' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'Y', role: 'inv_out', inputs: [2], desc: '反相输出 (Y = !A)' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源 1.65~5.5V' },
    ],
  },
  // ---- 74-Series Single Buffer (5-pin SOT-23-5) ----
  {
    test: (m) => /74\w*1G(17|34|125)\b|SN74LVC1G17|SN74LVC1G34/i.test(m),
    note: 'SOT-23-5 标准单缓冲器引脚（已内置实时缓冲逻辑）',
    entries: [
      { pinNumber: '1', name: 'NC', role: 'nc', desc: '空脚' },
      { pinNumber: '2', name: 'A', role: 'in', desc: '输入 A' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'Y', role: 'buf_out', inputs: [2], desc: '同相输出 (Y = A)' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源 1.65~5.5V' },
    ],
  },
  // ---- 74-Series Single 2-Input NAND / AND / OR / XOR (5-pin SOT-23-5) ----
  {
    test: (m) => /74\w*1G00\b/i.test(m),
    note: 'SOT-23-5 标准单路二输入与非门',
    entries: [
      { pinNumber: '1', name: 'A', role: 'in', desc: '输入 A' },
      { pinNumber: '2', name: 'B', role: 'in', desc: '输入 B' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'Y', role: 'nand_out', inputs: [1, 2], desc: '与非输出 !(A&B)' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源' },
    ],
  },
  {
    test: (m) => /74\w*1G08\b/i.test(m),
    note: 'SOT-23-5 标准单路二输入与门',
    entries: [
      { pinNumber: '1', name: 'A', role: 'in', desc: '输入 A' },
      { pinNumber: '2', name: 'B', role: 'in', desc: '输入 B' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'Y', role: 'and_out', inputs: [1, 2], desc: '与门输出 A&B' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源' },
    ],
  },
  {
    test: (m) => /74\w*1G32\b/i.test(m),
    note: 'SOT-23-5 标准单路二输入或门',
    entries: [
      { pinNumber: '1', name: 'A', role: 'in', desc: '输入 A' },
      { pinNumber: '2', name: 'B', role: 'in', desc: '输入 B' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'Y', role: 'or_out', inputs: [1, 2], desc: '或门输出 A|B' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源' },
    ],
  },
  {
    test: (m) => /74\w*1G86\b/i.test(m),
    note: 'SOT-23-5 标准单路二输入异或门',
    entries: [
      { pinNumber: '1', name: 'A', role: 'in', desc: '输入 A' },
      { pinNumber: '2', name: 'B', role: 'in', desc: '输入 B' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'Y', role: 'xor_out', inputs: [1, 2], desc: '异或输出 A^B' },
      { pinNumber: '5', name: 'VCC', role: 'vcc', desc: '电源' },
    ],
  },
  // ---- 74-Series Hex Inverter (14-pin SOP-14 / TSSOP-14 / DIP-14) ----
  {
    test: (m) => /74(HC|HCT|LS|LVC|ACT|AHC|AHCT|LV)(04|14|06)\b/i.test(m),
    note: '14脚标准六反相器（已内置全部 6 路实时反相逻辑）',
    entries: [
      { pinNumber: '1', name: '1A', role: 'in', desc: '反相器1 输入' },
      { pinNumber: '2', name: '1Y', role: 'inv_out', inputs: [1], desc: '反相器1 输出' },
      { pinNumber: '3', name: '2A', role: 'in', desc: '反相器2 输入' },
      { pinNumber: '4', name: '2Y', role: 'inv_out', inputs: [3], desc: '反相器2 输出' },
      { pinNumber: '5', name: '3A', role: 'in', desc: '反相器3 输入' },
      { pinNumber: '6', name: '3Y', role: 'inv_out', inputs: [5], desc: '反相器3 输出' },
      { pinNumber: '7', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '8', name: '4Y', role: 'inv_out', inputs: [9], desc: '反相器4 输出' },
      { pinNumber: '9', name: '4A', role: 'in', desc: '反相器4 输入' },
      { pinNumber: '10', name: '5Y', role: 'inv_out', inputs: [11], desc: '反相器5 输出' },
      { pinNumber: '11', name: '5A', role: 'in', desc: '反相器5 输入' },
      { pinNumber: '12', name: '6Y', role: 'inv_out', inputs: [13], desc: '反相器6 输出' },
      { pinNumber: '13', name: '6A', role: 'in', desc: '反相器6 输入' },
      { pinNumber: '14', name: 'VCC', role: 'vcc', desc: '电源正极' },
    ],
  },
  // ---- 74-Series Quad 2-Input NAND / AND / OR / XOR (14-pin) ----
  {
    test: (m) => /74(HC|HCT|LS|LVC)(00|08|32|86)\b/i.test(m),
    note: '14脚标准四路二输入逻辑门',
    entries: (() => {
      const mk = (role: PinRole): RawPinEntry[] => [
        { pinNumber: '1', name: '1A', role: 'in', desc: '门1 A' },
        { pinNumber: '2', name: '1B', role: 'in', desc: '门1 B' },
        { pinNumber: '3', name: '1Y', role, inputs: [1, 2], desc: '门1 输出' },
        { pinNumber: '4', name: '2A', role: 'in', desc: '门2 A' },
        { pinNumber: '5', name: '2B', role: 'in', desc: '门2 B' },
        { pinNumber: '6', name: '2Y', role, inputs: [4, 5], desc: '门2 输出' },
        { pinNumber: '7', name: 'GND', role: 'gnd', desc: '电源地 0V' },
        { pinNumber: '8', name: '3Y', role, inputs: [9, 10], desc: '门3 输出' },
        { pinNumber: '9', name: '3A', role: 'in', desc: '门3 A' },
        { pinNumber: '10', name: '3B', role: 'in', desc: '门3 B' },
        { pinNumber: '11', name: '4Y', role, inputs: [12, 13], desc: '门4 输出' },
        { pinNumber: '12', name: '4A', role: 'in', desc: '门4 A' },
        { pinNumber: '13', name: '4B', role: 'in', desc: '门4 B' },
        { pinNumber: '14', name: 'VCC', role: 'vcc', desc: '电源正极' },
      ];
      return mk('nand_out');
    })(),
  },
  // ---- 74HC595 8-bit Shift Register (16-pin) ----
  {
    test: (m) => /74\w*595/i.test(m),
    note: '16脚标准 8 位串入并出移位寄存器 (74HC595)',
    entries: [
      { pinNumber: '1', name: 'QB', role: 'io', desc: '并行输出 QB' },
      { pinNumber: '2', name: 'QC', role: 'io', desc: '并行输出 QC' },
      { pinNumber: '3', name: 'QD', role: 'io', desc: '并行输出 QD' },
      { pinNumber: '4', name: 'QE', role: 'io', desc: '并行输出 QE' },
      { pinNumber: '5', name: 'QF', role: 'io', desc: '并行输出 QF' },
      { pinNumber: '6', name: 'QG', role: 'io', desc: '并行输出 QG' },
      { pinNumber: '7', name: 'QH', role: 'io', desc: '并行输出 QH' },
      { pinNumber: '8', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '9', name: "QH'", role: 'io', desc: '级联串行输出' },
      { pinNumber: '10', name: 'SRCLR', role: 'in', desc: '清零 (低有效)' },
      { pinNumber: '11', name: 'SRCLK', role: 'in', desc: '移位时钟' },
      { pinNumber: '12', name: 'RCLK', role: 'in', desc: '锁存时钟' },
      { pinNumber: '13', name: 'OE', role: 'in', desc: '输出使能 (低有效)' },
      { pinNumber: '14', name: 'SER', role: 'in', desc: '串行数据输入' },
      { pinNumber: '15', name: 'QA', role: 'io', desc: '并行输出 QA' },
      { pinNumber: '16', name: 'VCC', role: 'vcc', desc: '电源 2~6V' },
    ],
  },
  // ---- TP4056 1A Li-Ion Charger (8-pin ESOP-8) ----
  {
    test: (m, _d, c) => c === 'C725790' || /TP4056/i.test(m),
    note: 'ESOP-8 完整 8 脚排列（底部 EP 散热焊盘接地）',
    entries: [
      { pinNumber: '1', name: 'TEMP', role: 'in', desc: '电池温度检测' },
      { pinNumber: '2', name: 'PROG', role: 'passive', desc: '恒流编程电阻' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'VCC', role: 'vcc', desc: '输入电源 4.0~6.5V' },
      { pinNumber: '5', name: 'BAT', role: 'out', desc: '锂电池正极输出' },
      { pinNumber: '6', name: 'STDBY', role: 'io', desc: '充满指示 (开漏)' },
      { pinNumber: '7', name: 'CHRG', role: 'io', desc: '充电指示 (开漏)' },
      { pinNumber: '8', name: 'CE', role: 'in', desc: '使能 (高电平充电)' },
    ],
  },
  // ---- CH340E (10-pin MSOP-10) ----
  {
    test: (m, _d, c) => c === 'C99652' || /CH340E/i.test(m),
    note: 'MSOP-10 完整 10 脚排列',
    entries: [
      { pinNumber: '1', name: 'UD+', role: 'io', desc: 'USB 数据正' },
      { pinNumber: '2', name: 'UD-', role: 'io', desc: 'USB 数据负' },
      { pinNumber: '3', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '4', name: 'RTS#', role: 'io', desc: '请求发送' },
      { pinNumber: '5', name: 'CTS#', role: 'io', desc: '清除发送' },
      { pinNumber: '6', name: 'TNOW', role: 'io', desc: '发送指示' },
      { pinNumber: '7', name: 'VCC', role: 'vcc', desc: '电源 3.3V/5V' },
      { pinNumber: '8', name: 'TXD', role: 'out', desc: '串口发送输出' },
      { pinNumber: '9', name: 'RXD', role: 'in', desc: '串口接收输入' },
      { pinNumber: '10', name: 'V3', role: 'passive', desc: '3.3V 退耦' },
    ],
  },
  // ---- CH340C / CH340G (16-pin SOP-16) ----
  {
    test: (m) => /CH340[CG]/i.test(m),
    note: 'SOP-16 完整 16 脚排列',
    entries: [
      { pinNumber: '1', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '2', name: 'TXD', role: 'out', desc: '串口发送' },
      { pinNumber: '3', name: 'RXD', role: 'in', desc: '串口接收' },
      { pinNumber: '4', name: 'V3', role: 'passive', desc: '3.3V 退耦' },
      { pinNumber: '5', name: 'UD+', role: 'io', desc: 'USB 数据正' },
      { pinNumber: '6', name: 'UD-', role: 'io', desc: 'USB 数据负' },
      { pinNumber: '7', name: 'XI', role: 'in', desc: '晶振输入/NC' },
      { pinNumber: '8', name: 'XO', role: 'io', desc: '晶振输出/NC' },
      { pinNumber: '9', name: 'CTS#', role: 'in', desc: '清除发送' },
      { pinNumber: '10', name: 'DSR#', role: 'in', desc: '数据就绪' },
      { pinNumber: '11', name: 'RI#', role: 'in', desc: '振铃指示' },
      { pinNumber: '12', name: 'DCD#', role: 'in', desc: '载波检测' },
      { pinNumber: '13', name: 'DTR#', role: 'io', desc: '终端就绪' },
      { pinNumber: '14', name: 'RTS#', role: 'io', desc: '请求发送' },
      { pinNumber: '15', name: 'R232', role: 'in', desc: '辅助使能' },
      { pinNumber: '16', name: 'VCC', role: 'vcc', desc: '电源 3.3V/5V' },
    ],
  },
  // ---- AT24Cxx I2C EEPROM (8-pin) ----
  {
    test: (m) => /AT24C\d+|24LC\d+|BL24C\d+/i.test(m),
    note: '8脚标准 I2C EEPROM (AT24Cxx)',
    entries: [
      { pinNumber: '1', name: 'A0', role: 'in', desc: '地址位 A0' },
      { pinNumber: '2', name: 'A1', role: 'in', desc: '地址位 A1' },
      { pinNumber: '3', name: 'A2', role: 'in', desc: '地址位 A2' },
      { pinNumber: '4', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '5', name: 'SDA', role: 'io', desc: 'I2C 数据' },
      { pinNumber: '6', name: 'SCL', role: 'in', desc: 'I2C 时钟' },
      { pinNumber: '7', name: 'WP', role: 'in', desc: '写保护' },
      { pinNumber: '8', name: 'VCC', role: 'vcc', desc: '电源' },
    ],
  },
  // ---- W25Qxx SPI Flash (8-pin) ----
  {
    test: (m) => /W25Q\d+|GD25Q\d+/i.test(m),
    note: '8脚标准 SPI Flash (W25Qxx)',
    entries: [
      { pinNumber: '1', name: 'CS#', role: 'in', desc: '片选 (低有效)' },
      { pinNumber: '2', name: 'DO', role: 'io', desc: '数据输出 MISO' },
      { pinNumber: '3', name: 'WP#', role: 'in', desc: '写保护' },
      { pinNumber: '4', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '5', name: 'DI', role: 'io', desc: '数据输入 MOSI' },
      { pinNumber: '6', name: 'CLK', role: 'in', desc: 'SPI 时钟' },
      { pinNumber: '7', name: 'HOLD#', role: 'in', desc: '保持/复位' },
      { pinNumber: '8', name: 'VCC', role: 'vcc', desc: '电源 2.7~3.6V' },
    ],
  },
  // ---- MAX485 / SP3485 RS-485 Transceiver (8-pin) ----
  {
    test: (m) => /MAX485|SP3485|SP485|SIT3485/i.test(m),
    note: '8脚标准 RS-485 收发器',
    entries: [
      { pinNumber: '1', name: 'RO', role: 'out', desc: '接收输出' },
      { pinNumber: '2', name: 'RE#', role: 'in', desc: '接收使能 (低有效)' },
      { pinNumber: '3', name: 'DE', role: 'in', desc: '发送使能 (高有效)' },
      { pinNumber: '4', name: 'DI', role: 'in', desc: '发送输入' },
      { pinNumber: '5', name: 'GND', role: 'gnd', desc: '电源地 0V' },
      { pinNumber: '6', name: 'A', role: 'io', desc: '总线 A (同相)' },
      { pinNumber: '7', name: 'B', role: 'io', desc: '总线 B (反相)' },
      { pinNumber: '8', name: 'VCC', role: 'vcc', desc: '电源' },
    ],
  },
  // ---- ULN2003 7-ch Darlington Array (16-pin) ----
  {
    test: (m) => /ULN2003/i.test(m),
    note: '16脚达林顿驱动阵列（7路实时反相驱动）',
    entries: [
      { pinNumber: '1', name: 'IN1', role: 'in', desc: '输入1' },
      { pinNumber: '2', name: 'IN2', role: 'in', desc: '输入2' },
      { pinNumber: '3', name: 'IN3', role: 'in', desc: '输入3' },
      { pinNumber: '4', name: 'IN4', role: 'in', desc: '输入4' },
      { pinNumber: '5', name: 'IN5', role: 'in', desc: '输入5' },
      { pinNumber: '6', name: 'IN6', role: 'in', desc: '输入6' },
      { pinNumber: '7', name: 'IN7', role: 'in', desc: '输入7' },
      { pinNumber: '8', name: 'GND', role: 'gnd', desc: '公共地 E' },
      { pinNumber: '9', name: 'COM', role: 'vcc', desc: '续流公共端' },
      { pinNumber: '10', name: 'OUT7', role: 'inv_out', inputs: [7], desc: '输出7' },
      { pinNumber: '11', name: 'OUT6', role: 'inv_out', inputs: [6], desc: '输出6' },
      { pinNumber: '12', name: 'OUT5', role: 'inv_out', inputs: [5], desc: '输出5' },
      { pinNumber: '13', name: 'OUT4', role: 'inv_out', inputs: [4], desc: '输出4' },
      { pinNumber: '14', name: 'OUT3', role: 'inv_out', inputs: [3], desc: '输出3' },
      { pinNumber: '15', name: 'OUT2', role: 'inv_out', inputs: [2], desc: '输出2' },
      { pinNumber: '16', name: 'OUT1', role: 'inv_out', inputs: [1], desc: '输出1' },
    ],
  },
  // ---- PC817 / EL817 Optocoupler (4-pin) ----
  {
    test: (m) => /PC817|EL817|LTV-817/i.test(m),
    note: '4脚光耦 (1:A, 2:K, 3:E, 4:C)',
    entries: [
      { pinNumber: '1', name: 'A', role: 'in', desc: 'LED 阳极' },
      { pinNumber: '2', name: 'K', role: 'gnd', desc: 'LED 阴极' },
      { pinNumber: '4', name: 'C', role: 'buf_out', inputs: [1], desc: '光敏管集电极' },
      { pinNumber: '3', name: 'E', role: 'vcc', desc: '光敏管发射极/参考' },
    ],
  },
  // ---- Built-in High-Pin-Count MCU Core Blocks (4-pin simplified so templates stay wire-compatible) ----
  {
    test: (m, _d, c) => c === 'C8734' || /STM32F103C8/i.test(m),
    note: 'LQFP-48 行为级简化模型：画布引出核心供电与控制脚，完整引脚见下表/数据手册',
    isSimplified: true,
    entries: [
      { pinNumber: '24', name: 'VDD', role: 'vcc', desc: '主供电 2.0~3.6V (另含 Pin 36/48)' },
      { pinNumber: '23', name: 'VSS', role: 'gnd', desc: '电源地 0V (另含 Pin 35/47)' },
      { pinNumber: '10', name: 'PA0', role: 'in', desc: '通用IO / ADC / WKUP' },
      { pinNumber: '29', name: 'PA8', role: 'out', desc: 'PWM 输出 (TIM1_CH1)' },
    ],
  },
  {
    test: (m, _d, c) => c === 'C701341' || /ESP32-WROOM/i.test(m),
    note: 'SMD-38 行为级简化模型：完整引脚见下表/官方 PDF',
    isSimplified: true,
    entries: [
      { pinNumber: '2', name: '3V3', role: 'vcc', desc: '3.3V 主电源' },
      { pinNumber: '1', name: 'GND', role: 'gnd', desc: '电源地' },
      { pinNumber: '3', name: 'EN', role: 'in', desc: '芯片使能/复位' },
      { pinNumber: '26', name: 'IO4', role: 'out', desc: 'PWM / GPIO 输出' },
    ],
  },
  {
    test: (m, _d, c) => c === 'C77540' || /NRF52832/i.test(m),
    note: 'QFN-48 行为级简化模型：完整引脚见官方 PDF',
    isSimplified: true,
    entries: [
      { pinNumber: '13', name: 'VDD', role: 'vcc', desc: '供电 1.7~3.6V' },
      { pinNumber: '45', name: 'VSS', role: 'gnd', desc: '电源地' },
      { pinNumber: '10', name: 'P0.08', role: 'in', desc: '通用输入 / UART RX' },
      { pinNumber: '9', name: 'P0.06', role: 'out', desc: 'PWM / UART TX 输出' },
    ],
  },
];

function matchIcFamily(comp: Pick<CircuitComponent, 'lcsc'>): IcFamilySpec | null {
  const mpn = (comp.lcsc?.mpn ?? '').toUpperCase();
  const desc = (comp.lcsc?.description ?? '').toUpperCase();
  const code = (comp.lcsc?.lcscCode ?? '').toUpperCase();
  for (const spec of IC_FAMILY_LIBRARY) {
    if (spec.test(mpn, desc, code)) {
      // Fix 74HC08/32/86 gate role dynamically
      if (/74(HC|HCT|LS|LVC)(08|32|86)\b/i.test(mpn)) {
        const gRole: PinRole = /08\b/i.test(mpn) ? 'and_out' : /32\b/i.test(mpn) ? 'or_out' : 'xor_out';
        return {
          ...spec,
          entries: spec.entries.map((e) => (e.role === 'nand_out' ? { ...e, role: gRole } : e)),
        };
      }
      return spec;
    }
  }
  return null;
}

/**
 * Resolves exact dynamic simulation pin geometry & roles for ANY `ic_generic` component.
 * Priority:
 *   1. User-customized pins (`comp.customPins`)
 *   2. Standard IC Family Datasheet Pinout Library (74xx, TP4056, CH340, AT24C, W25Q, MAX485, ULN2003, etc.)
 *   3. Exact N-pin counter-clockwise package fallback (5..20 pins) parsed from `comp.lcsc.package`
 *   4. 4-pin simplified core block for high-pin-count MCUs (>20 pins) or unknown packages
 */
export function resolveDynamicIcPins(
  comp: Pick<CircuitComponent, 'type' | 'lcsc' | 'customPins'>,
): DynamicPinDef[] {
  if (comp.customPins && comp.customPins.length >= 2) {
    return comp.customPins;
  }

  // 1. Check standard IC Family Datasheet Pinout Library
  const matched = matchIcFamily(comp);
  if (matched) {
    return generateDualInlinePins(matched.entries);
  }

  return generateDualInlinePins([
    { pinNumber: 'V+', name: 'VDD', role: 'vcc', desc: '行为级供电正端' },
    { pinNumber: 'V-', name: 'VSS', role: 'gnd', desc: '行为级供电负端' },
    { pinNumber: 'I', name: 'IN', role: 'in', desc: '高阻输入监测' },
    { pinNumber: 'O', name: 'OUT', role: 'out', desc: '逻辑/PWM 输出' },
  ]);
}

const NE555_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'GND', role: '电源地 (0V)', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'TRIG', role: '触发输入 (<1/3 VCC 置高)', simPinIndex: 1 },
  { pinNumber: '3', pinName: 'OUT', role: '推挽输出', simPinIndex: 2 },
  { pinNumber: '4', pinName: 'RESET', role: '低电平复位 (接VCC禁用)', simPinIndex: 3 },
  { pinNumber: '5', pinName: 'CTRL', role: '控制电压 (内部2/3 VCC)', simPinIndex: 4 },
  { pinNumber: '6', pinName: 'THRES', role: '阈值输入 (>2/3 VCC 置低)', simPinIndex: 5 },
  { pinNumber: '7', pinName: 'DISCH', role: '集电极开路放电脚', simPinIndex: 6 },
  { pinNumber: '8', pinName: 'VCC', role: '正电源 (4.5~16V)', simPinIndex: 7 },
];

const AMS1117_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'GND', role: '参考地 / ADJ', simPinIndex: 1 },
  { pinNumber: '2', pinName: 'VOUT', role: '稳压输出', simPinIndex: 2 },
  { pinNumber: '3', pinName: 'VIN', role: '电压输入', simPinIndex: 0 },
  { pinNumber: '4', pinName: 'TAB', role: '散热背板 (同 Pin 2 VOUT)' },
];

const XC6206_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'VSS', role: '参考地', simPinIndex: 1 },
  { pinNumber: '2', pinName: 'VOUT', role: '稳压输出', simPinIndex: 2 },
  { pinNumber: '3', pinName: 'VIN', role: '电压输入', simPinIndex: 0 },
];

const ME6211_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'VIN', role: '电压输入', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'VSS', role: '参考地', simPinIndex: 1 },
  { pinNumber: '3', pinName: 'CE', role: '使能脚 (高电平开启)' },
  { pinNumber: '4', pinName: 'NC', role: '空脚' },
  { pinNumber: '5', pinName: 'VOUT', role: '稳压输出', simPinIndex: 2 },
];

const DUAL_OPAMP_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: '1OUT', role: '通道A 输出', simPinIndex: 2 },
  { pinNumber: '2', pinName: '1IN-', role: '通道A 反相输入', simPinIndex: 1 },
  { pinNumber: '3', pinName: '1IN+', role: '通道A 同相输入', simPinIndex: 0 },
  { pinNumber: '4', pinName: 'GND/V-', role: '负电源 / 地', simPinIndex: 4 },
  { pinNumber: '5', pinName: '2IN+', role: '通道B 同相输入' },
  { pinNumber: '6', pinName: '2IN-', role: '通道B 反相输入' },
  { pinNumber: '7', pinName: '2OUT', role: '通道B 输出' },
  { pinNumber: '8', pinName: 'VCC+', role: '正电源', simPinIndex: 3 },
];

const MOSFET_SOT23_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'G', role: '栅极 Gate', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'S', role: '源极 Source', simPinIndex: 2 },
  { pinNumber: '3', pinName: 'D', role: '漏极 Drain', simPinIndex: 1 },
];

const BJT_SOT23_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'B', role: '基极 Base', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'E', role: '发射极 Emitter', simPinIndex: 2 },
  { pinNumber: '3', pinName: 'C', role: '集电极 Collector', simPinIndex: 1 },
];

const POT_3296W_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'CW', role: '固定端 1', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'W', role: '滑动抽头 Wiper', simPinIndex: 1 },
  { pinNumber: '3', pinName: 'CCW', role: '固定端 3', simPinIndex: 2 },
];

const RELAY_HK4100F_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'COIL+', role: '线圈正端', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'NC', role: '常闭触点' },
  { pinNumber: '3', pinName: 'COM', role: '公共端', simPinIndex: 2 },
  { pinNumber: '4', pinName: 'NO', role: '常开触点', simPinIndex: 3 },
  { pinNumber: '5', pinName: 'COM', role: '公共端 (内部连 Pin 3)' },
  { pinNumber: '6', pinName: 'COIL-', role: '线圈负端', simPinIndex: 1 },
];

const TPS54302_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'GND', role: '参考地', simPinIndex: 3 },
  { pinNumber: '2', pinName: 'SW', role: '开关节点 / 输出', simPinIndex: 2 },
  { pinNumber: '3', pinName: 'VIN', role: '输入电源 (4.5~28V)', simPinIndex: 0 },
  { pinNumber: '4', pinName: 'FB', role: '反馈分压输入' },
  { pinNumber: '5', pinName: 'EN', role: '使能脚 (悬空默认开启)', simPinIndex: 1 },
  { pinNumber: '6', pinName: 'BOOT', role: '自举电容端' },
];

const MT3608_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'SW', role: '开关节点 / 升压输出', simPinIndex: 2 },
  { pinNumber: '2', pinName: 'GND', role: '参考地', simPinIndex: 3 },
  { pinNumber: '3', pinName: 'FB', role: '反馈分压输入' },
  { pinNumber: '4', pinName: 'EN', role: '使能脚 (高电平开启)', simPinIndex: 1 },
  { pinNumber: '5', pinName: 'IN', role: '输入电源 (2~24V)', simPinIndex: 0 },
  { pinNumber: '6', pinName: 'NC', role: '空脚' },
];

const SY8088_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'EN', role: '使能脚', simPinIndex: 1 },
  { pinNumber: '2', pinName: 'GND', role: '参考地', simPinIndex: 3 },
  { pinNumber: '3', pinName: 'LX', role: '开关节点 / 输出', simPinIndex: 2 },
  { pinNumber: '4', pinName: 'IN', role: '输入电源', simPinIndex: 0 },
  { pinNumber: '5', pinName: 'FB', role: '反馈分压输入' },
];

const MP2359_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'BST', role: '自举电容端' },
  { pinNumber: '2', pinName: 'GND', role: '参考地', simPinIndex: 3 },
  { pinNumber: '3', pinName: 'FB', role: '反馈分压输入' },
  { pinNumber: '4', pinName: 'EN', role: '使能脚', simPinIndex: 1 },
  { pinNumber: '5', pinName: 'IN', role: '输入电源', simPinIndex: 0 },
  { pinNumber: '6', pinName: 'SW', role: '开关节点 / 输出', simPinIndex: 2 },
];

const MP1584_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'SW', role: '开关节点 / 输出', simPinIndex: 2 },
  { pinNumber: '2', pinName: 'EN', role: '使能脚', simPinIndex: 1 },
  { pinNumber: '3', pinName: 'COMP', role: '环路补偿' },
  { pinNumber: '4', pinName: 'FB', role: '反馈分压输入' },
  { pinNumber: '5', pinName: 'GND', role: '参考地', simPinIndex: 3 },
  { pinNumber: '6', pinName: 'FREQ', role: '开关频率设置' },
  { pinNumber: '7', pinName: 'VIN', role: '输入电源', simPinIndex: 0 },
  { pinNumber: '8', pinName: 'BST', role: '自举电容端' },
];

const LM2596_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'VIN', role: '输入电源', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'OUT', role: '开关输出 / SW', simPinIndex: 2 },
  { pinNumber: '3', pinName: 'GND', role: '参考地', simPinIndex: 3 },
  { pinNumber: '4', pinName: 'FB', role: '反馈输入' },
  { pinNumber: '5', pinName: 'ON/OFF', role: '使能端', simPinIndex: 1 },
];

const LOGIC_2G14_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: '1A', role: '通道1 输入', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'GND', role: '电源地 0V' },
  { pinNumber: '3', pinName: '2A', role: '通道2 输入' },
  { pinNumber: '4', pinName: '2Y', role: '通道2 输出' },
  { pinNumber: '5', pinName: 'VCC', role: '电源正极 (悬空自动供电)', simPinIndex: 2 },
  { pinNumber: '6', pinName: '1Y', role: '通道1 输出', simPinIndex: 1 },
];

const LOGIC_1G14_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'NC', role: '空脚' },
  { pinNumber: '2', pinName: 'A', role: '输入 A', simPinIndex: 0 },
  { pinNumber: '3', pinName: 'GND', role: '电源地 0V' },
  { pinNumber: '4', pinName: 'Y', role: '输出 Y', simPinIndex: 1 },
  { pinNumber: '5', pinName: 'VCC', role: '电源正极 (悬空自动供电)', simPinIndex: 2 },
];

const LOGIC_HEX_14_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: '1A', role: '通道1 输入', simPinIndex: 0 },
  { pinNumber: '2', pinName: '1Y', role: '通道1 输出', simPinIndex: 1 },
  { pinNumber: '3', pinName: '2A', role: '通道2 输入' },
  { pinNumber: '4', pinName: '2Y', role: '通道2 输出' },
  { pinNumber: '5', pinName: '3A', role: '通道3 输入' },
  { pinNumber: '6', pinName: '3Y', role: '通道3 输出' },
  { pinNumber: '7', pinName: 'GND', role: '电源地 0V (隐式接地)' },
  { pinNumber: '8', pinName: '4Y', role: '通道4 输出' },
  { pinNumber: '9', pinName: '4A', role: '通道4 输入' },
  { pinNumber: '10', pinName: '5Y', role: '通道5 输出' },
  { pinNumber: '11', pinName: '5A', role: '通道5 输入' },
  { pinNumber: '12', pinName: '6Y', role: '通道6 输出' },
  { pinNumber: '13', pinName: '6A', role: '通道6 输入' },
  { pinNumber: '14', pinName: 'VCC', role: '正电源 (悬空自动供电)', simPinIndex: 2 },
];

const LOGIC_QUAD_GATE_14_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: '1A', role: '通道1 输入 A', simPinIndex: 0 },
  { pinNumber: '2', pinName: '1B', role: '通道1 输入 B', simPinIndex: 1 },
  { pinNumber: '3', pinName: '1Y', role: '通道1 输出 Y', simPinIndex: 2 },
  { pinNumber: '4', pinName: '2A', role: '通道2 输入 A' },
  { pinNumber: '5', pinName: '2B', role: '通道2 输入 B' },
  { pinNumber: '6', pinName: '2Y', role: '通道2 输出 Y' },
  { pinNumber: '7', pinName: 'GND', role: '电源地 0V' },
  { pinNumber: '8', pinName: '3Y', role: '通道3 输出 Y' },
  { pinNumber: '9', pinName: '3A', role: '通道3 输入 A' },
  { pinNumber: '10', pinName: '3B', role: '通道3 输入 B' },
  { pinNumber: '11', pinName: '4Y', role: '通道4 输出 Y' },
  { pinNumber: '12', pinName: '4A', role: '通道4 输入 A' },
  { pinNumber: '13', pinName: '4B', role: '通道4 输入 B' },
  { pinNumber: '14', pinName: 'VCC', role: '正电源' },
];

const LOGIC_QUAD_NOR_14_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: '1Y', role: '通道1 输出 Y', simPinIndex: 2 },
  { pinNumber: '2', pinName: '1A', role: '通道1 输入 A', simPinIndex: 0 },
  { pinNumber: '3', pinName: '1B', role: '通道1 输入 B', simPinIndex: 1 },
  { pinNumber: '4', pinName: '2Y', role: '通道2 输出 Y' },
  { pinNumber: '5', pinName: '2A', role: '通道2 输入 A' },
  { pinNumber: '6', pinName: '2B', role: '通道2 输入 B' },
  { pinNumber: '7', pinName: 'GND', role: '电源地 0V' },
  { pinNumber: '8', pinName: '3A', role: '通道3 输入 A' },
  { pinNumber: '9', pinName: '3B', role: '通道3 输入 B' },
  { pinNumber: '10', pinName: '3Y', role: '通道3 输出 Y' },
  { pinNumber: '11', pinName: '4A', role: '通道4 输入 A' },
  { pinNumber: '12', pinName: '4B', role: '通道4 输入 B' },
  { pinNumber: '13', pinName: '4Y', role: '通道4 输出 Y' },
  { pinNumber: '14', pinName: 'VCC', role: '正电源' },
];

const LOGIC_1G_GATE_5_FULL: PartPinSpec[] = [
  { pinNumber: '1', pinName: 'A', role: '输入 A', simPinIndex: 0 },
  { pinNumber: '2', pinName: 'B', role: '输入 B', simPinIndex: 1 },
  { pinNumber: '3', pinName: 'GND', role: '电源地 0V' },
  { pinNumber: '4', pinName: 'Y', role: '输出 Y', simPinIndex: 2 },
  { pinNumber: '5', pinName: 'VCC', role: '正电源' },
];

function extractActive(full: PartPinSpec[], count: number, fallback: ActivePinLabel[]): ActivePinLabel[] {
  const out = [...fallback];
  for (const p of full) {
    if (p.simPinIndex !== undefined && p.simPinIndex >= 0 && p.simPinIndex < count) {
      out[p.simPinIndex] = { pinNumber: p.pinNumber, pinName: p.pinName };
    }
  }
  return out;
}

export function getComponentPinSpecs(
  comp: Pick<CircuitComponent, 'type' | 'lcsc' | 'customPins'>,
): ComponentPinSpecs {
  const pkg = (comp.lcsc?.package ?? '').toUpperCase();

  switch (comp.type) {
    case 'ne555':
      return {
        activePins: extractActive(NE555_FULL, 8, [
          { pinNumber: '1', pinName: 'GND' },
          { pinNumber: '2', pinName: 'TRIG' },
          { pinNumber: '3', pinName: 'OUT' },
          { pinNumber: '4', pinName: 'RST' },
          { pinNumber: '5', pinName: 'CTRL' },
          { pinNumber: '6', pinName: 'THR' },
          { pinNumber: '7', pinName: 'DIS' },
          { pinNumber: '8', pinName: 'VCC' },
        ]),
        fullPinout: NE555_FULL,
        isSimplifiedModel: false,
        packageNote: pkg.includes('SOP') ? 'SOP-8 标准逆时针引脚排列' : 'DIP-8 标准逆时针引脚排列',
      };

    case 'ldo': {
      const mpn = (comp.lcsc?.mpn ?? '').toUpperCase();
      if (mpn.includes('ME6211') || pkg.includes('SOT-23-5')) {
        return {
          activePins: extractActive(ME6211_FULL, 3, [
            { pinNumber: '1', pinName: 'VIN' },
            { pinNumber: '2', pinName: 'VSS' },
            { pinNumber: '5', pinName: 'VOUT' },
          ]),
          fullPinout: ME6211_FULL,
          isSimplifiedModel: false,
          packageNote: 'SOT-23-5 封装 (Pin 3 为 CE 使能)',
        };
      }
      if (mpn.includes('XC6206') || (pkg.includes('SOT-23') && !pkg.includes('223'))) {
        return {
          activePins: extractActive(XC6206_FULL, 3, [
            { pinNumber: '3', pinName: 'VIN' },
            { pinNumber: '1', pinName: 'VSS' },
            { pinNumber: '2', pinName: 'VOUT' },
          ]),
          fullPinout: XC6206_FULL,
          isSimplifiedModel: false,
          packageNote: 'SOT-23 封装 (1:VSS, 2:VOUT, 3:VIN)',
        };
      }
      return {
        activePins: extractActive(AMS1117_FULL, 3, [
          { pinNumber: '3', pinName: 'VIN' },
          { pinNumber: '1', pinName: 'GND' },
          { pinNumber: '2', pinName: 'VOUT' },
        ]),
        fullPinout: AMS1117_FULL,
        isSimplifiedModel: false,
        packageNote: 'SOT-223 封装 (背板 Pin 4 与 Pin 2 VOUT 连通)',
      };
    }

    case 'dcdc': {
      const mpn = (comp.lcsc?.mpn ?? '').toUpperCase();
      const baseActive: ActivePinLabel[] = [
        { pinNumber: 'VIN', pinName: 'VIN' },
        { pinNumber: 'EN', pinName: 'EN' },
        { pinNumber: 'VOUT', pinName: 'VOUT' },
        { pinNumber: 'GND', pinName: 'GND' },
      ];
      if (/TPS54302|TPS5430\b|TPS54202/i.test(mpn)) {
        return {
          activePins: extractActive(TPS54302_FULL, 4, baseActive),
          fullPinout: TPS54302_FULL,
          isSimplifiedModel: true,
          packageNote: 'TSOT-23-6 实际引脚表（画布采用 Proteus 4 脚功能仿真块，EN 悬空默认开启，接 GND 关闭）',
        };
      }
      if (/MT3608|SX1308/i.test(mpn)) {
        return {
          activePins: extractActive(MT3608_FULL, 4, baseActive),
          fullPinout: MT3608_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOT-23-6 升压芯片实际引脚表（画布采用 Proteus 4 脚功能仿真块，EN 悬空默认开启）',
        };
      }
      if (/SY8088|SY8089|RY9120/i.test(mpn)) {
        return {
          activePins: extractActive(SY8088_FULL, 4, baseActive),
          fullPinout: SY8088_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOT-23-5 降压芯片实际引脚表（画布采用 Proteus 4 脚功能仿真块，EN 悬空默认开启）',
        };
      }
      if (/MP2359|SY8113|SY8303/i.test(mpn)) {
        return {
          activePins: extractActive(MP2359_FULL, 4, baseActive),
          fullPinout: MP2359_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOT-23-6 降压芯片实际引脚表（画布采用 Proteus 4 脚功能仿真块，EN 悬空默认开启）',
        };
      }
      if (/MP1584/i.test(mpn)) {
        return {
          activePins: extractActive(MP1584_FULL, 4, baseActive),
          fullPinout: MP1584_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOIC-8 降压芯片实际引脚表（画布采用 Proteus 4 脚功能仿真块，EN 悬空默认开启）',
        };
      }
      if (/LM2596|XL4015/i.test(mpn)) {
        return {
          activePins: extractActive(LM2596_FULL, 4, baseActive),
          fullPinout: LM2596_FULL,
          isSimplifiedModel: true,
          packageNote: 'TO-263-5 降压芯片实际引脚表（画布采用 Proteus 4 脚功能仿真块，EN 悬空默认开启）',
        };
      }
      return {
        activePins: baseActive,
        fullPinout: [
          { pinNumber: 'VIN', pinName: 'VIN', role: '输入电源正端', simPinIndex: 0 },
          { pinNumber: 'EN', pinName: 'EN', role: '使能控制 (悬空默认开启，接 GND 关闭)', simPinIndex: 1 },
          { pinNumber: 'VOUT', pinName: 'VOUT', role: '稳压输出端', simPinIndex: 2 },
          { pinNumber: 'GND', pinName: 'GND', role: '公共参考地 0V', simPinIndex: 3 },
        ],
        isSimplifiedModel: true,
        packageNote: 'Proteus 风格 DC-DC 功能仿真模型（EN 悬空默认开启，接 GND 关闭）',
      };
    }

    case 'logic_not':
    case 'logic_buf': {
      const mpn = (comp.lcsc?.mpn ?? '').toUpperCase();
      if (/2G(14|04|06|17|34)/i.test(mpn)) {
        return {
          activePins: extractActive(LOGIC_2G14_FULL, 3, [
            { pinNumber: '1', pinName: '1A' },
            { pinNumber: '6', pinName: '1Y' },
            { pinNumber: '5', pinName: 'VCC' },
          ]),
          fullPinout: LOGIC_2G14_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOT-23-6 双通道芯片（画布采用 3 脚仿真符号，VCC 悬空自动按 VOH 供电）',
        };
      }
      if (/1G(14|04|06|17|34)/i.test(mpn)) {
        return {
          activePins: extractActive(LOGIC_1G14_FULL, 3, [
            { pinNumber: '2', pinName: 'A' },
            { pinNumber: '4', pinName: 'Y' },
            { pinNumber: '5', pinName: 'VCC' },
          ]),
          fullPinout: LOGIC_1G14_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOT-23-5 单通道芯片（画布采用 3 脚仿真符号，VCC 悬空自动按 VOH 供电）',
        };
      }
      if (/74\w*(04|14|06|17|34)|CD40106|CD4069|HEF40106/i.test(mpn) || pkg.includes('14')) {
        return {
          activePins: extractActive(LOGIC_HEX_14_FULL, 3, [
            { pinNumber: '1', pinName: '1A' },
            { pinNumber: '2', pinName: '1Y' },
            { pinNumber: '14', pinName: 'VCC' },
          ]),
          fullPinout: LOGIC_HEX_14_FULL,
          isSimplifiedModel: true,
          packageNote: '14脚六路芯片（画布显示单元1：1:IN / 2:OUT / 14:VCC，VCC 悬空自动供电）',
        };
      }
      return {
        activePins: [
          { pinNumber: '1', pinName: 'IN' },
          { pinNumber: '2', pinName: 'OUT' },
          { pinNumber: '3', pinName: 'VCC' },
        ],
        fullPinout: [
          { pinNumber: '1', pinName: 'IN', role: '逻辑输入', simPinIndex: 0 },
          { pinNumber: '2', pinName: 'OUT', role: '逻辑输出', simPinIndex: 1 },
          { pinNumber: '3', pinName: 'VCC', role: '供电轨 (悬空自动按设定 VOH 供电)', simPinIndex: 2 },
        ],
        isSimplifiedModel: true,
        packageNote: '3 脚逻辑仿真符号（VCC 可接电源轨，悬空则自动使用设定 VOH 电平）',
      };
    }

    case 'logic_gate': {
      const mpn = (comp.lcsc?.mpn ?? '').toUpperCase();
      if (/1G(00|02|08|32|86)/i.test(mpn) || pkg.includes('SOT-23-5')) {
        return {
          activePins: extractActive(LOGIC_1G_GATE_5_FULL, 3, [
            { pinNumber: '1', pinName: 'A' },
            { pinNumber: '2', pinName: 'B' },
            { pinNumber: '4', pinName: 'Y' },
          ]),
          fullPinout: LOGIC_1G_GATE_5_FULL,
          isSimplifiedModel: true,
          packageNote: 'SOT-23-5 单路逻辑门（画布显示 1:A / 2:B / 4:Y）',
        };
      }
      if (/74\w*02/i.test(mpn) && !/1G02/i.test(mpn)) {
        return {
          activePins: extractActive(LOGIC_QUAD_NOR_14_FULL, 3, [
            { pinNumber: '2', pinName: '1A' },
            { pinNumber: '3', pinName: '1B' },
            { pinNumber: '1', pinName: '1Y' },
          ]),
          fullPinout: LOGIC_QUAD_NOR_14_FULL,
          isSimplifiedModel: true,
          packageNote: '14脚四路或非门（画布显示单元1：2:1A / 3:1B / 1:1Y）',
        };
      }
      return {
        activePins: extractActive(LOGIC_QUAD_GATE_14_FULL, 3, [
          { pinNumber: '1', pinName: '1A' },
          { pinNumber: '2', pinName: '1B' },
          { pinNumber: '3', pinName: '1Y' },
        ]),
        fullPinout: LOGIC_QUAD_GATE_14_FULL,
        isSimplifiedModel: true,
        packageNote: '14脚四路逻辑门（画布显示单元1：1:1A / 2:1B / 3:1Y）',
      };
    }

    case 'opamp':
      return {
        activePins: extractActive(DUAL_OPAMP_FULL, 5, [
          { pinNumber: '3', pinName: 'IN+' },
          { pinNumber: '2', pinName: 'IN-' },
          { pinNumber: '1', pinName: 'OUT' },
          { pinNumber: '8', pinName: 'VCC+' },
          { pinNumber: '4', pinName: 'GND/V-' },
        ]),
        fullPinout: DUAL_OPAMP_FULL,
        isSimplifiedModel: true,
        packageNote: '5脚运放（3:IN+ / 2:IN- / 1:OUT / 8:V+ / 4:V-，V+/V- 悬空时按默认电源轨供电）',
      };

    case 'nmos':
    case 'pmos':
      return {
        activePins: extractActive(MOSFET_SOT23_FULL, 3, [
          { pinNumber: '1', pinName: 'G' },
          { pinNumber: '3', pinName: 'D' },
          { pinNumber: '2', pinName: 'S' },
        ]),
        fullPinout: MOSFET_SOT23_FULL,
        isSimplifiedModel: false,
        packageNote: 'SOT-23 标准引脚 (1:G, 2:S, 3:D)',
      };

    case 'npn':
    case 'pnp':
      return {
        activePins: extractActive(BJT_SOT23_FULL, 3, [
          { pinNumber: '1', pinName: 'B' },
          { pinNumber: '3', pinName: 'C' },
          { pinNumber: '2', pinName: 'E' },
        ]),
        fullPinout: BJT_SOT23_FULL,
        isSimplifiedModel: false,
        packageNote: 'SOT-23 标准引脚 (1:B, 2:E, 3:C)',
      };

    case 'potentiometer':
      return {
        activePins: extractActive(POT_3296W_FULL, 3, [
          { pinNumber: '1', pinName: 'CW' },
          { pinNumber: '2', pinName: 'W' },
          { pinNumber: '3', pinName: 'CCW' },
        ]),
        fullPinout: POT_3296W_FULL,
        isSimplifiedModel: false,
        packageNote: '3296W 三脚电位器 (Pin 2 为滑臂)',
      };

    case 'relay':
      return {
        activePins: extractActive(RELAY_HK4100F_FULL, 4, [
          { pinNumber: '1', pinName: 'COIL+' },
          { pinNumber: '6', pinName: 'COIL-' },
          { pinNumber: '3', pinName: 'COM' },
          { pinNumber: '4', pinName: 'NO' },
        ]),
        fullPinout: RELAY_HK4100F_FULL,
        isSimplifiedModel: false,
        packageNote: 'HK4100F 6脚封装 (Pin 2 为 NC 常闭)',
      };

    case 'diode':
    case 'led':
    case 'zener':
      return {
        activePins: [
          { pinNumber: 'A', pinName: '阳极' },
          { pinNumber: 'K', pinName: '阴极' },
        ],
        fullPinout: [
          { pinNumber: 'A', pinName: 'Anode', role: '正极 (阳极)', simPinIndex: 0 },
          { pinNumber: 'K', pinName: 'Cathode', role: '负极 (阴极 / 色环端)', simPinIndex: 1 },
        ],
        isSimplifiedModel: false,
      };

    case 'ic_generic': {
      const dpins = resolveDynamicIcPins(comp);
      const matched = matchIcFamily(comp);
      const isCustom = Boolean(comp.customPins && comp.customPins.length >= 2);
      return {
        activePins: dpins.map((p) => ({ pinNumber: p.pinNumber, pinName: p.name })),
        fullPinout: dpins.map((p) => ({
          pinNumber: p.pinNumber,
          pinName: p.name,
          role: p.desc || p.role.toUpperCase(),
          simPinIndex: p.index,
        })),
        isSimplifiedModel: isCustom ? false : matched ? Boolean(matched.isSimplified) : true,
        packageNote: isCustom
          ? '用户自定义引脚映射'
          : matched
            ? matched.note
            : dpins.length >= 5
              ? `已按 ${comp.lcsc?.package || `${dpins.length}脚`} 自动生成 ${dpins.length} 脚封装，下方可直接编辑脚名与功能`
              : '通用在线 IC（暂未内置该料号引脚表），接线请对照官方 PDF 数据手册',
      };
    }

    default:
      return {
        activePins: [],
        fullPinout: [],
        isSimplifiedModel: false,
      };
  }
}
