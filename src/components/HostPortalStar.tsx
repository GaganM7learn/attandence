import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';

/**
 * Subtle top-right emerald star entry point to the Host Login portal.
 * Provides a 44x44 mobile-friendly touch target while keeping the star small and discreet.
 */
export function HostPortalStar() {
  return (
    <Link
      to="/host/login"
      aria-label="Open NxGen Host Portal"
      title="NxGen Host Login"
      className="group fixed top-3 right-3 z-30 flex h-11 w-11 items-center justify-center rounded-full text-emerald-400/55 transition-all duration-200 hover:scale-110 hover:bg-emerald-500/10 hover:text-[#a3e635] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d1117] sm:top-5 sm:right-5"
    >
      <Sparkles
        className="h-4 w-4 transition-transform duration-300 group-hover:rotate-12 group-hover:drop-shadow-[0_0_8px_rgba(16,185,129,0.85)]"
        strokeWidth={1.75}
      />
    </Link>
  );
}
