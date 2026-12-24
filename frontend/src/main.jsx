import React, { useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/themes.css';
import { calcMeanStd, calcStullWetBulb, calcZScore, fmt } from './engine/physics';

function StandaloneEmbedView({ params }) {
  const st = useMemo(() => {
    const cleanName = String(params.name || 'Paonta Sahib').replace(/[<>\\r\\n]/g, '').trim().slice(0, 60) || 'Paonta Sahib';
    const rawLat = Number.isFinite(params.lat) ? params.lat : 30.438;
    const rawLon = Number.isFinite(params.lon) ? params.lon : 77.6194;
    return { name: cleanName, lat: Math.max(-90, Math.min(90, rawLat)), lon: Math.max(-180, Math.min(180, rawLon)) };
  }, [params]);

  const [d, setD] = useState({ temp: null, hum: null, cape: null, usAqi: null, riverDischarge: null, floodZ: null });

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([
      fetch(`https://api.open-meteo.com/v1/forecast?latitude=${st.lat}&longitude=${st.lon}&current=temperature_2m,relative_humidity_2m,cape&timezone=auto`, { signal: ctrl.signal }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${st.lat}&longitude=${st.lon}&current=us_aqi&timezone=auto`, { signal: ctrl.signal }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`https://flood-api.open-meteo.com/v1/flood?latitude=${st.lat}&longitude=${st.lon}&daily=river_discharge&past_days=30&forecast_days=1`, { signal: ctrl.signal }).then(r => (r.ok ? r.json() : null)).catch(() => null)
    ]).then(([w, a, f]) => {
      if (ctrl.signal.aborted) return;
      const arr = (f?.daily?.river_discharge || []).filter(x => typeof x === 'number' && Number.isFinite(x));
      const curFlow = arr.length ? arr[arr.length - 1] : null;
      const fStats = calcMeanStd(arr.slice(0, Math.max(1, arr.length - 1)));
      setD({
        temp: w?.current?.temperature_2m ?? null,
        hum: w?.current?.relative_humidity_2m ?? null,
        cape: w?.current?.cape ?? null,
        usAqi: a?.current?.us_aqi ?? null,
        riverDischarge: curFlow,
        floodZ: calcZScore(curFlow, fStats.mean, fStats.std)
      });
    });
    return () => ctrl.abort();
  }, [st]);

  const wb = calcStullWetBulb(d.temp, d.hum);
  const dominant = (d.floodZ ?? 0) >= 2.2 ? 'FLOOD'
    : (d.cape ?? 0) >= 1800 ? 'STORM CAPE'
    : (d.usAqi ?? 0) >= 150 ? 'SMOKE AQI'
    : (wb ?? 0) >= 30.5 ? 'HEAT / WET-BULB'
    : 'NOMINAL';
  const unitSystem = params.unit === 'imperial' ? 'imperial' : 'metric';

  return (
    <div className="full-svh flex items-center justify-center p-4 relative overflow-x-clip">
      <div className="bento-card liquid-glass-card p-5 max-w-[420px] w-full space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-display font-bold text-sm text-[#1C1B19]">{st.name}</div>
            <div className="font-mono-num text-[11px] text-[#57534E]">{st.lat.toFixed(2)}°, {st.lon.toFixed(2)}°</div>
          </div>
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono-num font-bold bg-[#111111] text-white">{dominant}</span>
        </div>
        <div className="flex items-baseline justify-between">
          <div className="font-display text-4xl font-bold text-[#1C1B19]">{fmt.temp(d.temp, unitSystem)}</div>
          <div className="font-mono-num text-[11px] text-[#57534E] text-right">
            <div>Wet-Bulb <strong className="text-[#1C1B19]">{fmt.temp(wb, unitSystem)}</strong></div>
            <div>AQI <strong className="text-[#1C1B19]">{d.usAqi ?? '—'}</strong> · Flow <strong className="text-[#1C1B19]">{fmt.discharge(d.riverDischarge, unitSystem)}</strong></div>
          </div>
        </div>
      </div>
    </div>
  );
}

function RootRouter() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  if (params.get('embed') === 'widget') {
    return (
      <StandaloneEmbedView
        params={{
          lat: parseFloat(params.get('lat')),
          lon: parseFloat(params.get('lon')),
          name: params.get('name'),
          unit: params.get('unit')
        }}
      />
    );
  }
  return <App />;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootRouter />
  </React.StrictMode>
);
