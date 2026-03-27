const ctx: Worker = self as any;

const MAX_HISTORY = 500;
let historyGrids: Uint8Array[] = new Array(MAX_HISTORY);
let historyHashes: number[] = new Array(MAX_HISTORY);
let historyGens: number[] = new Array(MAX_HISTORY);
let historyIdx = 0;
let historyCount = 0;
let currentGen = 0;

function hashGrid(grid: Uint8Array): number {
  let hash = 2166136261;
  for (let i = 0; i < grid.length; i++) {
    hash ^= grid[i];
    hash = Math.imul(hash, 16777619);
  }
  return hash;
}

function arraysEqual(a: Uint8Array, b: Uint8Array) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

ctx.onmessage = (e) => {
  const { grid, rows, cols, steps = 1, resetHistory = false } = e.data;
  
  if (resetHistory) {
    historyIdx = 0;
    historyCount = 0;
    currentGen = 0;
  }
  
  let readGrid = grid;
  let writeGrid = new Uint8Array(rows * cols);
  let loopDetected = false;
  let loopPeriod = 0;
  let actualSteps = 0;
  
  for (let s = 0; s < steps; s++) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c;
        const cell = readGrid[idx];
        
        let neighbors = 0;
        
        // Unroll the loop for performance and handle toroidal wrapping
        const r_prev = r === 0 ? rows - 1 : r - 1;
        const r_next = r === rows - 1 ? 0 : r + 1;
        const c_prev = c === 0 ? cols - 1 : c - 1;
        const c_next = c === cols - 1 ? 0 : c + 1;
        
        neighbors += readGrid[r_prev * cols + c_prev];
        neighbors += readGrid[r_prev * cols + c];
        neighbors += readGrid[r_prev * cols + c_next];
        
        neighbors += readGrid[r * cols + c_prev];
        neighbors += readGrid[r * cols + c_next];
        
        neighbors += readGrid[r_next * cols + c_prev];
        neighbors += readGrid[r_next * cols + c];
        neighbors += readGrid[r_next * cols + c_next];
        
        if (cell === 1 && (neighbors === 2 || neighbors === 3)) {
          writeGrid[idx] = 1;
        } else if (cell === 0 && neighbors === 3) {
          writeGrid[idx] = 1;
        } else {
          writeGrid[idx] = 0;
        }
      }
    }
    
    currentGen++;
    actualSteps++;
    
    const hash = hashGrid(writeGrid);
    
    for (let i = 0; i < historyCount; i++) {
      if (historyHashes[i] === hash && arraysEqual(historyGrids[i], writeGrid)) {
        loopDetected = true;
        loopPeriod = currentGen - historyGens[i];
        break;
      }
    }
    
    if (loopDetected) {
      break;
    }
    
    historyGrids[historyIdx] = new Uint8Array(writeGrid);
    historyHashes[historyIdx] = hash;
    historyGens[historyIdx] = currentGen;
    historyIdx = (historyIdx + 1) % MAX_HISTORY;
    if (historyCount < MAX_HISTORY) historyCount++;
    
    if (s < steps - 1) {
      if (s === 0) {
        readGrid = writeGrid;
        writeGrid = new Uint8Array(rows * cols);
      } else {
        const temp = readGrid;
        readGrid = writeGrid;
        writeGrid = temp;
      }
    }
  }
  
  ctx.postMessage({ nextGrid: writeGrid, steps: actualSteps, loopDetected, loopPeriod }, [writeGrid.buffer]);
};
