export const PARAM_UNDO_DEBOUNCE_MS = 800;

export interface UndoStateMeta {
  canUndo: boolean;
  canRedo: boolean;
}

/**
 * Deterministic undo/redo controller that coalesces rapid parameter edits on the same
 * component within `debounceMs` (800ms) while guaranteeing that `undo()`, `redo()`,
 * and structural `commitEdit()` calls synchronously flush any pending parameter snapshot
 * first so Ctrl+Z never skips a just-edited value.
 */
export class ParamUndoController<T> {
  private current: T;
  private history: T[] = [];
  private future: T[] = [];
  private pendingParam: {
    compId: string;
    baseSnapshot: T;
    timer: ReturnType<typeof setTimeout> | null;
  } | null = null;
  private listeners = new Set<(meta: UndoStateMeta) => void>();
  private readonly maxDepth: number;
  private readonly debounceMs: number;

  constructor(initial: T, debounceMs = PARAM_UNDO_DEBOUNCE_MS, maxDepth = 40) {
    this.current = initial;
    this.debounceMs = debounceMs;
    this.maxDepth = maxDepth;
  }

  get value(): T {
    return this.current;
  }

  get canUndo(): boolean {
    return this.history.length > 0 || this.pendingParam !== null;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get hasPendingParam(): boolean {
    return this.pendingParam !== null;
  }

  getMeta(): UndoStateMeta {
    return { canUndo: this.canUndo, canRedo: this.canRedo };
  }

  subscribe(listener: (meta: UndoStateMeta) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    const meta = this.getMeta();
    for (const l of this.listeners) l(meta);
  }

  private pushHistory(snapshot: T) {
    this.history.push(snapshot);
    if (this.history.length > this.maxDepth) {
      this.history.splice(0, this.history.length - this.maxDepth);
    }
  }

  private clearPendingTimer() {
    if (this.pendingParam?.timer !== null && this.pendingParam?.timer !== undefined) {
      clearTimeout(this.pendingParam.timer);
      this.pendingParam.timer = null;
    }
  }

  flushPending(): boolean {
    if (!this.pendingParam) return false;
    this.clearPendingTimer();
    const base = this.pendingParam.baseSnapshot;
    this.pendingParam = null;
    this.pushHistory(base);
    this.future = [];
    this.emit();
    return true;
  }

  updateParam(compId: string, nextValue: T): T {
    if (this.pendingParam && this.pendingParam.compId !== compId) {
      this.flushPending();
    }
    if (!this.pendingParam) {
      this.pendingParam = {
        compId,
        baseSnapshot: this.current,
        timer: null,
      };
      this.future = [];
    } else {
      this.clearPendingTimer();
    }
    this.current = nextValue;
    this.pendingParam.timer = setTimeout(() => {
      this.flushPending();
    }, this.debounceMs);
    this.emit();
    return nextValue;
  }

  commitEdit(baseSnapshot: T, nextValue: T): T {
    this.flushPending();
    this.pushHistory(baseSnapshot);
    this.future = [];
    this.current = nextValue;
    this.emit();
    return nextValue;
  }

  replaceCurrentWithoutHistory(nextValue: T): T {
    this.current = nextValue;
    return nextValue;
  }

  undo(): T | null {
    this.flushPending();
    if (this.history.length === 0) return null;
    const prev = this.history.pop()!;
    this.future.unshift(this.current);
    if (this.future.length > this.maxDepth) {
      this.future.length = this.maxDepth;
    }
    this.current = prev;
    this.emit();
    return prev;
  }

  redo(): T | null {
    this.flushPending();
    if (this.future.length === 0) return null;
    const next = this.future.shift()!;
    this.pushHistory(this.current);
    this.current = next;
    this.emit();
    return next;
  }

  reset(nextValue: T) {
    this.clearPendingTimer();
    this.pendingParam = null;
    this.history = [];
    this.future = [];
    this.current = nextValue;
    this.emit();
  }

  dispose() {
    this.clearPendingTimer();
    this.pendingParam = null;
  }
}
