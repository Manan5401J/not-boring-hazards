import React from 'react';
import { fmt, urgencyCopy } from '../engine/physics';
import { audioSynth } from '../engine/audioSynth';

export default function SurvivalProtocol({
  eff,
  protocolSteps,
  checkedSteps,
  onToggleStep,
  sosSirenOn,
  onToggleSiren,
  onToggleStrobe,
  facilities = [],
  unitSystem
}) {
  const doneCount = protocolSteps.filter((_, i) => Boolean(checkedSteps[`${eff.dominant}_${i}`])).length;
  const totalSteps = Math.max(1, protocolSteps.length);
  const ringR = 14;
  const ringC = 2 * Math.PI * ringR;
  const ringOff = ringC * (1 - doneCount / totalSteps);
  const allDone = doneCount === totalSteps;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <div id="survival-protocol" className="bento-card liquid-glass-card p-5 flex flex-col justify-between gap-4 scroll-mt-6">
        <div>
          <div className="flex items-center justify-between mb-2">
            <div>
              <div className={`font-mono-num text-[11px] font-bold uppercase ${allDone ? 'text-[#059669]' : 'text-[#FF331F]'}`}>
                {allDone ? '✓ SECTOR PREPARED · CALM STATE ACTIVE' : `${urgencyCopy(eff.severity)} · ${eff.dominant}`}
              </div>
              <h3 className="font-display text-lg font-bold text-[#1C1B19]">(! Not Boring) Survival Protocol</h3>
            </div>
            <div className="relative w-10 h-10 flex items-center justify-center">
              <svg className="w-10 h-10 -rotate-90" viewBox="0 0 36 36">
                <circle cx="18" cy="18" r={ringR} fill="none" stroke="rgba(28,27,25,0.12)" strokeWidth="3" />
                <circle
                  cx="18"
                  cy="18"
                  r={ringR}
                  fill="none"
                  stroke={allDone ? '#10B981' : '#FF331F'}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray={ringC}
                  strokeDashoffset={ringOff}
                  style={{ transition: 'stroke-dashoffset 0.4s cubic-bezier(0.34, 1.56, 0.64, 1), stroke 0.3s ease' }}
                />
              </svg>
              <span className={`absolute font-mono-num text-[11px] font-bold ${allDone ? 'text-[#059669]' : 'text-[#1C1B19]'}`}>
                {doneCount}/{totalSteps}
              </span>
            </div>
          </div>

          <div className="divide-y divide-black/[0.08]">
            {protocolSteps.map((s, i) => {
              const k = `${eff.dominant}_${i}`;
              const done = Boolean(checkedSteps[k]);
              return (
                <label
                  key={k}
                  className={`-mx-2 px-2 flex items-start gap-3 py-3.5 rounded-xl text-xs cursor-pointer transition-colors hover:bg-white/45 ${
                    done ? 'line-through text-[#57534E]' : 'text-[#1C1B19] font-medium'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={done}
                    onChange={() => {
                      const nextVal = !done;
                      onToggleStep(k, nextVal);
                      if (nextVal) audioSynth.checkChime();
                    }}
                    className={`mt-0.5 w-4 h-4 accent-[#10B981] cursor-pointer shrink-0 ${done ? 'check-pop' : ''}`}
                  />
                  <span className="leading-relaxed">{s}</span>
                </label>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-black/10">
          <span className="font-mono-num text-[11px] text-[#57534E]">2800Hz ITU-R MORSE SOS</span>
          <div className="flex gap-2">
            <button
              onClick={onToggleSiren}
              className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer active:scale-[0.97] transition ${
                sosSirenOn ? 'bg-[#FF331F] text-white' : 'glass-btn'
              }`}
            >
              {sosSirenOn ? '■ Stop SOS' : '▶ SOS Siren'}
            </button>
            <button
              onClick={onToggleStrobe}
              className="glass-btn px-3 py-1.5 rounded-full text-xs font-bold text-[#B91C1C] cursor-pointer"
            >
              ⚡ Strobe
            </button>
          </div>
        </div>
      </div>

      <div className="bento-card liquid-glass-card p-5">
        <div className="flex items-center justify-between mb-2">
          <div>
            <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1]">
              OSM OVERPASS (NWR POLYGONS) · 15 KM RADIUS
            </div>
            <h3 className="font-display text-lg font-bold text-[#1C1B19]">Nearest Emergency Response</h3>
          </div>
          <div className="matte-sphere-graphite w-6 h-6 rounded-full" />
        </div>
        <div className="divide-y divide-black/[0.08] max-h-[260px] overflow-y-auto pr-1">
          {facilities.length ? (
            facilities.slice(0, 6).map(f => (
              <div
                key={f.id}
                className="-mx-2 px-2 py-3.5 rounded-xl hover:bg-white/45 transition-colors flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[#1C1B19] truncate">{f.name}</div>
                  <div className="font-mono-num text-[11px] text-[#57534E] mt-0.5">
                    {f.amenity.replace('_', ' ').toUpperCase()} · {fmt.dist(f.distKm, unitSystem)} · {f.compass}
                  </div>
                </div>
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lon}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 px-3 py-1.5 rounded-full bg-[#111111] text-white text-[11px] font-bold active:scale-[0.97] transition"
                >
                  Route ↗
                </a>
              </div>
            ))
          ) : (
            <div className="py-4 px-2 text-xs text-[#57534E]">
              Querying OSM Overpass (nodes, ways &amp; relations with Kumi failover)…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
