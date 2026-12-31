import React from 'react';
import type {
  CircuitComponent,
  ComponentTelemetry,
  ComponentType,
  DynamicPinDef,
  LcscPart,
  ReadoutMode,
  SignalMeterStats,
} from '../types/circuit';
import { formatComponentValue, formatEngineering, resolveMeterValue } from '../lcsc/parser';
import { getComponentPins } from '../engine/pins';
import { getComponentPinSpecs, resolveDynamicIcPins } from '../data/pinouts';
import { useI18n } from '../i18n';

interface SymbolGraphicProps {
  type: ComponentType;
  params?: CircuitComponent['params'];
  telemetry?: ComponentTelemetry;
  meterTelemetry?: ComponentTelemetry;
  readoutMode?: ReadoutMode;
  lcsc?: LcscPart;
  customPins?: DynamicPinDef[];
  strokeColor?: string;
  rotation?: number;
  flipX?: boolean;
}

/**
 * Cancels parent `rotate(rot) scale(flipX?-1:1, 1)` around local anchor `(x, y)`
 * so symbol text remains upright and unmirrored in screen space.
 */
function uprightTf(x: number, y: number, rotation = 0, flipX = false): string | undefined {
  if (!rotation && !flipX) return undefined;
  return `translate(${x}, ${y}) ${flipX ? 'scale(-1,1) ' : ''}rotate(${-rotation}) translate(${-x}, ${-y})`;
}

/**
 * Crisp EDA vector symbols strictly aligned to PIN_MAP / dynamic IC pin coordinates.
 */
export const SymbolGraphic: React.FC<SymbolGraphicProps> = ({
  type,
  params = {},
  telemetry,
  meterTelemetry,
  readoutMode = 'stable',
  lcsc,
  customPins,
  strokeColor = '#e2e8f0',
  rotation = 0,
  flipX = false,
}) => {
  const stroke = strokeColor;
  const sw = 2;
  const pinSpecs = getComponentPinSpecs({ type, lcsc, customPins });
  const pinNum = (idx: number, fallback: string) => pinSpecs.activePins[idx]?.pinNumber ?? fallback;
  const up = (x: number, y: number) => uprightTf(x, y, rotation, flipX);

  switch (type) {
    case 'resistor':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-22} y2={0} />
          <rect x={-22} y={-8} width={44} height={16} rx={1.5} fill="#0f172a" />
          <line x1={22} y1={0} x2={40} y2={0} />
        </g>
      );

    case 'capacitor': {
      const isPol = Boolean(params.polarized);
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={-40} y1={0} x2={-5} y2={0} />
          <line x1={-5} y1={-15} x2={-5} y2={15} strokeWidth={2.5} />
          {isPol ? (
            <>
              <path d="M9,-15 Q2,0 9,15" strokeWidth={2.5} />
              <text
                x={-14}
                y={-9}
                transform={up(-14, -11)}
                fill="#f59e0b"
                stroke="none"
                fontSize={10}
                fontFamily="monospace"
                fontWeight="bold"
                textAnchor="middle"
              >
                +
              </text>
            </>
          ) : (
            <line x1={5} y1={-15} x2={5} y2={15} strokeWidth={2.5} />
          )}
          <line x1={5} y1={0} x2={40} y2={0} />
        </g>
      );
    }

    case 'inductor':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={-40} y1={0} x2={-24} y2={0} />
          <path d="M-24,0 A6,8 0 0 1 -12,0 A6,8 0 0 1 0,0 A6,8 0 0 1 12,0 A6,8 0 0 1 24,0" />
          <line x1={24} y1={0} x2={40} y2={0} />
        </g>
      );

    case 'diode':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-10} y2={0} />
          <polygon points="-10,-11 -10,11 10,0" fill="#1e293b" />
          <line x1={10} y1={-11} x2={10} y2={11} strokeWidth={2.5} />
          <line x1={10} y1={0} x2={40} y2={0} />
          <text x={-26} y={-4} fill="#94a3b8" stroke="none" fontSize={7} fontFamily="monospace" textAnchor="middle">A</text>
          <text x={26} y={-4} fill="#94a3b8" stroke="none" fontSize={7} fontFamily="monospace" textAnchor="middle">K</text>
        </g>
      );

    case 'zener':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-10} y2={0} />
          <polygon points="-10,-11 -10,11 10,0" fill="#1e293b" />
          <polyline points="5,-12 10,-10 10,10 15,12" strokeWidth={2.2} />
          <line x1={10} y1={0} x2={40} y2={0} />
          <text x={-26} y={-4} fill="#94a3b8" stroke="none" fontSize={7} fontFamily="monospace" textAnchor="middle">A</text>
          <text x={26} y={-4} fill="#94a3b8" stroke="none" fontSize={7} fontFamily="monospace" textAnchor="middle">K</text>
        </g>
      );

    case 'led': {
      const ledColor = params.ledColor || '#ef4444';
      const brightness = telemetry?.brightness ?? 0;
      const glowOpacity = Math.min(0.9, brightness * 0.85);
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          {brightness > 0.04 && (
            <>
              <circle
                cx={0}
                cy={0}
                r={14 + brightness * 14}
                fill={ledColor}
                opacity={glowOpacity * 0.35}
                style={{ filter: 'blur(6px)' }}
              />
              <circle cx={0} cy={0} r={10 + brightness * 6} fill={ledColor} opacity={glowOpacity * 0.45} />
            </>
          )}
          <g stroke={stroke} strokeWidth={sw} fill="none">
            <line x1={-40} y1={0} x2={-10} y2={0} />
            <polygon
              points="-10,-11 -10,11 10,0"
              fill={brightness > 0.04 ? ledColor : '#1e293b'}
              fillOpacity={brightness > 0.04 ? 0.3 + brightness * 0.7 : 1}
              stroke={brightness > 0.25 ? ledColor : stroke}
            />
            <line x1={10} y1={-11} x2={10} y2={11} strokeWidth={2.5} stroke={brightness > 0.25 ? ledColor : stroke} />
            <line x1={10} y1={0} x2={40} y2={0} />
          </g>
          {/* Emitting arrows */}
          <g stroke={brightness > 0.08 ? ledColor : '#94a3b8'} strokeWidth={1.3} fill="none">
            <path d="M-2,-15 L5,-23 M5,-23 L1,-22 M5,-23 L5,-19" />
            <path d="M6,-13 L13,-21 M13,-21 L9,-20 M13,-21 L13,-17" />
          </g>
        </g>
      );
    }

    case 'switch': {
      const closed = Boolean(params.closed);
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={-40} y1={0} x2={-16} y2={0} />
          <line x1={16} y1={0} x2={40} y2={0} />
          <line
            x1={-14}
            y1={0}
            x2={closed ? 14 : 12}
            y2={closed ? 0 : -15}
            stroke={closed ? '#10b981' : '#f59e0b'}
            strokeWidth={2.8}
          />
          <circle cx={-15} cy={0} r={3.5} fill="#0f172a" stroke={closed ? '#10b981' : stroke} />
          <circle cx={15} cy={0} r={3.5} fill="#0f172a" stroke={closed ? '#10b981' : stroke} />
        </g>
      );
    }

    case 'pushbutton': {
      const pressed = Boolean(params.closed);
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={-40} y1={0} x2={-16} y2={0} />
          <line x1={16} y1={0} x2={40} y2={0} />
          <circle cx={-15} cy={0} r={3.5} fill="#0f172a" stroke={pressed ? '#10b981' : stroke} />
          <circle cx={15} cy={0} r={3.5} fill="#0f172a" stroke={pressed ? '#10b981' : stroke} />
          <line
            x1={-16}
            y1={pressed ? -2 : -10}
            x2={16}
            y2={pressed ? -2 : -10}
            stroke={pressed ? '#10b981' : '#38bdf8'}
            strokeWidth={2.8}
          />
          <line
            x1={0}
            y1={pressed ? -2 : -10}
            x2={0}
            y2={pressed ? -11 : -20}
            stroke={pressed ? '#10b981' : '#38bdf8'}
            strokeWidth={2}
          />
          <line
            x1={-7}
            y1={pressed ? -11 : -20}
            x2={7}
            y2={pressed ? -11 : -20}
            stroke={pressed ? '#10b981' : '#38bdf8'}
            strokeWidth={2.6}
          />
        </g>
      );
    }

    case 'buzzer': {
      const active = Math.abs(telemetry?.current ?? 0) > 0.004;
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-16} y2={0} />
          <line x1={16} y1={0} x2={40} y2={0} />
          <circle cx={0} cy={0} r={16} fill="#0f172a" stroke={active ? '#f59e0b' : stroke} />
          <circle cx={0} cy={0} r={5} fill={active ? '#f59e0b' : '#334155'} stroke="none" />
          {active && (
            <g stroke="#fbbf24" strokeWidth={1.6} opacity={0.85}>
              <path d="M-12,-18 A18,18 0 0 1 12,-18" />
              <path d="M-17,-23 A25,25 0 0 1 17,-23" />
            </g>
          )}
        </g>
      );
    }

    case 'current_probe': {
      const isLp = params.shuntMode === 'low_power';
      const col = params.probeColor || (isLp ? '#2dd4bf' : '#fb7185');
      const mTel = meterTelemetry ?? telemetry;
      const resolved = resolveMeterValue(mTel?.current ?? 0, mTel?.iStats, readoutMode);
      const readout = `${formatEngineering(resolved.value, 'A', Math.abs(resolved.value) < 1e-3 ? 2 : 3)}${resolved.suffix}`;
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-20} y2={0} stroke={col} strokeWidth={2} />
          <line x1={20} y1={0} x2={40} y2={0} stroke={col} strokeWidth={2} />
          <circle cx={0} cy={0} r={19} fill="#0f172a" stroke={col} strokeWidth={2} />
          <polygon points="9,0 -1,-4.5 -1,4.5" fill={col} stroke="none" opacity={0.85} />
          <text x={0} y={-6} transform={up(0, -6)} textAnchor="middle" fontSize={7.8} fill={col} className="font-mono" fontWeight="bold">
            {isLp ? 'µA' : 'A'}
          </text>
          <text x={0} y={12} transform={up(0, 10)} textAnchor="middle" fontSize={resolved.suffix ? 6.2 : 7.2} fill="#f8fafc" className="font-mono tabular-nums">
            {readout}
          </text>
        </g>
      );
    }

    case 'voltmeter': {
      const col = params.probeColor || '#a855f7';
      const mTel = meterTelemetry ?? telemetry;
      const resolved = resolveMeterValue(mTel?.voltageDrop ?? 0, mTel?.vStats, readoutMode);
      const vVal = resolved.value;
      const formatted = resolved.suffix
        ? `${vVal.toFixed(2)}V${resolved.suffix}`
        : `${vVal >= 0 ? `+${vVal.toFixed(2)}` : vVal.toFixed(2)}V`;
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-24} y2={0} stroke={col} strokeWidth={2} />
          <line x1={24} y1={0} x2={40} y2={0} stroke={col} strokeWidth={2} />
          <rect x={-26} y={-15} width={52} height={30} rx={5} fill="#0f172a" stroke={col} strokeWidth={2} />
          <text x={-21} y={-5} fontSize={7.5} fill="#34d399" className="font-mono" fontWeight="bold">
            +
          </text>
          <text x={21} y={-5} textAnchor="end" fontSize={7.5} fill="#94a3b8" className="font-mono" fontWeight="bold">
            −
          </text>
          <text x={0} y={7} transform={up(0, 4)} textAnchor="middle" fontSize={resolved.suffix ? 8.2 : 9.5} fill="#f1f5f9" className="font-mono tabular-nums" fontWeight="bold">
            {formatted}
          </text>
        </g>
      );
    }

    case 'net_label': {
      const name = (params.netName || 'NET').trim().toUpperCase();
      const w = Math.max(38, name.length * 7.5 + 16);
      const isGnd = name === 'GND' || name === '0V';
      const col = isGnd ? '#94a3b8' : name.includes('VCC') || name.includes('5V') || name.includes('3V') ? '#f59e0b' : '#22d3ee';
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <polygon
            points={`0,0 10,-9 ${w},-9 ${w},9 10,9`}
            fill="#0f172a"
            stroke={col}
            strokeWidth={1.6}
          />
          <text
            x={10 + (w - 10) / 2}
            y={3.5}
            textAnchor="middle"
            fontSize={9}
            fontWeight="bold"
            fill={col}
            className="font-mono"
          >
            {name}
          </text>
        </g>
      );
    }

    case 'ne555': {
      const high = Boolean(telemetry?.ne555High);
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Exact physical DIP-8 / SOP-8 counter-clockwise leads */}
          <line x1={-60} y1={-60} x2={-42} y2={-60} />
          <line x1={-60} y1={-20} x2={-42} y2={-20} />
          <line x1={-60} y1={20} x2={-42} y2={20} />
          <line x1={-60} y1={60} x2={-42} y2={60} />
          <line x1={42} y1={60} x2={60} y2={60} />
          <line x1={42} y1={20} x2={60} y2={20} />
          <line x1={42} y1={-20} x2={60} y2={-20} />
          <line x1={42} y1={-60} x2={60} y2={-60} />
          <rect
            x={-42}
            y={-74}
            width={84}
            height={148}
            rx={5}
            fill="#0f172a"
            stroke={high ? '#f59e0b' : '#38bdf8'}
            strokeWidth={2}
          />
          {/* Physical top notch & Pin 1 dot */}
          <path d="M-8,-74 A8,6 0 0 0 8,-74" stroke="#64748b" strokeWidth={1.5} />
          <circle cx={-33} cy={-66} r={2.2} fill={high ? '#f59e0b' : '#94a3b8'} stroke="none" />
          {/* Left side pin numbers (1..4) outside + names inside */}
          <text x={-48} y={-64} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">1</text>
          <text x={-48} y={-24} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">2</text>
          <text x={-48} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">3</text>
          <text x={-48} y={56} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">4</text>
          <text x={-37} y={-57} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">GND</text>
          <text x={-37} y={-17} fill="#cbd5e1" stroke="none" fontSize={7.5} fontFamily="monospace">TRIG</text>
          <text x={-37} y={23} fill={high ? '#f59e0b' : '#38bdf8'} stroke="none" fontSize={7.5} fontFamily="monospace" fontWeight="bold">OUT</text>
          <text x={-37} y={63} fill="#cbd5e1" stroke="none" fontSize={7.5} fontFamily="monospace">RST</text>
          {/* Right side pin numbers (5..8) outside + names inside */}
          <text x={48} y={56} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">5</text>
          <text x={48} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">6</text>
          <text x={48} y={-24} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">7</text>
          <text x={48} y={-64} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">8</text>
          <text x={37} y={63} fill="#cbd5e1" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">CTRL</text>
          <text x={37} y={23} fill="#cbd5e1" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">THR</text>
          <text x={37} y={-17} fill="#cbd5e1" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">DIS</text>
          <text x={37} y={-57} fill="#f59e0b" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace" fontWeight="bold">VCC</text>
          {/* Center model label */}
          <text x={0} y={2} fill="#f1f5f9" stroke="none" fontSize={11} textAnchor="middle" fontFamily="monospace" fontWeight="bold">
            {lcsc?.mpn ? lcsc.mpn.slice(0, 7) : 'NE555'}
          </text>
          <text x={0} y={14} fill={high ? '#f59e0b' : '#64748b'} stroke="none" fontSize={7.5} textAnchor="middle" fontFamily="monospace">
            {high ? 'HIGH' : 'LOW'}
          </text>
        </g>
      );
    }

    case 'relay': {
      const closed = Boolean(telemetry?.relayClosed);
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-60} y1={-20} x2={-42} y2={-20} />
          <line x1={-60} y1={20} x2={-42} y2={20} />
          <line x1={42} y1={-20} x2={60} y2={-20} />
          <line x1={42} y1={20} x2={60} y2={20} />
          <text x={-48} y={-24} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">{pinNum(0, '1')}</text>
          <text x={-48} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="end" fontFamily="monospace">{pinNum(1, '6')}</text>
          <text x={48} y={-24} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(2, '3')}</text>
          <text x={48} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(3, '4')}</text>
          <rect
            x={-42}
            y={-34}
            width={84}
            height={68}
            rx={5}
            fill="#0f172a"
            stroke={closed ? '#10b981' : '#64748b'}
            strokeWidth={2}
          />
          {/* Coil */}
          <rect
            x={-34}
            y={-18}
            width={20}
            height={36}
            rx={2}
            fill={closed ? 'rgba(16,185,129,0.18)' : 'none'}
            stroke={closed ? '#10b981' : '#f59e0b'}
            strokeWidth={1.6}
          />
          <polyline points="-42,-20 -24,-20 -24,-18" strokeWidth={1.5} />
          <polyline points="-42,20 -24,20 -24,18" strokeWidth={1.5} />
          {/* Dashed magnetic coupling */}
          <line x1={-12} y1={0} x2={16} y2={0} stroke="#64748b" strokeWidth={1.2} strokeDasharray="3 3" />
          {/* Contact arm */}
          <circle cx={24} cy={-16} r={2.5} fill="#0f172a" stroke={closed ? '#10b981' : stroke} />
          <circle cx={24} cy={16} r={2.5} fill="#0f172a" stroke={closed ? '#10b981' : stroke} />
          <line
            x1={24}
            y1={-14}
            x2={closed ? 24 : 11}
            y2={closed ? 14 : 11}
            stroke={closed ? '#10b981' : '#f59e0b'}
            strokeWidth={2.5}
          />
          <polyline points="24,-16 42,-20" strokeWidth={1.5} />
          <polyline points="24,16 42,20" strokeWidth={1.5} />
        </g>
      );
    }

    case 'potentiometer': {
      const w = Math.min(0.95, Math.max(0.05, params.wiper ?? 0.5));
      const wx = -22 + 44 * w;
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-22} y2={0} />
          <rect x={-22} y={-8} width={44} height={16} rx={1.5} fill="#0f172a" />
          <line x1={22} y1={0} x2={40} y2={0} />
          <text x={-30} y={-5} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="middle" fontFamily="monospace">1</text>
          <text x={7} y={-28} fill="#38bdf8" stroke="none" fontSize={7.5} fontFamily="monospace">2</text>
          <text x={30} y={-5} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="middle" fontFamily="monospace">3</text>
          {/* Wiper */}
          <polyline points={`0,-40 0,-22 ${wx},-22 ${wx},-11`} stroke="#38bdf8" strokeWidth={1.8} />
          <polygon points={`${wx - 4},-15 ${wx + 4},-15 ${wx},-8`} fill="#38bdf8" stroke="none" />
        </g>
      );
    }

    case 'vdc':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={0} y1={-40} x2={0} y2={-18} />
          <circle cx={0} cy={0} r={18} fill="#0f172a" stroke="#f59e0b" />
          <line x1={-5} y1={-7} x2={5} y2={-7} stroke="#f59e0b" strokeWidth={1.8} />
          <line x1={0} y1={-12} x2={0} y2={-2} stroke="#f59e0b" strokeWidth={1.8} />
          <line x1={-5} y1={8} x2={5} y2={8} stroke="#94a3b8" strokeWidth={1.8} />
          <line x1={0} y1={18} x2={0} y2={40} />
        </g>
      );

    case 'vac':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={0} y1={-40} x2={0} y2={-18} />
          <circle cx={0} cy={0} r={18} fill="#0f172a" stroke="#38bdf8" />
          <path d="M-10,0 Q-5,-10 0,0 T10,0" stroke="#38bdf8" strokeWidth={2} />
          <line x1={0} y1={18} x2={0} y2={40} />
        </g>
      );

    case 'idc':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={0} y1={-40} x2={0} y2={-18} />
          <circle cx={0} cy={0} r={18} fill="#0f172a" stroke="#a855f7" />
          <line x1={0} y1={10} x2={0} y2={-9} stroke="#a855f7" strokeWidth={2} />
          <polygon points="-5,-3 5,-3 0,-11" fill="#a855f7" stroke="none" />
          <line x1={0} y1={18} x2={0} y2={40} />
        </g>
      );

    case 'battery': {
      const kind = params.batteryKind ?? 'liion';
      const badge = kind === 'cr2032' ? 'CR2032' : kind === 'aa' ? 'AA' : kind === '9v' ? '9V' : 'Li-ion';
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={0} y1={-40} x2={0} y2={-13} />
          {/* Dual-cell battery plates */}
          <line x1={-15} y1={-13} x2={15} y2={-13} stroke="#22c55e" strokeWidth={2.2} />
          <line x1={-7} y1={-5} x2={7} y2={-5} stroke="#94a3b8" strokeWidth={3.2} />
          <line x1={-15} y1={4} x2={15} y2={4} stroke="#22c55e" strokeWidth={2.2} />
          <line x1={-7} y1={12} x2={7} y2={12} stroke="#94a3b8" strokeWidth={3.2} />
          <line x1={0} y1={12} x2={0} y2={40} />
          <text x={11} y={-18} fill="#f59e0b" stroke="none" fontSize={10} fontFamily="monospace" fontWeight="bold">
            +
          </text>
          <text x={11} y={24} fill="#94a3b8" stroke="none" fontSize={11} fontFamily="monospace" fontWeight="bold">
            −
          </text>
          <text x={0} y={-28} transform={up(0, -30)} fill="#4ade80" stroke="none" fontSize={6.8} textAnchor="middle" fontFamily="monospace">
            {badge}
          </text>
        </g>
      );
    }

    case 'piezo': {
      const amp = Math.max(1e-4, params.amplitude ?? 0.05);
      const hot = Math.abs(telemetry?.voltageDrop ?? 0) > amp * 0.2;
      const ringCol = hot ? '#facc15' : '#a855f7';
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={0} y1={-40} x2={0} y2={-18} />
          <circle cx={0} cy={0} r={18} fill="#0f172a" stroke={ringCol} strokeWidth={2} />
          {/* Piezoelectric ceramic crystal disc plates */}
          <line x1={-11} y1={-8} x2={11} y2={-8} stroke={ringCol} strokeWidth={2} />
          <rect x={-9} y={-4} width={18} height={8} rx={1} fill={hot ? 'rgba(250,204,21,0.22)' : 'rgba(168,85,247,0.18)'} stroke={ringCol} strokeWidth={1.3} />
          <line x1={-11} y1={8} x2={11} y2={8} stroke={ringCol} strokeWidth={2} />
          <line x1={0} y1={-18} x2={0} y2={-8} stroke={ringCol} strokeWidth={1.6} />
          <line x1={0} y1={8} x2={0} y2={18} stroke={ringCol} strokeWidth={1.6} />
          <line x1={0} y1={18} x2={0} y2={40} />
        </g>
      );
    }

    case 'ground':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round">
          <line x1={0} y1={-20} x2={0} y2={0} />
          <line x1={-14} y1={0} x2={14} y2={0} strokeWidth={2.2} />
          <line x1={-9} y1={6} x2={9} y2={6} strokeWidth={2} />
          <line x1={-4} y1={12} x2={4} y2={12} strokeWidth={1.8} />
        </g>
      );

    case 'probe': {
      const col = params.probeColor || '#38bdf8';
      return (
        <g strokeLinecap="round" strokeLinejoin="round">
          <line x1={0} y1={20} x2={0} y2={4} stroke={col} strokeWidth={2} />
          <polygon points="0,6 -7,-8 7,-8" fill={col} fillOpacity={0.25} stroke={col} strokeWidth={1.8} />
          <circle cx={0} cy={-2} r={2.2} fill={col} />
        </g>
      );
    }

    case 'nmos':
    case 'pmos': {
      const isP = type === 'pmos';
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Gate */}
          <line x1={-40} y1={0} x2={-8} y2={0} />
          <line x1={-8} y1={-14} x2={-8} y2={14} strokeWidth={2.2} />
          {/* Channel */}
          <line x1={-1} y1={-16} x2={-1} y2={-7} strokeWidth={2.2} />
          <line x1={-1} y1={-4.5} x2={-1} y2={4.5} strokeWidth={2.2} />
          <line x1={-1} y1={7} x2={-1} y2={16} strokeWidth={2.2} />
          {/* Drain & Source */}
          <polyline points="20,-40 20,-11 -1,-11" />
          <polyline points="20,40 20,11 -1,11" />
          <polyline points="-1,0 20,0 20,11" strokeWidth={1.6} />
          {/* Arrow indicating N/P channel */}
          {isP ? (
            <polygon points="10,-4 10,4 17,0" fill="#a855f7" stroke="none" />
          ) : (
            <polygon points="11,-4 11,4 3,0" fill="#38bdf8" stroke="none" />
          )}
          <circle cx={5} cy={0} r={23} stroke="#334155" strokeWidth={1} strokeDasharray="3 3" opacity={0.5} />
          {/* Real SOT-23 pin numbers & names (1:G, 2:S, 3:D) */}
          <text x={-26} y={-5} transform={up(-26, -7)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(0, '1')}G</text>
          <text x={24} y={-26} transform={up(28, -28)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(1, '3')}D</text>
          <text x={24} y={32} transform={up(28, 30)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(2, '2')}S</text>
        </g>
      );
    }

    case 'npn':
    case 'pnp': {
      const isP = type === 'pnp';
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <circle cx={4} cy={0} r={22} fill="#0f172a" stroke="#475569" strokeWidth={1.2} />
          <line x1={-40} y1={0} x2={-6} y2={0} />
          <line x1={-6} y1={-14} x2={-6} y2={14} strokeWidth={2.8} />
          <polyline points="-6,-6 20,-22 20,-40" />
          <polyline points="-6,6 20,22 20,40" />
          {isP ? (
            <polygon points="4,16 0,9 9,10" fill="#a855f7" stroke="none" />
          ) : (
            <polygon points="13,18 6,17 10,11" fill="#38bdf8" stroke="none" />
          )}
          {/* Real SOT-23 pin numbers & names (1:B, 2:E, 3:C) */}
          <text x={-26} y={-5} transform={up(-26, -7)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(0, '1')}B</text>
          <text x={24} y={-26} transform={up(28, -28)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(1, '3')}C</text>
          <text x={24} y={32} transform={up(28, 30)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(2, '2')}E</text>
        </g>
      );
    }

    case 'opamp':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={-20} x2={-24} y2={-20} />
          <line x1={-40} y1={20} x2={-24} y2={20} />
          {/* 5-pin supply leads (V+ top, V- bottom) */}
          <line x1={0} y1={-40} x2={0} y2={-18.3} stroke="#f59e0b" strokeWidth={1.8} />
          <line x1={0} y1={18.3} x2={0} y2={40} stroke="#818cf8" strokeWidth={1.8} />
          <polygon points="-24,-34 -24,34 28,0" fill="#0f172a" stroke={telemetry?.opampLatched !== undefined ? '#f59e0b' : '#38bdf8'} />
          <line x1={28} y1={0} x2={40} y2={0} />
          {/* Real SOIC-8 Unit A pin numbers (3:IN+, 2:IN-, 1:OUT, 8:V+, 4:V-) */}
          <text x={-32} y={-24} transform={up(-32, -26)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(0, '3')}</text>
          <text x={-32} y={16} transform={up(-32, 14)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(1, '2')}</text>
          <text x={33} y={-5} transform={up(33, -7)} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(2, '1')}</text>
          <text x={-5} y={-29} transform={up(-8, -31)} fill="#f59e0b" stroke="none" fontSize={7.2} fontFamily="monospace" textAnchor="end">{pinNum(3, '8')}</text>
          <text x={-5} y={35} transform={up(-8, 33)} fill="#818cf8" stroke="none" fontSize={7.2} fontFamily="monospace" textAnchor="end">{pinNum(4, '4')}</text>
          {/* + / - / V+ / V- marks */}
          <text x={-18} y={-14} transform={up(-14, -18)} fill="#10b981" stroke="none" fontSize={13} fontWeight="bold">
            +
          </text>
          <text x={-17} y={24} transform={up(-13, 20)} fill="#f43f5e" stroke="none" fontSize={14} fontWeight="bold">
            −
          </text>
          <text x={0} y={-8} transform={up(0, -10)} fill="#f59e0b" stroke="none" fontSize={6.8} fontFamily="monospace" textAnchor="middle" fontWeight="bold">
            V+
          </text>
          <text x={0} y={14} transform={up(0, 12)} fill="#818cf8" stroke="none" fontSize={6.8} fontFamily="monospace" textAnchor="middle" fontWeight="bold">
            V−
          </text>
        </g>
      );

    case 'logic_not':
    case 'logic_buf': {
      const isInv = type === 'logic_not';
      const isSchmitt = Boolean(params.schmitt);
      const vccVal = telemetry?.pinVoltages?.[2] ?? params.vHigh ?? 5;
      const outHigh = vccVal >= 0.8 && (telemetry?.pinVoltages?.[1] ?? 0) > vccVal * 0.5;
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Left-top IN lead (matches opamp U1) */}
          <line x1={-40} y1={-20} x2={-24} y2={-20} />
          <text x={-32} y={-24} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">
            {pinNum(0, '1')}
          </text>
          {/* Left-bottom VCC lead (auto-powered if left floating) */}
          <line x1={-40} y1={20} x2={-24} y2={20} />
          <text x={-32} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">
            {pinNum(2, '14')}
          </text>
          {/* Unified op-amp style triangle body (#38bdf8 outline) */}
          <polygon points={isInv ? '-24,-34 -24,34 22,0' : '-24,-34 -24,34 28,0'} fill="#0f172a" stroke="#38bdf8" />
          {isInv && <circle cx={26.5} cy={0} r={4.5} fill="#0f172a" stroke="#38bdf8" strokeWidth={2} />}
          {/* Right OUT lead */}
          <line x1={isInv ? 31 : 28} y1={0} x2={40} y2={0} stroke={outHigh ? '#38bdf8' : stroke} />
          <text x={34} y={-5} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">
            {pinNum(1, '2')}
          </text>
          {/* Internal semantic labels matching opamp +/- marks */}
          <text x={-20} y={-17} fill="#10b981" stroke="none" fontSize={8} fontFamily="monospace" fontWeight="bold">
            IN
          </text>
          <text x={-20} y={23} fill="#f59e0b" stroke="none" fontSize={8} fontFamily="monospace" fontWeight="bold">
            V+
          </text>
          {isSchmitt && (
            <polyline points="-10,6 -4,6 0,-6 6,-6 -4,-6 -8,6" stroke="#f59e0b" strokeWidth={1.6} fill="none" />
          )}
        </g>
      );
    }

    case 'logic_gate': {
      const kind = params.gateKind ?? 'nand';
      const hasBubble = kind === 'nand' || kind === 'nor';
      const isSchmitt = Boolean(params.schmitt);
      const outHigh = (telemetry?.pinVoltages?.[2] ?? 0) > (params.vHigh ?? 5) * 0.5;
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={-20} x2={-20} y2={-20} />
          <line x1={-40} y1={20} x2={-20} y2={20} />
          {/* Real datasheet pin numbers matching opamp style */}
          <text x={-32} y={-24} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">
            {pinNum(0, '1')}
          </text>
          <text x={-32} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">
            {pinNum(1, '2')}
          </text>
          <text x={33} y={-5} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">
            {pinNum(2, '3')}
          </text>
          {kind === 'and' || kind === 'nand' ? (
            <path d="M-20,-26 L0,-26 A20,26 0 0 1 0,26 L-20,26 Z" fill="#0f172a" stroke="#38bdf8" />
          ) : (
            <>
              <path d="M-24,-26 Q-12,0 -24,26 L-4,26 Q14,22 20,0 Q14,-22 -4,-26 Z" fill="#0f172a" stroke="#38bdf8" />
              {kind === 'xor' && (
                <path d="M-30,-26 Q-18,0 -30,26" stroke="#38bdf8" strokeWidth={1.8} />
              )}
            </>
          )}
          <text x={-15} y={-16} fill="#94a3b8" stroke="none" fontSize={8} fontFamily="monospace">
            A
          </text>
          <text x={-15} y={22} fill="#94a3b8" stroke="none" fontSize={8} fontFamily="monospace">
            B
          </text>
          {isSchmitt && (
            <polyline points="-6,5 -2,5 0,-5 4,-5 -2,-5 -4,5" stroke="#f59e0b" strokeWidth={1.4} fill="none" />
          )}
          {hasBubble && <circle cx={24.5} cy={0} r={4.5} fill="#0f172a" stroke="#38bdf8" strokeWidth={2} />}
          <line x1={hasBubble ? 29 : 20} y1={0} x2={40} y2={0} stroke={outHigh ? '#38bdf8' : stroke} />
        </g>
      );
    }

    case 'ldo':
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-40} y1={0} x2={-26} y2={0} />
          <line x1={26} y1={0} x2={40} y2={0} />
          <line x1={0} y1={20} x2={0} y2={40} />
          {/* Real package pin numbers (AMS1117/XC6206: 3 IN, 1 GND, 2 OUT; ME6211: 1 IN, 2 GND, 5 OUT) */}
          <text x={-33} y={-4} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(0, '3')}</text>
          <text x={33} y={-4} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace" textAnchor="middle">{pinNum(2, '2')}</text>
          <text x={6} y={32} fill="#94a3b8" stroke="none" fontSize={7.5} fontFamily="monospace">{pinNum(1, '1')}</text>
          <rect x={-26} y={-20} width={52} height={40} rx={4} fill="#0f172a" stroke="#f59e0b" />
          <text x={-22} y={3} fill="#94a3b8" stroke="none" fontSize={8} fontFamily="monospace">
            IN
          </text>
          <text x={6} y={3} fill="#94a3b8" stroke="none" fontSize={8} fontFamily="monospace">
            OUT
          </text>
          <text x={0} y={16} fill="#94a3b8" stroke="none" fontSize={7.5} textAnchor="middle" fontFamily="monospace">
            GND
          </text>
          <text x={0} y={-7} fill="#fbbf24" stroke="none" fontSize={8.5} textAnchor="middle" fontWeight="bold">
            LDO
          </text>
        </g>
      );

    case 'dcdc': {
      const isBoost = (params.dcdcMode ?? 'buck') === 'boost';
      const active = telemetry ? telemetry.voltageDrop > 0.4 : false;
      const borderColor = active ? '#f59e0b' : '#64748b';
      const shortMpn = lcsc?.mpn ? lcsc.mpn.slice(0, 10) : 'DC-DC';
      const realNum = (idx: number) => {
        const n = pinNum(idx, '');
        return /^\d+$/.test(n) ? n : '';
      };
      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          <line x1={-60} y1={-20} x2={-42} y2={-20} />
          <line x1={-60} y1={20} x2={-42} y2={20} />
          <line x1={42} y1={-20} x2={60} y2={-20} />
          <line x1={42} y1={20} x2={60} y2={20} />
          {realNum(0) && (
            <text x={-48} y={-24} fill="#94a3b8" stroke="none" fontSize={7.2} textAnchor="end" fontFamily="monospace">
              {realNum(0)}
            </text>
          )}
          {realNum(1) && (
            <text x={-48} y={16} fill="#94a3b8" stroke="none" fontSize={7.2} textAnchor="end" fontFamily="monospace">
              {realNum(1)}
            </text>
          )}
          {realNum(2) && (
            <text x={48} y={-24} fill="#94a3b8" stroke="none" fontSize={7.2} textAnchor="start" fontFamily="monospace">
              {realNum(2)}
            </text>
          )}
          {realNum(3) && (
            <text x={48} y={16} fill="#94a3b8" stroke="none" fontSize={7.2} textAnchor="start" fontFamily="monospace">
              {realNum(3)}
            </text>
          )}
          <rect x={-42} y={-34} width={84} height={68} rx={5} fill="#0f172a" stroke={borderColor} strokeWidth={2} />
          {/* Clear Proteus-style semantic pin labels */}
          <text x={-37} y={-17} fill="#f59e0b" stroke="none" fontSize={7.8} fontFamily="monospace" fontWeight="bold">
            VIN
          </text>
          <text x={-37} y={23} fill="#34d399" stroke="none" fontSize={7.8} fontFamily="monospace">
            EN
          </text>
          <text x={37} y={-17} fill="#38bdf8" stroke="none" fontSize={7.8} textAnchor="end" fontFamily="monospace" fontWeight="bold">
            VOUT
          </text>
          <text x={37} y={23} fill="#94a3b8" stroke="none" fontSize={7.8} textAnchor="end" fontFamily="monospace">
            GND
          </text>
          {/* Centered MPN & mode badge */}
          <text x={0} y={-2} fill="#f1f5f9" stroke="none" fontSize={7.8} textAnchor="middle" fontFamily="monospace" fontWeight="bold">
            {shortMpn}
          </text>
          <text x={0} y={10} fill={isBoost ? '#a855f7' : '#fbbf24'} stroke="none" fontSize={7.5} textAnchor="middle" fontFamily="monospace" fontWeight="bold">
            {isBoost ? 'BOOST' : 'BUCK'}
          </text>
        </g>
      );
    }

    case 'ic_generic': {
      const dpins = resolveDynamicIcPins({ type, lcsc, customPins });
      const powered = telemetry ? telemetry.voltageDrop > 1.2 : false;
      const leadAbsX = Math.max(60, ...dpins.map((p) => Math.abs(p.x)));
      const bodyHalfW = leadAbsX - 18;
      const minY = Math.min(-20, ...dpins.map((p) => p.y));
      const maxY = Math.max(20, ...dpins.map((p) => p.y));
      const bodyTop = minY - 16;
      const bodyBot = maxY + 16;
      const bodyH = bodyBot - bodyTop;
      const shortMpn = lcsc?.mpn ? lcsc.mpn.slice(0, bodyHalfW >= 58 ? 14 : 9) : 'IC';
      const pkgText = lcsc?.package || `${dpins.length}P`;
      const showCenter = bodyHalfW >= 40;
      const pinFontSize = dpins.length >= 12 ? 7 : 7.8;

      return (
        <g stroke={stroke} strokeWidth={sw} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {/* Dynamic lead stubs + real pin numbers outside */}
          {dpins.map((dp) => {
            const isLeft = dp.side === 'left';
            const xEdge = isLeft ? -bodyHalfW : bodyHalfW;
            const numX = isLeft ? xEdge - 5 : xEdge + 5;
            return (
              <g key={`dp-${dp.index}`}>
                <line x1={dp.x} y1={dp.y} x2={xEdge} y2={dp.y} />
                <text
                  x={numX}
                  y={dp.y - 3.5}
                  fill="#94a3b8"
                  stroke="none"
                  fontSize={7.2}
                  textAnchor={isLeft ? 'end' : 'start'}
                  fontFamily="monospace"
                >
                  {dp.pinNumber}
                </text>
              </g>
            );
          })}
          {/* Chip body */}
          <rect
            x={-bodyHalfW}
            y={bodyTop}
            width={bodyHalfW * 2}
            height={bodyH}
            rx={5}
            fill="#0f172a"
            stroke={powered ? '#38bdf8' : '#64748b'}
            strokeWidth={2}
          />
          {/* Physical top notch & Pin 1 dot */}
          <path d={`M-7,${bodyTop} A7,5 0 0 0 7,${bodyTop}`} stroke="#64748b" strokeWidth={1.3} />
          <circle cx={-bodyHalfW + 8} cy={bodyTop + 8} r={2.1} fill={powered ? '#22c55e' : '#94a3b8'} stroke="none" />
          {/* Real pin names inside body */}
          {dpins.map((dp) => {
            const isLeft = dp.side === 'left';
            const nameX = isLeft ? -bodyHalfW + 5 : bodyHalfW - 5;
            const nameColor =
              dp.role === 'vcc'
                ? '#f59e0b'
                : dp.role === 'gnd'
                  ? '#94a3b8'
                  : dp.role === 'out' || dp.role.endsWith('_out')
                    ? '#38bdf8'
                    : dp.role === 'nc'
                      ? '#475569'
                      : '#cbd5e1';
            return (
              <text
                key={`dn-${dp.index}`}
                x={nameX}
                y={dp.y + 3}
                fill={nameColor}
                stroke="none"
                fontSize={pinFontSize}
                textAnchor={isLeft ? 'start' : 'end'}
                fontFamily="monospace"
                fontWeight={dp.role === 'vcc' || dp.role === 'out' || dp.role.endsWith('_out') ? 'bold' : 'normal'}
              >
                {dp.name}
              </text>
            );
          })}
          {/* Centered MPN & package (only when body has breathing room) */}
          {showCenter && (
            <>
              <text
                x={0}
                y={(bodyTop + bodyBot) / 2 - 2}
                fill="#f1f5f9"
                stroke="none"
                fontSize={dpins.length >= 10 ? 8.5 : 8}
                textAnchor="middle"
                fontFamily="monospace"
                fontWeight="bold"
                opacity={dpins.length >= 8 ? 0.92 : 0.78}
              >
                {shortMpn}
              </text>
              <text
                x={0}
                y={(bodyTop + bodyBot) / 2 + 10}
                fill="#64748b"
                stroke="none"
                fontSize={7}
                textAnchor="middle"
                fontFamily="monospace"
              >
                {pkgText.slice(0, 12)}
              </text>
            </>
          )}
        </g>
      );
    }
  }
};

export type LabelField = 'designator' | 'value' | 'lcsc' | 'probe';

export interface FieldPos {
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
}

export function getDefaultFieldPositions(comp: CircuitComponent): {
  designator: FieldPos;
  value: FieldPos;
  lcsc: FieldPos;
} {
  const isVert = comp.rotation === 90 || comp.rotation === 270;
  if (comp.type === 'vdc' || comp.type === 'vac' || comp.type === 'idc' || comp.type === 'battery' || comp.type === 'piezo') {
    return {
      designator: { x: -24, y: -5, anchor: 'end' },
      value: { x: -24, y: 11, anchor: 'end' },
      lcsc: { x: -24, y: 24, anchor: 'end' },
    };
  }
  if (comp.type === 'nmos' || comp.type === 'pmos' || comp.type === 'npn' || comp.type === 'pnp') {
    if (isVert) {
      return {
        designator: { x: 0, y: -34, anchor: 'middle' },
        value: { x: 0, y: 34, anchor: 'middle' },
        lcsc: { x: 0, y: 46, anchor: 'middle' },
      };
    }
    return {
      designator: { x: 30, y: -10, anchor: 'start' },
      value: { x: 30, y: 5, anchor: 'start' },
      lcsc: { x: 30, y: 18, anchor: 'start' },
    };
  }
  if (comp.type === 'potentiometer') {
    return {
      designator: { x: 0, y: 22, anchor: 'middle' },
      value: { x: 0, y: 35, anchor: 'middle' },
      lcsc: { x: 0, y: 47, anchor: 'middle' },
    };
  }
  if (comp.type === 'opamp') {
    return {
      designator: { x: 18, y: -32, anchor: 'start' },
      value: { x: 18, y: 36, anchor: 'start' },
      lcsc: { x: 18, y: 48, anchor: 'start' },
    };
  }
  if (comp.type === 'logic_gate' || comp.type === 'logic_not' || comp.type === 'logic_buf') {
    return {
      designator: { x: 0, y: -38, anchor: 'middle' },
      value: { x: 0, y: 42, anchor: 'middle' },
      lcsc: { x: 0, y: 54, anchor: 'middle' },
    };
  }
  if (comp.type === 'ldo') {
    return {
      designator: { x: 0, y: -38, anchor: 'middle' },
      value: { x: 0, y: -25, anchor: 'middle' },
      lcsc: { x: 34, y: 24, anchor: 'start' },
    };
  }
  if (comp.type === 'dcdc') {
    return {
      designator: { x: 0, y: -42, anchor: 'middle' },
      value: { x: 0, y: 48, anchor: 'middle' },
      lcsc: { x: 0, y: 60, anchor: 'middle' },
    };
  }
  if (comp.type === 'ic_generic') {
    const dpins = resolveDynamicIcPins(comp);
    const minY = Math.min(-20, ...dpins.map((p) => p.y));
    const maxY = Math.max(20, ...dpins.map((p) => p.y));
    return {
      designator: { x: 0, y: minY - 24, anchor: 'middle' },
      value: { x: 0, y: maxY + 30, anchor: 'middle' },
      lcsc: { x: 0, y: maxY + 42, anchor: 'middle' },
    };
  }
  if (comp.type === 'relay') {
    return {
      designator: { x: 0, y: -42, anchor: 'middle' },
      value: { x: 0, y: 48, anchor: 'middle' },
      lcsc: { x: 0, y: 60, anchor: 'middle' },
    };
  }
  if (comp.type === 'ne555') {
    return {
      designator: { x: 0, y: -82, anchor: 'middle' },
      value: { x: 0, y: 88, anchor: 'middle' },
      lcsc: { x: 0, y: 100, anchor: 'middle' },
    };
  }
  if (isVert) {
    return {
      designator: { x: comp.type === 'voltmeter' ? 24 : 20, y: comp.type === 'voltmeter' ? -4 : -8, anchor: 'start' },
      value: { x: comp.type === 'voltmeter' ? 24 : 20, y: comp.type === 'voltmeter' ? 10 : 6, anchor: 'start' },
      lcsc: { x: comp.type === 'voltmeter' ? 24 : 20, y: comp.type === 'voltmeter' ? 23 : 19, anchor: 'start' },
    };
  }
  return {
    designator: { x: 0, y: -18, anchor: 'middle' },
    value: { x: 0, y: 22, anchor: 'middle' },
    lcsc: { x: 0, y: 34, anchor: 'middle' },
  };
}

interface SchematicComponentNodeProps {
  comp: CircuitComponent;
  selected: boolean;
  isLive: boolean;
  isConflict?: boolean;
  telemetry?: ComponentTelemetry;
  meterTelemetry?: ComponentTelemetry;
  readoutMode?: ReadoutMode;
  onMouseDown: (e: React.MouseEvent, comp: CircuitComponent) => void;
  onToggleSwitch?: (compId: string) => void;
  onPushbuttonChange?: (compId: string, pressed: boolean) => void;
  onTapPiezo?: (compId: string) => void;
  onPinMouseDown?: (e: React.MouseEvent, comp: CircuitComponent, pinIndex: number) => void;
}

export const SchematicComponentNode: React.FC<SchematicComponentNodeProps> = ({
  comp,
  selected,
  isLive,
  isConflict = false,
  telemetry,
  meterTelemetry,
  readoutMode = 'stable',
  onMouseDown,
  onToggleSwitch,
  onPushbuttonChange,
  onTapPiezo,
  onPinMouseDown,
}) => {
  const { locale } = useI18n();
  const isEn = locale === 'en';
  const pins = getComponentPins(comp);
  const icBounds =
    comp.type === 'ic_generic'
      ? (() => {
          const lx = Math.max(60, ...pins.map((p) => Math.abs(p.x)));
          const minY = Math.min(-20, ...pins.map((p) => p.y));
          const maxY = Math.max(20, ...pins.map((p) => p.y));
          return { x: -lx - 2, y: minY - 20, w: (lx + 2) * 2, h: maxY - minY + 40 };
        })()
      : null;
  const isOverloaded = Boolean(telemetry?.overloaded);
  const strokeColor = isConflict || isOverloaded
    ? '#f43f5e'
    : selected
      ? '#38bdf8'
      : '#cbd5e1';

  const transform = `translate(${comp.x}, ${comp.y}) rotate(${comp.rotation})${comp.flipX ? ' scale(-1,1)' : ''}`;

  return (
    <g
      className="cursor-pointer"
      onMouseDown={(e) => {
        if (comp.type === 'switch' && isLive && e.button === 0 && !e.shiftKey) {
          onToggleSwitch?.(comp.id);
        }
        if (comp.type === 'pushbutton' && isLive && e.button === 0 && !e.shiftKey) {
          onPushbuttonChange?.(comp.id, true);
        }
        if (comp.type === 'piezo' && isLive && e.button === 0 && !e.shiftKey) {
          onTapPiezo?.(comp.id);
        }
        onMouseDown(e, comp);
      }}
    >
      {/* Selection highlight halo */}
      {selected && (
        <g transform={transform}>
          <rect
            x={
              icBounds
                ? icBounds.x
                : comp.type === 'ground' || comp.type === 'probe'
                  ? -18
                  : comp.type === 'net_label'
                    ? -4
                    : comp.type === 'ne555' || comp.type === 'relay' || comp.type === 'dcdc'
                      ? -62
                      : -44
            }
            y={
              icBounds
                ? icBounds.y
                : comp.type === 'net_label'
                  ? -12
                  : comp.type === 'ne555'
                    ? -76
                    : comp.type === 'vdc' || comp.type === 'vac' || comp.type === 'idc' || comp.type === 'battery' || comp.type === 'piezo'
                      ? -42
                      : comp.type === 'opamp' || comp.type === 'relay' || comp.type === 'dcdc' || comp.type === 'logic_not' || comp.type === 'logic_buf'
                        ? -40
                        : -34
            }
            width={
              icBounds
                ? icBounds.w
                : comp.type === 'ground' || comp.type === 'probe'
                  ? 36
                  : comp.type === 'net_label'
                    ? Math.max(46, (comp.params.netName || 'NET').length * 8 + 20)
                    : comp.type === 'ne555' || comp.type === 'relay' || comp.type === 'dcdc'
                      ? 124
                      : 88
            }
            height={
              icBounds
                ? icBounds.h
                : comp.type === 'net_label'
                  ? 24
                  : comp.type === 'ne555'
                    ? 152
                    : comp.type === 'vdc' || comp.type === 'vac' || comp.type === 'idc' || comp.type === 'battery' || comp.type === 'piezo'
                      ? 84
                      : comp.type === 'opamp' || comp.type === 'relay' || comp.type === 'dcdc' || comp.type === 'logic_not' || comp.type === 'logic_buf'
                        ? 80
                        : 68
            }
            rx={6}
            fill="rgba(56,189,248,0.08)"
            stroke="#38bdf8"
            strokeWidth={1}
            strokeDasharray="4 3"
          />
        </g>
      )}

      {/* Invisible generous hit area */}
      <g transform={transform}>
        <rect
          x={icBounds ? icBounds.x + 10 : -36}
          y={icBounds ? icBounds.y + 8 : -28}
          width={icBounds ? icBounds.w - 20 : 72}
          height={icBounds ? icBounds.h - 16 : 56}
          fill="transparent"
        />
        <SymbolGraphic
          type={comp.type}
          params={comp.params}
          telemetry={telemetry}
          meterTelemetry={meterTelemetry}
          readoutMode={readoutMode}
          lcsc={comp.lcsc}
          customPins={comp.customPins}
          strokeColor={strokeColor}
          rotation={comp.rotation}
          flipX={Boolean(comp.flipX)}
        />
      </g>

      {isConflict && (
        <g transform={`translate(${comp.x}, ${comp.y - 38})`} className="pointer-events-none">
          <rect x={-38} y={-10} width={76} height={15} rx={3} fill="#9f1239" stroke="#fb7185" strokeWidth={1.2} />
          <text x={0} y={1} textAnchor="middle" fontSize={9} fill="#ffe4e6" fontWeight="bold">
            {isEn ? '⚠ Short/Conflict' : '⚠ 短路/冲突'}
          </text>
        </g>
      )}

      {/* Pin hit dots */}
      {pins.map((pin) => {
        // Compute local transformed pin point
        let px = comp.flipX ? -pin.x : pin.x;
        let py = pin.y;
        if (comp.rotation === 90) {
          [px, py] = [-py, px];
        } else if (comp.rotation === 180) {
          [px, py] = [-px, -py];
        } else if (comp.rotation === 270) {
          [px, py] = [py, -px];
        }
        return (
          <g
            key={pin.index}
            transform={`translate(${comp.x + px}, ${comp.y + py})`}
            onMouseDown={(e) => {
              if (onPinMouseDown) {
                e.stopPropagation();
                onPinMouseDown(e, comp, pin.index);
              }
            }}
          >
            <circle r={7} fill="transparent" className="hover:fill-sky-400/25 cursor-crosshair" />
            <circle r={2.6} fill="#94a3b8" stroke="#0b0f17" strokeWidth={0.8} />
          </g>
        );
      })}

      {/* Static GND label stays with ground symbol */}
      {comp.type === 'ground' && (
        <text
          x={comp.x}
          y={comp.y + 24}
          textAnchor="middle"
          fontSize={10}
          fill="#64748b"
          className="font-mono"
        >
          GND
        </text>
      )}
    </g>
  );
};

interface SchematicComponentLabelsProps {
  comp: CircuitComponent;
  isLive: boolean;
  telemetry?: ComponentTelemetry;
  probeDisplayName?: string;
  probeVoltage?: number;
  probeStat?: SignalMeterStats;
  readoutMode?: ReadoutMode;
  activeDragField?: LabelField | null;
  onLabelMouseDown?: (
    e: React.MouseEvent,
    comp: CircuitComponent,
    field: LabelField,
    startOffset: { x: number; y: number },
  ) => void;
  onLabelDoubleClick?: (e: React.MouseEvent, comp: CircuitComponent, field: LabelField) => void;
}

/**
 * Renders designator, value, LCSC code, and probe readout boxes in a dedicated
 * topmost SVG layer so every text item is independently draggable without ever
 * dragging the component symbol, toggling switches, or jumping textAnchor.
 */
export const SchematicComponentLabels: React.FC<SchematicComponentLabelsProps> = ({
  comp,
  isLive,
  telemetry,
  probeDisplayName,
  probeVoltage,
  probeStat,
  readoutMode = 'stable',
  activeDragField,
  onLabelMouseDown,
  onLabelDoubleClick,
}) => {
  const { locale } = useI18n();
  const isEn = locale === 'en';
  if (comp.type === 'net_label' || comp.type === 'ground') return null;

  if (comp.type === 'probe') {
    const ox = comp.labelOffset?.x ?? 0;
    const oy = comp.labelOffset?.y ?? 0;
    const col = comp.params.probeColor || '#38bdf8';
    const isDragging = activeDragField === 'probe';
    const labelName = probeDisplayName || comp.params.probeName || comp.designator;
    const resolved =
      probeVoltage !== undefined
        ? resolveMeterValue(probeVoltage, probeStat, readoutMode)
        : null;
    const probeText =
      isLive && resolved !== null
        ? `${labelName}: ${resolved.value.toFixed(2)}V${resolved.suffix}`
        : labelName;
    const boxW = Math.max(84, probeText.length * 6.8 + 14);
    const probeTooltip = probeStat
      ? `${labelName} · RMS ${probeStat.rms.toFixed(3)}V · Peak ${probeStat.peak.toFixed(3)}V · Avg ${probeStat.avg.toFixed(3)}V · Vpp ${probeStat.pp.toFixed(3)}V${isEn ? ' (Drag to move, double-click to reset)' : '（拖动移动，双击复位）'}`
      : isEn
        ? 'Drag to move probe label, double-click to reset'
        : '拖动移动探针标签，双击复位';
    return (
      <g>
        {isDragging && (
          <line
            x1={comp.x}
            y1={comp.y}
            x2={comp.x + ox}
            y2={comp.y - 26 + oy}
            stroke={col}
            strokeWidth={1}
            strokeDasharray="3 3"
            opacity={0.7}
            className="pointer-events-none"
          />
        )}
        <g
          transform={`translate(${comp.x + ox}, ${comp.y - 16 + oy})`}
          className="cursor-move group"
          onMouseDown={(e) => {
            if (onLabelMouseDown && e.button === 0) {
              e.stopPropagation();
              onLabelMouseDown(e, comp, 'probe', { x: ox, y: oy });
            }
          }}
          onDoubleClick={(e) => {
            if (onLabelDoubleClick) {
              e.stopPropagation();
              onLabelDoubleClick(e, comp, 'probe');
            }
          }}
        >
          <title>{probeTooltip}</title>
          <rect
            x={-boxW / 2}
            y={-21}
            width={boxW}
            height={21}
            rx={4}
            fill="#0f172a"
            stroke={col}
            strokeWidth={isDragging ? 2 : 1.3}
          />
          <text
            x={0}
            y={-7}
            textAnchor="middle"
            fontSize={10.5}
            fontWeight={600}
            fill={col}
            className="font-mono tabular-nums"
          >
            {probeText}
          </text>
        </g>
      </g>
    );
  }

  const def = getDefaultFieldPositions(comp);
  const desPos = comp.designatorOffset ?? { x: def.designator.x, y: def.designator.y };
  const valPos = comp.valueOffset ?? { x: def.value.x, y: def.value.y };
  const lcscPos = comp.lcscOffset ?? { x: def.lcsc.x, y: def.lcsc.y };

  const valueLabel = formatComponentValue(comp.type, comp.params, locale);
  const showLcscBadge =
    Boolean(comp.lcsc) &&
    comp.lcsc!.source !== 'virtual' &&
    comp.type !== 'current_probe' &&
    comp.type !== 'voltmeter' &&
    !comp.hideLcsc;

  const isOverloaded = Boolean(telemetry?.overloaded);

  const renderDraggableText = (
    field: 'designator' | 'value' | 'lcsc',
    text: string,
    pos: { x: number; y: number },
    anchor: 'start' | 'middle' | 'end',
    fontSize: number,
    fontWeight: number,
    fill: string,
    title: string,
  ) => {
    const estW = Math.max(24, text.length * fontSize * 0.68 + 10);
    const rx = anchor === 'end' ? -estW + 4 : anchor === 'start' ? -4 : -estW / 2;
    const isDragging = activeDragField === field;
    return (
      <g>
        {isDragging && (
          <line
            x1={comp.x}
            y1={comp.y}
            x2={comp.x + pos.x}
            y2={comp.y + pos.y - 4}
            stroke="#38bdf8"
            strokeWidth={1}
            strokeDasharray="3 3"
            opacity={0.75}
            className="pointer-events-none"
          />
        )}
        <g
          transform={`translate(${comp.x + pos.x}, ${comp.y + pos.y})`}
          className="cursor-move group"
          onMouseDown={(e) => {
            if (onLabelMouseDown && e.button === 0) {
              e.stopPropagation();
              onLabelMouseDown(e, comp, field, { x: pos.x, y: pos.y });
            }
          }}
          onDoubleClick={(e) => {
            if (onLabelDoubleClick) {
              e.stopPropagation();
              onLabelDoubleClick(e, comp, field);
            }
          }}
        >
          <title>{title}</title>
          <rect
            x={rx}
            y={-fontSize + 1}
            width={estW}
            height={fontSize + 5}
            rx={3}
            fill={isDragging ? 'rgba(56,189,248,0.18)' : 'transparent'}
            stroke={isDragging ? '#38bdf8' : 'transparent'}
            strokeWidth={0.9}
            className="group-hover:fill-sky-500/15 group-hover:stroke-sky-400/80 transition-colors"
          />
          <text
            x={0}
            y={0}
            textAnchor={anchor}
            fontSize={fontSize}
            fontWeight={fontWeight}
            fill={fill}
            className="font-mono tabular-nums pointer-events-none select-none"
          >
            {text}
          </text>
        </g>
      </g>
    );
  };

  return (
    <g>
      {!comp.hideDesignator &&
        renderDraggableText(
          'designator',
          comp.designator,
          desPos,
          def.designator.anchor,
          11.5,
          600,
          isOverloaded ? '#fb7185' : '#f1f5f9',
          isEn ? 'Drag to move designator (double-click to reset)' : '拖动单独移动位号（双击复位）',
        )}
      {!comp.hideValue &&
        renderDraggableText(
          'value',
          valueLabel,
          valPos,
          def.value.anchor,
          10.5,
          500,
          '#38bdf8',
          isEn ? 'Drag to move value (double-click to reset)' : '拖动单独移动参数（双击复位）',
        )}
      {showLcscBadge &&
        renderDraggableText(
          'lcsc',
          comp.lcsc!.lcscCode,
          lcscPos,
          def.lcsc.anchor,
          9,
          400,
          '#f59e0b',
          isEn ? 'Drag to move part code (double-click to reset)' : '拖动单独移动立创编号（双击复位）',
        )}
      {isLive && (comp.type === 'switch' || comp.type === 'pushbutton' || comp.type === 'piezo') && (
        <text
          x={comp.x + desPos.x}
          y={comp.y + desPos.y - 14}
          textAnchor={def.designator.anchor}
          fontSize={9}
          fill={comp.type === 'piezo' ? '#c084fc' : comp.params.closed ? '#10b981' : '#f59e0b'}
          className="font-sans pointer-events-none"
        >
          {comp.type === 'pushbutton'
            ? isEn ? 'Hold close' : '按住导通'
            : comp.type === 'piezo'
              ? isEn ? 'Click tap' : '点击敲击'
              : isEn ? 'Click toggle' : '点击切换'}
        </text>
      )}
      {isOverloaded && (
        <g
          transform={`translate(${comp.x + desPos.x + (def.designator.anchor === 'start' ? 0 : def.designator.anchor === 'end' ? -58 : -29)}, ${comp.y + desPos.y - 17})`}
          className="pointer-events-none"
        >
          <rect x={0} y={-10} width={58} height={14} rx={3} fill="#9f1239" stroke="#fb7185" strokeWidth={0.8} />
          <text x={29} y={0.5} textAnchor="middle" fontSize={9} fill="#ffe4e6" fontWeight="bold">
            {isEn ? '⚠ Overload' : '⚠ 过载'}
          </text>
        </g>
      )}
    </g>
  );
};
