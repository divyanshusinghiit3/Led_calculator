import { create } from 'zustand';
import type {
  StockInventory,
  ModuleSize,
  OptimizationMode,
  CalculationResult,
  FixtureOption,
  SessionLogEntry,
} from '../types';
import { DEFAULT_MODULE_SIZES } from '../types';
import { calculateFixtureOptions } from '../algorithm/fixtureCalculator';

export const createDefaultStock = (sizes: ModuleSize[] = DEFAULT_MODULE_SIZES): StockInventory => {
  const stock: StockInventory = {};
  sizes.forEach((size) => {
    stock[size] = size <= 100 ? 20 : 10;
  });
  return stock;
};

interface AppStore {
  // Navigation / Screen
  currentScreen: 1 | 2 | 3;
  setScreen: (screen: 1 | 2 | 3) => void;

  // Screen 1: Inventory & Dynamic Module Sizes
  moduleSizes: ModuleSize[];
  setModuleSizes: (sizes: ModuleSize[]) => void;
  addModuleSize: (size: number, initialCount?: number) => void;
  removeModuleSize: (size: number) => void;
  stock: StockInventory;
  updateStockCount: (size: ModuleSize, count: number) => void;
  resetStock: () => void;

  // Screen 2: Calculation Inputs
  requestedLengthMm: number;
  setRequestedLengthMm: (length: number) => void;
  quantityRequested: number;
  setQuantityRequested: (qty: number) => void;
  optimizationMode: OptimizationMode;
  setOptimizationMode: (mode: OptimizationMode) => void;
  gapToleranceMm: number;
  setGapToleranceMm: (mm: number) => void;
  endGapMm: number;
  setEndGapMm: (mm: number) => void;

  // Calculation Results
  calculationResult: CalculationResult | null;
  selectedOptionId: string | null;
  setSelectedOptionId: (id: string | null) => void;

  // Actions
  runCalculation: () => void;
  confirmAndDeduct: (optionToDeduct?: FixtureOption, quantityToDeduct?: number) => void;

  // Session Log & History
  sessionLog: SessionLogEntry[];
  undoLogEntry: (id: string) => void;
  clearSessionLog: () => void;
  resetAll: () => void;
}

export const useStore = create<AppStore>((set, get) => ({
  currentScreen: 1,
  setScreen: (screen) => set({ currentScreen: screen }),

  moduleSizes: [...DEFAULT_MODULE_SIZES],

  setModuleSizes: (sizes) => {
    const validSizes = Array.from(new Set(sizes.filter((s) => s > 0))).sort((a, b) => b - a);
    if (validSizes.length === 0) return;

    const newStock: StockInventory = {};
    const oldStock = get().stock;
    validSizes.forEach((sz) => {
      newStock[sz] = oldStock[sz] !== undefined ? oldStock[sz] : (sz <= 100 ? 20 : 10);
    });

    set({ moduleSizes: validSizes, stock: newStock });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  addModuleSize: (size, initialCount = 10) => {
    const num = Math.round(size);
    if (num <= 0 || isNaN(num)) return;
    const { moduleSizes, stock } = get();
    if (moduleSizes.includes(num)) return;

    const updatedSizes = [...moduleSizes, num].sort((a, b) => b - a);
    const updatedStock = { ...stock, [num]: Math.max(0, initialCount) };

    set({ moduleSizes: updatedSizes, stock: updatedStock });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  removeModuleSize: (size) => {
    const { moduleSizes, stock } = get();
    if (moduleSizes.length <= 1) return; // Keep at least one size

    const updatedSizes = moduleSizes.filter((s) => s !== size);
    const updatedStock = { ...stock };
    delete updatedStock[size];

    set({ moduleSizes: updatedSizes, stock: updatedStock });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  stock: createDefaultStock(),

  updateStockCount: (size, count) => {
    const validCount = Math.max(0, Math.floor(count));
    set((state) => ({
      stock: { ...state.stock, [size]: validCount },
    }));
    const { currentScreen, requestedLengthMm } = get();
    if ((currentScreen === 2 || currentScreen === 3) && requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  resetStock: () => {
    const { moduleSizes } = get();
    set({ stock: createDefaultStock(moduleSizes) });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  requestedLengthMm: 1124,
  setRequestedLengthMm: (length) => {
    const val = Math.max(0, length);
    set({ requestedLengthMm: val });
    if (val > 0) {
      get().runCalculation();
    } else {
      set({ calculationResult: null, selectedOptionId: null });
    }
  },

  quantityRequested: 1,
  setQuantityRequested: (qty) => {
    const validQty = Math.max(0, Math.min(100, Math.floor(qty) || 0));
    set({ quantityRequested: validQty });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  optimizationMode: 'stock-specific',
  setOptimizationMode: (mode) => {
    set({ optimizationMode: mode });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  gapToleranceMm: 3,
  setGapToleranceMm: (mm) => {
    const valid = Math.max(0, Math.min(10, mm));
    set({ gapToleranceMm: valid });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  endGapMm: 2,
  setEndGapMm: (mm) => {
    const valid = Math.max(0, Math.min(20, mm));
    set({ endGapMm: valid });
    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  calculationResult: null,
  selectedOptionId: null,
  setSelectedOptionId: (id) => set({ selectedOptionId: id }),

  runCalculation: () => {
    const { requestedLengthMm, quantityRequested, stock, moduleSizes, optimizationMode, gapToleranceMm, endGapMm } = get();
    if (!requestedLengthMm || requestedLengthMm <= 0) return;

    const result = calculateFixtureOptions(
      requestedLengthMm,
      Math.max(1, quantityRequested),
      stock,
      moduleSizes,
      optimizationMode,
      gapToleranceMm,
      endGapMm
    );

    set({
      calculationResult: result,
      selectedOptionId: result.closest.id,
    });
  },

  confirmAndDeduct: (optionToDeduct, quantityToDeduct) => {
    const { calculationResult, selectedOptionId, stock, sessionLog, endGapMm } = get();
    if (!calculationResult) return;

    let targetOption = optionToDeduct;
    if (!targetOption) {
      if (selectedOptionId === calculationResult.atOrBelow.id) {
        targetOption = calculationResult.atOrBelow;
      } else if (selectedOptionId === calculationResult.atOrAbove.id) {
        targetOption = calculationResult.atOrAbove;
      } else {
        targetOption = calculationResult.closest;
      }
    }

    if (!targetOption) return;

    const actualQty = quantityToDeduct !== undefined ? quantityToDeduct : targetOption.quantityRequested;
    if (actualQty <= 0) return;

    // Verify stock availability for actualQty
    for (const [sizeStr, count] of Object.entries(targetOption.stockUsedPerFixture)) {
      const size = Number(sizeStr) as ModuleSize;
      if ((count * actualQty) > (stock[size] || 0)) {
        return; // Insufficient stock
      }
    }

    const stockBefore = { ...stock };
    const stockAfter = { ...stock };

    const batchStockUsed: StockInventory = {};
    for (const [sizeStr, count] of Object.entries(targetOption.stockUsedPerFixture)) {
      const size = Number(sizeStr) as ModuleSize;
      const needed = count * actualQty;
      batchStockUsed[size] = needed;
      stockAfter[size] = Math.max(0, (stockAfter[size] || 0) - needed);
    }

    const logOption: FixtureOption = {
      ...targetOption,
      quantityRequested: actualQty,
      batchStockUsed,
      hasEnoughStockForBatch: true,
    };

    const logEntry: SessionLogEntry = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      requestedLengthMm: calculationResult.requestedLengthMm,
      quantity: actualQty,
      mode: calculationResult.mode,
      gapToleranceMm: calculationResult.gapToleranceMm,
      endGapMm,
      selectedOption: logOption,
      stockBefore,
      stockAfter,
    };

    set({
      stock: stockAfter,
      sessionLog: [logEntry, ...sessionLog],
      currentScreen: 3,
    });

    // Re-evaluate calculation against new remaining stock
    get().runCalculation();
  },

  sessionLog: [],

  undoLogEntry: (id) => {
    const { sessionLog, stock } = get();
    const entryToUndo = sessionLog.find((e) => e.id === id);
    if (!entryToUndo) return;

    // Restore batch stock
    const newStock = { ...stock };
    for (const [sizeStr, count] of Object.entries(entryToUndo.selectedOption.batchStockUsed)) {
      const size = Number(sizeStr) as ModuleSize;
      newStock[size] = (newStock[size] || 0) + count;
    }

    set({
      stock: newStock,
      sessionLog: sessionLog.filter((e) => e.id !== id),
    });

    if (get().requestedLengthMm > 0) {
      get().runCalculation();
    }
  },

  clearSessionLog: () => {
    set({ sessionLog: [] });
  },

  resetAll: () => {
    const defaultSizes = [...DEFAULT_MODULE_SIZES];
    set({
      currentScreen: 1,
      moduleSizes: defaultSizes,
      stock: createDefaultStock(defaultSizes),
      requestedLengthMm: 1124,
      quantityRequested: 1,
      optimizationMode: 'stock-specific',
      gapToleranceMm: 3,
      endGapMm: 2,
      calculationResult: null,
      selectedOptionId: null,
      sessionLog: [],
    });
    get().runCalculation();
  },
}));
