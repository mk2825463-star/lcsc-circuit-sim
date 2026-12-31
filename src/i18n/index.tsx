import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import type { ComponentType, LcscPart } from '../types/circuit';

export type Locale = 'zh' | 'en';

export const LOCALE_STORAGE_KEY = 'circuit_studio_locale';

export const TEMPLATE_NAMES_EN: Record<string, string> = {
  'ams1117-ldo': 'AMS1117-3.3 LDO Supply',
  'rc-lowpass': 'RC Low-Pass Filter',
  'lm358-amp': 'LM358 Non-Inverting Amp',
  'nmos-led': 'AO3400A NMOS LED Driver',
  'diode-rectifier': '1N5819W Half-Wave Rectifier',
  'zener-pot': 'Potentiometer & 5.1V Zener',
  'rc-highpass': 'RC High-Pass Filter',
  'rlc-bandpass': 'RLC Band-Pass Filter',
  'sallen-key-lpf': 'LM358 Sallen-Key LPF',
  'bjt-switch': 'S8050 BJT LED Switch',
  'bridge-rectifier': '1N5819W Bridge Rectifier',
  'stm32-ldo-pwm': 'STM32F103 PWM Dimmer',
  'pmos-reverse-protect': 'PMOS Reverse Polarity Guard',
  'buck-converter': 'Buck DC-DC Converter',
  'ne555-astable': 'NE555 Astable Oscillator',
  'schmitt-trigger': 'Schmitt Trigger (Hysteresis)',
  'hbridge-driver': 'MOSFET H-Bridge Driver',
  'diff-amp': 'LM358 Differential Amp',
  'cr2032-low-power': 'CR2032 Low-Power µA Meter',
  'piezo-preamp': 'Piezo Preamp Circuit',
  'amp-schmitt-5pin': '2-Stage Amp + 5-Pin Comparator',
};

export const TEMPLATE_DESCRIPTIONS_EN: Record<string, string> = {
  'ams1117-ldo': 'Click switch SW1 to toggle the 3.3V load and red LED in real time; inspect LDO power dissipation and package thermal load.',
  'rc-lowpass': 'Live sine wave through an RC low-pass filter showing attenuation and phase shift; switch to AC Bode Plot to see the -3dB cutoff (~1591 Hz).',
  'lm358-amp': 'Rf = 10kΩ, Rg = 1kΩ non-inverting amplifier boosting 0.5V to 5.5V (theoretical gain +20.83 dB).',
  'nmos-led': 'Toggle SW1 to drive the AO3400A gate high/low: 5V saturates the NMOS to light the green LED; pull-down keeps it off.',
  'diode-rectifier': 'Schottky half-wave rectifier with smoothing capacitor showing ripple and forward drop.',
  'zener-pot': 'Drag the potentiometer wiper to sweep input voltage and watch the 5.1V Zener clamp the output.',
  'rc-highpass': 'RC high-pass filter attenuating low frequencies while passing high frequencies; check cutoff in AC Bode Plot.',
  'rlc-bandpass': 'Series RLC resonant band-pass filter peaking near resonance; inspect Q-factor and phase in AC Bode Plot.',
  'sallen-key-lpf': 'Second-order active Sallen-Key low-pass filter with steeper -40 dB/decade roll-off.',
  'bjt-switch': 'Click SW1 to switch base drive to the S8050 NPN transistor controlling the LED load.',
  'bridge-rectifier': 'Full-wave Schottky bridge rectifier with smoothing capacitor producing double-frequency ripple.',
  'stm32-ldo-pwm': 'STM32F103 MCU powered via AMS1117-3.3 outputting PWM to drive an LED load.',
  'pmos-reverse-protect': 'Low-loss PMOS reverse polarity protection stage blocking reverse voltage.',
  'buck-converter': '12V-to-5V functional Buck DC-DC converter showing efficiency and power balance.',
  'ne555-astable': '8-pin NE555 astable multivibrator generating continuous square-wave pulses.',
  'schmitt-trigger': 'Inverting Schmitt trigger cleaning noisy input signals with hysteresis thresholds.',
  'hbridge-driver': '4-MOSFET H-bridge reversing current direction across the load via switches.',
  'diff-amp': 'LM358 differential amplifier rejecting common-mode voltage and amplifying V1 − V2.',
  'cr2032-low-power': 'CR2032 coin-cell circuit with 1Ω low-power current probe measuring µA-level standby current.',
  'piezo-preamp': 'High-impedance preamp amplifying small signals from a piezo ceramic disc; click the piezo element to tap it.',
  'amp-schmitt-5pin': 'Two-stage preamp feeding a 5-pin Schmitt comparator with real V+/V− supply rails and positive-feedback latching.',
};

const COMP_TYPE_LABELS_EN: Record<ComponentType, string> = {
  resistor: 'Resistor',
  capacitor: 'Capacitor',
  inductor: 'Inductor',
  diode: 'Diode',
  led: 'LED',
  zener: 'Zener Diode',
  nmos: 'NMOS',
  pmos: 'PMOS',
  npn: 'NPN BJT',
  pnp: 'PNP BJT',
  opamp: 'Op-Amp',
  logic_not: 'Inverter',
  logic_buf: 'Buffer',
  logic_gate: 'Logic Gate',
  ldo: 'LDO Regulator',
  dcdc: 'DC-DC Converter',
  ic_generic: 'IC',
  potentiometer: 'Potentiometer',
  switch: 'Switch',
  pushbutton: 'Pushbutton',
  buzzer: 'Buzzer',
  ne555: '555 Timer',
  relay: 'Relay',
  net_label: 'Net Label',
  current_probe: 'Current Probe',
  voltmeter: 'Voltmeter',
  vdc: 'DC Voltage Source',
  vac: 'AC Signal Source',
  idc: 'DC Current Source',
  battery: 'Battery',
  piezo: 'Piezo Element',
  ground: 'Ground',
  probe: 'Voltage Probe',
};

const CJK_RE = /[\u4e00-\u9fa5]/;

export function getTemplateName(id: string, fallback: string, locale: Locale): string {
  if (locale === 'en' && TEMPLATE_NAMES_EN[id]) {
    return TEMPLATE_NAMES_EN[id];
  }
  if (locale === 'en' && fallback === '新建空白电路') {
    return 'New Blank Circuit';
  }
  return fallback;
}

export function getTemplateDescription(id: string, fallback: string, locale: Locale): string {
  if (locale === 'en' && TEMPLATE_DESCRIPTIONS_EN[id]) {
    return TEMPLATE_DESCRIPTIONS_EN[id];
  }
  if (locale === 'en' && CJK_RE.test(fallback) && id.startsWith('custom-')) {
    return 'Pick components from the left library and draw wires to start simulating.';
  }
  return fallback;
}

const MANUFACTURER_MAP_EN: Record<string, string> = {
  立创商城: 'LCSC',
  长电科技: 'JCET',
  风华高科: 'FH',
  合科泰: 'HOTTECH',
  微盟: 'ME',
};

export function localizeManufacturer(manufacturer: string, locale: Locale): string {
  const raw = (manufacturer ?? '').trim();
  if (locale !== 'en' || !raw) return raw;
  if (MANUFACTURER_MAP_EN[raw]) return MANUFACTURER_MAP_EN[raw];
  const stripped = raw
    .replace(/\s*[（(][^）)]*[\u4e00-\u9fa5][^）)]*[）)]\s*/g, '')
    .trim();
  if (stripped && !CJK_RE.test(stripped)) return stripped;
  return MANUFACTURER_MAP_EN[stripped] ?? stripped ?? raw;
}

export function localizePartName(part: LcscPart, locale: Locale): string {
  if (locale !== 'en' || !CJK_RE.test(part.name)) {
    return part.name;
  }
  const typeLabel = COMP_TYPE_LABELS_EN[part.simType] ?? 'Part';
  if (part.source === 'virtual') {
    return typeLabel;
  }
  const cleanMpn = part.mpn && !CJK_RE.test(part.mpn) ? part.mpn : part.lcscCode;
  return `${cleanMpn} (${typeLabel})`;
}

const zhDict = {
  // Brand & TopToolbar
  brandName: '电路仿真工坊',
  brandSub: 'Circuit Studio',
  templateLabel: '模板:',
  toolSelect: '选择',
  toolWire: '连线',
  toolProbe: '探针',
  toolNet: '标签',
  toolSelectTitle: '选择 / 拖动 / 点击开关 (V)',
  toolWireTitle: '连接导线 (W)',
  toolProbeTitle: '放置电压探针 (P)',
  toolNetTitle: '放置无线网络标签 NET (L)',
  rotateTitle: '旋转 90° (Space / R)',
  flipHTitle: '左右翻转 (F)',
  flipVTitle: '上下翻转 (Shift+F)',
  deleteTitle: '删除 (Delete)',
  undoTitle: '撤销 (Ctrl+Z)',
  redoTitle: '重做 (Ctrl+Y)',
  clear: '清空',
  clearTitle: '清空画布',
  simLive: '实时',
  simDC: 'DC工作点',
  simTran: '瞬态示波',
  simAC: 'AC波特图',
  pauseTitle: '暂停实时仿真',
  runTitle: '继续实时仿真',
  pause: '暂停',
  run: '运行',
  resetTimeTitle: '复位仿真时间到 t=0',
  speedTitle: '实时仿真时间倍率',
  fontTitle: '界面字体大小',
  saveJsonTitle: '保存电路 JSON',
  openJsonTitle: '打开电路 JSON',
  exportBomTitle: '导出立创 BOM CSV',
  aiAssistant: 'AI 助手',
  aiToggleTitle: '展开/收起 AI 电路助手',
  langToggleTitle: 'Switch to English',
  langToggleLabel: 'EN',

  // LcscLibraryPanel
  tabLcsc: '立创/全球库',
  tabMouser: 'Mouser',
  tabCustom: '已导入',
  importSpiceBtn: 'SPICE .model',
  importBomBtn: 'BOM CSV',
  searchPlaceholderLcsc: '搜型号/名称/编号 (如 STM32 / LM358 / 10k)',
  searchPlaceholderMouser: '搜 Mouser MPN / 关键词 (如 LM358 / 2N2222)',
  searchPlaceholderCustom: '筛选已导入的 SPICE / BOM 器件',
  statusOfficial: '官方 MCP',
  statusLive: '在线实时',
  statusOffline: '离线内置',
  statusMouser: 'Mouser API',
  statusCustom: '本地导入',
  oauthReadyTitle: '立创官方 MCP 已就绪',
  oauthReadySub: '中文直搜 · 官方手册 · 替代料 · 下单',
  oauthLogout: '退出',
  oauthLoginBtn: '立创官方登录 (OAuth 2.0 授权)',
  oauthProxyDown: '未连接本地代理（可运行 npm start 或 npm run dev）',
  catAll: '全部',
  catMcu: 'MCU/芯片',
  catPassive: '阻容感',
  catDiode: '二极管/LED',
  catTransistor: '晶体管',
  catIc: '电源/运放',
  catEm: '开关/电位器',
  catSource: '源与仪表',
  resultCountPrefix: '共',
  resultCountSuffix: '个结果',
  resultOnlinePrefix: '含在线',
  apiNoticeOffline: '在线接口暂不可达，已使用内置元件库',
  apiNoticeNoProxy: '本地代理未连接，已切换至内置元件库',
  mouserKeyTitle: 'Mouser Search API Key',
  mouserKeyPlaceholder: '粘贴 Mouser Search API Key（仅存本机）',
  mouserKeySave: '保存',
  mouserKeyClear: '清除',
  mouserKeyHint: '免费申请地址：mouser.com/api-hub/（也可在 .env 配置 MOUSER_API_KEY）',
  mouserKeyReady: 'Mouser API 已就绪',
  mouserKeyServer: '（服务端 .env）',
  mouserKeyMissing: '请先配置 Mouser API Key 后检索欧美现货器件',
  mouserSearching: '正在检索 Mouser API...',
  mouserEmpty: '输入英文关键词或 MPN 开始检索 Mouser',
  mouserError: 'Mouser 检索失败',
  customEmpty: '暂无导入器件。可点击上方「SPICE .model」或「BOM CSV」导入。',
  spiceModalTitle: '导入 SPICE .model 模型',
  spiceModalDesc: '粘贴来自 TI / ADI / ON Semi / Infineon / Vishay 等官网的 .model 语句（支持 D / NPN / PNP / NMOS / PMOS）。',
  spicePresetLabel: '快速填入常用模型：',
  spicePlaceholder: '.model 1N4148 D(IS=2.52n N=1.752 RS=0.568)',
  spiceCancel: '取消',
  spiceImport: '导入到元件库',
  spiceImportedPrefix: '已导入',
  spiceImportedSuffix: '个 SPICE 模型',
  bomImportedPrefix: '已从 CSV 导入',
  bomImportedSuffix: '个器件',
  bomSkippedSuffix: '行跳过',
  bomEmptyErr: 'CSV 中未识别到有效器件行',
  stockPlenty: '充足',
  stockIn: '有货',
  stockOut: '无货',
  stockLabel: '库存',
  estimatedTip: '* 仿真参数为估算/占位值，可在右侧属性栏微调',
  removePartTitle: '删除该导入器件',
  cancelPlace: '取消放置',
  noMatches: '未找到匹配元器件',
  sourceBadgeSpice: 'SPICE',
  sourceBadgeBom: 'BOM',
  sourceBadgeMouser: 'Mouser',

  // SchematicCanvas
  legendPos: '正电位',
  legendZero: '0V',
  legendNeg: '负电位',
  legendBi: '双向电流',
  readoutStable: '稳定读数',
  readoutPeak: '峰值保持',
  readoutInstant: '瞬时值',
  readoutTitle: '高频读数显示模式（波形与LED始终实时30fps）',
  pausedBadge: '已暂停',
  fitViewTitle: '适应画布',
  zoomInTitle: '放大',
  zoomOutTitle: '缩小',

  // SignalControlBar
  waveSine: '正弦',
  waveSquare: '方波',
  waveTriangle: '三角',
  waveNoisy: '低+高频混合',
  sweep: '扫频',
  sweepActive: '扫频中',
  sweepTitle: '自动在 100Hz ~ 20kHz 间对数扫频',

  // InstrumentDock
  dockTran: '瞬态示波器',
  dockFft: 'FFT 频谱',
  dockAc: 'AC 波特图仪',
  dockSweep: '参数扫描',
  dockDc: 'DC 工作点',
  dockBom: '物料 BOM',
  dockSpice: 'SPICE 网表',
  scopeLive: '● 实时滚动',
  scopeShot: '单次抓取',
  scopeBusy: '计算中…',
  scopeTranBusyMsg: '后台 Worker 计算单次抓取波形中...',
  scopeTranEmpty: '暂无瞬态波形数据，请在电路中放置电压探针并点击运行。',
  scopeAcBusyMsg: '后台 Worker 计算交流扫频中...',
  scopeAcEmpty: '暂无 AC 波特图数据。',
  bomCountPrefix: '共',
  bomCountSuffix: '个立创元件，预估物料成本',
  bomOrderBtn: '立创现货下单',
  bomOrdering: '生成中...',
  bomExportCsv: '导出立创 CSV',
  expandDock: '展开虚拟仪器栏',
  collapseDock: '折叠虚拟仪器栏',

  // InspectorPanel
  inspectorTitle: '属性与参数',
  inspectorEmpty: '点击画布上的元件查看与调节参数、引脚与功耗裕量。',
  inspectorMultiPrefix: '已选中',
  inspectorMultiSuffix: '个对象',
  orientationLabel: '方向',
  flipHBtn: '左右翻转',
  flipVBtn: '上下翻转',
  simConfigTitle: '仿真配置',
  liveTelemetryTitle: '实时遥测',
  pinoutTitle: '引脚对照',
  alternativesBtn: '查替代料',
  datasheetLink: '数据手册',

  // AiAssistantPanel
  aiTitle: 'AI 电路助手',
  aiSubtitle: '通用 OpenAI 兼容接口',
  aiSettingsTitle: '配置模型与 API Key',
  aiCloseTitle: '关闭 AI 助手',
  aiPlaceholder: '输入需求或提问，例如：诊断当前电路过载原因…',
  aiSend: '发送',
  aiStop: '停止',
  aiIncludeContext: '附带当前电路',
  aiQuickDiagnose: '🔍 诊断当前电路',
  aiQuickBuck: '⚡ 搭 12V→5V DC-DC',
  aiQuickRc: '🎛️ 搭 1kHz RC 低通',
  aiQuickParts: '📦 推荐选型',
} as const;

export type I18nKey = keyof typeof zhDict;

const enDict: Record<I18nKey, string> = {
  // Brand & TopToolbar
  brandName: 'Circuit Studio',
  brandSub: 'SPICE Lab',
  templateLabel: 'Template:',
  toolSelect: 'Select',
  toolWire: 'Wire',
  toolProbe: 'Probe',
  toolNet: 'Label',
  toolSelectTitle: 'Select / Drag / Toggle Switch (V)',
  toolWireTitle: 'Draw Wire (W)',
  toolProbeTitle: 'Place Voltage Probe (P)',
  toolNetTitle: 'Place Net Label NET (L)',
  rotateTitle: 'Rotate 90° (Space / R)',
  flipHTitle: 'Flip Horizontal (F)',
  flipVTitle: 'Flip Vertical (Shift+F)',
  deleteTitle: 'Delete (Delete)',
  undoTitle: 'Undo (Ctrl+Z)',
  redoTitle: 'Redo (Ctrl+Y)',
  clear: 'Clear',
  clearTitle: 'Clear Canvas',
  simLive: 'Live',
  simDC: 'DC Op',
  simTran: 'Transient',
  simAC: 'AC Bode',
  pauseTitle: 'Pause live simulation',
  runTitle: 'Resume live simulation',
  pause: 'Pause',
  run: 'Run',
  resetTimeTitle: 'Reset simulation time to t=0',
  speedTitle: 'Real-time simulation speed',
  fontTitle: 'UI font scale',
  saveJsonTitle: 'Save Circuit JSON',
  openJsonTitle: 'Open Circuit JSON',
  exportBomTitle: 'Export BOM CSV',
  aiAssistant: 'AI Copilot',
  aiToggleTitle: 'Toggle AI Circuit Copilot',
  langToggleTitle: '切换为中文',
  langToggleLabel: '中',

  // LcscLibraryPanel
  tabLcsc: 'LCSC Global',
  tabMouser: 'Mouser',
  tabCustom: 'Imported',
  importSpiceBtn: 'SPICE .model',
  importBomBtn: 'BOM CSV',
  searchPlaceholderLcsc: 'Search MPN / value / C-code (e.g. LM358, 10k)',
  searchPlaceholderMouser: 'Search Mouser MPN / keyword (e.g. 2N2222)',
  searchPlaceholderCustom: 'Filter imported SPICE / BOM parts',
  statusOfficial: 'LCSC MCP',
  statusLive: 'Live API',
  statusOffline: 'Built-in',
  statusMouser: 'Mouser API',
  statusCustom: 'Imported',
  oauthReadyTitle: 'LCSC Official MCP Ready',
  oauthReadySub: 'CN Search · Datasheets · Alt Parts · Order',
  oauthLogout: 'Sign out',
  oauthLoginBtn: 'Optional: LCSC CN OAuth 2.0 Sign-in',
  oauthProxyDown: 'Local proxy offline (run npm start or npm run dev)',
  catAll: 'All',
  catMcu: 'MCU / IC',
  catPassive: 'R / C / L',
  catDiode: 'Diode / LED',
  catTransistor: 'Transistor',
  catIc: 'Power / OpAmp',
  catEm: 'Switch / Pot',
  catSource: 'Sources / Meters',
  resultCountPrefix: '',
  resultCountSuffix: 'results',
  resultOnlinePrefix: 'online:',
  apiNoticeOffline: 'Online search unreachable; showing built-in catalog',
  apiNoticeNoProxy: 'Local proxy offline; switched to built-in catalog',
  mouserKeyTitle: 'Mouser Search API Key',
  mouserKeyPlaceholder: 'Paste Mouser Search API Key (stored locally)',
  mouserKeySave: 'Save',
  mouserKeyClear: 'Clear',
  mouserKeyHint: 'Get a free key at mouser.com/api-hub/ (or set MOUSER_API_KEY in .env)',
  mouserKeyReady: 'Mouser API Ready',
  mouserKeyServer: ' (server .env)',
  mouserKeyMissing: 'Enter a Mouser API Key to search global distributor stock',
  mouserSearching: 'Searching Mouser API...',
  mouserEmpty: 'Enter an MPN or keyword to search Mouser',
  mouserError: 'Mouser search failed',
  customEmpty: 'No imported parts yet. Click "SPICE .model" or "BOM CSV" above.',
  spiceModalTitle: 'Import SPICE .model',
  spiceModalDesc: 'Paste .model lines from TI / ADI / ON Semi / Infineon / Vishay (supports D, NPN, PNP, NMOS, PMOS).',
  spicePresetLabel: 'Quick presets:',
  spicePlaceholder: '.model 1N4148 D(IS=2.52n N=1.752 RS=0.568)',
  spiceCancel: 'Cancel',
  spiceImport: 'Import to Library',
  spiceImportedPrefix: 'Imported',
  spiceImportedSuffix: 'SPICE model(s)',
  bomImportedPrefix: 'Imported',
  bomImportedSuffix: 'part(s) from CSV',
  bomSkippedSuffix: 'skipped',
  bomEmptyErr: 'No valid component rows found in CSV',
  stockPlenty: 'In Stock',
  stockIn: 'Available',
  stockOut: 'Out',
  stockLabel: 'Stock',
  estimatedTip: '* Estimated SPICE defaults; adjust in Inspector',
  removePartTitle: 'Remove imported part',
  cancelPlace: 'Cancel',
  noMatches: 'No matching components found',
  sourceBadgeSpice: 'SPICE',
  sourceBadgeBom: 'BOM',
  sourceBadgeMouser: 'Mouser',

  // SchematicCanvas
  legendPos: 'Positive',
  legendZero: '0V',
  legendNeg: 'Negative',
  legendBi: 'AC Current',
  readoutStable: 'RMS',
  readoutPeak: 'Peak',
  readoutInstant: 'Instant',
  readoutTitle: 'High-frequency meter mode (waveforms & LEDs stay 30fps)',
  pausedBadge: 'Paused',
  fitViewTitle: 'Fit to View',
  zoomInTitle: 'Zoom In',
  zoomOutTitle: 'Zoom Out',

  // SignalControlBar
  waveSine: 'Sine',
  waveSquare: 'Square',
  waveTriangle: 'Tri',
  waveNoisy: 'LF+HF Mix',
  sweep: 'Sweep',
  sweepActive: 'Sweeping',
  sweepTitle: 'Auto log-sweep 100Hz ~ 20kHz',

  // InstrumentDock
  dockTran: 'Oscilloscope',
  dockFft: 'FFT Spectrum',
  dockAc: 'AC Bode Plot',
  dockSweep: 'Param Sweep',
  dockDc: 'DC Op Point',
  dockBom: 'BOM',
  dockSpice: 'SPICE Netlist',
  scopeLive: '● Live',
  scopeShot: 'Single Shot',
  scopeBusy: 'Solving…',
  scopeTranBusyMsg: 'Running transient sweep in Web Worker...',
  scopeTranEmpty: 'No waveform data yet. Place a probe and click Run.',
  scopeAcBusyMsg: 'Running AC Bode sweep in Web Worker...',
  scopeAcEmpty: 'No AC Bode data available.',
  bomCountPrefix: 'Total',
  bomCountSuffix: 'part(s), est. cost',
  bomOrderBtn: 'LCSC Pre-Order',
  bomOrdering: 'Creating...',
  bomExportCsv: 'Export CSV',
  expandDock: 'Expand Instrument Dock',
  collapseDock: 'Collapse Instrument Dock',

  // InspectorPanel
  inspectorTitle: 'Inspector',
  inspectorEmpty: 'Select a component to inspect parameters, pinout, and SOA margins.',
  inspectorMultiPrefix: 'Selected',
  inspectorMultiSuffix: 'item(s)',
  orientationLabel: 'Orientation',
  flipHBtn: 'Flip H',
  flipVBtn: 'Flip V',
  simConfigTitle: 'Simulation',
  liveTelemetryTitle: 'Live Telemetry',
  pinoutTitle: 'Pinout',
  alternativesBtn: 'Alternatives',
  datasheetLink: 'Datasheet',

  // AiAssistantPanel
  aiTitle: 'AI Copilot',
  aiSubtitle: 'OpenAI-compatible endpoint',
  aiSettingsTitle: 'Configure model & API key',
  aiCloseTitle: 'Close AI Copilot',
  aiPlaceholder: 'Ask to diagnose, tweak, or build a circuit…',
  aiSend: 'Send',
  aiStop: 'Stop',
  aiIncludeContext: 'Attach circuit context',
  aiQuickDiagnose: '🔍 Diagnose circuit',
  aiQuickBuck: '⚡ Build 12V→5V Buck',
  aiQuickRc: '🎛️ Build 1kHz RC LPF',
  aiQuickParts: '📦 Suggest parts',
};

export const I18N_DICTS = { zh: zhDict, en: enDict } as const;

interface I18nContextValue {
  locale: Locale;
  setLocale: (loc: Locale) => void;
  toggleLocale: () => void;
  t: (key: I18nKey) => string;
}

const I18nContext = createContext<I18nContextValue>({
  locale: 'zh',
  setLocale: () => {},
  toggleLocale: () => {},
  t: (key) => zhDict[key],
});

function readInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {
    // ignore storage errors
  }
  return 'zh';
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>(readInitialLocale);

  const setLocale = useCallback((loc: Locale) => {
    setLocaleState(loc);
    try {
      localStorage.setItem(LOCALE_STORAGE_KEY, loc);
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => {
      const next: Locale = prev === 'zh' ? 'en' : 'zh';
      try {
        localStorage.setItem(LOCALE_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const t = useCallback((key: I18nKey) => I18N_DICTS[locale][key] ?? zhDict[key], [locale]);

  const value = useMemo(
    () => ({ locale, setLocale, toggleLocale, t }),
    [locale, setLocale, toggleLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
