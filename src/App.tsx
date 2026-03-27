import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Play, Pause, SkipForward, Trash2, Dices, MousePointer2, Grid3X3, Globe, Map, Trophy } from 'lucide-react';
import { patterns } from './patterns';
import GameWorker from './worker?worker';
import { Canvas, ThreeEvent } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';

interface Level {
  id: number;
  name: string;
  description: string;
  budget: number;
  goalText: string;
  checkWin: (rank: string, longevity: number, period: number, growth: number, finalCells: number) => boolean;
}

const CAMPAIGN_LEVELS: Level[] = [
  // Chapter 1: Basics
  {
    id: 1,
    name: "1-1: Isolation",
    description: "Cells die if they are too lonely. Place 3 cells so they survive.",
    budget: 3,
    goalText: "Reach Rank D or higher (Survive > 1 gen).",
    checkWin: (rank, lon) => rank !== 'F' && lon > 1
  },
  {
    id: 2,
    name: "1-2: Monuments",
    description: "Some structures are eternal. Build a stable structure.",
    budget: 4,
    goalText: "Reach Rank C (Stable, >= 4 cells).",
    checkWin: (rank, lon, per, gro, fc) => (rank === 'C' || rank === 'B' || rank === 'A' || rank === 'S') && fc >= 4
  },
  {
    id: 3,
    name: "1-3: Heartbeat",
    description: "Life is a cycle. Create a simple oscillator.",
    budget: 3,
    goalText: "Reach Rank B (Period >= 2).",
    checkWin: (rank, lon, per) => per >= 2
  },
  // Chapter 2: Growth
  {
    id: 4,
    name: "2-1: Multiplication",
    description: "Grow your population.",
    budget: 5,
    goalText: "Growth Rate >= 2.0 & Rank C+",
    checkWin: (rank, lon, per, gro) => gro >= 2.0 && rank !== 'D' && rank !== 'F'
  },
  {
    id: 5,
    name: "2-2: The Voyager",
    description: "Create a structure that travels across the sphere (e.g. a Glider).",
    budget: 5,
    goalText: "Longevity > 100 & Rank A+",
    checkWin: (rank, lon) => lon > 100 && (rank === 'A' || rank === 'S')
  },
  // Chapter 3: Complexity
  {
    id: 6,
    name: "3-1: Long Lived",
    description: "Create a pattern that takes a long time to stabilize.",
    budget: 6,
    goalText: "Longevity >= 200 (Rank B+).",
    checkWin: (rank, lon) => lon >= 200
  },
  {
    id: 7,
    name: "3-2: High Period",
    description: "Create a complex oscillator with a period of 3 or more.",
    budget: 8,
    goalText: "Period >= 3 (Rank A+).",
    checkWin: (rank, lon, per) => per >= 3
  },
  {
    id: 8,
    name: "3-3: Population Boom",
    description: "Maximize your growth rate from a small starting population.",
    budget: 10,
    goalText: "Growth Rate >= 3.0 (Rank A+).",
    checkWin: (rank, lon, per, gro) => gro >= 3.0
  },
  // Chapter 4: Mastery
  {
    id: 9,
    name: "4-1: The Methuselah",
    description: "Design a pattern that survives for at least 500 generations.",
    budget: 12,
    goalText: "Longevity >= 500 (Rank A+).",
    checkWin: (rank, lon) => lon >= 500
  },
  {
    id: 10,
    name: "4-2: Genesis",
    description: "The ultimate challenge. Create a pattern worthy of the Genesis rank.",
    budget: 15,
    goalText: "Reach Rank S.",
    checkWin: (rank) => rank === 'S'
  }
];

const getRankColor = (rank: string) => {
  switch(rank) {
    case 'S': return '#fbbf24'; // amber-400
    case 'A': return '#c084fc'; // purple-400
    case 'B': return '#60a5fa'; // blue-400
    case 'C': return '#4ade80'; // green-400
    case 'D': return '#9ca3af'; // gray-400
    case 'F': return '#ef4444'; // red-500
    default: return '#ffffff';
  }
};

const checkWebGL = () => {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return false;
    if (gl instanceof WebGLRenderingContext || (window.WebGL2RenderingContext && gl instanceof WebGL2RenderingContext)) {
      return true;
    }
    return false;
  } catch (e) {
    return false;
  }
};

class WebGLErrorBoundary extends React.Component<{children: React.ReactNode, onError: () => void}, {hasError: boolean}> {
  constructor(props: {children: React.ReactNode, onError: () => void}) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(error: any) {
    return { hasError: true };
  }
  componentDidCatch(error: any, errorInfo: any) {
    console.error("WebGL Error caught:", error);
    this.props.onError();
  }
  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

export default function App() {
  const [rows, setRows] = useState(100);
  const [cols, setCols] = useState(100);
  const [isRunning, setIsRunning] = useState(false);
  const [speed, setSpeed] = useState(15); // FPS
  const [interactionMode, setInteractionMode] = useState<'draw' | 'pattern' | 'rotate'>('rotate');
  const [selectedPattern, setSelectedPattern] = useState(patterns[0].name);
  const [generation, setGeneration] = useState(0);
  const [loopInfo, setLoopInfo] = useState<{ detected: boolean, period: number } | null>(null);
  
  const [appMode, setAppMode] = useState<'sandbox' | 'campaign'>('sandbox');
  const [currentLevelIdx, setCurrentLevelIdx] = useState(0);
  const [placedCells, setPlacedCells] = useState(0);
  const initialCellsRef = useRef(0);
  const [showReport, setShowReport] = useState(false);
  const [reportData, setReportData] = useState<any>(null);

  const [hasWebGL, setHasWebGL] = useState(checkWebGL);
  const [webGLError, setWebGLError] = useState(false);
  const canvas2DRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!hasWebGL) return;
    // Double check just in case
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!gl) setHasWebGL(false);
    } catch (e) {
      setHasWebGL(false);
    }
  }, [hasWebGL]);

  const gridRef = useRef<Uint8Array>(new Uint8Array(100 * 100));
  const workerRef = useRef<Worker | null>(null);
  const isComputingRef = useRef(false);
  const lastTickRef = useRef(0);
  const reqRef = useRef<number>(0);
  
  const prevRowsRef = useRef(100);
  const prevColsRef = useRef(100);
  const needsHistoryResetRef = useRef(false);

  // Drawing state
  const isDrawingRef = useRef(false);
  const drawModeRef = useRef<number>(1); // 1 to draw, 0 to erase

  const texture = useMemo(() => {
    const data = new Uint8Array(cols * rows * 4);
    const tex = new THREE.DataTexture(data, cols, rows, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    return tex;
  }, [rows, cols]);

  const updateTexture = useCallback(() => {
    if (!texture) return;
    const data = texture.image.data;
    const grid = gridRef.current;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const gridIdx = r * cols + c;
        const texR = rows - 1 - r; // Flip Y for texture
        const texIdx = (texR * cols + c) * 4;
        const val = grid[gridIdx];
        
        if (val) {
          data[texIdx] = 74;     // R (green-400)
          data[texIdx + 1] = 222; // G
          data[texIdx + 2] = 128; // B
          data[texIdx + 3] = 255; // A
        } else {
          data[texIdx] = 25;     // R (dark background)
          data[texIdx + 1] = 25;  // G
          data[texIdx + 2] = 25;  // B
          data[texIdx + 3] = 255; // A
        }
      }
    }
    texture.needsUpdate = true;
  }, [texture, rows, cols]);

  const countCells = useCallback(() => {
    let count = 0;
    const grid = gridRef.current;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i]) count++;
    }
    return count;
  }, []);

  const draw2D = useCallback(() => {
    if (!canvas2DRef.current) return;
    const ctx = canvas2DRef.current.getContext('2d');
    if (!ctx) return;

    const width = canvas2DRef.current.width;
    const height = canvas2DRef.current.height;
    const cellW = width / cols;
    const cellH = height / rows;

    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = '#4ade80'; // green-400
    const grid = gridRef.current;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r * cols + c]) {
          ctx.fillRect(c * cellW, r * cellH, cellW, cellH);
        }
      }
    }

    // Draw grid lines if cells are large enough
    if (cellW >= 3 && cellH >= 3) {
      ctx.strokeStyle = '#222222';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let r = 0; r <= rows; r++) {
        ctx.moveTo(0, r * cellH);
        ctx.lineTo(width, r * cellH);
      }
      for (let c = 0; c <= cols; c++) {
        ctx.moveTo(c * cellW, 0);
        ctx.lineTo(c * cellW, height);
      }
      ctx.stroke();
    }
  }, [cols, rows]);

  useEffect(() => {
    if (!hasWebGL || webGLError) {
      draw2D();
    }
  }, [draw2D, generation, hasWebGL, webGLError]);

  // Initialize worker
  useEffect(() => {
    workerRef.current = new GameWorker();
    workerRef.current.onmessage = (e) => {
      gridRef.current = e.data.nextGrid;
      setGeneration(g => {
        const newGen = g + (e.data.steps || 1);
        
        if (e.data.loopDetected) {
          setIsRunning(false);
          setLoopInfo({ detected: true, period: e.data.loopPeriod });
          
          // Calculate Report
          const finalCells = countCells();
          const initial = initialCellsRef.current;
          const growth = initial > 0 ? finalCells / initial : 0;
          const longevity = newGen;
          const period = e.data.loopPeriod;
          
          let rank = 'D';
          if (finalCells === 0) rank = 'F';
          else if (longevity >= 1000 || period >= 5 || growth >= 10.0) rank = 'S';
          else if (longevity >= 500 || period >= 3 || growth >= 3.0) rank = 'A';
          else if (longevity >= 200 || period >= 2) rank = 'B';
          else if ((longevity >= 50 && longevity < 200 && period === 1) || (growth >= 1.0 && period === 1)) rank = 'C';

          setReportData({
            longevity,
            period,
            growth,
            finalCells,
            rank
          });
          setShowReport(true);
        }
        
        return newGen;
      });
      isComputingRef.current = false;
      updateTexture();
    };
    return () => {
      workerRef.current?.terminate();
      isComputingRef.current = false;
    };
  }, [updateTexture, countCells]);

  useEffect(() => {
    if (isRunning && generation === 0) {
      initialCellsRef.current = countCells();
    }
  }, [isRunning, generation, countCells]);

  const randomizeGrid = useCallback(() => {
    for (let i = 0; i < gridRef.current.length; i++) {
      gridRef.current[i] = Math.random() > 0.8 ? 1 : 0;
    }
    updateTexture();
    setGeneration(0);
    setLoopInfo(null);
    setPlacedCells(countCells());
    needsHistoryResetRef.current = true;
  }, [updateTexture, countCells]);

  // Handle grid resize
  useEffect(() => {
    const newGrid = new Uint8Array(rows * cols);
    const oldGrid = gridRef.current;
    
    const minRows = Math.min(rows, prevRowsRef.current);
    const minCols = Math.min(cols, prevColsRef.current);
    
    for (let r = 0; r < minRows; r++) {
      for (let c = 0; c < minCols; c++) {
        newGrid[r * cols + c] = oldGrid[r * prevColsRef.current + c];
      }
    }
    
    gridRef.current = newGrid;
    prevRowsRef.current = rows;
    prevColsRef.current = cols;
    updateTexture();
    setLoopInfo(null);
    needsHistoryResetRef.current = true;
  }, [rows, cols, updateTexture]);

  // Initial random state
  useEffect(() => {
    // Only randomize on first mount
    const timer = setTimeout(() => {
      randomizeGrid();
      setIsRunning(true);
    }, 100);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const step = useCallback((stepsToRun = 1) => {
    if (!isComputingRef.current && workerRef.current) {
      isComputingRef.current = true;
      workerRef.current.postMessage({
        grid: gridRef.current,
        rows,
        cols,
        steps: stepsToRun,
        resetHistory: needsHistoryResetRef.current
      });
      needsHistoryResetRef.current = false;
    }
  }, [rows, cols]);

  const tick = useCallback((time: number) => {
    if (!isRunning) {
      lastTickRef.current = time;
      return;
    }
    
    const delay = 1000 / speed;
    const elapsed = time - lastTickRef.current;
    
    if (elapsed >= delay) {
      let stepsToRun = Math.floor(elapsed / delay);
      if (stepsToRun > 60) stepsToRun = 60; // Cap to prevent freezing
      
      if (!isComputingRef.current) {
        step(stepsToRun);
        lastTickRef.current = time - (elapsed % delay);
      }
    }
    reqRef.current = requestAnimationFrame(tick);
  }, [isRunning, speed, step]);

  useEffect(() => {
    if (isRunning) {
      lastTickRef.current = performance.now();
      reqRef.current = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(reqRef.current);
  }, [isRunning, tick]);

  const clearGrid = () => {
    gridRef.current.fill(0);
    updateTexture();
    setIsRunning(false);
    setGeneration(0);
    setLoopInfo(null);
    setPlacedCells(0);
    needsHistoryResetRef.current = true;
  };

  const placePatternInCenter = useCallback((patternName: string) => {
    const pattern = patterns.find(p => p.name === patternName);
    if (!pattern) return;
    
    const startR = Math.floor(rows / 2 - pattern.height / 2);
    const startC = Math.floor(cols / 2 - pattern.width / 2);
    
    for (let pr = 0; pr < pattern.height; pr++) {
      for (let pc = 0; pc < pattern.width; pc++) {
        const r = (startR + pr + rows) % rows;
        const c = (startC + pc + cols) % cols;
        if (pattern.data[pr][pc]) {
          gridRef.current[r * cols + c] = 1;
        }
      }
    }
    updateTexture();
    setLoopInfo(null);
    setPlacedCells(countCells());
    needsHistoryResetRef.current = true;
  }, [rows, cols, updateTexture, countCells]);

  const handlePatternChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newPattern = e.target.value;
    setSelectedPattern(newPattern);
    placePatternInCenter(newPattern);
  };

  const getPosFromUV = (uv?: THREE.Vector2) => {
    if (!uv) return null;
    const c = Math.floor(uv.x * cols);
    const r = Math.floor((1 - uv.y) * rows);
    if (r >= 0 && r < rows && c >= 0 && c < cols) {
      return { r, c };
    }
    return null;
  };

  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (interactionMode === 'rotate') return;
    e.stopPropagation();
    
    if (appMode === 'campaign' && (isRunning || generation > 0)) return;
    
    const pos = getPosFromUV(e.uv);
    if (!pos) return;

    if (interactionMode === 'draw') {
      isDrawingRef.current = true;
      const idx = pos.r * cols + pos.c;
      const currentVal = gridRef.current[idx];
      drawModeRef.current = currentVal ? 0 : 1;
      
      if (appMode === 'campaign' && drawModeRef.current === 1) {
        if (countCells() >= CAMPAIGN_LEVELS[currentLevelIdx].budget) {
          drawModeRef.current = 0;
          return;
        }
      }
      
      gridRef.current[idx] = drawModeRef.current;
      updateTexture();
      setPlacedCells(countCells());
      setLoopInfo(null);
      needsHistoryResetRef.current = true;
    } else if (interactionMode === 'pattern') {
      const pattern = patterns.find(p => p.name === selectedPattern);
      if (pattern) {
        for (let pr = 0; pr < pattern.height; pr++) {
          for (let pc = 0; pc < pattern.width; pc++) {
            const r = (pos.r + pr) % rows;
            const c = (pos.c + pc) % cols;
            if (pattern.data[pr][pc]) {
              gridRef.current[r * cols + c] = 1;
            }
          }
        }
        updateTexture();
        setPlacedCells(countCells());
        setLoopInfo(null);
        needsHistoryResetRef.current = true;
      }
    }
  };

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (interactionMode === 'rotate' || !isDrawingRef.current) return;
    e.stopPropagation();
    
    if (appMode === 'campaign' && (isRunning || generation > 0)) return;
    
    const pos = getPosFromUV(e.uv);
    if (pos) {
      const idx = pos.r * cols + pos.c;
      if (gridRef.current[idx] !== drawModeRef.current) {
        if (appMode === 'campaign' && drawModeRef.current === 1) {
          if (countCells() >= CAMPAIGN_LEVELS[currentLevelIdx].budget) return;
        }
        gridRef.current[idx] = drawModeRef.current;
        updateTexture();
        setPlacedCells(countCells());
        setLoopInfo(null);
        needsHistoryResetRef.current = true;
      }
    }
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
  };

  return (
    <div className="flex flex-col md:flex-row h-screen bg-neutral-950 text-neutral-100 font-sans">
      {/* Report Modal */}
      {showReport && reportData && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="bg-neutral-900 border border-neutral-700 rounded-xl p-8 max-w-md w-full shadow-2xl flex flex-col items-center animate-in fade-in zoom-in duration-300">
            <h2 className="text-2xl font-bold text-white mb-2">Evolution Report</h2>
            
            <div className="text-6xl font-black my-6 drop-shadow-[0_0_15px_rgba(255,255,255,0.5)]" style={{ color: getRankColor(reportData.rank) }}>
              Rank {reportData.rank}
            </div>
            
            <div className="w-full space-y-3 mb-8">
              <div className="flex justify-between items-center bg-neutral-800/50 p-3 rounded-lg">
                <span className="text-neutral-400">Longevity</span>
                <span className="font-mono text-white">{reportData.longevity} Gens</span>
              </div>
              <div className="flex justify-between items-center bg-neutral-800/50 p-3 rounded-lg">
                <span className="text-neutral-400">Complexity</span>
                <span className="font-mono text-white">Period {reportData.period}</span>
              </div>
              <div className="flex justify-between items-center bg-neutral-800/50 p-3 rounded-lg">
                <span className="text-neutral-400">Growth Rate</span>
                <span className="font-mono text-white">{(reportData.growth * 100).toFixed(0)}%</span>
              </div>
            </div>
            
            {appMode === 'campaign' && (
              <div className={`w-full mb-6 p-4 rounded-lg border text-center font-medium
                ${CAMPAIGN_LEVELS[currentLevelIdx].checkWin(reportData.rank, reportData.longevity, reportData.period, reportData.growth, reportData.finalCells) ? 'bg-green-500/20 border-green-500/50 text-green-400' : 'bg-red-500/20 border-red-500/50 text-red-400'}`}>
                {CAMPAIGN_LEVELS[currentLevelIdx].checkWin(reportData.rank, reportData.longevity, reportData.period, reportData.growth, reportData.finalCells) ? 'Level Cleared!' : 'Goal Not Met'}
              </div>
            )}

            <div className="flex gap-4 w-full">
              <button onClick={() => { setShowReport(false); clearGrid(); }} className="flex-1 py-3 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-white font-medium transition-colors">
                {appMode === 'campaign' ? 'Retry' : 'Close'}
              </button>
              {appMode === 'campaign' && CAMPAIGN_LEVELS[currentLevelIdx].checkWin(reportData.rank, reportData.longevity, reportData.period, reportData.growth, reportData.finalCells) && currentLevelIdx < CAMPAIGN_LEVELS.length - 1 && (
                <button onClick={() => { setShowReport(false); clearGrid(); setCurrentLevelIdx(i => i + 1); }} className="flex-1 py-3 rounded-lg bg-green-600 hover:bg-green-500 text-white font-medium transition-colors">
                  Next Level
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sidebar */}
      <div className="w-full md:w-80 bg-neutral-900 border-b md:border-b-0 md:border-r border-neutral-800 p-6 flex flex-col gap-6 overflow-y-auto z-10 shrink-0 max-h-[50vh] md:max-h-full">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-green-400 mb-1">Game of Life</h1>
          <p className="text-sm text-neutral-400">Spherical cellular automaton</p>
        </div>

        {/* Mode Switcher */}
        <div className="flex bg-neutral-800 p-1 rounded-lg shrink-0">
          <button
            onClick={() => { setAppMode('sandbox'); clearGrid(); }}
            className={`flex-1 py-1.5 text-sm rounded-md flex items-center justify-center gap-2 transition-colors ${appMode === 'sandbox' ? 'bg-neutral-700 text-white shadow-sm' : 'text-neutral-400 hover:text-neutral-200'}`}
          >
            <Globe size={16} />
            Sandbox
          </button>
          <button
            onClick={() => { setAppMode('campaign'); clearGrid(); }}
            className={`flex-1 py-1.5 text-sm rounded-md flex items-center justify-center gap-2 transition-colors ${appMode === 'campaign' ? 'bg-neutral-700 text-white shadow-sm' : 'text-neutral-400 hover:text-neutral-200'}`}
          >
            <Map size={16} />
            Campaign
          </button>
        </div>

        {appMode === 'campaign' && (
          <div className="space-y-4 bg-neutral-800/50 p-4 rounded-xl border border-neutral-700/50">
            <div className="flex justify-between items-center">
              <select 
                value={currentLevelIdx}
                onChange={(e) => {
                  setCurrentLevelIdx(Number(e.target.value));
                  clearGrid();
                }}
                className="bg-neutral-800 border border-neutral-700 text-green-400 font-bold rounded px-2 py-1 text-sm focus:outline-none focus:border-green-500"
              >
                {CAMPAIGN_LEVELS.map((level, idx) => (
                  <option key={level.id} value={idx}>{level.name}</option>
                ))}
              </select>
              <span className="text-xs font-mono bg-neutral-800 px-2 py-1 rounded text-neutral-300">
                {currentLevelIdx + 1} / {CAMPAIGN_LEVELS.length}
              </span>
            </div>
            <p className="text-sm text-neutral-300">{CAMPAIGN_LEVELS[currentLevelIdx].description}</p>
            
            <div className="space-y-2 pt-2 border-t border-neutral-700/50">
              <div className="flex justify-between text-sm">
                <span className="text-neutral-400">Goal:</span>
                <span className="font-medium text-amber-400">{CAMPAIGN_LEVELS[currentLevelIdx].goalText}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-neutral-400">Budget:</span>
                <span className={`font-mono ${placedCells > CAMPAIGN_LEVELS[currentLevelIdx].budget ? 'text-red-400' : 'text-green-400'}`}>
                  {placedCells} / {CAMPAIGN_LEVELS[currentLevelIdx].budget} Cells
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="flex flex-col gap-4">
          {loopInfo && loopInfo.detected && (
            <div className="bg-blue-500/20 text-blue-400 p-3 rounded-md border border-blue-500/30 text-sm flex items-center justify-between">
              <span>
                <strong>Loop Detected!</strong>
                <br />
                {loopInfo.period === 1 ? 'Stable state reached.' : `Oscillating period: ${loopInfo.period}`}
              </span>
              <button 
                onClick={() => setLoopInfo(null)}
                className="text-blue-400 hover:text-blue-300 ml-2"
              >
                Dismiss
              </button>
            </div>
          )}
          <div className="flex gap-2">
            <button 
              onClick={() => {
                setIsRunning(!isRunning);
                if (!isRunning) setLoopInfo(null);
              }}
              className={`flex-1 flex items-center justify-center gap-2 py-2 px-4 rounded-md font-medium transition-colors ${isRunning ? 'bg-red-500/20 text-red-400 hover:bg-red-500/30' : 'bg-green-500/20 text-green-400 hover:bg-green-500/30'}`}
            >
              {isRunning ? <Pause size={18} /> : <Play size={18} />}
              {isRunning ? 'Pause' : 'Start'}
            </button>
            <button 
              onClick={() => step(1)}
              disabled={isRunning}
              className="p-2 bg-neutral-800 text-neutral-300 rounded-md hover:bg-neutral-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title="Step forward"
            >
              <SkipForward size={18} />
            </button>
          </div>

          <div className="flex gap-2">
            <button 
              onClick={clearGrid}
              className="flex-1 flex items-center justify-center gap-2 py-2 px-4 bg-neutral-800 text-neutral-300 rounded-md hover:bg-neutral-700 transition-colors"
            >
              <Trash2 size={18} />
              Clear
            </button>
            <button 
              onClick={randomizeGrid}
              disabled={appMode === 'campaign'}
              className="flex-1 flex items-center justify-center gap-2 py-2 px-4 bg-neutral-800 text-neutral-300 rounded-md hover:bg-neutral-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Dices size={18} />
              Random
            </button>
          </div>
        </div>

        {/* Settings */}
        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wider">Settings</h2>
          
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <label className="text-neutral-300">Speed</label>
              <span className="text-neutral-500">{speed} FPS</span>
            </div>
            <input 
              type="range" 
              min="1" 
              max="600" 
              value={speed} 
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-full accent-green-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1">
              <label className="text-sm text-neutral-300">Rows</label>
              <input 
                type="number" 
                value={rows} 
                onChange={(e) => setRows(Math.max(10, Math.min(500, Number(e.target.value))))}
                className="w-full bg-neutral-800 border border-neutral-700 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:border-green-500"
              />
            </div>
            <div className="space-y-1">
              <label className="text-sm text-neutral-300">Cols</label>
              <input 
                type="number" 
                value={cols} 
                onChange={(e) => setCols(Math.max(10, Math.min(500, Number(e.target.value))))}
                className="w-full bg-neutral-800 border border-neutral-700 rounded-md px-3 py-1.5 text-sm focus:outline-none focus:border-green-500"
              />
            </div>
          </div>
        </div>

        {/* Interaction Mode */}
        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-neutral-400 uppercase tracking-wider">Interaction</h2>
          
          <div className="flex bg-neutral-800 p-1 rounded-lg">
            <button
              onClick={() => setInteractionMode('rotate')}
              className={`flex-1 py-1.5 text-sm rounded-md flex items-center justify-center gap-2 transition-colors ${interactionMode === 'rotate' ? 'bg-neutral-700 text-white shadow-sm' : 'text-neutral-400 hover:text-neutral-200'}`}
            >
              <Globe size={16} />
              Rotate
            </button>
            <button
              onClick={() => setInteractionMode('draw')}
              className={`flex-1 py-1.5 text-sm rounded-md flex items-center justify-center gap-2 transition-colors ${interactionMode === 'draw' ? 'bg-neutral-700 text-white shadow-sm' : 'text-neutral-400 hover:text-neutral-200'}`}
            >
              <MousePointer2 size={16} />
              Draw
            </button>
            <button
              onClick={() => setInteractionMode('pattern')}
              disabled={appMode === 'campaign'}
              className={`flex-1 py-1.5 text-sm rounded-md flex items-center justify-center gap-2 transition-colors ${interactionMode === 'pattern' ? 'bg-neutral-700 text-white shadow-sm' : 'text-neutral-400 hover:text-neutral-200'} disabled:opacity-50 disabled:cursor-not-allowed`}
            >
              <Grid3X3 size={16} />
              Pattern
            </button>
          </div>

          {interactionMode === 'pattern' && appMode !== 'campaign' && (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-sm text-neutral-300">Select Pattern</label>
                <select 
                  value={selectedPattern}
                  onChange={handlePatternChange}
                  className="w-full bg-neutral-800 border border-neutral-700 rounded-md px-3 py-2 text-sm focus:outline-none focus:border-green-500"
                >
                  {patterns.map(p => (
                    <option key={p.name} value={p.name}>{p.name}</option>
                  ))}
                </select>
              </div>
              <button
                onClick={() => placePatternInCenter(selectedPattern)}
                className="w-full py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-sm rounded-md transition-colors border border-neutral-700"
              >
                Place in Center
              </button>
              <p className="text-xs text-neutral-500">Or click anywhere on the sphere to place the pattern manually.</p>
            </div>
          )}
          {interactionMode === 'draw' && (
            <p className="text-xs text-neutral-500 mt-2">Click and drag on the sphere to draw or erase cells.</p>
          )}
          {interactionMode === 'rotate' && (
            <p className="text-xs text-neutral-500 mt-2">Click and drag to rotate the sphere. Scroll to zoom.</p>
          )}
        </div>
      </div>

      {/* Canvas Area */}
      <div className="flex-1 relative bg-black overflow-hidden min-h-[50vh] md:min-h-0">
        <div className="absolute top-4 right-4 bg-neutral-900/80 text-green-400 px-3 py-1.5 rounded-md text-sm font-mono border border-neutral-800 z-10 pointer-events-none shadow-lg backdrop-blur-sm">
          Gen: {generation}
        </div>
        {(!hasWebGL || webGLError) ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-4 bg-neutral-950">
            <div className="bg-red-500/10 text-red-400 p-3 rounded-md mb-4 max-w-md text-center border border-red-500/20 text-sm">
              <p className="font-bold mb-1">WebGL Not Supported</p>
              <p>Your environment doesn't support 3D rendering. Showing 2D fallback.</p>
            </div>
            <div className="relative aspect-square w-full max-w-[600px] border border-neutral-800 rounded-lg overflow-hidden bg-black">
              <canvas 
                ref={canvas2DRef}
                width={cols * 4}
                height={rows * 4}
                className="w-full h-full object-contain cursor-pointer touch-none"
                onPointerDown={(e) => {
                  if (!canvas2DRef.current) return;
                  if (appMode === 'campaign' && (isRunning || generation > 0)) return;
                  
                  isDrawingRef.current = true;
                  const rect = canvas2DRef.current.getBoundingClientRect();
                  const x = e.clientX - rect.left;
                  const y = e.clientY - rect.top;
                  const c = Math.floor((x / rect.width) * cols);
                  const r = Math.floor((y / rect.height) * rows);
                  if (r >= 0 && r < rows && c >= 0 && c < cols) {
                    const idx = r * cols + c;
                    const currentVal = gridRef.current[idx];
                    drawModeRef.current = currentVal ? 0 : 1;
                    
                    if (appMode === 'campaign' && drawModeRef.current === 1) {
                      if (countCells() >= CAMPAIGN_LEVELS[currentLevelIdx].budget) {
                        drawModeRef.current = 0;
                        return;
                      }
                    }
                    
                    gridRef.current[idx] = drawModeRef.current;
                    updateTexture();
                    draw2D();
                    setPlacedCells(countCells());
                    setLoopInfo(null);
                    needsHistoryResetRef.current = true;
                  }
                }}
                onPointerMove={(e) => {
                  if (!isDrawingRef.current || !canvas2DRef.current) return;
                  if (appMode === 'campaign' && (isRunning || generation > 0)) return;
                  
                  const rect = canvas2DRef.current.getBoundingClientRect();
                  const x = e.clientX - rect.left;
                  const y = e.clientY - rect.top;
                  const c = Math.floor((x / rect.width) * cols);
                  const r = Math.floor((y / rect.height) * rows);
                  if (r >= 0 && r < rows && c >= 0 && c < cols) {
                    const idx = r * cols + c;
                    if (gridRef.current[idx] !== drawModeRef.current) {
                      if (appMode === 'campaign' && drawModeRef.current === 1) {
                        if (countCells() >= CAMPAIGN_LEVELS[currentLevelIdx].budget) return;
                      }
                      gridRef.current[idx] = drawModeRef.current;
                      updateTexture();
                      draw2D();
                      setPlacedCells(countCells());
                      setLoopInfo(null);
                      needsHistoryResetRef.current = true;
                    }
                  }
                }}
                onPointerUp={() => {
                  isDrawingRef.current = false;
                }}
                onPointerOut={() => {
                  isDrawingRef.current = false;
                }}
              />
            </div>
          </div>
        ) : (
          <WebGLErrorBoundary onError={() => setWebGLError(true)}>
            <Canvas camera={{ position: [0, 0, 2.5], fov: 45 }} frameloop="always" style={{ width: '100%', height: '100%' }} gl={{ antialias: false }}>
              <color attach="background" args={['#111111']} />
              <ambientLight intensity={0.8} />
              <directionalLight position={[10, 10, 10]} intensity={2.5} />
              <directionalLight position={[-10, -10, -10]} intensity={1.5} />
              <OrbitControls 
                enabled={interactionMode === 'rotate'} 
                enablePan={false}
                minDistance={1.2}
                maxDistance={5}
              />
              <group>
                <mesh
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerOut={handlePointerUp}
                >
                  <sphereGeometry args={[1, 64, 64]} />
                  <meshStandardMaterial 
                    map={texture} 
                    color="#ffffff"
                    roughness={0.6} 
                    metalness={0.1} 
                  />
                </mesh>
                {/* Wireframe grid overlay to make it look like a spherical grid */}
                <mesh>
                  <sphereGeometry args={[1.002, cols, rows]} />
                  <meshBasicMaterial color="#333333" wireframe transparent opacity={0.4} depthWrite={false} />
                </mesh>
              </group>
            </Canvas>
          </WebGLErrorBoundary>
        )}
      </div>
    </div>
  );
}
