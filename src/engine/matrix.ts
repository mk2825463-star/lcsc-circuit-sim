export interface LinearSolverWorkspace {
  n: number;
  M: Float64Array;
  rowOrder: Int32Array;
  x: Float64Array;
}

export function createLinearSolverWorkspace(n = 0): LinearSolverWorkspace {
  const safeN = Math.max(0, n | 0);
  return {
    n: safeN,
    M: new Float64Array(safeN * (safeN + 1)),
    rowOrder: new Int32Array(safeN),
    x: new Float64Array(safeN),
  };
}

export function ensureLinearSolverWorkspace(
  ws: LinearSolverWorkspace,
  n: number,
): LinearSolverWorkspace {
  const safeN = Math.max(0, n | 0);
  if (ws.n !== safeN) {
    ws.n = safeN;
    const needed = safeN * (safeN + 1);
    if (ws.M.length < needed) {
      ws.M = new Float64Array(needed);
    }
    if (ws.rowOrder.length < safeN) {
      ws.rowOrder = new Int32Array(safeN);
    }
    if (ws.x.length < safeN) {
      ws.x = new Float64Array(safeN);
    }
  }
  return ws;
}

/**
 * Solves a real dense linear system A * x = b in-place using a reusable flat Float64Array
 * workspace and partial pivoting via row index indirection (zero heap allocations per solve).
 * Returns ws.x (valid until next call) or null if numerically singular.
 */
export function solveRealLinearSystemInPlace(
  A: ArrayLike<number>[],
  b: ArrayLike<number>,
  ws: LinearSolverWorkspace,
): Float64Array | null {
  const n = b.length;
  if (n === 0) return ws.x;

  ensureLinearSolverWorkspace(ws, n);
  const stride = n + 1;
  const M = ws.M;
  const rowOrder = ws.rowOrder;

  for (let i = 0; i < n; i++) {
    rowOrder[i] = i;
    const rowOff = i * stride;
    const src = A[i];
    for (let j = 0; j < n; j++) {
      M[rowOff + j] = src[j];
    }
    M[rowOff + n] = b[i];
  }

  for (let col = 0; col < n; col++) {
    let pivotPos = col;
    let pivotIdx = rowOrder[col];
    let maxAbs = Math.abs(M[pivotIdx * stride + col]);
    for (let r = col + 1; r < n; r++) {
      const idx = rowOrder[r];
      const v = Math.abs(M[idx * stride + col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotPos = r;
        pivotIdx = idx;
      }
    }

    if (maxAbs < 1e-18 || !Number.isFinite(maxAbs)) {
      return null;
    }

    if (pivotPos !== col) {
      rowOrder[pivotPos] = rowOrder[col];
      rowOrder[col] = pivotIdx;
    }

    const pOff = pivotIdx * stride;
    const pivot = M[pOff + col];
    for (let r = col + 1; r < n; r++) {
      const rOff = rowOrder[r] * stride;
      const factor = M[rOff + col] / pivot;
      if (factor === 0) continue;
      M[rOff + col] = 0;
      for (let c = col + 1; c <= n; c++) {
        M[rOff + c] -= factor * M[pOff + c];
      }
    }
  }

  const x = ws.x;
  for (let r = n - 1; r >= 0; r--) {
    const rOff = rowOrder[r] * stride;
    let sum = M[rOff + n];
    for (let c = r + 1; c < n; c++) {
      sum -= M[rOff + c] * x[c];
    }
    const val = sum / M[rOff + r];
    if (!Number.isFinite(val)) return null;
    x[r] = val;
  }

  return x;
}

/**
 * Solves a real dense linear system A * x = b using Gaussian elimination with partial pivoting.
 * Returns null if the matrix is numerically singular.
 */
export function solveRealLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  if (n === 0) return [];

  const M: number[][] = Array.from({ length: n }, (_, i) => {
    const row = A[i].slice();
    row.push(b[i]);
    return row;
  });

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r][col]);
      if (v > maxAbs) {
        maxAbs = v;
        pivotRow = r;
      }
    }

    if (maxAbs < 1e-18 || !Number.isFinite(maxAbs)) {
      return null;
    }

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = M[r][col] / pivot;
      if (factor === 0) continue;
      M[r][col] = 0;
      for (let c = col + 1; c <= n; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r][n];
    for (let c = r + 1; c < n; c++) {
      sum -= M[r][c] * x[c];
    }
    const val = sum / M[r][r];
    if (!Number.isFinite(val)) return null;
    x[r] = val;
  }

  return x;
}

export interface ComplexSolution {
  re: number[];
  im: number[];
}

/**
 * Solves a complex dense linear system (Are + j*Aim) * (xre + j*xim) = (bre + j*bim)
 * using complex Gaussian elimination with partial pivoting by magnitude.
 */
export function solveComplexLinearSystem(
  Are: number[][],
  Aim: number[][],
  bre: number[],
  bim: number[],
): ComplexSolution | null {
  const n = bre.length;
  if (n === 0) return { re: [], im: [] };

  const Mr = Are.map((row, i) => [...row, bre[i]]);
  const Mi = Aim.map((row, i) => [...row, bim[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxMag2 = Mr[col][col] * Mr[col][col] + Mi[col][col] * Mi[col][col];
    for (let r = col + 1; r < n; r++) {
      const mag2 = Mr[r][col] * Mr[r][col] + Mi[r][col] * Mi[r][col];
      if (mag2 > maxMag2) {
        maxMag2 = mag2;
        pivotRow = r;
      }
    }

    if (maxMag2 < 1e-34 || !Number.isFinite(maxMag2)) {
      return null;
    }

    if (pivotRow !== col) {
      const tr = Mr[col];
      Mr[col] = Mr[pivotRow];
      Mr[pivotRow] = tr;
      const ti = Mi[col];
      Mi[col] = Mi[pivotRow];
      Mi[pivotRow] = ti;
    }

    const pr = Mr[col][col];
    const pi = Mi[col][col];
    const pMag2 = pr * pr + pi * pi;

    for (let r = col + 1; r < n; r++) {
      const ar = Mr[r][col];
      const ai = Mi[r][col];
      if (ar === 0 && ai === 0) continue;
      // factor = (ar + j*ai) / (pr + j*pi)
      const fr = (ar * pr + ai * pi) / pMag2;
      const fi = (ai * pr - ar * pi) / pMag2;
      Mr[r][col] = 0;
      Mi[r][col] = 0;
      for (let c = col + 1; c <= n; c++) {
        const cr = Mr[col][c];
        const ci = Mi[col][c];
        Mr[r][c] -= fr * cr - fi * ci;
        Mi[r][c] -= fr * ci + fi * cr;
      }
    }
  }

  const xr = new Array<number>(n).fill(0);
  const xi = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let sr = Mr[r][n];
    let si = Mi[r][n];
    for (let c = r + 1; c < n; c++) {
      const ar = Mr[r][c];
      const ai = Mi[r][c];
      sr -= ar * xr[c] - ai * xi[c];
      si -= ar * xi[c] + ai * xr[c];
    }
    const pr = Mr[r][r];
    const pi = Mi[r][r];
    const pMag2 = pr * pr + pi * pi;
    const vr = (sr * pr + si * pi) / pMag2;
    const vi = (si * pr - sr * pi) / pMag2;
    if (!Number.isFinite(vr) || !Number.isFinite(vi)) return null;
    xr[r] = vr;
    xi[r] = vi;
  }

  return { re: xr, im: xi };
}
