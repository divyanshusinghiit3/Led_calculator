import { useEffect } from 'react';
import { useStore } from './store/useStore';
import StepIndicator from './components/StepIndicator';
import StockInput from './components/StockInput';
import RequirementsInput from './components/RequirementsInput';
import DriverStudio from './components/DriverStudio';
import ModeChooser from './components/ModeChooser';
import Results from './components/Results';
import TeamStockPanel from './components/TeamStockPanel';

export default function App() {
  const { currentScreen, setScreen, resetAll, sessionLog, workspaceMode, setWorkspaceMode } = useStore();
  const teamStockEnabled = useStore((state) => state.teamStockConfig.enabled);
  const ledgerPath = useStore((state) => state.teamStockConfig.ledgerPath);
  const hubUrl = useStore((state) => state.teamStockConfig.hubUrl);
  const syncTeamStock = useStore((state) => state.syncTeamStock);

  // Poll the shared ledger so stock reserved on another PC shows up here.
  useEffect(() => {
    if (!teamStockEnabled) return;
    void syncTeamStock();
    const timer = window.setInterval(() => void syncTeamStock(), 15000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncTeamStock();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [teamStockEnabled, ledgerPath, hubUrl, syncTeamStock]);

  // Prevent mouse wheel scrolling from changing values on any number inputs
  useEffect(() => {
    const handleWheel = (e: WheelEvent) => {
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLInputElement && activeEl.type === 'number') {
        activeEl.blur();
      }
      const target = e.target as HTMLElement | null;
      if (target instanceof HTMLInputElement && target.type === 'number') {
        target.blur();
      }
    };
    window.addEventListener('wheel', handleWheel, { passive: true });
    return () => window.removeEventListener('wheel', handleWheel);
  }, []);

  const modeLabel =
    workspaceMode === 'led' ? 'LED Calculator' : workspaceMode === 'driver' ? 'Driver Selection' : null;

  return (
    <div className="min-h-screen bg-surface-950 text-surface-100 flex flex-col font-sans selection:bg-amber-500/30 selection:text-amber-200">
      {/* Sleek Top Gold Accent Line */}
      <div className="h-1 bg-gradient-to-r from-amber-600 via-amber-400 to-yellow-300 shadow-glow-amber" />

      {/* Header */}
      <header className="border-b border-surface-800/80 bg-surface-950/80 backdrop-blur-lg sticky top-0 z-50">
        <div className="w-full max-w-[1720px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex items-center justify-between">
          <button
            onClick={() => setWorkspaceMode('choose')}
            className="group flex items-center gap-3 text-left transition-all"
            title="Back to workspace chooser"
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
            <div className="flex items-baseline gap-1.5">
              <h1 className="text-lg sm:text-xl font-bold text-surface-100 leading-tight tracking-tight">
                Light Forms
              </h1>
              <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1 py-0.5 text-[10px] font-mono font-bold leading-none text-amber-300/90">
                v2
              </span>
            </div>
          </button>

          <div className="flex items-center gap-2 sm:gap-3">
            {modeLabel && (
              <div className="flex items-center rounded-lg border border-surface-800 bg-surface-900/70 p-0.5">
                <button
                  onClick={() => setWorkspaceMode('led')}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-mono rounded-md transition-all ${
                    workspaceMode === 'led'
                      ? 'bg-amber-500 text-surface-950 font-bold'
                      : 'text-surface-400 hover:text-surface-100'
                  }`}
                >
                  LED Calculator
                </button>
                <button
                  onClick={() => setWorkspaceMode('driver')}
                  className={`px-2.5 sm:px-3 py-1.5 text-xs font-mono rounded-md transition-all ${
                    workspaceMode === 'driver'
                      ? 'bg-emerald-500 text-surface-950 font-bold'
                      : 'text-surface-400 hover:text-surface-100'
                  }`}
                >
                  Driver Selection
                </button>
              </div>
            )}

            {modeLabel && (
              <button
                onClick={() => setWorkspaceMode('choose')}
                className="hidden sm:inline-flex px-3 py-1.5 text-xs font-mono text-surface-300 hover:text-surface-100 border border-surface-800 hover:border-surface-700 rounded-lg transition-all"
                title="All workspaces"
              >
                ⌂ Home
              </button>
            )}

            {workspaceMode === 'led' && sessionLog.length > 0 && currentScreen !== 3 && (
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
      <main className="flex-1 w-full max-w-[1720px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6">
        {workspaceMode === 'choose' && <ModeChooser />}

        {workspaceMode === 'led' && (
          <>
            <StepIndicator currentStep={currentScreen} onStepClick={setScreen} />
            {currentScreen === 1 && <StockInput />}
            {currentScreen === 2 && <RequirementsInput />}
            {currentScreen === 3 && <Results />}
          </>
        )}

        {workspaceMode === 'driver' && (
          <div className="space-y-4">
            <TeamStockPanel />
            <DriverStudio />
          </div>
        )}
      </main>
    </div>
  );
}
