import { QrCode } from 'lucide-react';

interface NxGenBrandProps {
  subtitle?: string;
  compact?: boolean;
}

export function NxGenBrand({ subtitle, compact = false }: NxGenBrandProps) {
  return (
    <div className="flex items-center gap-3">
      <div
        className={`flex items-center justify-center rounded-xl border border-emerald-500/35 bg-[#111820] shadow-[0_0_18px_-4px_rgba(16,185,129,0.5)] ${
          compact ? 'h-9 w-9' : 'h-11 w-11'
        }`}
      >
        <QrCode className={`${compact ? 'h-4 w-4' : 'h-5 w-5'} text-[#10b981]`} />
      </div>
      <div>
        <div className="flex items-center gap-2">
          <span
            className={`font-bold tracking-tight text-[#f0fdf4] ${
              compact ? 'text-lg' : 'text-xl sm:text-2xl'
            }`}
          >
            Nx<span className="text-[#10b981]">Gen</span>
          </span>
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#a3e635]">
            Live
          </span>
        </div>
        {subtitle && <p className="text-xs text-[#94a3b8] sm:text-sm">{subtitle}</p>}
      </div>
    </div>
  );
}
