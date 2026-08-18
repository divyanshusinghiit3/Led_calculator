import React from 'react';
import { useStore } from '../store/useStore';

interface StepIndicatorProps {
  currentStep: 1 | 2 | 3;
  onStepClick: (step: 1 | 2 | 3) => void;
}

export const StepIndicator: React.FC<StepIndicatorProps> = ({
  currentStep,
  onStepClick,
}) => {
  const { sessionLog } = useStore();

  const steps = [
    {
      num: 1 as const,
      title: 'Inventory Setup',
      desc: 'Set module counts on hand',
      badge: 'Step 1',
    },
    {
      num: 2 as const,
      title: 'Fixture Calculator',
      desc: 'Calculate cuts, joints & gaps',
      badge: 'Step 2',
    },
    {
      num: 3 as const,
      title: 'Dispatches & PDF',
      desc: sessionLog.length > 0 ? `${sessionLog.length} batch(es) confirmed` : 'Download report & BOM',
      badge: 'Step 3',
    },
  ];

  return (
    <div className="mb-6 sm:mb-8">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3">
        {steps.map((step) => {
          const isActive = currentStep === step.num;
          const isCompleted = currentStep > step.num;

          return (
            <button
              key={step.num}
              onClick={() => onStepClick(step.num)}
              className={`
                p-3.5 rounded-xl border text-left flex items-center gap-3.5 transition-all duration-200
                ${
                  isActive
                    ? 'bg-amber-500/10 border-amber-500/50 shadow-md shadow-amber-500/10 ring-1 ring-amber-500/30'
                    : isCompleted
                    ? 'bg-surface-900/90 border-surface-800 hover:border-surface-700'
                    : 'bg-surface-950/60 border-surface-850 hover:border-surface-800'
                }
              `}
            >
              <div
                className={`
                  w-8 h-8 rounded-lg flex items-center justify-center font-bold text-xs shrink-0 transition-colors
                  ${
                    isActive
                      ? 'bg-gradient-to-br from-amber-400 to-amber-600 text-surface-950 font-black shadow-sm'
                      : isCompleted
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                      : 'bg-surface-800 text-surface-400'
                  }
                `}
              >
                {isCompleted ? '✓' : step.num}
              </div>

              <div className="overflow-hidden">
                <div className="flex items-center gap-2">
                  <span
                    className={`text-xs font-bold truncate ${
                      isActive ? 'text-amber-300' : 'text-surface-200'
                    }`}
                  >
                    {step.title}
                  </span>
                </div>
                <p className="text-[11px] text-surface-400 truncate mt-0.5 font-mono">
                  {step.desc}
                </p>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default StepIndicator;
