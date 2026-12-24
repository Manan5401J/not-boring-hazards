import React from 'react';
import { fmt } from '../engine/physics';

export default function HistoricalMemoryCard({
  station,
  history,
  loading,
  radiusKm,
  onRadiusChange,
  unitSystem
}) {
  const summary = history?.summary || {};
  const seismic = history?.seismicEvents || [];
  const disasters = history?.disasters || [];

  return (
    <section aria-label="Historical Disaster Memory" className="bento-card liquid-glass-card p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1]">
            USGS 50-YEAR ARCHIVE · RELIEFWEB DISASTER MEMORY
          </div>
          <h3 className="font-display text-lg font-bold text-[#1C1B19]">
            Historical Disasters &amp; Regional Precedents — {station.name}
          </h3>
          <p className="text-xs text-[#57534E] mt-0.5">
            Past seismic ruptures and regional disaster records help anticipate tail-risk behavior beyond short-term forecasts.
          </p>
        </div>

        <div className="nb-glass-capsule-light rounded-full p-1 flex items-center gap-1">
          {[50, 150, 300].map(r => (
            <button
              key={r}
              onClick={() => onRadiusChange(r)}
              className={`px-2.5 py-1 rounded-full text-[11px] font-mono-num font-bold cursor-pointer ${
                radiusKm === r ? 'nb-chromatic-pill' : 'text-[#57534E] hover:text-[#1C1B19]'
              }`}
            >
              {fmt.dist(r, unitSystem)}
            </button>
          ))}
        </div>
      </div>

      {/* Key Precedent Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="liquid-subtile rounded-2xl p-3.5">
          <div className="font-mono-num text-[11px] uppercase text-[#57534E]">50-Yr M4.5+ Quakes</div>
          <div className="font-display text-2xl font-bold text-[#1C1B19] mt-0.5">
            {loading ? '…' : summary.seismic50yCount ?? 0}
          </div>
          <div className="text-[11px] text-[#57534E]">Within {fmt.dist(radiusKm, unitSystem)}</div>
        </div>
        <div className="liquid-subtile rounded-2xl p-3.5">
          <div className="font-mono-num text-[11px] uppercase text-[#57534E]">Strongest Recorded</div>
          <div className="font-display text-2xl font-bold text-[#FF331F] mt-0.5">
            {loading ? '…' : summary.maxHistoricalMag != null ? `M ${summary.maxHistoricalMag.toFixed(1)}` : 'None'}
          </div>
          <div className="text-[11px] text-[#57534E]">USGS FDSN 50-year peak</div>
        </div>
        <div className="liquid-subtile rounded-2xl p-3.5">
          <div className="font-mono-num text-[11px] uppercase text-[#57534E]">Top Recurring Hazards</div>
          <div className="flex flex-wrap gap-1 mt-1.5">
            {(summary.topRecurringHazards || []).length > 0 ? (
              summary.topRecurringHazards.map(h => (
                <span key={h.type} className="px-2 py-0.5 rounded-full bg-black/10 text-[11px] font-bold text-[#1C1B19]">
                  {h.type} ({h.count})
                </span>
              ))
            ) : (
              <span className="text-xs text-[#57534E]">{loading ? 'Loading…' : 'No regional entries'}</span>
            )}
          </div>
        </div>
      </div>

      {/* Two-Column Historical Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">
            Notable Past Earthquakes (50 Yr)
          </div>
          <div className="divide-y divide-black/[0.08] max-h-[210px] overflow-y-auto pr-1">
            {seismic.length > 0 ? seismic.map(q => (
              <a
                key={q.id}
                href={q.url}
                target="_blank"
                rel="noopener noreferrer"
                className="-mx-2 px-2 py-2.5 rounded-xl hover:bg-white/45 transition-colors flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[#1C1B19] truncate">
                    M {q.mag.toFixed(1)} · {q.place}
                  </div>
                  <div className="font-mono-num text-[11px] text-[#57534E]">
                    {q.date} · Depth {q.depthKm} km · {fmt.dist(q.distKm, unitSystem)} away
                  </div>
                </div>
                <span className="font-mono-num text-[11px] font-bold text-[#0369A1] shrink-0">USGS ↗</span>
              </a>
            )) : (
              <div className="py-3 text-xs text-[#57534E]">
                {loading ? 'Querying 50-year USGS seismic catalog…' : `No M4.5+ earthquakes recorded within ${fmt.dist(radiusKm, unitSystem)}.`}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">
            Historical Disasters &amp; Major Events (ReliefWeb)
          </div>
          <div className="divide-y divide-black/[0.08] max-h-[210px] overflow-y-auto pr-1">
            {disasters.length > 0 ? disasters.map(d => (
              <a
                key={d.id}
                href={d.url}
                target="_blank"
                rel="noopener noreferrer"
                className="-mx-2 px-2 py-2.5 rounded-xl hover:bg-white/45 transition-colors flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[#1C1B19] truncate">{d.name}</div>
                  <div className="font-mono-num text-[11px] text-[#57534E]">
                    {d.date} · {d.type} · {d.status.toUpperCase()}
                  </div>
                </div>
                <span className="font-mono-num text-[11px] font-bold text-[#0369A1] shrink-0">Report ↗</span>
              </a>
            )) : (
              <div className="py-3 text-xs text-[#57534E]">
                {loading ? 'Querying ReliefWeb historical archive…' : 'No regional disaster records returned.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
