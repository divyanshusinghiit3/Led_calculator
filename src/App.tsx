import { useStore } from './store/useStore';
import StepIndicator from './components/StepIndicator';
import StockInput from './components/StockInput';
import RequirementsInput from './components/RequirementsInput';
import Results from './components/Results';

export default function App() {
  const { currentScreen, setScreen, resetAll, sessionLog } = useStore();

  return (
    <div className="min-h-screen bg-surface-950 text-surface-100 flex flex-col font-sans selection:bg-amber-500/30 selection:text-amber-200">
      {/* Sleek Top Gold Accent Line */}
      <div className="h-1 bg-gradient-to-r from-amber-600 via-amber-400 to-yellow-300 shadow-glow-amber" />

      {/* Header */}
      <header className="border-b border-surface-800/80 bg-surface-950/80 backdrop-blur-lg sticky top-0 z-50">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between">
          <button
            onClick={() => setScreen(1)}
            className="group flex items-center gap-3 text-left transition-all"
          >
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-amber-600 shadow-md shadow-amber-500/20 group-hover:scale-105 transition-all">
              <svg
                className="w-5 h-5 text-surface-950"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2.5}
                  d="M13 10V3L4 14h7v7l9-11h-7z"
                />
              </svg>
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-bold text-surface-100 leading-tight tracking-tight flex items-center gap-2">
                LED Fixture Studio
                <span className="hidden sm:inline-block text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                  v2.0
                </span>
              </h1>
              <p className="text-xs text-surface-400 font-mono">
                Module Breakdown & Cut Sheet Generator
              </p>
            </div>
          </button>

          <div className="flex items-center gap-3">
            {sessionLog.length > 0 && currentScreen !== 3 && (
              <button
                onClick={() => setScreen(3)}
                className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-medium text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg hover:bg-amber-500/20 transition-all"
              >
                <span>📦 Dispatches:</span>
                <span className="font-bold">{sessionLog.length}</span>
              </button>
            )}

            <button
              onClick={resetAll}
              className="px-3 py-1.5 text-xs font-mono text-surface-400 hover:text-surface-200 border border-surface-800 hover:border-surface-700 rounded-lg transition-all"
              title="Reset inventory and calculation session"
            >
              Reset
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        <StepIndicator currentStep={currentScreen} onStepClick={setScreen} />

        {currentScreen === 1 && <StockInput />}
        {currentScreen === 2 && <RequirementsInput />}
        {currentScreen === 3 && <Results />}
      </main>

      {/* Footer */}
      <footer className="border-t border-surface-800/80 py-5 mt-auto bg-surface-950">
        <div className="max-w-6xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between text-xs text-surface-500 font-mono gap-2">
          <p>
            LED Fixture Studio · Standard Modules: 1120mm, 560mm, 280mm, 70mm
          </p>
          <p>
            Predefined 2mm End Gaps · Max 3mm Joint Tolerance
          </p>
        </div>
      </footer>
    </div>
  );
}
