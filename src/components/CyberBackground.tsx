import { useEffect, useRef } from 'react';

interface DotNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  isLime: boolean;
}

export function CyberBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let animationId = 0;
    let width = 0;
    let height = 0;
    let nodes: DotNode[] = [];

    const initNodes = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const count = width < 640 ? 26 : width < 1024 ? 38 : 52;
      nodes = Array.from({ length: count }, (_, idx) => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.34,
        vy: (Math.random() - 0.5) * 0.34,
        r: Math.random() * 1.6 + 1.1,
        isLime: idx % 5 === 0,
      }));
    };

    const drawFrame = () => {
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        if (!prefersReduced) {
          a.x += a.vx;
          a.y += a.vy;
          if (a.x < 0 || a.x > width) a.vx *= -1;
          if (a.y < 0 || a.y > height) a.vy *= -1;
        }

        // Faint point-dot network connections
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          const maxDist = 135;
          if (distSq < maxDist * maxDist) {
            const alpha = (1 - Math.sqrt(distSq) / maxDist) * 0.14;
            ctx.strokeStyle = `rgba(16, 185, 129, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }

        ctx.fillStyle = a.isLime ? 'rgba(163, 230, 53, 0.55)' : 'rgba(16, 185, 129, 0.5)';
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.r, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const tick = () => {
      if (!document.hidden) {
        drawFrame();
      }
      if (!prefersReduced) {
        animationId = window.requestAnimationFrame(tick);
      }
    };

    initNodes();
    if (prefersReduced) {
      drawFrame();
    } else {
      animationId = window.requestAnimationFrame(tick);
    }

    const onResize = () => {
      initNodes();
      if (prefersReduced) drawFrame();
    };

    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      if (animationId) window.cancelAnimationFrame(animationId);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      {/* Base obsidian surface */}
      <div className="absolute inset-0 bg-[#0d1117]" />
      {/* Subtle Cyber-Emerald radial ambience (no blue gradients) */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 18% 15%, rgba(16, 185, 129, 0.11), transparent 44%), radial-gradient(circle at 84% 82%, rgba(163, 230, 53, 0.07), transparent 42%)',
        }}
      />
      {/* Moving subtle dot grid */}
      <div className="nx-dot-grid absolute inset-0 opacity-65" />
      {/* Lightweight point-dot particle canvas */}
      <canvas ref={canvasRef} className="absolute inset-0 block" />
    </div>
  );
}
