import React from 'react';
import { fmt, formatLocalIso } from '../engine/physics';

const SCRUB_DOMAINS = [
  { id: 'weather', label: 'Weather', sub: 'TEMP', unitM: '°C', unitI: '°F' },
  { id: 'cape', label: 'Storm Risk', sub: 'CAPE', unitM: 'J/kg', unitI: 'J/kg' },
  { id: 'pressure', label: 'Pressure', sub: 'MSL', unitM: 'hPa', unitI: 'hPa' },
  { id: 'vpd', label: 'Fire Dryness', sub: 'VPD', unitM: 'kPa', unitI: 'kPa' },
  { id: 'flood', label: 'River Flood', sub: 'GloFAS', unitM: 'm³/s', unitI: 'ft³/s' }
];

export default function TimelineScrubber({
  domain,
  onDomainChange,
  series,
  index,
  isLive,
  obsLabel,
  obsTz,
  onResetLive,
  onIndexChange,
  isPlaying,
  onTogglePlay,
  unitSystem
}) {
  const meta = SCRUB_DOMAINS.find(d => d.id === domain) || SCRUB_DOMAINS[0];
  const safe = series && series.length ? series : [{ time: new Date().toISOString(), value: 0 }];
  const maxIdx = Math.max(1, safe.length - 1);
  const cIdx = Math.max(0, Math.min(safe.length - 1, index));
  const pt = safe[cIdx] || safe[0];

  const vals = safe.map(p => (typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : 0));
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const span = Math.max(1e-3, maxV - minV);
  const W = 600, H = 74;
  const pts = vals.map((v, i) => [safe.length > 1 ? (i / maxIdx) * W : W / 2, H - 8 - ((v - minV) / span) * (H - 18)]);
  const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${W},${H} L0,${H} Z`;
  const ratio = safe.length > 1 ? cIdx / maxIdx : 0.5;

  const valStr = domain === 'weather'
    ? fmt.temp(pt.value, unitSystem)
    : domain === 'flood'
    ? fmt.discharge(pt.value, unitSystem)
    : `${Number.isFinite(pt.value) ? pt.value.toFixed(domain === 'vpd' ? 2 : 1) : '—'} ${unitSystem === 'imperial' ? meta.unitI : meta.unitM}`;

  return (
    <div className="bento-card liquid-glass-card p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="nb-glass-capsule-light rounded-full p-1 flex flex-wrap gap-1">
          {SCRUB_DOMAINS.map(d => (
            <button
              key={d.id}
              onClick={() => onDomainChange(d.id)}
              className={`px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1 ${
                domain === d.id ? 'nb-chromatic-pill' : 'text-[#57534E] hover:text-[#1C1B19]'
              }`}
            >
              <span>{d.label}</span>
              <span className="font-mono-num text-[11px] opacity-65 hidden sm:inline">{d.sub}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onResetLive}
            className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer active:scale-[0.97] transition ${
              isLive ? 'bg-[#10B981]/18 text-[#065F46] border border-[#10B981]/40' : 'bg-[#FF331F] text-white shadow-sm'
            }`}
          >
            {isLive ? '● Live' : '↺ Reset to Live'}
          </button>
          <button onClick={onTogglePlay} className="glass-btn px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer">
            {isPlaying ? '❚❚ Pause' : '▶ Play'}
          </button>
        </div>
      </div>

      {domain === 'flood' && (
        <div className="px-3 py-1.5 rounded-xl liquid-subtile text-[11px] font-mono-num text-[#57534E] flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-[#0284C7] shrink-0" />
          <span>Scrubbing ±30d river discharge (GloFAS) — sky &amp; temperature stay anchored to today.</span>
        </div>
      )}

      <div className="relative pt-10">
        <div
          className="absolute top-0 -translate-x-1/2 pointer-events-none z-20 transition-all duration-75"
          style={{ left: `clamp(108px, ${ratio * 100}%, calc(100% - 108px))` }}
        >
          <div className="glass-lens-pill px-3.5 py-1 rounded-full text-[11px] font-mono-num font-bold whitespace-nowrap flex items-center gap-1.5">
            <span className="text-[#1C1B19]">{valStr}</span>
            <span className="text-[#57534E] font-medium">
              · {isLive && obsLabel ? obsLabel : formatLocalIso(pt.time, domain === 'flood', domain === 'flood' ? '' : obsTz)}
            </span>
          </div>
        </div>

        <div className="relative h-[82px] w-full">
          <div className="stone-well absolute inset-0 rounded-2xl overflow-hidden bg-white/40 border border-white/80">
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-full block">
              <defs>
                <linearGradient id={`area-${domain}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.28" />
                  <stop offset="35%" stopColor="#0EA5E9" stopOpacity="0.14" />
                  <stop offset="70%" stopColor="#0EA5E9" stopOpacity="0.05" />
                  <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={areaD} fill={`url(#area-${domain})`} />
              <path d={lineD} fill="none" stroke="#0EA5E9" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
          <input
            aria-label="Timeline Scrubber"
            type="range"
            min="0"
            max={maxIdx}
            value={cIdx}
            onChange={e => onIndexChange(Number(e.target.value))}
            className="scrubber-range absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-20"
          />
        </div>
      </div>
    </div>
  );
}
