import React, { useEffect, useRef } from 'react';
import { fmt } from '../engine/physics';

export default function LivingSkyStage({
  activeSlice,
  airData,
  kpData,
  unitSystem,
  fxOverride,
  onFxOverride
}) {
  const canvasRef = useRef(null);
  const propsRef = useRef({ activeSlice, airData, kpData, fxOverride });
  const pointerRef = useRef({ x: 0, y: 0, tx: 0, ty: 0 });

  useEffect(() => {
    propsRef.current = { activeSlice, airData, kpData, fxOverride };
  }, [activeSlice, airData, kpData, fxOverride]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let W = 640, H = 320;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = Math.max(260, Math.round(rect.width || 640));
      H = Math.max(220, Math.round(rect.height || 320));
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (ro) ro.observe(canvas);
    window.addEventListener('resize', resize);

    const drops = Array.from({ length: 90 }, () => ({
      x: Math.random(),
      y: Math.random(),
      v: 0.45 + Math.random() * 0.75,
      len: 10 + Math.random() * 14
    }));
    const stars = Array.from({ length: 55 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.62,
      r: 0.7 + Math.random() * 1.4,
      p: Math.random() * Math.PI * 2
    }));

    let raf = null;
    let last = performance.now();
    let flash = 0;

    const draw = (now) => {
      raf = requestAnimationFrame(draw);
      if (document.hidden) {
        last = now;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      const t = now * 0.001;

      const { activeSlice: sl, fxOverride: fx } = propsRef.current;
      const p = pointerRef.current;
      p.x += (p.tx - p.x) * Math.min(1, dt * 6);
      p.y += (p.ty - p.y) * Math.min(1, dt * 6);

      const isNight = fx === 'night' || (fx === 'auto' && Boolean(sl?.isNight));
      const isGolden = fx === 'auto' && Boolean(sl?.isGolden);
      const isStorm = fx === 'storm' || (fx === 'auto' && ((sl?.cape ?? 0) >= 1400 || (sl?.weatherCode ?? 0) >= 95));
      const isRain = fx === 'rain' || isStorm || (fx === 'auto' && ((sl?.precip ?? 0) > 0.1 || (sl?.weatherCode ?? 0) >= 51));
      const isSmoke = fx === 'auto' && ((sl?.usAqi ?? 0) > 120 || sl?.plumeInfo?.inPlume);

      // Eased 6-stop atmospheric gradient
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      if (isSmoke) {
        grad.addColorStop(0, '#7C2D12');
        grad.addColorStop(0.28, '#9A3412');
        grad.addColorStop(0.55, '#C2410C');
        grad.addColorStop(0.78, '#EA580C');
        grad.addColorStop(1, '#FDBA74');
      } else if (isNight) {
        grad.addColorStop(0, '#070B19');
        grad.addColorStop(0.3, '#0F172A');
        grad.addColorStop(0.62, '#1E293B');
        grad.addColorStop(0.85, '#312E81');
        grad.addColorStop(1, '#4338CA');
      } else if (isStorm || isRain) {
        grad.addColorStop(0, '#1E293B');
        grad.addColorStop(0.32, '#334155');
        grad.addColorStop(0.64, '#475569');
        grad.addColorStop(0.86, '#64748B');
        grad.addColorStop(1, '#94A3B8');
      } else if (isGolden) {
        grad.addColorStop(0, '#1D4ED8');
        grad.addColorStop(0.3, '#6366F1');
        grad.addColorStop(0.58, '#EC4899');
        grad.addColorStop(0.8, '#FB923C');
        grad.addColorStop(1, '#FDE68A');
      } else {
        grad.addColorStop(0, '#0284C7');
        grad.addColorStop(0.3, '#0EA5E9');
        grad.addColorStop(0.62, '#38BDF8');
        grad.addColorStop(0.85, '#7DD3FC');
        grad.addColorStop(1, '#E0F2FE');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Stars & Aurora at night
      if (isNight) {
        stars.forEach(s => {
          const a = 0.4 + 0.55 * Math.sin(t * 2 + s.p);
          ctx.fillStyle = `rgba(241,245,249,${a.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(s.x * W + p.x * 6, s.y * H + p.y * 4, s.r, 0, Math.PI * 2);
          ctx.fill();
        });
      } else if (!isStorm && !isRain) {
        // Sun orb
        const sx = W * 0.76 + p.x * 12;
        const sy = (isGolden ? H * 0.56 : H * 0.25) + p.y * 8;
        const sunGrad = ctx.createRadialGradient(sx, sy, 4, sx, sy, 76);
        sunGrad.addColorStop(0, 'rgba(255,251,235,0.95)');
        sunGrad.addColorStop(0.35, 'rgba(253,224,71,0.45)');
        sunGrad.addColorStop(1, 'rgba(253,224,71,0)');
        ctx.fillStyle = sunGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, 76, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3-layer parallax mountain ridges (0.2x, 0.45x, 0.8x)
      const drawRidge = (baseY, amp, freq, shift, color) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let x = 0; x <= W; x += 12) {
          const y = baseY - Math.sin((x + shift) * freq) * amp - Math.cos((x + shift) * freq * 0.45) * (amp * 0.5);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fill();
      };
      drawRidge(H * 0.72, 26, 0.008, p.x * 14 + 12, isNight ? 'rgba(30,41,59,0.55)' : 'rgba(15,23,42,0.16)');
      drawRidge(H * 0.80, 22, 0.011, p.x * 30 + 95, isNight ? 'rgba(15,23,42,0.78)' : 'rgba(15,23,42,0.32)');
      drawRidge(H * 0.89, 16, 0.015, p.x * 52 + 210, isNight ? 'rgba(7,9,18,0.94)' : 'rgba(28,27,25,0.68)');

      // Rain / Storm streaks + Lightning
      if (isRain) {
        ctx.strokeStyle = 'rgba(226,232,240,0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        drops.forEach(d => {
          d.y += d.v * dt * 2.2;
          d.x -= dt * 0.18;
          if (d.y > 1) { d.y = -0.05; d.x = Math.random(); }
          if (d.x < 0) d.x = 1;
          const rx = d.x * W;
          const ry = d.y * H;
          ctx.moveTo(rx, ry);
          ctx.lineTo(rx - 4, ry + d.len);
        });
        ctx.stroke();
      }
      if (isStorm) {
        if (Math.random() < dt * 0.35) flash = 0.75;
        if (flash > 0.01) {
          ctx.fillStyle = `rgba(255,255,255,${(flash * 0.45).toFixed(2)})`;
          ctx.fillRect(0, 0, W, H);
          flash *= Math.pow(0.08, dt);
        }
      }
    };

    raf = requestAnimationFrame(draw);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (ro) ro.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, []);

  const btns = [
    { id: 'auto', label: 'Auto' },
    { id: 'clear', label: 'Clear' },
    { id: 'rain', label: 'Rain' },
    { id: 'storm', label: 'Storm' },
    { id: 'night', label: 'Night' }
  ];

  return (
    <div
      className="relative w-full h-full rounded-[22px] overflow-hidden select-none"
      onPointerMove={e => {
        const r = e.currentTarget.getBoundingClientRect();
        pointerRef.current.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        pointerRef.current.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      }}
      onPointerLeave={() => { pointerRef.current.tx = 0; pointerRef.current.ty = 0; }}
    >
      <canvas ref={canvasRef} className="w-full h-full block" />
      <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 z-10">
        {btns.map(b => (
          <button
            key={b.id}
            onClick={() => onFxOverride(b.id)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer backdrop-blur-md transition ${
              fxOverride === b.id ? 'bg-white text-[#1C1B19] shadow-sm' : 'bg-black/30 text-white/90 hover:bg-black/45'
            }`}
          >
            {b.label}
          </button>
        ))}
      </div>
      <div className="absolute bottom-3 left-3 right-3 flex flex-wrap items-end justify-between gap-2 text-white z-10 pointer-events-none">
        <div>
          <div className="font-mono-num text-[11px] uppercase tracking-wider text-white/80">
            LIVE ATMOSPHERE · SOLAR {activeSlice?.solarElev != null ? `${activeSlice.solarElev.toFixed(1)}°` : '—'}
          </div>
          <div className="font-display text-3xl sm:text-4xl font-bold drop-shadow-sm">
            {fmt.temp(activeSlice?.temp, unitSystem)}
          </div>
        </div>
        <div className="font-mono-num text-[11px] text-right text-white/90 bg-black/25 backdrop-blur-md px-3 py-1.5 rounded-xl">
          <div>Wind {fmt.wind(activeSlice?.windSpeed, unitSystem)} · RH {activeSlice?.hum ?? '—'}%</div>
          <div>AQI {activeSlice?.usAqi ?? '—'} · Kp {Number.isFinite(kpData?.kp) ? kpData.kp.toFixed(1) : '—'}</div>
        </div>
      </div>
    </div>
  );
}
