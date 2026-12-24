import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PRESET_STATIONS,
  THEME_LIST,
  STORAGE_KEYS,
  PROTOCOL_STEPS,
  safeStore,
  copyTextSafe,
  fmt,
  calcMeanStd,
  calcZScore,
  calcStullWetBulb,
  calcSolarElevationDeg,
  calcPGV,
  calcPSLeadSec,
  calcDownwindPlume,
  destPoint,
  formatLocalIso,
  formatRelativeAge,
  urgencyCopy
} from './engine/physics';
import { audioSynth } from './engine/audioSynth';
import { iotBridge } from './engine/iotBridge';
import {
  fetchStage1,
  fetchStage2,
  fetchOfficialCapAlerts,
  fetchHistoricalMemory,
  saveOfflineSnapshot,
  loadOfflineSnapshot
} from './services/apiClient';
import CitizenSafetyBanner from './components/CitizenSafetyBanner';
import LivingSkyStage from './components/LivingSkyStage';
import TimelineScrubber from './components/TimelineScrubber';
import HistoricalMemoryCard from './components/HistoricalMemoryCard';
import SurvivalProtocol from './components/SurvivalProtocol';
import ThemeArchDrawer from './components/ThemeArchDrawer';

const ThreeTerrainView = lazy(() => import('./components/ThreeTerrainView'));
const GlobalHazardGlobe = lazy(() => import('./components/GlobalHazardGlobe'));

export default function App() {
  const isDemoMode = useMemo(() => new URLSearchParams(window.location.search).get('demo') === '1', []);
  const [showIntro, setShowIntro] = useState(() => isDemoMode || !safeStore.getLocal(STORAGE_KEYS.INTRO, null));
  const [station, setStation] = useState(PRESET_STATIONS[0]);
  const [view, setView] = useState('diorama');
  const [sceneMode, setSceneMode] = useState('A');
  const [skyFxOverride, setSkyFxOverride] = useState('auto');
  const [proMode, setProMode] = useState(isDemoMode);
  const [unitSystem, setUnitSystem] = useState(() => safeStore.getLocal(STORAGE_KEYS.UNIT, 'metric'));
  const [theme, setTheme] = useState(() => safeStore.getLocal(STORAGE_KEYS.THEME, 'liquid'));
  const [lumPref, setLumPref] = useState(() => safeStore.getLocal(STORAGE_KEYS.LUM, 'auto'));
  const [glassConfig, setGlassConfig] = useState({ blur: 22, rim: 0.8, sat: 210 });
  const [audioOn, setAudioOn] = useState(false);

  const [searchQ, setSearchQ] = useState('');
  const [searchHits, setSearchHits] = useState([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [geoOptIn, setGeoOptIn] = useState(false);

  const [presetsOpen, setPresetsOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [archOpen, setArchOpen] = useState(false);
  const [iotOpen, setIotOpen] = useState(false);
  const [wsUrl, setWsUrl] = useState('ws://192.168.1.50:81');
  const [iotReading, setIotReading] = useState(null);
  const [iotStatus, setIotStatus] = useState('Standby · Awaiting ESP32 Serial/BLE/WS');

  const [simMode, setSimMode] = useState(null);
  const [simSosPreview, setSimSosPreview] = useState(null);
  const [alertsOn, setAlertsOn] = useState(false);
  const [sosSirenOn, setSosSirenOn] = useState(false);
  const [sosStrobeOn, setSosStrobeOn] = useState(false);
  const [checkedSteps, setCheckedSteps] = useState({});
  const [toast, setToast] = useState(null);

  const [scrubDomain, setScrubDomain] = useState('weather');
  const [scrubIndex, setScrubIndex] = useState(168);
  const [scrubPlaying, setScrubPlaying] = useState(false);
  const [syncSec, setSyncSec] = useState(300);

  const [loading, setLoading] = useState(false);
  const [offlineSnapshot, setOfflineSnapshot] = useState(false);
  const [apiMeta, setApiMeta] = useState({ via: 'Edge', ms: null });
  const [capAlerts, setCapAlerts] = useState([]);
  const [historyData, setHistoryData] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRadius, setHistoryRadius] = useState(150);

  const [tel, setTel] = useState({
    weather: null, aqi: null, era5: null, flood: null,
    marine: { hasWaves: false, waveHeight: null },
    kp: { kp: null, history: [] }, quakes24h: [], quakes30d: [],
    eonet: [], facilities: [], slopeDeg: null, liveIdx: 168, floodTodayIdx: 30
  });

  const abortRef = useRef(null);
  const lastAlertKeyRef = useRef('');

  const notify = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(prev => (prev === msg ? null : prev)), 3500);
  }, []);

  // Load all telemetry (Stage 1 + Stage 2 + Official CAP Alerts)
  const loadStationTelemetry = useCallback(async (target) => {
    if (abortRef.current) abortRef.current.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    setOfflineSnapshot(false);

    try {
      const s1 = await fetchStage1(target, ctrl.signal);
      const hTimes = s1.weather?.hourly?.time || [];
      const curTime = s1.weather?.current?.time || '';
      let liveIdx = Math.floor(hTimes.length / 2);
      if (hTimes.length && curTime) {
        const exact = hTimes.findIndex(t => t.startsWith(curTime.slice(0, 13)));
        if (exact >= 0) liveIdx = exact;
      }
      if (s1.ok) {
        setApiMeta({ via: s1.via, ms: s1.ms });
        setTel(prev => ({ ...prev, weather: s1.weather || prev.weather, aqi: s1.aqi || prev.aqi, liveIdx }));
        setScrubIndex(liveIdx);
      }
      setLoading(false);

      const [s2, cap] = await Promise.all([
        fetchStage2(target, curTime, ctrl.signal),
        fetchOfficialCapAlerts(target, ctrl.signal)
      ]);
      if (ctrl.signal.aborted) return;

      if (!s1.ok && !s2.ok) {
        const snap = loadOfflineSnapshot();
        if (snap?.payload) {
          setTel(snap.payload);
          setOfflineSnapshot(true);
          notify('Offline — serving cached telemetry snapshot');
        }
        return;
      }

      setCapAlerts(cap?.alerts || []);
      setTel(prev => {
        const merged = { ...prev, ...s2, liveIdx };
        saveOfflineSnapshot(target, merged);
        return merged;
      });
    } catch (e) {
      if (e?.name !== 'AbortError') setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadStationTelemetry(station);
    return () => { if (abortRef.current) abortRef.current.abort(); };
  }, [station, loadStationTelemetry]);

  // Historical Disaster & Accident Memory Layer
  useEffect(() => {
    const ctrl = new AbortController();
    setHistoryLoading(true);
    fetchHistoricalMemory(station, historyRadius, ctrl.signal)
      .then(data => { if (!ctrl.signal.aborted) setHistoryData(data); })
      .catch(() => {})
      .finally(() => { if (!ctrl.signal.aborted) setHistoryLoading(false); });
    return () => ctrl.abort();
  }, [station, historyRadius]);

  // Decoupled 5-minute Auto-Sync
  useEffect(() => {
    const iv = setInterval(() => {
      if (!document.hidden) setSyncSec(s => (s <= 0 ? 0 : s - 1));
    }, 1000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    if (syncSec === 0) {
      setSyncSec(300);
      loadStationTelemetry(station);
    }
  }, [syncSec, station, loadStationTelemetry]);

  // Autocomplete Search
  useEffect(() => {
    const q = searchQ.trim();
    if (q.length < 2) { setSearchHits([]); return; }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`, { signal: ctrl.signal });
        if (r.ok) {
          const d = await r.json();
          setSearchHits(d.results || []);
          setSearchOpen(true);
        }
      } catch {}
    }, 220);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [searchQ]);

  const scrubSeries = useMemo(() => {
    const hw = tel.weather?.hourly;
    const hf = tel.flood?.daily;
    if (scrubDomain === 'flood' && hf?.time) return hf.time.map((t, i) => ({ time: t, value: hf.river_discharge?.[i] ?? 0 }));
    if (!hw?.time) return [{ time: new Date().toISOString(), value: 0 }];
    const k = { weather: 'temperature_2m', cape: 'cape', pressure: 'pressure_msl', vpd: 'vapour_pressure_deficit' }[scrubDomain];
    return hw.time.map((t, i) => ({ time: t, value: hw[k]?.[i] ?? 0 }));
  }, [tel.weather, tel.flood, scrubDomain]);

  useEffect(() => {
    if (!scrubPlaying) return;
    const iv = setInterval(() => setScrubIndex(i => (i + 1) % Math.max(1, scrubSeries.length)), 260);
    return () => clearInterval(iv);
  }, [scrubPlaying, scrubSeries.length]);

  // Synthesize effective telemetry & physics
  const eff = useMemo(() => {
    const wCur = tel.weather?.current || {};
    const wH = tel.weather?.hourly || {};
    const aCur = tel.aqi?.current || {};
    const fD = tel.flood?.daily || {};
    const eraH = tel.era5?.hourly || {};

    const safeIdx = Math.max(0, Math.min(scrubSeries.length - 1, scrubIndex));
    const isLive = scrubDomain === 'flood' ? safeIdx === tel.floodTodayIdx : safeIdx === tel.liveIdx;
    const hIdx = scrubDomain === 'flood' ? tel.liveIdx : Math.max(0, Math.min((wH.time?.length || 1) - 1, safeIdx));
    const useLive = isLive && !simMode;

    let temp = useLive ? (wCur.temperature_2m ?? wH.temperature_2m?.[hIdx] ?? null) : (wH.temperature_2m?.[hIdx] ?? null);
    let hum = useLive ? (wCur.relative_humidity_2m ?? wH.relative_humidity_2m?.[hIdx] ?? null) : (wH.relative_humidity_2m?.[hIdx] ?? null);
    let pres = useLive ? (wCur.pressure_msl ?? wH.pressure_msl?.[hIdx] ?? null) : (wH.pressure_msl?.[hIdx] ?? null);
    let windSpeed = useLive ? (wCur.wind_speed_10m ?? 0) : (wH.wind_speed_10m?.[hIdx] ?? 0);
    let windDir = useLive ? (wCur.wind_direction_10m ?? 0) : (wH.wind_direction_10m?.[hIdx] ?? 0);
    let precip = useLive ? (wCur.precipitation ?? 0) : (wH.precipitation?.[hIdx] ?? 0);
    let weatherCode = useLive ? (wCur.weather_code ?? 0) : (wH.weather_code?.[hIdx] ?? 0);
    let cape = wH.cape?.[hIdx] ?? wCur.cape ?? 0;
    let vpd = wH.vapour_pressure_deficit?.[hIdx] ?? wCur.vapour_pressure_deficit ?? 0;
    let soil = wH.soil_moisture_0_to_7cm?.[hIdx] ?? null;
    let usAqi = aCur.us_aqi ?? null;
    let pm25 = aCur.pm2_5 ?? null;

    if (iotReading && !simMode) {
      if (iotReading.temp != null) temp = iotReading.temp;
      if (iotReading.hum != null) hum = iotReading.hum;
      if (iotReading.pres != null) pres = iotReading.pres;
      if (iotReading.aqi != null) usAqi = iotReading.aqi;
    }

    const pArr = wH.pressure_msl || [];
    const dp3h = pArr[hIdx] != null && pArr[Math.max(0, hIdx - 3)] != null ? pArr[hIdx] - pArr[Math.max(0, hIdx - 3)] : 0;

    const fArr = (fD.river_discharge || []).filter(x => typeof x === 'number');
    const fStats = calcMeanStd(fArr.slice(0, 30));
    let riverDischarge = scrubDomain === 'flood' ? scrubSeries[safeIdx]?.value : (fD.river_discharge?.[tel.floodTodayIdx] ?? fArr[fArr.length - 1] ?? null);

    const rain7d = (wH.precipitation || []).slice(Math.max(0, tel.liveIdx - 168), tel.liveIdx + 1).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
    const soilSatPct = soil != null ? Math.min(100, Math.round((soil / 0.45) * 100)) : null;
    const slopeDeg = tel.slopeDeg;
    const slopeMult = slopeDeg != null ? (slopeDeg >= 20 ? 1.5 : slopeDeg >= 10 ? 1.2 : slopeDeg >= 4 ? 0.95 : 0.55) : 0.85;
    const slopeScore = ((soilSatPct ?? 20) * 0.45 + Math.min(100, rain7d * 0.7) * 0.55) * slopeMult;
    const slopeLevel = slopeScore >= 62 ? 'HIGH' : slopeScore >= 32 ? 'MODERATE' : 'LOW';

    const eraT = calcMeanStd(eraH.temperature_2m);
    const zTemp = calcZScore(temp, eraT.mean, eraT.std);
    let zFlood = calcZScore(riverDischarge, fStats.mean, fStats.std);

    let nearestQuake = tel.quakes24h[0] || tel.quakes30d[0] || null;
    let plumeInfo = calcDownwindPlume(station, tel.eonet, windDir, windSpeed);

    let simLabel = null;
    if (simMode === 'quake') {
      simLabel = 'M 6.2 Himalayan Earthquake (48 km NE)';
      nearestQuake = { id: 'sim_q', mag: 6.2, place: '48 km NE · Himalayan Thrust (SIM)', time: Date.now() - 25000, lat: station.lat + 0.3, lon: station.lon + 0.3, depthKm: 12, distKm: 48 };
    } else if (simMode === 'flood') {
      simLabel = 'Yamuna Flash Flood Surge (+3.4σ)';
      riverDischarge = (fStats.mean || 180) + 3.4 * (fStats.std || 45);
      zFlood = 3.4;
      precip = 26.5;
    } else if (simMode === 'supercell') {
      simLabel = 'Supercell CAPE 2400 + Wildfire Smoke AQI 185';
      cape = 2400;
      usAqi = 185;
      pm25 = 112;
      windSpeed = 62;
      precip = 14;
      const src = destPoint(station.lat, station.lon, windDir, 32);
      plumeInfo = { inPlume: true, nearest: { title: 'Simulated Ridge Wildfire', distKm: 32, lon: src[0], lat: src[1] }, windTo: (windDir + 180) % 360 };
    }

    const wetBulb = calcStullWetBulb(temp, hum);
    const pgv = nearestQuake ? calcPGV(nearestQuake.mag, nearestQuake.distKm, nearestQuake.depthKm) : 0;
    const psLead = nearestQuake ? calcPSLeadSec(nearestQuake.distKm, nearestQuake.depthKm) : 0;
    const quake24h = Boolean(nearestQuake && Date.now() - nearestQuake.time <= 86400000);
    const hasSeismicAlert = simMode === 'quake' || (quake24h && nearestQuake.mag >= 4.5 && nearestQuake.distKm <= 250);
    const floodRatio = riverDischarge != null && fStats.mean ? riverDischarge / Math.max(1, fStats.mean) : 0.4;

    let dominant = 'NOMINAL', severity = 'nominal';
    if (hasSeismicAlert) { dominant = 'SEISMIC'; severity = 'severe'; }
    else if (simMode === 'flood' || (zFlood ?? 0) >= 2.2) { dominant = 'FLOOD'; severity = 'severe'; }
    else if (simMode === 'supercell' || cape >= 1800) { dominant = 'STORM CAPE'; severity = 'severe'; }
    else if ((usAqi ?? 0) >= 150) { dominant = 'SMOKE AQI'; severity = 'severe'; }
    else if ((wetBulb ?? 0) >= 30.5) { dominant = 'HEAT / WET-BULB'; severity = 'severe'; }
    else if (dp3h <= -3) { dominant = 'STORM CAPE'; severity = 'elevated'; }
    else if ((usAqi ?? 0) >= 100) { dominant = 'SMOKE AQI'; severity = 'elevated'; }
    else if ((tel.kp.kp ?? 0) >= 5) { dominant = 'SOLAR STORM'; severity = 'elevated'; }

    const activeTimeIso = useLive ? (wCur.time || '') : (scrubSeries[safeIdx]?.time || wCur.time || '');
    let activeUtcDate = new Date();
    if (activeTimeIso.length >= 16) {
      const m = activeTimeIso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
      if (m) {
        const offsetSec = Number.isFinite(tel.weather?.utc_offset_seconds) ? tel.weather.utc_offset_seconds : 0;
        const localMs = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
        activeUtcDate = new Date(localMs - offsetSec * 1000);
      }
    }
    const solarElev = calcSolarElevationDeg(station.lat, station.lon, activeUtcDate);
    const isNight = solarElev != null ? solarElev < -0.833 : false;
    const isGolden = solarElev != null ? solarElev >= -4 && solarElev <= 6 : false;

    return {
      temp, hum, pres, dp3h, windSpeed, windDir, precip, weatherCode, cape, vpd,
      usAqi, pm25, riverDischarge, floodMean: fStats.mean, floodRatio, soilSatPct,
      slopeDeg, slopeLevel, zTemp, zFlood, nearestQuake, plumeInfo, wetBulb, pgv, psLead,
      dominant, severity, simLabel, isLive, isNight, isGolden, solarElev,
      obsTz: tel.weather?.timezone_abbreviation || '',
      obsHHMM: wCur.time ? wCur.time.slice(11, 16) : '—'
    };
  }, [tel, scrubSeries, scrubIndex, scrubDomain, station, simMode, iotReading]);

  const resolvedMode = useMemo(() => {
    if (lumPref === 'light' || lumPref === 'dark') return lumPref;
    return skyFxOverride === 'night' || (skyFxOverride === 'auto' && eff.isNight) ? 'dark' : 'light';
  }, [lumPref, eff.isNight, skyFxOverride]);

  useEffect(() => {
    safeStore.setLocal(STORAGE_KEYS.THEME, theme);
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    safeStore.setLocal(STORAGE_KEYS.LUM, lumPref);
    document.documentElement.dataset.mode = resolvedMode;
    const meta = document.getElementById('meta-theme-color');
    if (meta) {
      const lightHex = { liquid: '#F7F4EE', metamorphic: '#E8E2D9', neoswiss: '#FFFFFF', eink: '#F3EFE6' }[theme] || '#F7F4EE';
      const darkHex = { liquid: '#07090E', metamorphic: '#15161A', neoswiss: '#000000', eink: '#161614' }[theme] || '#07090E';
      meta.setAttribute('content', resolvedMode === 'dark' ? darkHex : lightHex);
    }
  }, [lumPref, resolvedMode, theme]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--glass-blur', `${glassConfig.blur}px`);
    root.style.setProperty('--glass-rim', `${glassConfig.rim.toFixed(2)}`);
    root.style.setProperty('--glass-sat', `${glassConfig.sat}%`);
  }, [glassConfig]);

  useEffect(() => { safeStore.setLocal(STORAGE_KEYS.UNIT, unitSystem); }, [unitSystem]);
  useEffect(() => { audioSynth.muted = !audioOn; }, [audioOn]);

  // Real Browser Hazard Alerts on live escalation
  useEffect(() => {
    if (!alertsOn || simMode) return;
    if (eff.severity !== 'elevated' && eff.severity !== 'severe') return;
    const key = `${station.id}:${eff.dominant}:${eff.severity}`;
    if (lastAlertKeyRef.current === key) return;
    lastAlertKeyRef.current = key;
    const title = `${eff.severity.toUpperCase()} HAZARD · ${station.name}`;
    const body = `${eff.dominant} detected — open (! Not Boring) Hazards for survival steps.`;
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification(title, { body }); } catch { notify(`${title}: ${eff.dominant}`); }
    } else {
      notify(`${title}: ${eff.dominant}`);
    }
  }, [alertsOn, simMode, eff.dominant, eff.severity, station.id, station.name, notify]);

  const protocolSteps = PROTOCOL_STEPS[eff.dominant] || PROTOCOL_STEPS.NOMINAL;

  const handleShareSOS = async () => {
    const h = tel.facilities[0];
    const url = h ? `https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lon}` : `https://www.google.com/maps/search/hospital/@${station.lat},${station.lon},13z`;
    const txt = `[SOS · (! Not Boring) Hazards]\nStation: ${station.name} (${station.lat.toFixed(4)}, ${station.lon.toFixed(4)})\nStatus: ${eff.dominant}\nTemp: ${fmt.temp(eff.temp, unitSystem)} · Wet-Bulb: ${fmt.temp(eff.wetBulb, unitSystem)} · AQI: ${eff.usAqi ?? '—'}\nNearest Hospital: ${h ? h.name : 'Google Maps'} — ${url}`;
    if (simMode) {
      setSimSosPreview(txt);
      notify('Simulation Mode — Live SOS broadcast disabled');
      return;
    }
    if (navigator.share) { try { await navigator.share({ title: 'SOS Beacon', text: txt }); return; } catch {} }
    copyTextSafe(txt, () => notify('SOS Beacon copied to clipboard'));
  };

  const handleExportSitrep = () => {
    const top3 = tel.facilities.slice(0, 3);
    const body = [
      `(! NOT BORING) HAZARDS — SITUATION REPORT (SITREP)`,
      `Generated: ${new Date().toISOString()}`,
      `Mode: ${simMode ? `SIMULATION (${eff.simLabel})` : 'LIVE TELEMETRY'}`,
      `Station: ${station.name} (${station.lat.toFixed(4)}, ${station.lon.toFixed(4)})`,
      `Dominant Status: ${eff.dominant} [${eff.severity.toUpperCase()}]`,
      `Temp: ${fmt.temp(eff.temp, unitSystem)} · Wet-Bulb: ${fmt.temp(eff.wetBulb, unitSystem)} · MSL: ${eff.pres ?? '—'} hPa`,
      `AQI: ${eff.usAqi ?? '—'} · Flood: ${fmt.discharge(eff.riverDischarge, unitSystem)} · Slope: ${eff.slopeLevel}${eff.slopeDeg != null ? ` (${eff.slopeDeg.toFixed(1)}°)` : ''}`,
      `\nOFFICIAL CAP ALERTS: ${capAlerts.length ? capAlerts.map(a => `${a.source}: ${a.headline}`).join(' | ') : 'None active'}`,
      `\nNEAREST 3 HOSPITALS:`,
      ...(top3.length ? top3.map((h, i) => `${i + 1}. ${h.name} (${fmt.dist(h.distKm, unitSystem)} ${h.compass})`) : ['None within 15 km']),
      `\nSURVIVAL PROTOCOL:`, ...protocolSteps.map((s, i) => `${i + 1}. ${s}`)
    ].join('\n');
    const blob = new Blob([body], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `SITREP_${station.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify('Exported SITREP.txt');
  };

  const handleGPS = () => {
    if (!navigator.geolocation) { setGeoOptIn(true); return; }
    navigator.geolocation.getCurrentPosition(
      p => {
        setGeoOptIn(false);
        setStation({ id: `gps_${p.coords.latitude.toFixed(2)}`, name: `${p.coords.latitude.toFixed(2)}°, ${p.coords.longitude.toFixed(2)}°`, region: 'GPS Coordinates', country: '', lat: p.coords.latitude, lon: p.coords.longitude });
        notify('Locked to GPS coordinates');
      },
      () => setGeoOptIn(true),
      { timeout: 5000 }
    );
  };

  const runIpFallback = async () => {
    setGeoOptIn(false);
    try {
      const r = await fetch('https://get.geojs.io/v1/ip/geo.json');
      if (r.ok) {
        const d = await r.json();
        const lat = parseFloat(d.latitude), lon = parseFloat(d.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          setStation({ id: `ip_${lat.toFixed(2)}`, name: d.city || 'Detected City', region: [d.region, d.country_code].filter(Boolean).join(', '), country: d.country_code || '', lat, lon });
          notify(`Located via IP: ${d.city || 'Detected'}`);
        }
      }
    } catch { notify('IP geolocation unavailable'); }
  };

  const toggleSiren = () => {
    if (sosSirenOn) { audioSynth.stopSOS(); setSosSirenOn(false); setSosStrobeOn(false); }
    else { audioSynth.startSOS(); setSosSirenOn(true); }
  };

  return (
    <div className="full-svh flex flex-col relative overflow-x-clip">
      <div className={`liquid-world-backdrop ${eff.severity === 'severe' || simMode ? 'severe-glow' : ''}`} aria-hidden="true">
        <div className="sky-bleed-layer" />
        <div className="aurora-orb orb-1" /><div className="aurora-orb orb-2" />
        <div className="aurora-orb orb-3" /><div className="aurora-orb orb-4" />
      </div>

      {showIntro && (
        <div
          role="button"
          tabIndex={0}
          aria-label="Enter Not Boring Hazards"
          onClick={() => { safeStore.setLocal(STORAGE_KEYS.INTRO, '1'); setShowIntro(false); }}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { safeStore.setLocal(STORAGE_KEYS.INTRO, '1'); setShowIntro(false); } }}
          className="fixed inset-0 overlay-svh fade-group z-[120] flex flex-col items-center justify-center p-6 cursor-pointer select-none"
          style={{ background: 'var(--surface-canvas, #F7F4EE)' }}
        >
          <div className="bento-card liquid-glass-card has-ear p-10 max-w-lg w-full text-center flex flex-col items-center gap-4">
            <div className="matte-sphere-red w-20 h-20 rounded-full flex items-center justify-center">
              <span className="font-display text-white text-4xl font-bold">!</span>
            </div>
            <h1 className="font-display text-3xl font-bold text-[#1C1B19]">(! Not Boring) Hazards</h1>
            <p className="text-sm text-[#57534E]">Live Environmental Telemetry · Official CAP Alerts · Historical Disaster Memory</p>
            <div className="font-mono-num text-xs font-bold uppercase tracking-widest text-[#57534E] animate-pulse">Click anywhere to enter</div>
          </div>
          <div className="fixed bottom-6 right-7 glass-btn px-3.5 py-1.5 rounded-full text-xs font-mono-num text-[#57534E]">
            made by - <span className="font-bold text-[#1C1B19]">Manan</span>
          </div>
        </div>
      )}

      {sosStrobeOn && (
        <div onClick={() => setSosStrobeOn(false)} className="fixed inset-0 overlay-svh z-[130] bg-white animate-pulse flex items-center justify-center cursor-pointer">
          <div className="px-6 py-3 rounded-full bg-[#FF331F] text-white font-display font-bold text-lg">TAP TO STOP SOS STROBE</div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[125] nb-chromatic-pill px-4 py-2 rounded-full text-xs font-semibold shadow-xl max-w-[calc(100vw-2rem)] truncate">
          {toast}
        </div>
      )}

      {simMode && (
        <div className="sticky top-0 z-[90] bg-[#FF331F] text-white px-4 py-2.5 shadow-lg">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num font-bold">
            <span>⚡ [SIMULATION MODE — {eff.simLabel}]</span>
            <button onClick={() => setSimMode(null)} className="px-3 py-1 rounded-full bg-white text-[#1C1B19] font-bold cursor-pointer">
              RETURN TO LIVE ✕
            </button>
          </div>
        </div>
      )}

      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3 pb-24 flex-1 flex flex-col gap-5">
        <header className="bento-card liquid-glass-card px-4 py-2.5 relative z-[60] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="matte-sphere-red w-9 h-9 rounded-full flex items-center justify-center shrink-0">
              <span className="font-display text-white text-lg font-bold">!</span>
            </div>
            <span className="font-display font-bold text-lg text-[#1C1B19]">(! Not Boring) Hazards</span>
            <span className="px-2.5 py-0.5 rounded-full bg-[#1C1B19] text-white text-xs font-semibold">
              {station.name}
            </span>
            <span className="px-2.5 py-0.5 rounded-full liquid-subtile font-mono-num text-[11px] font-bold text-[#1C1B19]">
              {offlineSnapshot ? '[OFFLINE SNAPSHOT]' : `VERIFIED · ${eff.obsHHMM} ${eff.obsTz}`}
            </span>
          </div>

          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <input
              type="text"
              value={searchQ}
              onChange={e => setSearchQ(e.target.value)}
              onFocus={() => searchHits.length > 0 && setSearchOpen(true)}
              placeholder="Search any city..."
              className="w-full px-3.5 py-1.5 rounded-full bg-white/65 border border-black/10 text-xs text-[#1C1B19] placeholder-[#57534E]"
            />
            {searchOpen && searchHits.length > 0 && (
              <div className="frosted-popover absolute left-0 right-0 top-10 rounded-2xl p-1.5 space-y-1 z-[100]">
                {searchHits.map(r => (
                  <button
                    key={r.id}
                    onClick={() => {
                      setStation({ id: `geo_${r.id}`, name: r.name, region: [r.admin1, r.country_code].filter(Boolean).join(', '), country: r.country_code || '', lat: r.latitude, lon: r.longitude });
                      setSearchQ('');
                      setSearchOpen(false);
                    }}
                    className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-black/5 text-xs text-[#1C1B19] flex justify-between cursor-pointer"
                  >
                    <span className="font-bold">{r.name}</span>
                    <span className="text-[#57534E]">{r.country_code}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="nb-glass-capsule-light rounded-full p-1 flex items-center gap-1">
            {[
              ['diorama', '◉ Live'],
              ['analytics', '⊞ Grid'],
              ['map', '⊕ Globe']
            ].map(([id, label]) => (
              <button key={id} onClick={() => setView(id)} className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${view === id ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}>
                {label}
              </button>
            ))}
          </div>
        </header>

        {geoOptIn && (
          <div className="bento-card liquid-glass-card px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-[#1C1B19]">📍 GPS unavailable — estimate your city from IP via GeoJS?</span>
            <div className="flex gap-2">
              <button onClick={runIpFallback} className="px-3 py-1 rounded-full nb-chromatic-pill text-[11px] font-bold cursor-pointer">Allow</button>
              <button onClick={() => setGeoOptIn(false)} className="glass-btn px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer">Dismiss</button>
            </div>
          </div>
        )}

        <main className="relative z-10 flex-1 flex flex-col gap-5">
          <CitizenSafetyBanner
            station={station}
            eff={eff}
            kp={tel.kp.kp}
            unitSystem={unitSystem}
            capAlerts={capAlerts}
            proMode={proMode}
            onTogglePro={() => setProMode(p => !p)}
            onJumpToProtocol={() => {
              if (view !== 'diorama') setView('diorama');
              setTimeout(() => document.getElementById('survival-protocol')?.scrollIntoView({ behavior: 'smooth' }), 60);
            }}
          />

          {view === 'diorama' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                <div className="bento-card liquid-glass-card has-ear lg:col-span-7 min-w-0 p-5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="nb-glass-capsule-light rounded-full p-1 flex gap-1">
                      <button onClick={() => setSceneMode('A')} className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${sceneMode === 'A' ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}>SCENE A · SKY</button>
                      <button onClick={() => setSceneMode('B')} className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${sceneMode === 'B' ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}>SCENE B · TERRAIN</button>
                    </div>
                    <span className="font-mono-num text-[11px] text-[#57534E]">{loading ? 'Syncing…' : apiMeta.via}</span>
                  </div>
                  <div className="h-[300px] sm:h-[340px] w-full">
                    {sceneMode === 'A' ? (
                      <LivingSkyStage activeSlice={eff} airData={tel.aqi} kpData={tel.kp} unitSystem={unitSystem} fxOverride={skyFxOverride} onFxOverride={setSkyFxOverride} />
                    ) : (
                      <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-xs font-mono-num text-[#57534E]">Loading 3D Terrain…</div>}>
                        <ThreeTerrainView seismicData={{ nearest: eff.nearestQuake }} marineData={tel.marine} activeSlice={eff} />
                      </Suspense>
                    )}
                  </div>
                </div>

                <div className="bento-card liquid-glass-card lg:col-span-5 min-w-0 p-5 flex flex-col justify-between gap-3">
                  <div>
                    <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">LIVE SECTOR SUMMARY</div>
                    <h2 className="font-display text-2xl font-bold text-[#1C1B19] mt-0.5">{station.name}</h2>
                    <div className="text-xs text-[#57534E]">{station.region} · {station.lat.toFixed(2)}°, {station.lon.toFixed(2)}°</div>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="liquid-subtile rounded-2xl p-3">
                      <div className="font-mono-num text-[11px] text-[#57534E]">WET-BULB</div>
                      <div className="font-display text-xl font-bold text-[#1C1B19]">{fmt.temp(eff.wetBulb, unitSystem)}</div>
                    </div>
                    <div className="liquid-subtile rounded-2xl p-3">
                      <div className="font-mono-num text-[11px] text-[#57534E]">AIR QUALITY</div>
                      <div className="font-display text-xl font-bold text-[#1C1B19]">{eff.usAqi ?? '—'} AQI</div>
                    </div>
                    <div className="liquid-subtile rounded-2xl p-3">
                      <div className="font-mono-num text-[11px] text-[#57534E]">RIVER FLOW</div>
                      <div className="font-display text-xl font-bold text-[#1C1B19]">{fmt.discharge(eff.riverDischarge, unitSystem)}</div>
                    </div>
                    <div className="liquid-subtile rounded-2xl p-3">
                      <div className="font-mono-num text-[11px] text-[#57534E]">DEM SLOPE</div>
                      <div className="font-display text-xl font-bold text-[#1C1B19]">{eff.slopeDeg != null ? `${eff.slopeDeg.toFixed(1)}°` : eff.slopeLevel}</div>
                    </div>
                  </div>
                  {proMode && (
                    <div className="liquid-subtile rounded-2xl p-3 font-mono-num text-[11px] text-[#57534E] space-y-1">
                      <div>PGV: <strong className="text-[#1C1B19]">{eff.pgv.toFixed(2)} cm/s</strong> · P→S Lead: <strong className="text-[#1C1B19]">{eff.psLead.toFixed(1)}s</strong></div>
                      <div>CAPE: <strong className="text-[#1C1B19]">{Math.round(eff.cape ?? 0)} J/kg</strong> · VPD: <strong className="text-[#1C1B19]">{(eff.vpd ?? 0).toFixed(2)} kPa</strong> · 5-Yr Z: <strong className="text-[#1C1B19]">{eff.zTemp != null ? `${eff.zTemp.toFixed(2)}σ` : '—'}</strong></div>
                    </div>
                  )}
                </div>
              </div>

              <TimelineScrubber
                domain={scrubDomain}
                onDomainChange={d => { setScrubDomain(d); setScrubIndex(d === 'flood' ? tel.floodTodayIdx : tel.liveIdx); }}
                series={scrubSeries}
                index={scrubIndex}
                isLive={eff.isLive}
                obsLabel={eff.obsHHMM}
                obsTz={eff.obsTz}
                onResetLive={() => setScrubIndex(scrubDomain === 'flood' ? tel.floodTodayIdx : tel.liveIdx)}
                onIndexChange={setScrubIndex}
                isPlaying={scrubPlaying}
                onTogglePlay={() => setScrubPlaying(p => !p)}
                unitSystem={unitSystem}
              />

              <HistoricalMemoryCard
                station={station}
                history={historyData}
                loading={historyLoading}
                radiusKm={historyRadius}
                onRadiusChange={setHistoryRadius}
                unitSystem={unitSystem}
              />

              <SurvivalProtocol
                eff={eff}
                protocolSteps={protocolSteps}
                checkedSteps={checkedSteps}
                onToggleStep={(k, v) => setCheckedSteps(p => ({ ...p, [k]: v }))}
                sosSirenOn={sosSirenOn}
                onToggleSiren={toggleSiren}
                onToggleStrobe={() => { if (!sosSirenOn) toggleSiren(); setSosStrobeOn(s => !s); }}
                facilities={tel.facilities}
                unitSystem={unitSystem}
              />
            </div>
          )}

          {view === 'analytics' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {[
                { title: 'Temperature & Wet-Bulb', val: fmt.temp(eff.temp, unitSystem), sub: `Wet-Bulb ${fmt.temp(eff.wetBulb, unitSystem)} · RH ${eff.hum ?? '—'}%`, status: (eff.wetBulb ?? 0) >= 30 ? 'DANGER' : (eff.wetBulb ?? 0) >= 27 ? 'ELEVATED' : 'SAFE' },
                { title: 'Seismic PGV & P/S Lead', val: `${eff.pgv.toFixed(2)} cm/s`, sub: eff.nearestQuake ? `M ${eff.nearestQuake.mag.toFixed(1)} (${formatRelativeAge(eff.nearestQuake.time)}) · Δt ${eff.psLead.toFixed(1)}s` : 'No recent quake', status: eff.pgv >= 15 ? 'DANGER' : eff.pgv >= 1 ? 'ELEVATED' : 'SAFE' },
                { title: 'Copernicus GloFAS Flood', val: fmt.discharge(eff.riverDischarge, unitSystem), sub: `30d Mean ${fmt.discharge(eff.floodMean, unitSystem)} · Z ${eff.zFlood != null ? `${eff.zFlood.toFixed(1)}σ` : '—'}`, status: (eff.zFlood ?? 0) >= 2 ? 'DANGER' : (eff.zFlood ?? 0) >= 1.5 ? 'ELEVATED' : 'SAFE' },
                { title: 'Air Quality & Smoke', val: `${eff.usAqi ?? '—'} AQI`, sub: `PM2.5 ${eff.pm25 != null ? `${eff.pm25.toFixed(1)} µg/m³` : '—'} · VPD ${(eff.vpd ?? 0).toFixed(2)} kPa`, status: (eff.usAqi ?? 0) > 150 ? 'DANGER' : (eff.usAqi ?? 0) > 100 ? 'ELEVATED' : 'SAFE' },
                { title: 'Barometric MSL & CAPE', val: `${eff.pres != null ? eff.pres.toFixed(1) : '—'} hPa`, sub: `3h dP/dt ${eff.dp3h >= 0 ? '+' : ''}${eff.dp3h.toFixed(2)} · CAPE ${Math.round(eff.cape ?? 0)} J/kg`, status: eff.dp3h <= -3 || eff.cape >= 1800 ? 'DANGER' : eff.cape >= 1000 ? 'ELEVATED' : 'SAFE' },
                { title: 'NOAA Kp & DEM Slope', val: Number.isFinite(tel.kp.kp) ? `${tel.kp.kp.toFixed(1)} Kp` : '—', sub: `Slope ${eff.slopeLevel}${eff.slopeDeg != null ? ` (${eff.slopeDeg.toFixed(1)}°)` : ''} · Soil Sat ${eff.soilSatPct ?? '—'}%`, status: (tel.kp.kp ?? 0) >= 5 || eff.slopeLevel === 'HIGH' ? 'DANGER' : eff.slopeLevel === 'MODERATE' ? 'MODERATE' : 'SAFE' }
              ].map(c => (
                <div key={c.title} className="bento-card liquid-glass-card p-5 flex flex-col justify-between gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-sm text-[#1C1B19]">{c.title}</span>
                    <span className="px-2.5 py-0.5 rounded-full font-mono-num text-[11px] font-bold bg-black/10 text-[#1C1B19]">{urgencyCopy(c.status)}</span>
                  </div>
                  <div className="font-display text-3xl font-bold text-[#1C1B19]">{c.val}</div>
                  <div className="text-xs text-[#57534E]">{c.sub}</div>
                </div>
              ))}
            </div>
          )}

          {view === 'map' && (
            <Suspense fallback={<div className="bento-card liquid-glass-card p-10 text-center text-xs font-mono-num text-[#57534E]">Loading 3D Orthographic Globe…</div>}>
              <GlobalHazardGlobe
                station={station}
                earthquakes={tel.quakes24h}
                eonetEvents={tel.eonet}
                facilities={tel.facilities}
                unitSystem={unitSystem}
                resolvedMode={resolvedMode}
                onSelectCoords={(lat, lon, name) => setStation({ id: `map_${lat.toFixed(2)}`, name, region: 'Map Selection', country: '', lat, lon })}
              />
            </Suspense>
          )}
        </main>

        <footer className="bento-card liquid-glass-card px-5 py-3.5 mt-auto flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5">
            <div className="font-medium text-[#1C1B19]">Built by <strong>Manan</strong> · <span className="text-[#57534E]">Vite + Workbox PWA + Cloudflare Worker Edge</span></div>
            <div className="text-[11px] text-[#57534E]">Informational telemetry — always follow official local emergency alerts.</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setArchOpen(true)} className="glass-btn px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer">System Architecture</button>
            <button onClick={() => { safeStore.removeLocal(STORAGE_KEYS.INTRO); setShowIntro(true); }} className="glass-btn px-3 py-1 rounded-full text-[11px] font-semibold text-[#FF331F] cursor-pointer">↻ Replay Intro</button>
          </div>
        </footer>
      </div>

      <div className="bottom-dock-scrim" aria-hidden="true" />

      <nav aria-label="Control Dock" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] max-w-[calc(100vw-1rem)]">
        <div className="floating-dock rounded-full px-2 py-1.5 flex items-center gap-1 sm:gap-1.5 justify-center">
          <div className="relative">
            <button aria-label="Observatory Presets and GPS" onClick={() => setPresetsOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${presetsOpen ? 'nb-chromatic-pill' : 'glass-btn'}`}>
              ◎ <span className="hidden sm:inline">Presets</span>
            </button>
            {presetsOpen && (
              <div className="frosted-popover fixed inset-x-3 bottom-20 sm:absolute sm:inset-x-auto sm:left-0 sm:bottom-12 sm:w-56 rounded-2xl p-2 space-y-1 z-[95]">
                {PRESET_STATIONS.map(p => (
                  <button key={p.id} onClick={() => { setStation(p); setPresetsOpen(false); }} className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold flex justify-between cursor-pointer ${station.id === p.id ? 'bg-[#1C1B19] text-white' : 'hover:bg-black/5 text-[#1C1B19]'}`}>
                    <span>{p.name}</span><span>{p.country}</span>
                  </button>
                ))}
                <button onClick={() => { setPresetsOpen(false); handleGPS(); }} className="w-full text-left px-3 py-1.5 rounded-xl bg-[#0EA5E9]/15 text-[#0369A1] text-xs font-bold cursor-pointer">📍 Locate Me (GPS)</button>
              </div>
            )}
          </div>

          <div className="relative">
            <button aria-label="Tools and Simulator" onClick={() => setToolsOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${toolsOpen || simMode ? 'nb-chromatic-pill' : 'glass-btn'}`}>
              ⊞ <span className="hidden sm:inline">Tools</span>
            </button>
            {toolsOpen && (
              <div className="frosted-popover fixed inset-x-3 bottom-20 sm:absolute sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:bottom-12 sm:w-72 rounded-2xl p-2.5 space-y-1 text-xs z-[95]">
                <button onClick={() => { setToolsOpen(false); setIotOpen(true); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] cursor-pointer">🔌 Connect ESP32 (Serial / BLE / WS)</button>
                <button onClick={() => { setToolsOpen(false); setAlertsOn(a => !a); notify(!alertsOn ? 'Hazard Alerts ON' : 'Hazard Alerts OFF'); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] flex justify-between cursor-pointer">
                  <span>🔔 Browser Hazard Alerts</span><span className="font-mono-num text-[#059669]">{alertsOn ? 'ON' : 'OFF'}</span>
                </button>
                <div className="pt-1.5 mt-1 border-t border-black/10 space-y-1">
                  <div className="px-2 text-[11px] font-mono-num font-bold uppercase text-[#57534E]">⚡ Crisis Simulator</div>
                  {[['quake', 'M 6.2 Earthquake'], ['flood', 'Flash Flood (+3.4σ)'], ['supercell', 'Supercell + Smoke']].map(([id, lbl]) => (
                    <button key={id} onClick={() => { setSimMode(id); setToolsOpen(false); }} className="w-full text-left px-3 py-1.5 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] cursor-pointer">{lbl}</button>
                  ))}
                  {simMode && <button onClick={() => { setSimMode(null); setToolsOpen(false); }} className="w-full py-1.5 rounded-xl bg-[#FF331F]/15 text-[#B91C1C] font-bold cursor-pointer">Return to Live</button>}
                </div>
              </div>
            )}
          </div>

          <button aria-label="Theme and Architecture" onClick={() => setArchOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${archOpen ? 'nb-chromatic-pill' : 'glass-btn'}`}>
            ⚙ <span className="hidden md:inline">Themes</span>
          </button>
          <button aria-label="Export SITREP" onClick={handleExportSitrep} className="glass-btn px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer">
            ↓ <span className="hidden md:inline">SITREP</span>
          </button>
          <button aria-label="Share Emergency SOS" onClick={handleShareSOS} className="sos-tinted-shadow px-3 py-1.5 rounded-full bg-[#FF331F] text-white text-[11px] font-bold cursor-pointer">
            ▲ SOS
          </button>

          <span className="w-px h-5 bg-black/10 mx-0.5 hidden sm:block" />
          <button aria-label="Toggle Units" onClick={() => setUnitSystem(u => u === 'metric' ? 'imperial' : 'metric')} className="hidden sm:inline-flex glass-btn px-2 py-1.5 rounded-full text-[11px] font-mono-num font-bold cursor-pointer">
            {unitSystem === 'metric' ? '°C' : '°F'}
          </button>
          <button aria-label="Toggle Sound" onClick={() => { const n = !audioOn; setAudioOn(n); if (n) { audioSynth.muted = false; audioSynth.cityChime(); } }} className="hidden sm:inline-flex glass-btn px-2 py-1.5 rounded-full text-[11px] font-bold cursor-pointer">
            {audioOn ? '🔊' : '🔇'}
          </button>
        </div>
      </nav>

      {archOpen && (
        <ThemeArchDrawer
          onClose={() => setArchOpen(false)}
          theme={theme}
          onThemeChange={setTheme}
          lumPref={lumPref}
          onLumChange={setLumPref}
          resolvedMode={resolvedMode}
          glassConfig={glassConfig}
          onGlassChange={patch => setGlassConfig(p => ({ ...p, ...patch }))}
          apiMeta={apiMeta}
          phys={eff}
        />
      )}

      {iotOpen && (
        <div className="fixed inset-0 z-[115] bg-black/40 flex items-center justify-center p-4" onClick={() => setIotOpen(false)}>
          <div className="frosted-popover rounded-[28px] max-w-lg w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h2 className="font-display text-xl font-bold text-[#1C1B19]">🔌 ESP32 Sensor Bridge (Serial / BLE / WS)</h2>
              <button aria-label="Close IoT Modal" onClick={() => setIotOpen(false)} className="glass-btn px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer">✕</button>
            </div>
            <div className="font-mono-num text-xs text-[#059669] font-bold">{iotStatus}</div>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => iotBridge.connectSerial({ onReading: r => setIotReading(p => ({ ...(p || {}), ...r })), onStatus: setIotStatus })} className="px-3.5 py-2 rounded-full nb-chromatic-pill text-xs font-bold cursor-pointer">USB Serial</button>
              <button onClick={() => iotBridge.connectBLE({ onReading: r => setIotReading(p => ({ ...(p || {}), ...r })), onStatus: setIotStatus })} className="glass-btn px-3.5 py-2 rounded-full text-xs font-bold cursor-pointer">Bluetooth BLE</button>
              <button onClick={() => { iotBridge.disconnect(); setIotReading(null); setIotStatus('Standby'); }} className="glass-btn px-3.5 py-2 rounded-full text-xs font-bold text-[#FF331F] cursor-pointer">Disconnect</button>
            </div>
            <div className="space-y-1.5 pt-2 border-t border-black/10">
              <div className="text-[11px] font-mono-num uppercase text-[#57534E]">Local Wi-Fi WebSocket Gateway (Works on iOS &amp; Android)</div>
              <div className="flex gap-2">
                <input value={wsUrl} onChange={e => setWsUrl(e.target.value)} className="flex-1 px-3 py-1.5 rounded-xl bg-white/70 border border-black/10 text-xs font-mono-num text-[#1C1B19]" />
                <button onClick={() => iotBridge.connectWebSocket(wsUrl, { onReading: r => setIotReading(p => ({ ...(p || {}), ...r })), onStatus: setIotStatus })} className="px-3 py-1.5 rounded-xl bg-[#1C1B19] text-white text-xs font-bold cursor-pointer">Connect WS</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {simSosPreview && (
        <div className="fixed inset-0 z-[125] bg-black/45 flex items-center justify-center p-4" onClick={() => setSimSosPreview(null)}>
          <div className="frosted-popover rounded-[28px] max-w-lg w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="font-mono-num text-[11px] font-bold uppercase text-[#FF331F]">[SIMULATION MODE — LIVE SOS DISABLED]</div>
            <h2 className="font-display text-xl font-bold text-[#1C1B19]">SOS Broadcast Preview (Not Sent)</h2>
            <pre className="rounded-2xl bg-[#1C1B19] text-[#F7F4EE] p-3.5 text-[11px] font-mono-num whitespace-pre-wrap overflow-x-auto">{simSosPreview}</pre>
            <div className="flex justify-end gap-2">
              <button onClick={() => { setSimMode(null); setSimSosPreview(null); }} className="glass-btn px-3.5 py-2 rounded-full text-xs font-bold cursor-pointer">Exit Simulation</button>
              <button onClick={() => setSimSosPreview(null)} className="px-4 py-2 rounded-full nb-chromatic-pill text-xs font-bold cursor-pointer">Close Preview</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
