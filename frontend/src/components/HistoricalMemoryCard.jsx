import React, { useMemo } from 'react';
import { fmt } from '../engine/physics';

export default function HistoricalMemoryCard({
  station,
  history,
  loading,
  radiusKm,
  onRadiusChange,
  slopeDeg,
  unitSystem
}) {
  const summary = history?.summary || {};
  const seismic = history?.seismicEvents || [];
  const disasters = history?.disasters || [];

  const floodCount = useMemo(
    () => disasters.filter(d => /flood|flash flood|tsunami|storm surge/i.test(`${d.type} ${d.name}`)).length,
    [disasters]
  );
  const landslideCount = useMemo(
    () => disasters.filter(d => /landslide|mudslide|avalanche|debris/i.test(`${d.type} ${d.name}`)).length,
    [disasters]
  );

  // Plain-English non-alarmist preparedness takeaway synthesized from real records + local DEM slope
  const takeaway = useMemo(() => {
    if (loading && !history) return `Reviewing 50 years of seismic and disaster archives around ${station.name}…`;
    const cues = [];
    if ((summary.seismic50yCount ?? 0) > 0 && summary.maxHistoricalMag != null) {
      cues.push(
        `moderate-to-strong earthquakes (up to M ${summary.maxHistoricalMag.toFixed(1)} within ${fmt.dist(radiusKm, unitSystem)})`
      );
    }
    if (floodCount > 0) {
      cues.push(`seasonal flooding (${floodCount} regional ReliefWeb events on record)`);
    }
    if (landslideCount > 0 || (slopeDeg != null && slopeDeg >= 12)) {
      cues.push(
        `slope instability or landslides${slopeDeg != null ? ` (local terrain slope ${slopeDeg.toFixed(1)}°)` : ''}`
      );
    }
    if (!cues.length) {
      return `No major M4.5+ earthquakes or recurring flood/landslide events were found in the 50-year catalog within ${fmt.dist(radiusKm, unitSystem)} of ${station.name}. Keep standard 72-hour essentials ready for unexpected severe weather.`;
    }
    return `Based on 50 years of records near ${station.name}, the main unexpected local hazards to prepare for are ${cues.join(', ')}. Keep a 72-hour go-bag, offline hospital routes, and a clear higher-ground or open-space meeting point.`;
  }, [loading, history, summary, floodCount, landslideCount, slopeDeg, radiusKm, station.name, unitSystem]);

  return (
    <section aria-label="Nature's Memory" className="bento-card liquid-glass-card p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1]">
            USGS 50-YEAR CATALOG · RELIEFWEB DISASTER ARCHIVE
          </div>
          <h3 className="font-display text-lg font-bold text-[#1C1B19]">
            Nature&apos;s Memory (Past 50 Years Within {fmt.dist(radiusKm, unitSystem)})
          </h3>
        </div>

        <div className="nb-glass-capsule-light rounded-full p-1 flex items-center gap-1">
          {[50, 100, 250].map(r => (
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

      {/* Plain-English Citizen Takeaway */}
      <div className="liquid-subtile rounded-2xl p-3.5 border-l-4 border-[#0369A1]">
        <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1] mb-1">
          What To Prepare For Here
        </div>
        <p className="text-xs sm:text-sm text-[#1C1B19] leading-relaxed">{takeaway}</p>
      </div>

      {/* Earthquakes / Floods / Landslides Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="liquid-subtile rounded-2xl p-3.5">
          <div className="font-mono-num text-[11px] uppercase text-[#57534E]">Past Earthquakes (M4.5+)</div>
          <div className="font-display text-2xl font-bold text-[#1C1B19] mt-0.5">
            {loading ? '…' : summary.seismic50yCount ?? 0}
          </div>
          <div className="text-[11px] text-[#57534E]">
            {summary.maxHistoricalMag != null ? `Strongest: M ${summary.maxHistoricalMag.toFixed(1)}` : 'None recorded'}
          </div>
        </div>
        <div className="liquid-subtile rounded-2xl p-3.5">
          <div className="font-mono-num text-[11px] uppercase text-[#57534E]">Flood Precedents</div>
          <div className="font-display text-2xl font-bold text-[#0369A1] mt-0.5">
            {loading ? '…' : floodCount}
          </div>
          <div className="text-[11px] text-[#57534E]">Regional ReliefWeb flood records</div>
        </div>
        <div className="liquid-subtile rounded-2xl p-3.5">
          <div className="font-mono-num text-[11px] uppercase text-[#57534E]">Landslides &amp; Slope</div>
          <div className="font-display text-2xl font-bold text-[#D97706] mt-0.5">
            {loading ? '…' : landslideCount}
          </div>
          <div className="text-[11px] text-[#57534E]">
            {slopeDeg != null ? `Local DEM slope: ${slopeDeg.toFixed(1)}°` : 'Regional slide records'}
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
                  <div className="font-bold text-[#1C1B19] truncate">M {q.mag.toFixed(1)} · {q.place}</div>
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
            Past Floods, Landslides &amp; Major Disasters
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
                <span className="font-mono-num text-[11px] font-bold text-[#0369A1] shrink-0">Archive ↗</span>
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
