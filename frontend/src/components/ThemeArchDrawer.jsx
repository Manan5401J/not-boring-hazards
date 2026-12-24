import React, { useState } from 'react';
import { THEME_LIST } from '../engine/physics';

export default function ThemeArchDrawer({
  onClose,
  theme,
  onThemeChange,
  lumPref,
  onLumChange,
  resolvedMode,
  glassConfig,
  onGlassChange,
  apiMeta,
  phys
}) {
  const [tab, setTab] = useState('theme');

  return (
    <div className="fixed inset-0 z-[110] bg-black/30 flex justify-end" onClick={onClose}>
      <aside
        aria-label="Theme and Architecture Drawer"
        className="frosted-popover w-full max-w-md h-full p-5 overflow-y-auto flex flex-col gap-4 rounded-l-[28px]"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-mono-num text-[11px] font-bold uppercase text-[#FF331F]">
              4-PHILOSOPHY ENGINE · EDGE ARCHITECTURE
            </div>
            <h2 className="font-display text-xl font-bold text-[#1C1B19]">Glass, Themes &amp; System</h2>
          </div>
          <button aria-label="Close drawer" onClick={onClose} className="glass-btn px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer">
            ✕
          </button>
        </div>

        <div className="nb-glass-capsule-light rounded-full p-1 flex gap-1">
          {[
            ['theme', 'Themes & Glass'],
            ['arch', 'Edge & Physics']
          ].map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex-1 px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer ${
                tab === id ? 'nb-chromatic-pill' : 'text-[#57534E]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'theme' ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">
                Circadian Luminance ({resolvedMode.toUpperCase()})
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  ['auto', '◐ Auto-Solar'],
                  ['light', '☀ Light'],
                  ['dark', '☾ Dark']
                ].map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => onLumChange(id)}
                    className={`px-2.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                      lumPref === id ? 'nb-chromatic-pill' : 'glass-btn'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">
                Design Philosophy
              </div>
              <div className="space-y-2">
                {THEME_LIST.map(t => (
                  <button
                    key={t.id}
                    onClick={() => onThemeChange(t.id)}
                    className={`btn-multiline w-full text-left p-3 rounded-2xl border transition cursor-pointer ${
                      theme === t.id ? 'bg-[#1C1B19] text-white border-transparent' : 'liquid-subtile border-black/10'
                    }`}
                  >
                    <div className="font-bold text-xs">{t.label}</div>
                    <div className={`text-[11px] mt-0.5 ${theme === t.id ? 'text-white/75' : 'text-[#57534E]'}`}>
                      {t.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="liquid-subtile rounded-2xl p-4 space-y-3">
              <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">Live Liquid Glass Tuner</div>
              <label className="block text-xs">
                <div className="flex justify-between font-mono-num mb-1">
                  <span>Backdrop Blur</span><span>{glassConfig.blur}px</span>
                </div>
                <input
                  type="range"
                  min="8"
                  max="36"
                  value={glassConfig.blur}
                  onChange={e => onGlassChange({ blur: Number(e.target.value) })}
                  className="scrubber-range w-full"
                />
              </label>
              <label className="block text-xs">
                <div className="flex justify-between font-mono-num mb-1">
                  <span>Specular Rim</span><span>{Math.round(glassConfig.rim * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0.2"
                  max="1"
                  step="0.05"
                  value={glassConfig.rim}
                  onChange={e => onGlassChange({ rim: Number(e.target.value) })}
                  className="scrubber-range w-full"
                />
              </label>
              <label className="block text-xs">
                <div className="flex justify-between font-mono-num mb-1">
                  <span>Glass Saturation</span><span>{glassConfig.sat}%</span>
                </div>
                <input
                  type="range"
                  min="110"
                  max="260"
                  step="10"
                  value={glassConfig.sat}
                  onChange={e => onGlassChange({ sat: Number(e.target.value) })}
                  className="scrubber-range w-full"
                />
              </label>
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="liquid-subtile rounded-2xl p-3.5 space-y-1.5 font-mono-num text-[11px]">
              <div className="font-bold text-[#1C1B19] uppercase">Pipeline Status</div>
              <div>Transport: <strong className="text-[#059669]">{apiMeta?.via || 'Direct'}</strong></div>
              <div>Stage-1 Latency: <strong>{apiMeta?.ms ?? '—'} ms</strong></div>
              <div>PWA Service Worker: <strong>Workbox (/sw.js)</strong></div>
            </div>
            <div className="liquid-subtile rounded-2xl p-3.5 space-y-1 font-mono-num text-[11px]">
              <div className="font-bold text-[#1C1B19] uppercase mb-1">Active Geophysics Telemetry</div>
              <div>Stull Wet-Bulb: <strong>{phys.wetBulb != null ? `${phys.wetBulb.toFixed(1)}°C` : '—'}</strong></div>
              <div>Campbell-Bozorgnia PGV: <strong>{phys.pgv.toFixed(2)} cm/s</strong></div>
              <div>Tajima P→S Lead: <strong>{phys.psLead.toFixed(1)} s</strong></div>
              <div>DEM Terrain Slope: <strong>{phys.slopeDeg != null ? `${phys.slopeDeg.toFixed(1)}° (${phys.slopeLevel})` : phys.slopeLevel}</strong></div>
              <div>Solar Elevation: <strong>{phys.solarElev != null ? `${phys.solarElev.toFixed(1)}°` : '—'}</strong></div>
              <div>Temp Z-Score (5-Yr): <strong>{phys.zTemp != null ? `${phys.zTemp.toFixed(2)}σ` : '—'}</strong></div>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
