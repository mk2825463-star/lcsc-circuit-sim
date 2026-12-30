import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CircuitComponent,
  CircuitDocument,
  ComponentParams,
  LcscPart,
  Point,
  ReadoutMode,
  Rotation,
  SimConfig,
  SimMode,
} from './types/circuit';
import { CIRCUIT_TEMPLATES, cloneTemplateDocument } from './data/templates';
import { findBuiltinPart } from './data/lcscCatalog';
import {
  flipHorizontalState,
  flipVerticalState,
  getDesignatorPrefix,
} from './engine/pins';
import {
  CURRENT_SCHEMA_VERSION,
  validateAndMigrateDocument,
} from './engine/componentRegistry';
import { LiveSimStore } from './sim/liveStore';
import { ParamUndoController, type UndoStateMeta } from './sim/paramUndo';
import { TopToolbar, type EditorTool } from './components/TopToolbar';
import { LcscLibraryPanel } from './components/LcscLibraryPanel';
import { SchematicCanvas } from './components/SchematicCanvas';
import type { LabelField } from './components/symbols';
import { InspectorPanel } from './components/InspectorPanel';
import { AiAssistantPanel } from './components/AiAssistantPanel';
import { AiParamPatch, applyParamPatches } from './engine/aiAssistant';
import { InstrumentDock, type DockTab } from './components/InstrumentDock';
import { SignalControlBar } from './components/SignalControlBar';

const PROBE_COLORS = ['#38bdf8', '#f59e0b', '#22c55e', '#f43f5e', '#a855f7', '#2dd4bf'];

function nextDesignator(components: CircuitComponent[], prefix: string): string {
  const used = new Set(components.map((c) => c.designator.toUpperCase()));
  let idx = 1;
  while (used.has(`${prefix}${idx}`.toUpperCase())) idx++;
  return `${prefix}${idx}`;
}

export function App() {
  const [doc, setDoc] = useState<CircuitDocument>(() => cloneTemplateDocument('ams1117-ldo'));
  const [currentTemplateId, setCurrentTemplateId] = useState<string>('ams1117-ldo');

  const undoCtrlRef = useRef<ParamUndoController<CircuitDocument> | null>(null);
  if (!undoCtrlRef.current) {
    undoCtrlRef.current = new ParamUndoController<CircuitDocument>(doc);
  }
  const [undoMeta, setUndoMeta] = useState<UndoStateMeta>(() => undoCtrlRef.current!.getMeta());

  useEffect(() => {
    const ctrl = undoCtrlRef.current!;
    setUndoMeta(ctrl.getMeta());
    const unsub = ctrl.subscribe(setUndoMeta);
    return () => {
      unsub();
      ctrl.flushPending();
    };
  }, []);

  const [tool, setTool] = useState<EditorTool>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedWireIds, setSelectedWireIds] = useState<string[]>([]);
  const [placingPart, setPlacingPart] = useState<LcscPart | null>(null);
  const [placeRotation, setPlaceRotation] = useState<Rotation>(0);
  const [placeFlipX, setPlaceFlipX] = useState<boolean>(false);
  const clipboardRef = useRef<{ comps: CircuitComponent[]; wires: CircuitDocument['wires'] } | null>(null);

  const [running, setRunning] = useState<boolean>(true);
  const [simSpeed, setSimSpeed] = useState<number>(1);
  const [readoutMode, setReadoutMode] = useState<ReadoutMode>('stable');
  const [uiScale, setUiScale] = useState<number>(16);
  const [autoSweep, setAutoSweep] = useState<boolean>(false);

  useEffect(() => {
    document.documentElement.style.fontSize = `${uiScale}px`;
  }, [uiScale]);
  const [dockTab, setDockTab] = useState<DockTab>('tran');
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [aiOpen, setAiOpen] = useState(false);

  const docRef = useRef(doc);
  docRef.current = doc;
  const sweepDirRef = useRef(1);

  const liveStoreRef = useRef<LiveSimStore | null>(null);
  if (!liveStoreRef.current) {
    liveStoreRef.current = new LiveSimStore(doc);
  }
  const liveStore = liveStoreRef.current;

  const handleAutoSweepStep = useCallback(() => {
    const vac = docRef.current.components.find((c) => c.type === 'vac');
    if (!vac) return;
    const curF = Math.min(20000, Math.max(100, vac.params.frequency ?? 1000));
    const logMin = Math.log10(100);
    const logMax = Math.log10(20000);
    // Full sweep 100Hz -> 20kHz in ~10 seconds
    let nextLog = Math.log10(curF) + sweepDirRef.current * (logMax - logMin) * 0.0055;
    if (nextLog >= logMax) {
      nextLog = logMax;
      sweepDirRef.current = -1;
    } else if (nextLog <= logMin) {
      nextLog = logMin;
      sweepDirRef.current = 1;
    }
    const nextF = Math.round(Math.pow(10, nextLog));
    const nextDoc: CircuitDocument = {
      ...docRef.current,
      components: docRef.current.components.map((c) =>
        c.id === vac.id ? { ...c, params: { ...c.params, frequency: nextF } } : c,
      ),
    };
    docRef.current = nextDoc;
    undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
    setDoc(nextDoc);
  }, []);

  // Sync simulation-relevant edits into LiveSimStore (cosmetic label moves are ignored inside store)
  useEffect(() => {
    liveStore.syncDocument(doc, false);
  }, [doc, liveStore]);

  // Manage rAF loop and runtime options inside external store (zero App re-renders per frame)
  useEffect(() => {
    liveStore.setRuntimeOptions({
      running,
      simSpeed,
      readoutMode,
      autoSweep,
      onAutoSweepStep: handleAutoSweepStep,
    });
    return () => {
      liveStore.stopLoop();
    };
  }, [liveStore, running, simSpeed, readoutMode, autoSweep, handleAutoSweepStep]);

  const handleResetTime = useCallback(() => {
    liveStore.resetTime(docRef.current);
  }, [liveStore]);

  const commitDoc = useCallback((updater: (prev: CircuitDocument) => CircuitDocument) => {
    const prev = docRef.current;
    const next = updater(prev);
    docRef.current = next;
    undoCtrlRef.current!.commitEdit(prev, next);
    setDoc(next);
  }, []);

  const handleUndo = useCallback(() => {
    const prev = undoCtrlRef.current!.undo();
    if (!prev) return;
    docRef.current = prev;
    setDoc(prev);
  }, []);

  const handleRedo = useCallback(() => {
    const next = undoCtrlRef.current!.redo();
    if (!next) return;
    docRef.current = next;
    setDoc(next);
  }, []);

  const handleSelectTemplate = useCallback((id: string) => {
    const tpl = CIRCUIT_TEMPLATES.find((t) => t.id === id);
    const nextDoc = cloneTemplateDocument(id);
    setCurrentTemplateId(id);
    docRef.current = nextDoc;
    undoCtrlRef.current!.reset(nextDoc);
    setDoc(nextDoc);
    setSelectedIds([]);
    setSelectedWireIds([]);
    setPlacingPart(null);
    setPlaceFlipX(false);
    setAutoSweep(false);
    setTool('select');
    if (tpl?.defaultDockTab) {
      setDockTab(tpl.defaultDockTab);
      setDockCollapsed(false);
    } else if (nextDoc.simConfig.mode === 'ac') {
      setDockTab('ac');
    } else if (nextDoc.simConfig.mode === 'dc') {
      setDockTab('dc');
    } else {
      setDockTab('tran');
    }
  }, []);

  const handleChangeSimMode = useCallback((mode: SimMode) => {
    const nextDoc: CircuitDocument = {
      ...docRef.current,
      simConfig: { ...docRef.current.simConfig, mode },
    };
    docRef.current = nextDoc;
    undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
    setDoc(nextDoc);
    if (mode === 'tran' || mode === 'live') {
      setDockTab('tran');
      setDockCollapsed(false);
    } else if (mode === 'ac') {
      setDockTab('ac');
      setDockCollapsed(false);
    } else if (mode === 'dc') {
      setDockTab('dc');
      setDockCollapsed(false);
    }
  }, []);

  const handleRotate = useCallback(() => {
    if (placingPart) {
      setPlaceRotation((r) => (((r + 90) % 360) as Rotation));
      return;
    }
    if (selectedIds.length === 0) return;
    const set = new Set(selectedIds);
    commitDoc((prev) => ({
      ...prev,
      components: prev.components.map((c) =>
        set.has(c.id) ? { ...c, rotation: (((c.rotation + 90) % 360) as Rotation) } : c,
      ),
    }));
  }, [placingPart, selectedIds, commitDoc]);

  const handleFlipH = useCallback(() => {
    if (placingPart) {
      const next = flipHorizontalState(placeRotation, placeFlipX);
      setPlaceRotation(next.rotation);
      setPlaceFlipX(next.flipX);
      return;
    }
    if (selectedIds.length === 0) return;
    const set = new Set(selectedIds);
    commitDoc((prev) => ({
      ...prev,
      components: prev.components.map((c) => {
        if (!set.has(c.id)) return c;
        const next = flipHorizontalState(c.rotation, c.flipX);
        return { ...c, rotation: next.rotation, flipX: next.flipX };
      }),
    }));
  }, [placingPart, placeRotation, placeFlipX, selectedIds, commitDoc]);

  const handleFlipV = useCallback(() => {
    if (placingPart) {
      const next = flipVerticalState(placeRotation, placeFlipX);
      setPlaceRotation(next.rotation);
      setPlaceFlipX(next.flipX);
      return;
    }
    if (selectedIds.length === 0) return;
    const set = new Set(selectedIds);
    commitDoc((prev) => ({
      ...prev,
      components: prev.components.map((c) => {
        if (!set.has(c.id)) return c;
        const next = flipVerticalState(c.rotation, c.flipX);
        return { ...c, rotation: next.rotation, flipX: next.flipX };
      }),
    }));
  }, [placingPart, placeRotation, placeFlipX, selectedIds, commitDoc]);

  const handleDelete = useCallback(() => {
    if (selectedIds.length === 0 && selectedWireIds.length === 0) return;
    const cSet = new Set(selectedIds);
    const wSet = new Set(selectedWireIds);
    commitDoc((prev) => ({
      ...prev,
      components: prev.components.filter((c) => !cSet.has(c.id)),
      wires: prev.wires.filter((w) => !wSet.has(w.id)),
    }));
    setSelectedIds([]);
    setSelectedWireIds([]);
  }, [selectedIds, selectedWireIds, commitDoc]);

  const handleClear = useCallback(() => {
    commitDoc((prev) => ({
      ...prev,
      id: `custom-${Date.now()}`,
      name: '新建空白电路',
      description: '从左侧立创元件库选取元器件并连线开始仿真。',
      components: [],
      wires: [],
    }));
    setSelectedIds([]);
    setSelectedWireIds([]);
  }, [commitDoc]);

  const handleSetSelection = useCallback((compIds: string[], wireIds: string[]) => {
    setSelectedIds(compIds);
    setSelectedWireIds(wireIds);
  }, []);

  const handleMoveComponents = useCallback(
    (
      dx: number,
      dy: number,
      basePositions: Record<string, Point>,
      baseWires: Record<string, Point[]>,
      commit: boolean,
    ) => {
      if (commit) {
        const snapshot = docRef.current;
        const preDragDoc: CircuitDocument = {
          ...snapshot,
          components: snapshot.components.map((c) => {
            const bp = basePositions[c.id];
            return bp ? { ...c, x: bp.x, y: bp.y } : c;
          }),
          wires: snapshot.wires.map((w) => {
            const bw = baseWires[w.id];
            return bw ? { ...w, points: bw.map((p) => ({ ...p })) } : w;
          }),
        };
        undoCtrlRef.current!.commitEdit(preDragDoc, snapshot);
        return;
      }
      const nextDoc: CircuitDocument = {
        ...docRef.current,
        components: docRef.current.components.map((c) => {
          const bp = basePositions[c.id];
          return bp ? { ...c, x: bp.x + dx, y: bp.y + dy } : c;
        }),
        wires: docRef.current.wires.map((w) => {
          const bw = baseWires[w.id];
          return bw ? { ...w, points: bw.map((p) => ({ x: p.x + dx, y: p.y + dy })) } : w;
        }),
      };
      docRef.current = nextDoc;
      undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
      setDoc(nextDoc);
    },
    [],
  );

  const handleMoveLabel = useCallback(
    (
      compId: string,
      field: LabelField,
      offset: { x: number; y: number } | undefined,
      commit: boolean,
      origOffset?: { x: number; y: number },
    ) => {
      const key =
        field === 'designator'
          ? 'designatorOffset'
          : field === 'value'
            ? 'valueOffset'
            : field === 'lcsc'
              ? 'lcscOffset'
              : 'labelOffset';
      const nextDoc: CircuitDocument = {
        ...docRef.current,
        components: docRef.current.components.map((c) =>
          c.id === compId ? { ...c, [key]: offset } : c,
        ),
      };
      if (commit) {
        const snapshot = docRef.current;
        const preDragDoc: CircuitDocument = {
          ...snapshot,
          components: snapshot.components.map((c) =>
            c.id === compId ? { ...c, [key]: origOffset } : c,
          ),
        };
        docRef.current = nextDoc;
        undoCtrlRef.current!.commitEdit(preDragDoc, nextDoc);
        setDoc(nextDoc);
        return;
      }
      docRef.current = nextDoc;
      undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
      setDoc(nextDoc);
    },
    [],
  );

  const handleCopySelection = useCallback(() => {
    if (selectedIds.length === 0 && selectedWireIds.length === 0) return;
    const cSet = new Set(selectedIds);
    const wSet = new Set(selectedWireIds);
    clipboardRef.current = {
      comps: JSON.parse(JSON.stringify(docRef.current.components.filter((c) => cSet.has(c.id)))),
      wires: JSON.parse(JSON.stringify(docRef.current.wires.filter((w) => wSet.has(w.id)))),
    };
  }, [selectedIds, selectedWireIds]);

  const handlePasteSelection = useCallback(() => {
    const clip = clipboardRef.current;
    if (!clip || (clip.comps.length === 0 && clip.wires.length === 0)) return;
    const newCompIds: string[] = [];
    const newWireIds: string[] = [];
    const now = Date.now();
    commitDoc((prev) => {
      const compsAcc = [...prev.components];
      const usedProbeNames = new Set(
        compsAcc
          .filter((cc) => cc.type === 'probe')
          .map((cc) => cc.params.probeName || cc.designator),
      );
      const pastedComps: CircuitComponent[] = clip.comps.map((c, idx) => {
        const id = `c-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
        newCompIds.push(id);
        const prefix = getDesignatorPrefix(c.type);
        const des = nextDesignator(compsAcc, prefix);
        const cloned: CircuitComponent = {
          ...JSON.parse(JSON.stringify(c)),
          id,
          designator: des,
          x: c.x + 40,
          y: c.y + 40,
        };
        if (cloned.type === 'probe') {
          const baseName = cloned.params.probeName || cloned.designator;
          let candidate = baseName;
          let n = 2;
          while (usedProbeNames.has(candidate)) {
            candidate = `${baseName}${n++}`;
          }
          usedProbeNames.add(candidate);
          const probeIdx = compsAcc.filter((cc) => cc.type === 'probe').length;
          cloned.params = {
            ...cloned.params,
            probeName: candidate,
            probeColor: PROBE_COLORS[probeIdx % PROBE_COLORS.length],
          };
        }
        compsAcc.push(cloned);
        return cloned;
      });
      const pastedWires = clip.wires.map((w, idx) => {
        const id = `w-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
        newWireIds.push(id);
        return {
          id,
          points: w.points.map((p) => ({ x: p.x + 40, y: p.y + 40 })),
        };
      });
      return {
        ...prev,
        components: [...prev.components, ...pastedComps],
        wires: [...prev.wires, ...pastedWires],
      };
    });
    setSelectedIds(newCompIds);
    setSelectedWireIds(newWireIds);
  }, [commitDoc]);

  const handlePlaceComponentAt = useCallback(
    (x: number, y: number) => {
      if (!placingPart) return;
      const prefix = getDesignatorPrefix(placingPart.simType);
      const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      commitDoc((prev) => {
        const des = nextDesignator(prev.components, prefix);
        const probeCount = prev.components.filter((c) => c.type === 'probe').length;
        const extraParams: Partial<ComponentParams> =
          placingPart.simType === 'probe'
            ? {
                probeName: `V${probeCount + 1}`,
                probeColor: PROBE_COLORS[probeCount % PROBE_COLORS.length],
              }
            : {};
        const comp: CircuitComponent = {
          id,
          designator: des,
          type: placingPart.simType,
          x,
          y,
          rotation: placeRotation,
          ...(placeFlipX ? { flipX: true } : {}),
          params: { ...placingPart.defaultParams, ...extraParams },
          lcsc: placingPart,
        };
        return {
          ...prev,
          components: [...prev.components, comp],
        };
      });
      setSelectedIds([id]);
      setSelectedWireIds([]);
      if (placingPart.simType === 'probe' || placingPart.simType === 'net_label') {
        setPlacingPart(null);
        setTool('select');
      }
    },
    [placingPart, placeRotation, placeFlipX, commitDoc],
  );

  const handleAddWire = useCallback(
    (points: Point[]) => {
      const id = `w-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      commitDoc((prev) => ({
        ...prev,
        wires: [...prev.wires, { id, points }],
      }));
    },
    [commitDoc],
  );

  const handleUpdateWirePoints = useCallback(
    (wireId: string, points: Point[], commit: boolean, origPoints?: Point[]) => {
      const nextDoc: CircuitDocument = {
        ...docRef.current,
        wires: docRef.current.wires.map((w) => (w.id === wireId ? { ...w, points } : w)),
      };
      if (commit && origPoints) {
        const snapshot = docRef.current;
        const preDragDoc: CircuitDocument = {
          ...snapshot,
          wires: snapshot.wires.map((w) => (w.id === wireId ? { ...w, points: origPoints } : w)),
        };
        docRef.current = nextDoc;
        undoCtrlRef.current!.commitEdit(preDragDoc, nextDoc);
        setDoc(nextDoc);
        return;
      }
      docRef.current = nextDoc;
      undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
      setDoc(nextDoc);
    },
    [],
  );

  const handleToggleSwitch = useCallback(
    (compId: string) => {
      commitDoc((prev) => ({
        ...prev,
        components: prev.components.map((c) =>
          c.id === compId ? { ...c, params: { ...c.params, closed: !c.params.closed } } : c,
        ),
      }));
    },
    [commitDoc],
  );

  const handlePushbuttonChange = useCallback((compId: string, pressed: boolean) => {
    const nextDoc: CircuitDocument = {
      ...docRef.current,
      components: docRef.current.components.map((c) =>
        c.id === compId ? { ...c, params: { ...c.params, closed: pressed } } : c,
      ),
    };
    docRef.current = nextDoc;
    undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
    setDoc(nextDoc);
  }, []);

  const handleUpdateComponentParams = useCallback(
    (compId: string, patch: Partial<ComponentParams>) => {
      const prev = docRef.current;
      const nextDoc: CircuitDocument = {
        ...prev,
        components: prev.components.map((c) =>
          c.id === compId ? { ...c, params: { ...c.params, ...patch } } : c,
        ),
      };
      docRef.current = nextDoc;
      undoCtrlRef.current!.updateParam(compId, nextDoc);
      setDoc(nextDoc);
    },
    [],
  );

  const handleUpdateComponentMeta = useCallback(
    (compId: string, patch: Partial<CircuitComponent>) => {
      commitDoc((prev) => ({
        ...prev,
        components: prev.components.map((c) => (c.id === compId ? { ...c, ...patch } : c)),
      }));
    },
    [commitDoc],
  );

  const handleUpdateSimConfig = useCallback((patch: Partial<SimConfig>) => {
    const nextDoc: CircuitDocument = {
      ...docRef.current,
      simConfig: { ...docRef.current.simConfig, ...patch },
    };
    docRef.current = nextDoc;
    undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
    setDoc(nextDoc);
  }, []);

  const handleChangeTool = useCallback((nextTool: EditorTool) => {
    setTool(nextTool);
    if (nextTool === 'probe') {
      const probePart = findBuiltinPart('VIRTUAL-PROBE');
      if (probePart) {
        setPlacingPart(probePart);
        setPlaceRotation(0);
        setPlaceFlipX(false);
      }
    } else if (nextTool === 'net_label') {
      const nlPart = findBuiltinPart('VIRTUAL-NETLABEL');
      if (nlPart) {
        setPlacingPart(nlPart);
        setPlaceRotation(0);
        setPlaceFlipX(false);
      }
    } else {
      setPlacingPart(null);
    }
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isRangeOrCheck =
        e.target instanceof HTMLInputElement &&
        (e.target.type === 'range' || e.target.type === 'checkbox');
      const isTextControl =
        (e.target instanceof HTMLInputElement && !isRangeOrCheck) ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable);
      if (isTextControl) {
        return;
      }
      const selectionText = window.getSelection?.()?.toString() ?? '';
      const inTextPanel =
        e.target instanceof HTMLElement && Boolean(e.target.closest('[data-allow-text-select="true"]'));
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (isRangeOrCheck) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (selectionText || inTextPanel) return;
        handleCopySelection();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (inTextPanel) return;
        e.preventDefault();
        handlePasteSelection();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        if (inTextPanel) return;
        e.preventDefault();
        setSelectedIds(docRef.current.components.map((c) => c.id));
        setSelectedWireIds(docRef.current.wires.map((w) => w.id));
        return;
      }
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (!e.repeat) handleRotate();
        return;
      }
      switch (e.key.toLowerCase()) {
        case 'r':
          e.preventDefault();
          handleRotate();
          break;
        case 'f':
          e.preventDefault();
          if (e.shiftKey) handleFlipV();
          else handleFlipH();
          break;
        case 'w':
          handleChangeTool('wire');
          break;
        case 'v':
          handleChangeTool('select');
          break;
        case 'p':
          handleChangeTool('probe');
          break;
        case 'l':
          handleChangeTool('net_label');
          break;
        case 'delete':
        case 'backspace':
          handleDelete();
          break;
        case 'escape':
          setPlacingPart(null);
          setTool('select');
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRotate, handleFlipH, handleFlipV, handleChangeTool, handleDelete, handleUndo, handleRedo, handleCopySelection, handlePasteSelection]);

  const selectedComponent = useMemo(
    () => (selectedIds.length === 1 ? doc.components.find((c) => c.id === selectedIds[0]) ?? null : null),
    [doc.components, selectedIds],
  );

  const primaryVac = useMemo(
    () => doc.components.find((c) => c.type === 'vac') ?? null,
    [doc.components],
  );

  // Export LCSC BOM CSV
  const handleExportBom = useCallback(() => {
    const map = new Map<string, { code: string; mpn: string; name: string; pkg: string; price: number; qty: number; des: string[] }>();
    for (const c of doc.components) {
      if (!c.lcsc || c.lcsc.source === 'virtual') continue;
      const ex = map.get(c.lcsc.lcscCode);
      if (ex) {
        ex.qty += 1;
        ex.des.push(c.designator);
      } else {
        map.set(c.lcsc.lcscCode, {
          code: c.lcsc.lcscCode,
          mpn: c.lcsc.mpn,
          name: c.lcsc.name,
          pkg: c.lcsc.package,
          price: c.lcsc.priceCny,
          qty: 1,
          des: [c.designator],
        });
      }
    }
    const header = ['立创编号', '位号', '型号', '名称', '封装', '用量', '参考单价(CNY)', '小计(CNY)'];
    const rows = Array.from(map.values()).map((r) => [
      r.code,
      `"${r.des.join(' ')}"`,
      `"${r.mpn}"`,
      `"${r.name}"`,
      r.pkg,
      String(r.qty),
      r.price.toFixed(4),
      (r.price * r.qty).toFixed(4),
    ]);
    const csv = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${doc.id || 'circuit'}_LCSC_BOM.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, [doc]);

  const handleSaveJson = useCallback(() => {
    const payload: CircuitDocument = {
      ...doc,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${doc.id || 'circuit'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, [doc]);

  const handleLoadJson = useCallback(async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validated = validateAndMigrateDocument(parsed);
      docRef.current = validated;
      undoCtrlRef.current!.reset(validated);
      setDoc(validated);
      setSelectedIds([]);
      setSelectedWireIds([]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '未知格式错误';
      alert(`无法加载电路文件：${msg}`);
    }
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0f17] text-slate-100 overflow-hidden">
      <TopToolbar
        templates={CIRCUIT_TEMPLATES}
        currentTemplateId={currentTemplateId}
        onSelectTemplate={handleSelectTemplate}
        tool={tool}
        onChangeTool={handleChangeTool}
        hasSelection={selectedIds.length > 0 || selectedWireIds.length > 0}
        onRotate={handleRotate}
        onFlip={handleFlipH}
        onFlipVertical={handleFlipV}
        onDelete={handleDelete}
        canUndo={undoMeta.canUndo}
        canRedo={undoMeta.canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onClear={handleClear}
        simMode={doc.simConfig.mode}
        onChangeSimMode={handleChangeSimMode}
        running={running}
        onToggleRun={() => setRunning((r) => !r)}
        simSpeed={simSpeed}
        onChangeSimSpeed={setSimSpeed}
        uiScale={uiScale}
        onChangeUiScale={setUiScale}
        onResetTime={handleResetTime}
        onExportBom={handleExportBom}
        onSaveJson={handleSaveJson}
        onLoadJson={handleLoadJson}
        aiOpen={aiOpen}
        onToggleAi={() => setAiOpen((o) => !o)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <LcscLibraryPanel
          placingPart={placingPart}
          onStartPlace={(part) => {
            setPlacingPart(part);
            setPlaceRotation(0);
            setPlaceFlipX(false);
            setTool('select');
          }}
          onCancelPlace={() => setPlacingPart(null)}
        />

        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <SchematicCanvas
            doc={doc}
            tool={tool}
            selectedIds={selectedIds}
            selectedWireIds={selectedWireIds}
            placingPart={placingPart}
            placeRotation={placeRotation}
            placeFlipX={placeFlipX}
            liveStore={liveStore}
            running={running}
            readoutMode={readoutMode}
            onChangeReadoutMode={setReadoutMode}
            overlay={
              primaryVac ? (
                <SignalControlBar
                  vacComp={primaryVac}
                  autoSweep={autoSweep}
                  onToggleAutoSweep={() => setAutoSweep((s) => !s)}
                  onChangeFrequency={(hz) => {
                    setAutoSweep(false);
                    handleUpdateComponentParams(primaryVac.id, { frequency: hz });
                  }}
                  onChangeWaveform={(waveform) => {
                    handleUpdateComponentParams(primaryVac.id, { waveform });
                  }}
                  liveStore={liveStore}
                />
              ) : undefined
            }
            onSetSelection={handleSetSelection}
            onMoveComponents={handleMoveComponents}
            onMoveLabel={handleMoveLabel}
            onPlaceComponentAt={handlePlaceComponentAt}
            onAddWire={handleAddWire}
            onUpdateWirePoints={handleUpdateWirePoints}
            onToggleSwitch={handleToggleSwitch}
            onPushbuttonChange={handlePushbuttonChange}
            onTapPiezo={(compId) => {
              const nextDoc: CircuitDocument = {
                ...docRef.current,
                components: docRef.current.components.map((c) =>
                  c.id === compId
                    ? { ...c, params: { ...c.params, piezoTapSeq: (c.params.piezoTapSeq ?? 0) + 1 } }
                    : c,
                ),
              };
              docRef.current = nextDoc;
              undoCtrlRef.current!.replaceCurrentWithoutHistory(nextDoc);
              setDoc(nextDoc);
            }}
            onCancelTool={() => {
              setPlacingPart(null);
              setTool('select');
            }}
          />

          <InstrumentDock
            doc={doc}
            liveStore={liveStore}
            activeTab={dockTab}
            onChangeTab={setDockTab}
            collapsed={dockCollapsed}
            onToggleCollapse={() => setDockCollapsed((c) => !c)}
            onExportBom={handleExportBom}
          />
        </div>

        <InspectorPanel
          doc={doc}
          selectedComponent={selectedComponent}
          selectedCount={selectedIds.length + selectedWireIds.length}
          liveStore={liveStore}
          readoutMode={readoutMode}
          onUpdateComponentParams={handleUpdateComponentParams}
          onUpdateComponentMeta={handleUpdateComponentMeta}
          onUpdateSimConfig={handleUpdateSimConfig}
        />

        <AiAssistantPanel
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          doc={doc}
          getLiveSnapshot={liveStore.getLiveSnapshot}
          onApplyCircuit={(nextCircuit) => {
            commitDoc(() => nextCircuit);
            setSelectedIds([]);
            setSelectedWireIds([]);
            setCurrentTemplateId('custom');
          }}
          onApplyParamPatches={(patches: AiParamPatch[]) => {
            const res = applyParamPatches(docRef.current, patches);
            if (res.applied.length > 0) {
              commitDoc(() => res.nextDoc);
            }
            return res.applied;
          }}
          onPlacePart={(part) => {
            setPlacingPart(part);
            setPlaceRotation(0);
            setPlaceFlipX(false);
            setTool('select');
          }}
        />
      </div>
    </div>
  );
}

export default App;
