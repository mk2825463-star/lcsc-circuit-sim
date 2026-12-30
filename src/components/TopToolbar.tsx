import React, { useRef } from 'react';
import {
  Activity,
  Cpu,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  MousePointer2,
  Pause,
  Play,
  PlusCircle,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Tag,
  Trash2,
  Undo2,
  Waves,
  Waypoints,
  Zap,
} from 'lucide-react';
import type { CircuitTemplate, SimMode } from '../types/circuit';

export type EditorTool = 'select' | 'wire' | 'probe' | 'net_label';

interface TopToolbarProps {
  templates: CircuitTemplate[];
  currentTemplateId: string;
  onSelectTemplate: (id: string) => void;
  tool: EditorTool;
  onChangeTool: (tool: EditorTool) => void;
  hasSelection: boolean;
  onRotate: () => void;
  onFlip: () => void;
  onFlipVertical: () => void;
  onDelete: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  simMode: SimMode;
  onChangeSimMode: (mode: SimMode) => void;
  running: boolean;
  onToggleRun: () => void;
  simSpeed: number;
  onChangeSimSpeed: (speed: number) => void;
  uiScale: number;
  onChangeUiScale: (px: number) => void;
  onResetTime: () => void;
  onExportBom: () => void;
  onSaveJson: () => void;
  onLoadJson: (file: File) => void;
  aiOpen: boolean;
  onToggleAi: () => void;
}

const SIM_MODES: Array<{ id: SimMode; label: string; icon: React.ReactNode }> = [
  { id: 'live', label: '实时交互', icon: <Zap className="w-3.5 h-3.5" /> },
  { id: 'dc', label: 'DC工作点', icon: <Cpu className="w-3.5 h-3.5" /> },
  { id: 'tran', label: '瞬态示波器', icon: <Activity className="w-3.5 h-3.5" /> },
  { id: 'ac', label: 'AC波特图', icon: <Waves className="w-3.5 h-3.5" /> },
];

export const TopToolbar: React.FC<TopToolbarProps> = React.memo(({
  templates,
  currentTemplateId,
  onSelectTemplate,
  tool,
  onChangeTool,
  hasSelection,
  onRotate,
  onFlip,
  onFlipVertical,
  onDelete,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onClear,
  simMode,
  onChangeSimMode,
  running,
  onToggleRun,
  simSpeed,
  onChangeSimSpeed,
  uiScale,
  onChangeUiScale,
  onResetTime,
  onExportBom,
  onSaveJson,
  onLoadJson,
  aiOpen,
  onToggleAi,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);

  return (
    <header className="h-12 shrink-0 bg-[#111827] border-b border-slate-800 px-3 flex items-center justify-between gap-2 z-20">
      {/* Brand + Template Picker */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-7 h-7 rounded-md bg-gradient-to-br from-sky-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-sky-500/20">
            <Zap className="w-4 h-4 text-slate-950 stroke-[2.5]" />
          </div>
          <div className="leading-tight whitespace-nowrap">
            <div className="text-sm font-bold text-slate-100 tracking-wide whitespace-nowrap">电路仿真工坊</div>
            <div className="text-xs text-sky-400/90 font-mono leading-none whitespace-nowrap">Circuit Studio</div>
          </div>
        </div>

        <div className="h-5 w-px bg-slate-800 shrink-0" />

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-xs text-slate-300 hidden xl:inline whitespace-nowrap shrink-0">模板:</span>
          <select
            value={currentTemplateId}
            onChange={(e) => onSelectTemplate(e.target.value)}
            className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded px-2 py-1 focus:outline-none focus:border-sky-500 max-w-[175px]"
          >
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tools + Edit Actions */}
      <div className="flex items-center gap-1 shrink-0">
        <div className="flex items-center bg-slate-900/90 border border-slate-800 rounded p-0.5 gap-0.5 shrink-0">
          <ToolBtn
            active={tool === 'select'}
            onClick={() => onChangeTool('select')}
            title="选择 / 拖动 (V)"
          >
            <MousePointer2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">选择</span>
          </ToolBtn>
          <ToolBtn
            active={tool === 'wire'}
            onClick={() => onChangeTool('wire')}
            title="正交连线 (W)"
          >
            <Waypoints className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">连线</span>
          </ToolBtn>
          <ToolBtn
            active={tool === 'probe'}
            onClick={() => onChangeTool('probe')}
            title="放置电压探针 (P)"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">探针</span>
          </ToolBtn>
          <ToolBtn
            active={tool === 'net_label'}
            onClick={() => onChangeTool('net_label')}
            title="放置网络标签 (L)"
          >
            <Tag className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">标签</span>
          </ToolBtn>
        </div>

        <div className="h-5 w-px bg-slate-800 mx-0.5" />

        <IconBtn onClick={onRotate} disabled={!hasSelection} title="旋转 90° (Space)">
          <RotateCw className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn onClick={onFlip} disabled={!hasSelection} title="左右翻转 (F)">
          <FlipHorizontal2 className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn onClick={onFlipVertical} disabled={!hasSelection} title="上下翻转 (Shift+F)">
          <FlipVertical2 className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn onClick={onDelete} disabled={!hasSelection} title="删除 (Delete)" danger>
          <Trash2 className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn onClick={onUndo} disabled={!canUndo} title="撤销 (Ctrl+Z)">
          <Undo2 className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn onClick={onRedo} disabled={!canRedo} title="重做 (Ctrl+Y)">
          <Redo2 className="w-3.5 h-3.5" />
        </IconBtn>
        <button
          onClick={onClear}
          className="text-xs px-2 py-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors whitespace-nowrap shrink-0"
          title="清空画布"
        >
          清空
        </button>
      </div>

      {/* Simulation Mode Switcher + Run + Export */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="flex items-center bg-slate-900 border border-slate-800 rounded p-0.5 gap-0.5">
          {SIM_MODES.map((m) => (
            <button
              key={m.id}
              onClick={() => onChangeSimMode(m.id)}
              className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                simMode === m.id
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              {m.icon}
              <span className="hidden xl:inline">{m.label}</span>
            </button>
          ))}
        </div>

        <button
          onClick={onToggleRun}
          className={`flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold whitespace-nowrap shrink-0 transition-all ${
            running
              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-500/30'
              : 'bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30'
          }`}
        >
          {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          <span>{running ? '运行中' : '暂停'}</span>
        </button>

        <select
          value={simSpeed}
          onChange={(e) => onChangeSimSpeed(Number(e.target.value))}
          title="实时仿真倍速"
          className="bg-slate-900 border border-slate-700 text-sky-300 text-xs font-mono rounded px-1.5 py-1 focus:outline-none focus:border-sky-500"
        >
          <option value={0.25}>0.25x</option>
          <option value={1}>1x</option>
          <option value={2}>2x</option>
          <option value={5}>5x</option>
        </select>

        <select
          value={uiScale}
          onChange={(e) => onChangeUiScale(Number(e.target.value))}
          title="全局界面字号大小"
          className="bg-slate-900 border border-slate-700 text-slate-200 text-xs font-sans rounded px-1.5 py-1 focus:outline-none focus:border-sky-500"
        >
          <option value={16}>标准字</option>
          <option value={18}>大字</option>
          <option value={20}>超大字</option>
        </select>

        <IconBtn onClick={onResetTime} title="重置仿真时间与波形">
          <RotateCcw className="w-3.5 h-3.5" />
        </IconBtn>

        <div className="h-5 w-px bg-slate-800" />

        <IconBtn onClick={onSaveJson} title="保存电路 JSON">
          <Save className="w-3.5 h-3.5" />
        </IconBtn>
        <IconBtn onClick={() => fileRef.current?.click()} title="打开电路 JSON">
          <FolderOpen className="w-3.5 h-3.5" />
        </IconBtn>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onLoadJson(f);
            e.target.value = '';
          }}
        />
        <button
          onClick={onExportBom}
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0"
          title="导出立创商城 BOM (CSV)"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">BOM</span>
        </button>
        <button
          onClick={onToggleAi}
          className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
            aiOpen
              ? 'bg-sky-500 text-slate-950 border-sky-400'
              : 'bg-sky-500/15 text-sky-300 border-sky-500/40 hover:bg-sky-500/25'
          }`}
          title="展开/收起 AI 电路助手"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">AI 助手</span>
        </button>
      </div>
    </header>
  );
});

const ToolBtn: React.FC<{
  active: boolean;
  onClick: () => void;
  title: string;
  children: React.ReactNode;
}> = ({ active, onClick, title, children }) => (
  <button
    onClick={onClick}
    title={title}
    className={`flex items-center gap-1 px-2 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
      active ? 'bg-sky-500 text-slate-950 font-semibold' : 'text-slate-300 hover:bg-slate-800'
    }`}
  >
    {children}
  </button>
);

const IconBtn: React.FC<{
  onClick: () => void;
  disabled?: boolean;
  title: string;
  danger?: boolean;
  children: React.ReactNode;
}> = ({ onClick, disabled, title, danger, children }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`p-1.5 rounded transition-colors ${
      disabled
        ? 'text-slate-600 cursor-not-allowed'
        : danger
          ? 'text-slate-300 hover:text-rose-400 hover:bg-rose-500/10'
          : 'text-slate-300 hover:text-slate-100 hover:bg-slate-800'
    }`}
  >
    {children}
  </button>
);
