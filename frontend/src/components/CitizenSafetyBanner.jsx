import React from 'react';
import { fmt } from '../engine/physics';

export default function CitizenSafetyBanner({
  station,
  eff,
  kp,
  unitSystem,
  capAlerts = [],
  proMode,
  onTogglePro,
  onJumpToProtocol
}) {
  const isSevere = eff.severity === 'severe' || capAlerts.some(a => a.severity === 'severe');
  const isElev = !isSevere && (eff.severity === 'elevated' || capAlerts.some(a => a.severity === 'elevated'));
  const isMonitor = !isSevere && !isElev && ((eff.usAqi ?? 0) > 50 || eff.slopeLevel === 'MODERATE');

  const headline = isSevere
    ? 'Act Immediately'
    : isElev
    ? 'Action Recommended'
    : isMonitor
    ? 'Monitor Conditions'
    : 'All Clear Right Now';

  const reason = eff.dominant === 'SEISMIC'
    ? `Significant seismic activity (${eff.nearestQuake ? `M ${eff.nearestQuake.mag.toFixed(1)}, ${fmt.dist(eff.nearestQuake.distKm, unitSystem)} away` : 'nearby'}) — follow drop, cover, and hold on steps.`
    : eff.dominant === 'FLOOD'
    ? `River discharge is surging (${fmt.discharge(eff.riverDischarge, unitSystem)}) — avoid low-lying crossings and move to higher ground.`
    : eff.dominant === 'STORM CAPE'
    ? `Severe storm energy or rapid pressure drop (${eff.dp3h.toFixed(1)} hPa/3h) — move indoors away from windows.`
    : eff.dominant === 'SMOKE AQI'
    ? `Air quality is unhealthy (AQI ${eff.usAqi ?? '—'}) — limit outdoor exertion and keep indoor air filtered.`
    : eff.dominant === 'HEAT / WET-BULB'
    ? `Dangerous humid heat (Wet-Bulb ${fmt.temp(eff.wetBulb, unitSystem)}) — seek cooled shelter and hydrate now.`
    : eff.dominant === 'SOLAR STORM'
    ? `Geomagnetic storm active (Kp ${Number.isFinite(kp) ? kp.toFixed(1) : '5+'}) — expect minor GPS or radio drift.`
    : `No active severe hazards detected around ${station.name} (${fmt.temp(eff.temp, unitSystem)}, AQI ${eff.usAqi ?? '—'}).`;

  const badgeCls = isSevere
    ? 'bg-[#FF331F] text-white'
    : isElev
    ? 'bg-[#FFC700] text-[#1C1B19]'
    : 'bg-[#10B981]/20 text-[#065F46]';

  return (
    <section aria-label="Citizen Safety Summary" className="bento-card liquid-glass-card px-5 py-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <span className={`px-3 py-1 rounded-full font-mono-num text-[11px] font-bold uppercase shrink-0 ${badgeCls}`}>
            {headline}
          </span>
          <p className="text-xs sm:text-sm font-medium text-[#1C1B19] leading-snug">{reason}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(isSevere || isElev) && (
            <button
              onClick={onJumpToProtocol}
              className="px-3.5 py-1.5 rounded-full bg-[#1C1B19] text-white text-xs font-bold cursor-pointer active:scale-[0.97] transition"
            >
              Jump to Survival Steps ↓
            </button>
          )}
          <button
            onClick={onTogglePro}
            className={`px-3 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${proMode ? 'nb-chromatic-pill' : 'glass-btn'}`}
          >
            {proMode ? 'Pro Telemetry: ON' : 'Citizen View'}
          </button>
        </div>
      </div>

      {/* Official Government / UN CAP Alert Strip */}
      {capAlerts.length > 0 && (
        <div className="pt-2.5 border-t border-black/10 space-y-2">
          <div className="font-mono-num text-[11px] font-bold uppercase text-[#B91C1C]">
            Official CAP Alerts ({capAlerts.length})
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {capAlerts.slice(0, 4).map(a => (
              <a
                key={a.id}
                href={a.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block p-3 rounded-xl liquid-subtile hover:bg-white/60 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num">
                  <span className="font-bold text-[#FF331F] uppercase">{a.source}</span>
                  {a.distKm != null && <span className="text-[#57534E]">{fmt.dist(a.distKm, unitSystem)}</span>}
                </div>
                <div className="text-xs font-bold text-[#1C1B19] mt-0.5 line-clamp-1">{a.headline}</div>
                {a.summary && <p className="text-[11px] text-[#57534E] mt-0.5 line-clamp-2">{a.summary}</p>}
              </a>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
