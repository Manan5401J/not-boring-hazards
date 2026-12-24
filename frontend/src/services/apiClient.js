// ============================================================================
// (! Not Boring) Hazards — Cloudflare Worker API Client + Direct Fallback
// ============================================================================
import {
  STORAGE_KEYS,
  safeStore,
  haversineKm,
  calcBearing,
  bearingToCompass,
  calcTerrainSlopeDeg
} from '../engine/physics';

const _rawApiBase = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const _isLocalHost = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
export const API_BASE = (!_isLocalHost && /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(_rawApiBase)) ? '' : _rawApiBase;

async function getJson(url, signal) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, { signal });
    const ms = Math.round(performance.now() - t0);
    if (!res.ok) return { ok: false, status: res.status, ms, data: null };
    return { ok: true, status: res.status, ms, data: await res.json(), cache: res.headers.get('X-Cache') };
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return { ok: false, status: 'NET', ms: Math.round(performance.now() - t0), data: null };
  }
}

function normalizeStage2(raw, lat, lon, curTime) {
  const parseQ = fc =>
    (fc?.features || [])
      .map(f => {
        const [qLon, qLat, dep] = f.geometry?.coordinates || [0, 0, 10];
        return {
          id: f.id,
          mag: Number(f.properties?.mag ?? 0),
          place: f.properties?.place || 'Seismic Event',
          time: f.properties?.time || Date.now(),
          lat: qLat,
          lon: qLon,
          depthKm: Math.max(1, Number(dep ?? 10)),
          distKm: haversineKm(lat, lon, qLat, qLon)
        };
      })
      .sort((a, b) => a.distKm - b.distKm);

  const quakes24h = parseQ(raw.usgs24);
  const quakes30d = parseQ(raw.usgs30);

  const eonet = (raw.eonet?.events || [])
    .map(ev => {
      const g = ev.geometry?.[ev.geometry.length - 1];
      let eLon = null, eLat = null;
      if (g && Array.isArray(g.coordinates)) {
        if (g.type === 'Point') [eLon, eLat] = g.coordinates;
        else if (g.type === 'Polygon' && Array.isArray(g.coordinates[0]?.[0])) [eLon, eLat] = g.coordinates[0][0];
      }
      if (eLat == null || eLon == null) return null;
      const cat = ev.categories?.[0] || { id: 'other', title: 'Natural Event' };
      return {
        id: ev.id,
        title: ev.title,
        categoryId: cat.id,
        categoryTitle: cat.title,
        date: g?.date || '',
        lat: eLat,
        lon: eLon,
        distKm: haversineKm(lat, lon, eLat, eLon)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.distKm - b.distKm);

  let kpNum = null;
  const kpHistory = [];
  if (Array.isArray(raw.kp)) {
    for (const row of raw.kp) {
      const v = Array.isArray(row) ? parseFloat(row[1]) : parseFloat(row?.kp_index ?? row?.Kp ?? row?.kp);
      if (Number.isFinite(v)) {
        kpHistory.push(v);
        kpNum = v;
      }
    }
  }

  const fTimes = raw.flood?.daily?.time || [];
  const todayYMD = curTime ? curTime.slice(0, 10) : new Date().toLocaleDateString('en-CA');
  let floodTodayIdx = fTimes.indexOf(todayYMD);
  if (floodTodayIdx < 0 && fTimes.length) floodTodayIdx = Math.min(30, fTimes.length - 1);

  const facilities = (raw.overpass?.elements || [])
    .map(el => {
      const fLat = el.center?.lat ?? el.lat;
      const fLon = el.center?.lon ?? el.lon;
      if (!Number.isFinite(fLat) || !Number.isFinite(fLon)) return null;
      const dKm = haversineKm(lat, lon, fLat, fLon);
      const brg = calcBearing(lat, lon, fLat, fLon);
      const am = el.tags?.amenity || 'hospital';
      return {
        id: `${el.type || 'n'}_${el.id}`,
        name: el.tags?.name || `${am.replace('_', ' ').toUpperCase()} (${dKm.toFixed(1)} km)`,
        amenity: am,
        lat: fLat,
        lon: fLon,
        distKm: dKm,
        bearing: brg,
        compass: bearingToCompass(brg)
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, 12);

  const marCur = raw.marine?.current || null;
  const slopeDeg = calcTerrainSlopeDeg(lat, lon, raw.elevationStencil?.elevation);

  return {
    era5: raw.era5 || null,
    flood: raw.flood || null,
    marine: { hasWaves: Boolean(marCur && Number.isFinite(marCur.wave_height)), waveHeight: marCur?.wave_height ?? null },
    kp: { kp: kpNum, history: kpHistory.slice(-32) },
    quakes24h,
    quakes30d,
    eonet,
    facilities,
    slopeDeg,
    floodTodayIdx
  };
}

export async function fetchStage1(station, signal) {
  const { lat, lon } = station;
  if (API_BASE) {
    const r = await getJson(`${API_BASE}/api/stage1?lat=${lat}&lon=${lon}`, signal);
    if (r.ok && r.data) {
      return { ok: true, weather: r.data.weather, aqi: r.data.aqi, via: `Worker (${r.cache || 'EDGE'})`, ms: r.ms };
    }
  }
  const uWeather = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cape,vapour_pressure_deficit&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,cloud_cover,uv_index,cape,lifted_index,soil_moisture_0_to_7cm,vapour_pressure_deficit&daily=sunrise,sunset&past_days=7&forecast_days=7&timezone=auto`;
  const uAqi = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,dust,uv_index&hourly=pm2_5,us_aqi,uv_index&past_days=5&forecast_days=2&timezone=auto`;
  const [w, a] = await Promise.all([getJson(uWeather, signal), getJson(uAqi, signal)]);
  return { ok: w.ok || a.ok, weather: w.data, aqi: a.data, via: 'Direct Public API', ms: Math.max(w.ms, a.ms) };
}

export async function fetchStage2(station, curTime, signal) {
  const { lat, lon } = station;
  if (API_BASE) {
    const r = await getJson(`${API_BASE}/api/stage2?lat=${lat}&lon=${lon}`, signal);
    if (r.ok && r.data) {
      return { ok: true, ...normalizeStage2(r.data, lat, lon, curTime), health: r.data.health };
    }
  }
  const now = new Date();
  const isoD = d => d.toISOString().split('T')[0];
  const ago24 = new Date(now.getTime() - 86400000).toISOString();
  const ago30 = new Date(now.getTime() - 30 * 86400000).toISOString();
  const eraEnd = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const eraStart = new Date(eraEnd.getTime() - 14 * 86400000);

  const q = `[out:json][timeout:12];nwr["amenity"~"hospital|fire_station|police|shelter"](around:15000,${lat},${lon});out center 30;`;
  const [era5, flood, marine, kp, usgs24, usgs30, eonet, elev, overpass] = await Promise.all([
    getJson(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${isoD(eraStart)}&end_date=${isoD(eraEnd)}&hourly=temperature_2m,pressure_msl&timezone=auto`, signal),
    getJson(`https://flood-api.open-meteo.com/v1/flood?latitude=${lat}&longitude=${lon}&daily=river_discharge,river_discharge_mean,river_discharge_max&past_days=30&forecast_days=30`, signal),
    getJson(`https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&current=wave_height,wave_direction,wave_period,swell_wave_height`, signal),
    getJson(`https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json`, signal),
    getJson(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago24)}&minmagnitude=2.5`, signal),
    getJson(`https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago30)}&minmagnitude=2.5&latitude=${lat}&longitude=${lon}&maxradiuskm=500`, signal),
    getJson(`https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=200`, signal),
    getJson(`https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)},${Math.min(89.99, lat + 0.005).toFixed(4)},${Math.max(-89.99, lat - 0.005).toFixed(4)},${lat.toFixed(4)},${lat.toFixed(4)}&longitude=${lon.toFixed(4)},${lon.toFixed(4)},${lon.toFixed(4)},${(lon + 0.005).toFixed(4)},${(lon - 0.005).toFixed(4)}`, signal),
    fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: `data=${encodeURIComponent(q)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal
    }).then(r => (r.ok ? r.json() : null)).catch(() => null)
  ]);

  return {
    ok: true,
    ...normalizeStage2({
      era5: era5.data,
      flood: flood.data,
      marine: marine.data,
      kp: kp.data,
      usgs24: usgs24.data,
      usgs30: usgs30.data,
      eonet: eonet.data,
      elevationStencil: elev.data,
      overpass
    }, lat, lon, curTime)
  };
}

export async function fetchOfficialCapAlerts(station, signal) {
  const { lat, lon, country = '' } = station;
  if (API_BASE) {
    const r = await getJson(`${API_BASE}/api/cap?lat=${lat}&lon=${lon}&country=${encodeURIComponent(country)}`, signal);
    if (r.ok && r.data) return r.data;
  }
  // Direct CORS-friendly fallback for US (NOAA/NWS CAP)
  if (country === 'US' || (lat >= 18 && lat <= 72 && lon >= -179 && lon <= -65)) {
    const r = await getJson(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`, signal);
    if (r.ok && Array.isArray(r.data?.features)) {
      return {
        fetchedAt: new Date().toISOString(),
        alerts: r.data.features.slice(0, 6).map(f => ({
          id: `nws_${f.id}`,
          source: 'NOAA / NWS CAP',
          severity: /extreme|severe/i.test(f.properties?.severity || '') ? 'severe' : 'elevated',
          headline: f.properties?.headline || f.properties?.event || 'Weather Alert',
          summary: (f.properties?.instruction || f.properties?.description || '').slice(0, 220),
          issuedAt: f.properties?.sent || '',
          distKm: 0,
          url: f.properties?.['@id'] || 'https://alerts.weather.gov/'
        }))
      };
    }
  }
  return { fetchedAt: new Date().toISOString(), alerts: [], note: 'Configure VITE_API_BASE_URL to aggregate GDACS & NDMA Sachet CAP feeds.' };
}

export async function fetchHistoricalMemory(station, radiusKm = 150, signal) {
  const { lat, lon, country = '' } = station;
  if (API_BASE) {
    const r = await getJson(`${API_BASE}/api/history?lat=${lat}&lon=${lon}&radiusKm=${radiusKm}&country=${encodeURIComponent(country)}`, signal);
    if (r.ok && r.data) return r.data;
  }
  // Direct fallback: USGS 50-year seismicity + ReliefWeb historical disasters
  const start50y = new Date(Date.now() - 50 * 365.25 * 86400000).toISOString().split('T')[0];
  const uUsgs = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${start50y}&minmagnitude=4.5&latitude=${lat}&longitude=${lon}&maxradiuskm=${radiusKm}&orderby=magnitude&limit=20`;
  const uRw = `https://api.reliefweb.int/v1/disasters?appname=not-boring-hazards&limit=10&sort[]=date:desc${country ? `&query[value]=${encodeURIComponent(country)}` : ''}&fields[include][]=name&fields[include][]=date&fields[include][]=type&fields[include][]=status&fields[include][]=url`;
  const [usgsRes, rwRes] = await Promise.all([getJson(uUsgs, signal), getJson(uRw, signal)]);

  const seismicEvents = (usgsRes.data?.features || []).map(f => {
    const [qLon, qLat, dep] = f.geometry?.coordinates || [0, 0, 10];
    return {
      id: f.id,
      year: new Date(f.properties?.time || 0).getUTCFullYear(),
      date: new Date(f.properties?.time || 0).toISOString().slice(0, 10),
      mag: Number(f.properties?.mag ?? 0),
      place: f.properties?.place || 'Historical Earthquake',
      depthKm: Math.round(Number(dep ?? 10)),
      distKm: Math.round(haversineKm(lat, lon, qLat, qLon)),
      url: f.properties?.url || 'https://earthquake.usgs.gov/'
    };
  });

  const disasters = (rwRes.data?.data || []).map(item => ({
    id: `rw_${item.id}`,
    name: item.fields?.name || 'Historical Disaster',
    date: (item.fields?.date?.created || '').slice(0, 10),
    type: item.fields?.type?.[0]?.name || 'Disaster',
    status: item.fields?.status || 'past',
    url: item.fields?.url || 'https://reliefweb.int/'
  }));

  const typeCounts = {};
  disasters.forEach(d => { typeCounts[d.type] = (typeCounts[d.type] || 0) + 1; });

  return {
    fetchedAt: new Date().toISOString(),
    radiusKm,
    country: country || null,
    summary: {
      seismic50yCount: seismicEvents.length,
      maxHistoricalMag: seismicEvents.length ? Math.max(...seismicEvents.map(e => e.mag)) : null,
      topRecurringHazards: Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([type, count]) => ({ type, count }))
    },
    seismicEvents: seismicEvents.slice(0, 8),
    disasters
  };
}

export function saveOfflineSnapshot(station, payload) {
  safeStore.setLocal(STORAGE_KEYS.CACHE, { savedAt: Date.now(), station, payload });
}

export function loadOfflineSnapshot() {
  return safeStore.getLocal(STORAGE_KEYS.CACHE, null);
}
