import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { feature } from 'topojson-client';
import { STORAGE_KEYS, safeStore, fmt, formatRelativeAge } from '../engine/physics';

export default function GlobalHazardGlobe({
  station,
  earthquakes = [],
  eonetEvents = [],
  facilities = [],
  unitSystem,
  resolvedMode,
  onSelectCoords
}) {
  const svgRef = useRef(null);
  const rotRef = useRef([-station.lon, Math.max(-72, Math.min(72, -station.lat)), 0]);
  const [worldGeo, setWorldGeo] = useState(null);
  const [atlasOffline, setAtlasOffline] = useState(false);
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    let alive = true;
    const cached = safeStore.getLocal(STORAGE_KEYS.ATLAS, null);
    if (cached) {
      try {
        setWorldGeo(feature(cached, cached.objects.countries));
        return () => { alive = false; };
      } catch {}
    }
    fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json')
      .then(r => { if (!r.ok) throw new Error('atlas'); return r.json(); })
      .then(topo => {
        if (!alive) return;
        safeStore.setLocal(STORAGE_KEYS.ATLAS, topo);
        setWorldGeo(feature(topo, topo.objects.countries));
      })
      .catch(() => { if (alive) setAtlasOffline(true); });
    return () => { alive = false; };
  }, []);

  const visQuakes = useMemo(() => earthquakes.slice(0, 75), [earthquakes]);
  const visEonet = useMemo(() => eonetEvents.slice(0, 75), [eonetEvents]);

  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;
    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const W = 920, H = 440;
    const projection = d3.geoOrthographic().scale(196).translate([W / 2, H / 2]).clipAngle(90);
    const path = d3.geoPath(projection);
    const isDark = resolvedMode === 'dark';

    const gSphere = svg.append('g');
    const gLand = svg.append('g');
    const gPins = svg.append('g');

    const render = () => {
      projection.rotate(rotRef.current);
      gSphere.selectAll('*').remove();
      gSphere.append('path')
        .datum({ type: 'Sphere' })
        .attr('d', path)
        .attr('fill', isDark ? '#0B1220' : '#DCE9F6')
        .attr('stroke', isDark ? 'rgba(255,255,255,0.14)' : 'rgba(28,27,25,0.16)');

      gSphere.append('path')
        .datum(d3.geoGraticule10())
        .attr('d', path)
        .attr('fill', 'none')
        .attr('stroke', isDark ? 'rgba(148,163,184,0.12)' : 'rgba(28,27,25,0.08)');

      gLand.selectAll('*').remove();
      if (worldGeo) {
        gLand.append('path')
          .datum(worldGeo)
          .attr('d', path)
          .attr('fill', isDark ? '#1E293B' : '#EFECE6')
          .attr('stroke', isDark ? 'rgba(255,255,255,0.16)' : 'rgba(28,27,25,0.22)')
          .attr('stroke-width', 0.7);
      }

      gPins.selectAll('*').remove();
      const isVisible = (lon, lat) => d3.geoDistance([lon, lat], [-rotRef.current[0], -rotRef.current[1]]) < Math.PI / 2;

      visQuakes.forEach(q => {
        if (!isVisible(q.lon, q.lat)) return;
        const pt = projection([q.lon, q.lat]);
        if (!pt) return;
        gPins.append('circle')
          .attr('cx', pt[0]).attr('cy', pt[1])
          .attr('r', Math.max(3, q.mag * 1.15))
          .attr('fill', '#FF331F').attr('fill-opacity', 0.82)
          .attr('stroke', '#FFFFFF').attr('stroke-width', 1)
          .style('cursor', 'pointer')
          .on('click', () => setSelected({ kind: 'quake', ...q }));
      });

      visEonet.forEach(ev => {
        if (!isVisible(ev.lon, ev.lat)) return;
        const pt = projection([ev.lon, ev.lat]);
        if (!pt) return;
        gPins.append('circle')
          .attr('cx', pt[0]).attr('cy', pt[1])
          .attr('r', 4.5)
          .attr('fill', ev.categoryId === 'wildfires' ? '#F97316' : '#0EA5E9')
          .attr('stroke', '#FFFFFF').attr('stroke-width', 1)
          .style('cursor', 'pointer')
          .on('click', () => setSelected({ kind: 'eonet', ...ev }));
      });

      if (isVisible(station.lon, station.lat)) {
        const sp = projection([station.lon, station.lat]);
        if (sp) {
          gPins.append('circle').attr('cx', sp[0]).attr('cy', sp[1]).attr('r', 6).attr('fill', '#10B981').attr('stroke', '#FFFFFF').attr('stroke-width', 2);
        }
      }
    };

    const drag = d3.drag().on('drag', ev => {
      rotRef.current = [
        rotRef.current[0] + ev.dx * 0.4,
        Math.max(-80, Math.min(80, rotRef.current[1] - ev.dy * 0.4)),
        0
      ];
      render();
    });
    svg.call(drag);
    render();

    return () => { svg.on('.drag', null); };
  }, [worldGeo, visQuakes, visEonet, station, resolvedMode]);

  return (
    <div className="bento-card liquid-glass-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1]">
            3D ORTHOGRAPHIC GLOBE · USGS + NASA EONET + OVERPASS
          </div>
          <h3 className="font-display text-lg font-bold text-[#1C1B19]">Global Hazard Vector Radar</h3>
        </div>
        <div className="font-mono-num text-[11px] text-[#57534E]">
          {visQuakes.length} Quakes · {visEonet.length} EONET · {facilities.length} Hospitals
        </div>
      </div>

      <div className="relative rounded-2xl overflow-hidden border border-black/10">
        <svg ref={svgRef} viewBox="0 0 920 440" className="w-full h-[320px] sm:h-[420px] block touch-none select-none cursor-grab active:cursor-grabbing" />
        {atlasOffline && !worldGeo && (
          <div className="frosted-popover absolute top-3 right-3 rounded-xl px-3 py-1.5 text-[11px] font-mono-num text-[#57534E]">
            Offline — globe coastlines unavailable until next online sync
          </div>
        )}
        {selected && (
          <div className="frosted-popover absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-sm rounded-2xl p-3.5 text-xs space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="font-mono-num text-[11px] font-bold uppercase text-[#FF331F]">
                {selected.kind === 'quake'
                  ? `USGS M ${selected.mag.toFixed(1)} · ${formatRelativeAge(selected.time)}`
                  : `NASA EONET · ${selected.categoryTitle}`}
              </div>
              <button aria-label="Close event card" onClick={() => setSelected(null)} className="font-bold text-[#57534E] cursor-pointer">✕</button>
            </div>
            <div className="font-bold text-[#1C1B19]">{selected.place || selected.title}</div>
            <div className="font-mono-num text-[11px] text-[#57534E]">{fmt.dist(selected.distKm, unitSystem)} away</div>
            <button
              onClick={() => { onSelectCoords(selected.lat, selected.lon, selected.place || selected.title); setSelected(null); }}
              className="mt-1 px-3 py-1.5 rounded-full bg-[#111111] text-white text-[11px] font-bold cursor-pointer"
            >
              Inspect Station Here ↗
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
