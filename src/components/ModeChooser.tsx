import { useStore } from '../store/useStore';

export default function ModeChooser() {
  const setWorkspaceMode = useStore((s) => s.setWorkspaceMode);

  return (
    <div className="flex flex-col items-center justify-center py-8 sm:py-14 space-y-6">
      <h2 className="text-xl sm:text-2xl font-bold text-surface-100 tracking-tight">Choose workspace</h2>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full max-w-3xl">
        <button
          type="button"
          onClick={() => setWorkspaceMode('led')}
          className="group text-left glass-card p-6 border border-surface-800 hover:border-amber-500/60 hover:bg-surface-900/80 transition-all"
        >
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-surface-400">01 · Basic</span>
          <h3 className="text-xl font-bold text-surface-100 group-hover:text-amber-300 transition-colors mt-3">
            LED Calculator
          </h3>
          <p className="text-sm text-surface-400 mt-2">Length, board cascade and stock</p>
          <span className="inline-flex items-center gap-1 text-sm font-mono font-bold text-amber-300 mt-5">
            Open <span className="group-hover:translate-x-0.5 transition-transform">→</span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setWorkspaceMode('driver')}
          className="group text-left glass-card p-6 border border-surface-800 hover:border-amber-500/60 hover:bg-surface-900/80 transition-all"
        >
          <span className="text-xs font-mono font-bold uppercase tracking-wider text-amber-300">02 · Driver</span>
          <h3 className="text-xl font-bold text-surface-100 group-hover:text-amber-300 transition-colors mt-3">
            Driver Selection
          </h3>
          <p className="text-sm text-surface-400 mt-2">LED load and same-family driver matching</p>
          <span className="inline-flex items-center gap-1 text-sm font-mono font-bold text-amber-300 mt-5">
            Open <span className="group-hover:translate-x-0.5 transition-transform">→</span>
          </span>
        </button>
      </div>
    </div>
  );
}
