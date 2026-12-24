import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as d3 from 'd3';
import * as topojson from 'topojson-client';
import { bearingToCompass, formatRelativeAge } from '../engine/physics';

    function GlobalHazardVectorMap({ station, earthquakes, eonetEvents, facilities, floodSummary, plumeInfo, unitSystem, resolvedMode, onSelectCoords }) {
      const svgRef = useRef(null);
      const rotRef = useRef([-station.lon, -station.lat, 0]);
      const scaleRef = useRef(196);
      const renderFnRef = useRef(null);
      const [worldGeo, setWorldGeo] = useState(null);
      const [filters, setFilters] = useState(() => MAP_CATS.map(c => c.id));
      const [selected, setSelected] = useState(null);
      const [hovered, setHovered] = useState(null);
      const [atlasOffline, setAtlasOffline] = useState(false);

      useEffect(() => {
        let alive = true;
        const ATLAS_CACHE_KEY = 'nbh_world_atlas_110m';
        const cachedTopo = safeStore.getLocal(ATLAS_CACHE_KEY, null);
        if (cachedTopo && topojson) {
          try {
            setWorldGeo(topojson.feature(cachedTopo, cachedTopo.objects.countries));
            return () => { alive = false; };
          } catch {}
        }
        fetch('https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json')
          .then(r => { if (!r.ok) throw new Error('atlas'); return r.json(); })
          .then(topo => {
            if (!alive || !topojson) return;
            safeStore.setLocal(ATLAS_CACHE_KEY, topo);
            setWorldGeo(topojson.feature(topo, topo.objects.countries));
            setAtlasOffline(false);
          })
          .catch(() => { if (alive) setAtlasOffline(true); });
        return () => { alive = false; };
      }, []);

      const visQuakes = useMemo(() => filters.includes('earthquakes') ? (earthquakes || []).slice(0, 90) : [], [earthquakes, filters]);
      const visEonet = useMemo(() => (eonetEvents || []).filter(e => filters.includes(e.categoryId)), [eonetEvents, filters]);
      const visHospitals = useMemo(() => filters.includes('hospitals') ? (facilities || []) : [], [facilities, filters]);
      const nearestQ = (earthquakes || [])[0] || null;
      const nearestE = (eonetEvents || [])[0] || null;

      const layerCounts = useMemo(() => {
        const c = {
          earthquakes: (earthquakes || []).length,
          wildfires: 0, floods: 0, severeStorms: 0, volcanoes: 0, seaLakeIce: 0,
          hospitals: (facilities || []).length
        };
        (eonetEvents || []).forEach(e => { if (c[e.categoryId] != null) c[e.categoryId]++; });
        return c;
      }, [earthquakes, eonetEvents, facilities]);

      const flyToCoords = useCallback((lat, lon) => {
        if (!svgRef.current) return;
        
        const startRot = [...rotRef.current];
        const targetRot = [-lon, Math.max(-72, Math.min(72, -lat)), 0];
        const interp = d3.interpolate(startRot, targetRot);
        d3.select(svgRef.current)
          .transition('globe-fly')
          .duration(950)
          .ease(d3.easeCubicInOut)
          .tween('rotate', () => (t) => {
            rotRef.current = interp(t);
            if (renderFnRef.current) renderFnRef.current();
          });
      }, []);

      useEffect(() => {
        flyToCoords(station.lat, station.lon);
      }, [station.lat, station.lon, flyToCoords]);

      useEffect(() => {
        if (!svgRef.current || !d3) return;
        
        const isDark = resolvedMode === 'dark';
        const W = 920, H = 450;
        const svg = d3.select(svgRef.current);
        svg.selectAll('*').remove();

        const defs = svg.append('defs');
        const oceanG = defs.append('radialGradient').attr('id', 'globe-ocean').attr('cx', '38%').attr('cy', '30%').attr('r', '74%');
        oceanG.append('stop').attr('offset', '0%').attr('stop-color', isDark ? '#18375A' : '#2A5C8A');
        oceanG.append('stop').attr('offset', '58%').attr('stop-color', isDark ? '#0B1D36' : '#153454');
        oceanG.append('stop').attr('offset', '100%').attr('stop-color', isDark ? '#050A14' : '#0B1D33');

        // Atmospheric Fresnel Rim Glow
        const haloG = defs.append('radialGradient').attr('id', 'globe-halo').attr('cx', '50%').attr('cy', '50%').attr('r', '50%');
        haloG.append('stop').attr('offset', '72%').attr('stop-color', isDark ? 'rgba(56, 189, 248, 0.34)' : 'rgba(56, 189, 248, 0.24)');
        haloG.append('stop').attr('offset', '86%').attr('stop-color', isDark ? 'rgba(99, 102, 241, 0.16)' : 'rgba(99, 102, 241, 0.08)');
        haloG.append('stop').attr('offset', '100%').attr('stop-color', 'rgba(56, 189, 248, 0)');

        const proj = d3.geoOrthographic().translate([W / 2, H / 2]).clipAngle(90);
        const path = d3.geoPath().projection(proj);
        const graticule = d3.geoGraticule().step([15, 15])();
        const stPt = [station.lon, station.lat];
        const triGen = d3.symbol().type(d3.symbolTriangle).size(56);

        const gHalo = svg.append('circle').attr('cx', W / 2).attr('cy', H / 2).attr('fill', 'url(#globe-halo)');
        const gSphere = svg.append('path').datum({ type: 'Sphere' })
          .attr('fill', 'url(#globe-ocean)')
          .attr('stroke', isDark ? 'rgba(125, 211, 252, 0.42)' : 'rgba(255,255,255,0.45)')
          .attr('stroke-width', isDark ? 1.5 : 1.2);
        const gGrat = svg.append('path').datum(graticule).attr('fill', 'none')
          .attr('stroke', isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(186,230,253,0.18)')
          .attr('stroke-width', 0.6);
        const gLand = svg.append('g');
        const gArcs = svg.append('g');
        const gMarkers = svg.append('g');

        let landPaths = null;
        if (worldGeo) {
          landPaths = gLand.selectAll('path.land').data(worldGeo.features).enter().append('path')
            .attr('fill', isDark ? '#1E293B' : '#EFECE4')
            .attr('stroke', isDark ? 'rgba(148, 163, 184, 0.34)' : 'rgba(28,27,25,0.22)')
            .attr('stroke-width', 0.55);
        }

        const isFront = (lon, lat) => {
          const center = [-rotRef.current[0], -rotRef.current[1]];
          return d3.geoDistance([lon, lat], center) < Math.PI / 2 - 0.02;
        };

        const renderGlobe = () => {
          proj.rotate(rotRef.current).scale(scaleRef.current);
          gHalo.attr('r', scaleRef.current * (isDark ? 1.24 : 1.18));
          gSphere.attr('d', path);
          gGrat.attr('d', path);
          if (landPaths) landPaths.attr('d', path);

          gArcs.selectAll('*').remove();
          if (nearestQ) {
            const itp = d3.geoInterpolate(stPt, [nearestQ.lon, nearestQ.lat]);
            gArcs.append('path').datum({ type: 'LineString', coordinates: d3.range(0, 1.01, 0.05).map(t => itp(t)) })
              .attr('d', path).attr('fill', 'none').attr('stroke', '#F43F5E').attr('stroke-width', 1.8).attr('stroke-dasharray', '4 3');
          }
          if (nearestE) {
            const itp = d3.geoInterpolate(stPt, [nearestE.lon, nearestE.lat]);
            gArcs.append('path').datum({ type: 'LineString', coordinates: d3.range(0, 1.01, 0.05).map(t => itp(t)) })
              .attr('d', path).attr('fill', 'none').attr('stroke', '#FB923C').attr('stroke-width', 1.5).attr('stroke-dasharray', '3 3');
          }
          if (plumeInfo?.nearest && Number.isFinite(plumeInfo.nearest.lat) && Number.isFinite(plumeInfo.nearest.lon) && plumeInfo.windTo != null) {
            const pSrc = plumeInfo.nearest;
            const coneKm = Math.max(350, Math.min(1200, (pSrc.distKm || 450) * 1.25));
            const ring = [[pSrc.lon, pSrc.lat]];
            for (let a = -35; a <= 35; a += 7) ring.push(destPoint(pSrc.lat, pSrc.lon, (plumeInfo.windTo + a + 360) % 360, coneKm));
            ring.push([pSrc.lon, pSrc.lat]);
            gArcs.append('path').datum({ type: 'Polygon', coordinates: [ring] })
              .attr('d', path)
              .attr('fill', plumeInfo.inPlume ? 'rgba(244, 63, 94, 0.30)' : 'rgba(251, 146, 60, 0.25)')
              .attr('stroke', plumeInfo.inPlume ? '#F43F5E' : '#FB923C')
              .attr('stroke-width', 1.3).attr('stroke-dasharray', '4 2');
          }

          gMarkers.selectAll('*').remove();

          // Layer 2–6: Distinct Visual Signatures for NASA EONET Categories
          visEonet.forEach(d => {
            if (!isFront(d.lon, d.lat)) return;
            const xy = proj([d.lon, d.lat]);
            if (!xy) return;
            const grp = gMarkers.append('g')
              .attr('transform', `translate(${xy[0]},${xy[1]})`)
              .style('cursor', 'pointer')
              .on('mouseenter', () => setHovered({ kind: 'eonet', ...d }))
              .on('mouseleave', () => setHovered(null))
              .on('click', (ev) => { ev.stopPropagation(); setSelected({ kind: 'eonet', ...d }); flyToCoords(d.lat, d.lon); });

            if (d.categoryId === 'floods') {
              grp.append('circle').attr('r', 8.5).attr('fill', 'none').attr('stroke', '#38BDF8').attr('stroke-width', 1.2).attr('stroke-opacity', 0.7);
              grp.append('circle').attr('r', 4.2).attr('fill', '#38BDF8').attr('stroke', '#FFFFFF').attr('stroke-width', 1.1);
            } else if (d.categoryId === 'severeStorms') {
              grp.append('circle').attr('r', 8).attr('fill', 'rgba(167, 139, 250, 0.22)').attr('stroke', '#A78BFA').attr('stroke-width', 1.4).attr('stroke-dasharray', '3 2');
              grp.append('circle').attr('r', 3.2).attr('fill', '#A78BFA').attr('stroke', '#FFFFFF').attr('stroke-width', 1);
            } else if (d.categoryId === 'volcanoes') {
              grp.append('path').attr('d', triGen()).attr('fill', '#FBBF24').attr('stroke', '#FFFFFF').attr('stroke-width', 1.1);
            } else if (d.categoryId === 'seaLakeIce') {
              grp.append('rect').attr('x', -4).attr('y', -4).attr('width', 8).attr('height', 8).attr('rx', 1.5).attr('fill', '#22D3EE').attr('stroke', '#FFFFFF').attr('stroke-width', 1.1);
            } else {
              // Wildfires / Other: Ember orange glowing circle
              grp.append('circle').attr('r', 7.5).attr('fill', 'rgba(251, 146, 60, 0.28)');
              grp.append('circle').attr('r', 4.2).attr('fill', '#FB923C').attr('stroke', '#FFFFFF').attr('stroke-width', 1.1);
            }
          });

          // Layer 1: USGS Earthquakes (Crimson scaled dots + pulsing concentric ripples on M4.5+)
          visQuakes.forEach((d, idx) => {
            if (!isFront(d.lon, d.lat)) return;
            const xy = proj([d.lon, d.lat]);
            if (!xy) return;
            if (d.mag >= 4.5) {
              gMarkers.append('circle')
                .attr('class', 'seismic-ripple')
                .attr('cx', xy[0]).attr('cy', xy[1]).attr('r', 6)
                .attr('fill', 'none').attr('stroke', '#F43F5E').attr('stroke-width', 1.4)
                .style('pointer-events', 'none')
                .style('animation-delay', `${(idx % 5) * 0.45}s`);
            }
            gMarkers.append('circle')
              .attr('cx', xy[0]).attr('cy', xy[1]).attr('r', Math.max(3.2, (d.mag - 1.5) * 1.9))
              .attr('fill', '#F43F5E').attr('fill-opacity', 0.88).attr('stroke', '#FFFFFF').attr('stroke-width', 1.1)
              .style('cursor', 'pointer')
              .on('mouseenter', () => setHovered({ kind: 'quake', ...d }))
              .on('mouseleave', () => setHovered(null))
              .on('click', (ev) => { ev.stopPropagation(); setSelected({ kind: 'quake', ...d }); flyToCoords(d.lat, d.lon); });
          });

          // Layer 7: OSM Overpass Emergency Hospitals / Shelters (+ cross markers)
          visHospitals.forEach(h => {
            if (!isFront(h.lon, h.lat)) return;
            const xy = proj([h.lon, h.lat]);
            if (!xy) return;
            const hg = gMarkers.append('g')
              .attr('transform', `translate(${xy[0]},${xy[1]})`)
              .style('cursor', 'pointer')
              .on('mouseenter', () => setHovered({ kind: 'hospital', ...h }))
              .on('mouseleave', () => setHovered(null))
              .on('click', (ev) => { ev.stopPropagation(); setSelected({ kind: 'hospital', ...h }); flyToCoords(h.lat, h.lon); });
            hg.append('circle').attr('r', 6).attr('fill', 'rgba(16, 185, 129, 0.25)');
            hg.append('path').attr('d', 'M-3.5,0 L3.5,0 M0,-3.5 L0,3.5').attr('stroke', '#10B981').attr('stroke-width', 2).attr('stroke-linecap', 'round');
          });

          // Active Station Beacon + GloFAS River Basin Halo when Z >= 1.0
          if (isFront(station.lon, station.lat)) {
            const stXY = proj(stPt);
            if (stXY) {
              if (filters.includes('floods') && (floodSummary?.z ?? 0) >= 1.0) {
                gMarkers.append('circle').attr('cx', stXY[0]).attr('cy', stXY[1]).attr('r', 22)
                  .attr('fill', 'rgba(56, 189, 248, 0.18)').attr('stroke', '#38BDF8').attr('stroke-width', 1.4).attr('stroke-dasharray', '4 3');
              }
              gMarkers.append('circle').attr('cx', stXY[0]).attr('cy', stXY[1]).attr('r', 12).attr('fill', 'rgba(16, 185, 129, 0.30)');
              gMarkers.append('circle').attr('cx', stXY[0]).attr('cy', stXY[1]).attr('r', 5.5).attr('fill', isDark ? '#F1F5F9' : '#111111').attr('stroke', isDark ? '#07080C' : '#FFFFFF').attr('stroke-width', 2);
            }
          }
        };

        renderFnRef.current = renderGlobe;
        renderGlobe();

        let dragStart = null, rotStart = null, moved = 0;
        const drag = d3.drag()
          .on('start', (ev) => {
            svg.interrupt('globe-fly');
            dragStart = [ev.x, ev.y];
            rotStart = [...rotRef.current];
            moved = 0;
          })
          .on('drag', (ev) => {
            if (!dragStart) return;
            const dx = ev.x - dragStart[0], dy = ev.y - dragStart[1];
            moved = Math.hypot(dx, dy);
            const sens = 75 / scaleRef.current;
            rotRef.current = [rotStart[0] + dx * sens, Math.max(-78, Math.min(78, rotStart[1] - dy * sens)), 0];
            renderGlobe();
          })
          .on('end', (ev) => {
            if (moved < 5) {
              const [mx, my] = d3.pointer(ev.sourceEvent, svg.node());
              const inv = proj.invert([mx, my]);
              if (inv && Number.isFinite(inv[0]) && Number.isFinite(inv[1]) && inv[1] >= -85 && inv[1] <= 85) {
                onSelectCoords(inv[1], inv[0]);
              }
            }
            dragStart = null;
          });
        svg.call(drag);

        svg.on('wheel.globe', (ev) => {
          ev.preventDefault();
          const factor = ev.deltaY < 0 ? 1.12 : 0.89;
          scaleRef.current = Math.max(125, Math.min(620, scaleRef.current * factor));
          renderGlobe();
        }, { passive: false });

        return () => {
          svg.interrupt('globe-fly');
          svg.on('.drag', null);
          svg.on('wheel.globe', null);
        };
      }, [worldGeo, station, visQuakes, visEonet, visHospitals, nearestQ, nearestE, plumeInfo, floodSummary, filters, resolvedMode, onSelectCoords, flyToCoords]);

      const topQuakes = (earthquakes || []).slice(0, 5);
      const eonetFloods = (eonetEvents || []).filter(e => e.categoryId === 'floods').slice(0, 5);
      const otherCals = (eonetEvents || []).filter(e => e.categoryId !== 'floods').slice(0, 6);
      const isDark = resolvedMode === 'dark';

      return (
        <div className="space-y-5">
          {/* In Dark Mode, dissolve the globe's bounding card so Earth floats directly in #07080C deep space */}
          <div className={isDark ? 'p-1 space-y-3 bg-transparent border-none shadow-none' : 'bento-card liquid-glass-card p-5 space-y-3'}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-bold text-[#1C1B19]">3D Orthographic Hazard Globe</h2>
                <p className="text-xs text-[#57534E]">7 Live Layers · Drag to spin · Scroll to zoom · Click surface to teleport &amp; reverse-geocode</p>
              </div>
              <button
                onClick={() => { scaleRef.current = 196; flyToCoords(station.lat, station.lon); }}
                className="glass-btn px-3 py-1 rounded-full text-xs font-semibold cursor-pointer"
              >
                Re-Center Globe
              </button>
            </div>

            <div className={`px-3.5 py-2 rounded-2xl text-xs border flex flex-wrap items-center justify-between gap-2 ${
              plumeInfo?.inPlume ? 'bg-[#FF331F]/12 border-[#FF331F]/40 text-[#991B1B]' : 'liquid-subtile text-[#1C1B19]'
            }`}>
              <span>
                <strong>Downwind Plume Cone:</strong>{' '}
                {plumeInfo?.inPlume
                  ? `STATION IN DOWNWIND CONE of ${plumeInfo.nearest.title} (${fmt.dist(plumeInfo.nearest.distKm, unitSystem)})`
                  : plumeInfo?.nearest ? `Clear of plume · Nearest source: ${plumeInfo.nearest.title} (${fmt.dist(plumeInfo.nearest.distKm, unitSystem)})` : 'No wildfire/volcano plume intersecting station'}
              </span>
              {plumeInfo?.windTo != null && <span className="font-mono-num text-[11px] text-[#57534E]">Wind → {Math.round(plumeInfo.windTo)}° {bearingToCompass(plumeInfo.windTo)}</span>}
            </div>

            {/* 7-Layer Filter Bar with Live Count Badges & Distinct Glyphs */}
            <div className="flex flex-wrap gap-1.5">
              {MAP_CATS.map(c => {
                const on = filters.includes(c.id);
                const cnt = layerCounts[c.id] ?? 0;
                return (
                  <button
                    key={c.id}
                    onClick={() => setFilters(prev => prev.includes(c.id) ? prev.filter(x => x !== c.id) : [...prev, c.id])}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer ${on ? 'nb-chromatic-pill' : 'glass-btn text-[#57534E]'}`}
                  >
                    <span className="text-[11px] leading-none" style={{ color: c.color }}>{c.glyph}</span>
                    <span>{c.label}</span>
                    <span className={`font-mono-num text-[11px] px-1.5 py-0.5 rounded-full ${on ? 'bg-white/15 text-white' : 'bg-black/10 text-[#57534E]'}`}>{cnt}</span>
                  </button>
                );
              })}
            </div>

            <div className={isDark
              ? 'relative rounded-2xl overflow-visible bg-transparent border-none'
              : 'relative rounded-2xl overflow-hidden border border-white/80 bg-gradient-to-b from-[#DDE8F3]/80 via-[#E9EEF2]/75 to-[#EFECE6]/80'
            }>
              <svg ref={svgRef} viewBox="0 0 920 450" className="w-full h-[330px] sm:h-[420px] block touch-none select-none cursor-grab active:cursor-grabbing" />
              {atlasOffline && !worldGeo && (
                <div className="frosted-popover absolute top-3 right-3 rounded-xl px-3 py-1.5 text-[11px] font-mono-num text-[#57534E]">
                  Offline — globe coastlines unavailable until next online sync
                </div>
              )}
              {hovered && !selected && (
                <div className="frosted-popover absolute top-3 left-3 max-w-xs rounded-2xl px-3.5 py-2.5 text-xs pointer-events-none">
                  <div className="font-mono-num text-[11px] font-bold uppercase text-[#FF331F]">
                    {hovered.kind === 'quake' ? `USGS M ${hovered.mag.toFixed(1)}` : hovered.kind === 'hospital' ? `OSM ${hovered.amenity.replace('_', ' ').toUpperCase()}` : hovered.categoryTitle}
                  </div>
                  <div className="font-bold text-[#1C1B19] truncate">{hovered.place || hovered.title || hovered.name}</div>
                  <div className="font-mono-num text-[11px] text-[#57534E]">{fmt.dist(hovered.distKm, unitSystem)} away · Click to inspect</div>
                </div>
              )}
              {selected && (
                <div className="frosted-popover absolute bottom-3 left-3 right-3 sm:right-auto sm:max-w-sm rounded-2xl p-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono-num text-[11px] font-bold uppercase text-[#FF331F]">
                        {selected.kind === 'quake'
                          ? `USGS M ${selected.mag.toFixed(1)} · ${formatRelativeAge(selected.time)}`
                          : selected.kind === 'hospital'
                          ? `OSM OVERPASS · ${selected.amenity.replace('_', ' ').toUpperCase()}`
                          : `NASA EONET · ${selected.categoryTitle} · ${formatRelativeAge(selected.date)}`}
                      </div>
                      <div className="font-bold text-[#1C1B19] mt-0.5">{selected.place || selected.title || selected.name}</div>
                      <div className="font-mono-num text-[11px] text-[#57534E] mt-0.5">
                        {fmt.dist(selected.distKm, unitSystem)} away {selected.depthKm != null ? `· Depth ${fmt.dist(selected.depthKm, unitSystem)}` : selected.compass ? `· Bearing ${selected.compass}` : ''}
                      </div>
                    </div>
                    <button onClick={() => setSelected(null)} className="text-[#57534E] font-bold px-1 cursor-pointer">✕</button>
                  </div>
                  <button
                    onClick={() => { onSelectCoords(selected.lat, selected.lon, selected.place || selected.title || selected.name); setSelected(null); }}
                    className="mt-2.5 px-3 py-1.5 rounded-full bg-[#111111] text-white text-[11px] font-bold cursor-pointer"
                  >
                    Fly &amp; Teleport Here ↗
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 3-Column Live Calamities Bullet-Point Panel */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="bento-card liquid-glass-card p-5">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="font-display font-bold text-sm text-[#1C1B19]">🌊 Floods (GloFAS + EONET)</h3>
                <span className="font-mono-num text-[11px] px-2 py-0.5 rounded-full bg-[#0EA5E9]/15 text-[#0369A1] font-bold">
                  {floodSummary?.z != null ? `${floodSummary.z >= 0 ? '+' : ''}${floodSummary.z.toFixed(1)}σ` : 'LIVE'}
                </span>
              </div>
              <div className="liquid-subtile p-3 text-xs mb-2.5">
                <div className="font-bold text-[#1C1B19]">Active Sector GloFAS Discharge</div>
                <div className="font-mono-num text-[#57534E] mt-1">
                  Live <strong className="text-[#1C1B19]">{floodSummary?.live != null ? `${floodSummary.live.toFixed(1)} m³/s` : '—'}</strong> · 30d Mean {floodSummary?.mean != null ? `${floodSummary.mean.toFixed(1)}` : '—'}
                </div>
              </div>
              <ul className="space-y-1.5 text-xs">
                {eonetFloods.length ? eonetFloods.map(ev => (
                  <li key={ev.id}>
                    <button onClick={() => { setSelected({ kind: 'eonet', ...ev }); flyToCoords(ev.lat, ev.lon); }} className="btn-multiline w-full text-left p-2 rounded-xl hover:bg-white/60 flex justify-between gap-2 cursor-pointer">
                      <span className="font-medium text-[#1C1B19] truncate">• {ev.title}</span>
                      <span className="font-mono-num text-[11px] text-[#57534E] shrink-0">{fmt.dist(ev.distKm, unitSystem)}</span>
                    </button>
                  </li>
                )) : <li className="text-[#57534E] px-2">No open NASA EONET flood events reported.</li>}
              </ul>
            </div>

            <div className="bento-card liquid-glass-card p-5">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="font-display font-bold text-sm text-[#1C1B19]">🔴 Earthquakes (USGS 24h)</h3>
                <span className="font-mono-num text-[11px] px-2 py-0.5 rounded-full bg-[#FF331F]/15 text-[#B91C1C] font-bold">{(earthquakes || []).length} M2.5+</span>
              </div>
              <ul className="space-y-1.5 text-xs">
                {topQuakes.length ? topQuakes.map(q => (
                  <li key={q.id}>
                    <button onClick={() => { setSelected({ kind: 'quake', ...q }); flyToCoords(q.lat, q.lon); }} className="btn-multiline w-full text-left p-2 rounded-xl hover:bg-white/60 cursor-pointer">
                      <div className="flex justify-between font-mono-num">
                        <span className="font-bold text-[#FF331F]">M {q.mag.toFixed(1)} · <span className="text-[#57534E] font-medium">{formatRelativeAge(q.time)}</span></span>
                        <span className="text-[11px] text-[#57534E]">{fmt.dist(q.distKm, unitSystem)} · D {fmt.dist(q.depthKm, unitSystem)}</span>
                      </div>
                      <div className="text-[#1C1B19] font-medium truncate mt-0.5">{q.place}</div>
                    </button>
                  </li>
                )) : <li className="text-[#57534E] px-2">Streaming USGS 24h feed...</li>}
              </ul>
            </div>

            <div className="bento-card liquid-glass-card p-5">
              <div className="flex items-center justify-between mb-2.5">
                <h3 className="font-display font-bold text-sm text-[#1C1B19]">🔥 Other Calamities (EONET)</h3>
                <span className="font-mono-num text-[11px] px-2 py-0.5 rounded-full bg-[#F97316]/15 text-[#C2410C] font-bold">{otherCals.length} ACTIVE</span>
              </div>
              <ul className="space-y-1.5 text-xs">
                {otherCals.length ? otherCals.map(ev => (
                  <li key={ev.id}>
                    <button onClick={() => { setSelected({ kind: 'eonet', ...ev }); flyToCoords(ev.lat, ev.lon); }} className="btn-multiline w-full text-left p-2 rounded-xl hover:bg-white/60 cursor-pointer">
                      <div className="flex justify-between font-mono-num text-[11px]">
                        <span className="font-bold uppercase text-[#C2410C]">{ev.categoryTitle} · {formatRelativeAge(ev.date)}</span>
                        <span className="text-[#57534E]">{fmt.dist(ev.distKm, unitSystem)}</span>
                      </div>
                      <div className="text-[#1C1B19] font-medium truncate mt-0.5">{ev.title}</div>
                    </button>
                  </li>
                )) : <li className="text-[#57534E] px-2">Streaming NASA EONET feed...</li>}
              </ul>
            </div>
          </div>
        </div>
      );
    }

    // =========================================================================
    // 9. MODALS: ARCHITECTURE (4 TABS), COMMUNITY BRIEF, ESP32 IOT, EMBED WIDGET
    // =========================================================================
    const ESP32_SKETCH = `// (! Not Boring) Hazards — ESP32 + BME280 + MQ-135 Sensor Fusion (115200 baud)
#include <Wire.h>
#include <Adafruit_BME280.h>
Adafruit_BME280 bme;
void setup() {
  Serial.begin(115200); Wire.begin(21, 22); bme.begin(0x76);
}
void loop() {
  int aqi = map(constrain(analogRead(34), 200, 3200), 200, 3200, 15, 300);
  Serial.printf("{\\"temp\\":%.1f,\\"hum\\":%.1f,\\"pres\\":%.1f,\\"aqi\\":%d}\\n",
    bme.readTemperature(), bme.readHumidity(), bme.readPressure()/100.0F, aqi);
  delay(2000);
}`;


export default GlobalHazardVectorMap;
