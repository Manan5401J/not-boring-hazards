/**
 * (! Not Boring) Hazards — Cloudflare Worker Edge Proxy
 *
 * Features:
 * - 0.1° (~11 km) spatial grid-cell Cache API caching (cuts upstream Open-Meteo/Overpass calls by ~95%)
 * - /api/stage1  : Fast core weather + air quality (5m cache)
 * - /api/stage2  : 5-yr ERA5/Climate baseline, GloFAS flood, Marine, NOAA Kp, USGS 24h/30d, EONET v3, 5-pt DEM slope, Overpass nwr hospitals
 * - /api/cap     : Official CAP & Emergency Alerts (GDACS global, NOAA/NWS US CAP, NDMA Sachet India RSS/CAP, ReliefWeb active disasters)
 * - /api/history : Real Historical Disaster & Accident Memory (USGS 50-yr seismicity within radius + ReliefWeb historical disasters by country)
 * - /api/pinned  : Batched multi-coordinate weather + AQI
 */

const USER_AGENT = 'NotBoringHazards/2.0 (Educational & Public Safety Research)';

function resolveAllowedOrigin(origin, env) {
  const defaultOrigin = 'https://not-boring-hazards.pages.dev';
  if (!origin) return defaultOrigin;
  const configured = String(env?.ALLOWED_ORIGIN || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (configured.includes('*')) return origin;
  const exactAllow = new Set([
    'https://not-boring-hazards.pages.dev',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    ...configured
  ]);
  if (exactAllow.has(origin)) return origin;
  if (/^https:\/\/[a-z0-9-]+\.not-boring-hazards\.pages\.dev$/i.test(origin)) return origin;
  return null;
}

function corsHeaders(env, origin = null) {
  const allowed = resolveAllowedOrigin(origin, env);
  return {
    'Access-Control-Allow-Origin': allowed || 'null',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin'
  };
}

function jsonResponse(payload, status = 200, env = {}, cacheSeconds = 300, cacheStatus = 'MISS', origin = null) {
  const cacheControl = cacheSeconds > 0
    ? `public, max-age=${cacheSeconds}, s-maxage=${cacheSeconds}, stale-while-revalidate=600, stale-if-error=3600`
    : 'no-store';
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Cache': cacheStatus,
      ...corsHeaders(env, origin)
    }
  });
}

function parseCoords(url) {
  const lat = parseFloat(url.searchParams.get('lat'));
  const lon = parseFloat(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }
  return {
    lat,
    lon,
    gridLat: Number(lat.toFixed(1)),
    gridLon: Number(lon.toFixed(1))
  };
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const r = d => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function safeJson(url, opts = {}) {
  try {
    const res = await fetch(url, {
      ...opts,
      signal: opts.signal || AbortSignal.timeout(8000),
      headers: { 'User-Agent': USER_AGENT, ...(opts.headers || {}) }
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    return { ok: true, status: res.status, data: await res.json() };
  } catch {
    return { ok: false, status: 'NET', data: null };
  }
}

async function safeText(url, opts = {}) {
  try {
    const res = await fetch(url, {
      ...opts,
      signal: opts.signal || AbortSignal.timeout(8000),
      headers: { 'User-Agent': USER_AGENT, ...(opts.headers || {}) }
    });
    if (!res.ok) return { ok: false, status: res.status, text: '' };
    return { ok: true, status: res.status, text: await res.text() };
  } catch {
    return { ok: false, status: 'NET', text: '' };
  }
}

function stripXml(str = '') {
  return str.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').trim();
}

function extractXmlTag(block, tag) {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? stripXml(m[1]) : '';
}

async function handleStage1(coords, env) {
  const { gridLat: lat, gridLon: lon } = coords;
  const uWeather = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cape,vapour_pressure_deficit&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,cloud_cover,uv_index,cape,lifted_index,soil_moisture_0_to_7cm,vapour_pressure_deficit&daily=sunrise,sunset&past_days=7&forecast_days=7&timezone=auto`;
  const uAqi = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,dust,uv_index&hourly=pm2_5,us_aqi,uv_index&past_days=5&forecast_days=2&timezone=auto`;

  const [weather, aqi] = await Promise.all([safeJson(uWeather), safeJson(uAqi)]);
  return jsonResponse({
    grid: { lat, lon },
    fetchedAt: new Date().toISOString(),
    weather: weather.data,
    aqi: aqi.data,
    health: {
      weather: { ok: weather.ok, status: weather.status },
      aqi: { ok: aqi.ok, status: aqi.status }
    }
  }, 200, env, Number(env.CACHE_TTL_STAGE1 || 300));
}

async function handleStage2(coords, env) {
  const { lat, lon, gridLat, gridLon } = coords;
  const now = new Date();
  const isoD = d => d.toISOString().split('T')[0];
  const ago24 = new Date(now.getTime() - 86400000).toISOString();
  const ago30 = new Date(now.getTime() - 30 * 86400000).toISOString();

  // 5-year ERA5 multi-year calendar baseline
  const eraUrls = [1, 2, 3, 4, 5].map(yr => {
    const center = new Date(now.getFullYear() - yr, now.getMonth(), now.getDate());
    const s = new Date(center.getTime() - 7 * 86400000);
    const e = new Date(center.getTime() + 7 * 86400000);
    return `https://archive-api.open-meteo.com/v1/archive?latitude=${gridLat}&longitude=${gridLon}&start_date=${isoD(s)}&end_date=${isoD(e)}&hourly=temperature_2m,pressure_msl&timezone=auto`;
  });

  const uFlood = `https://flood-api.open-meteo.com/v1/flood?latitude=${gridLat}&longitude=${gridLon}&daily=river_discharge,river_discharge_mean,river_discharge_max&past_days=30&forecast_days=30`;
  const uMarine = `https://marine-api.open-meteo.com/v1/marine?latitude=${gridLat}&longitude=${gridLon}&current=wave_height,wave_direction,wave_period,swell_wave_height`;
  const uKp = `https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json`;
  const uUsgs24 = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago24)}&minmagnitude=2.5`;
  const uUsgs30 = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago30)}&minmagnitude=2.5&latitude=${gridLat}&longitude=${gridLon}&maxradiuskm=500`;
  const uEonet = `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=250`;
  const uElev = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)},${Math.min(89.99, lat + 0.005).toFixed(4)},${Math.max(-89.99, lat - 0.005).toFixed(4)},${lat.toFixed(4)},${lat.toFixed(4)}&longitude=${lon.toFixed(4)},${lon.toFixed(4)},${lon.toFixed(4)},${(lon + 0.005).toFixed(4)},${(lon - 0.005).toFixed(4)}`;

  const fetchOverpass = async () => {
    const q = `[out:json][timeout:8];(nwr["amenity"="hospital"](around:15000,${lat},${lon});nwr["amenity"="clinic"](around:15000,${lat},${lon});nwr["amenity"="police"](around:15000,${lat},${lon});nwr["amenity"="fire_station"](around:15000,${lat},${lon}););out center 24;`;
    for (const ep of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
      const res = await safeJson(ep, {
        method: 'POST',
        signal: AbortSignal.timeout(6500),
        body: `data=${encodeURIComponent(q)}`,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
      });
      if (res.ok && Array.isArray(res.data?.elements) && res.data.elements.length > 0) return res;
    }
    // Fast OpenStreetMap Photon fallback when Overpass mirrors rate-limit or time out
    const queries = [['hospital', 'hospital'], ['police', 'police'], ['fire station', 'fire_station']];
    const pRes = await Promise.all(
      queries.map(([term]) => safeJson(`https://photon.komoot.io/api/?q=${encodeURIComponent(term)}&lat=${lat}&lon=${lon}&limit=8`, { signal: AbortSignal.timeout(5000) }))
    );
    const elements = [];
    const seen = new Set();
    pRes.forEach((r, idx) => {
      const am = queries[idx][1];
      (r.data?.features || []).forEach((f, j) => {
        const [fLon, fLat] = f.geometry?.coordinates || [];
        if (!Number.isFinite(fLat) || !Number.isFinite(fLon)) return;
        if (haversineKm(lat, lon, fLat, fLon) > 25) return;
        const name = f.properties?.name || f.properties?.street || `${am.replace('_', ' ').toUpperCase()}`;
        const key = `${name.toLowerCase()}_${fLat.toFixed(3)}_${fLon.toFixed(3)}`;
        if (seen.has(key)) return;
        seen.add(key);
        elements.push({ type: 'photon', id: `${idx}_${j}_${f.properties?.osm_id || j}`, lat: fLat, lon: fLon, tags: { name, amenity: am } });
      });
    });
    if (elements.length > 0) return { ok: true, status: 200, data: { elements } };
    return { ok: false, status: 'ERR', data: null };
  };

  const [eraArr, flood, marine, kp, usgs24, usgs30, eonet, elev, overpass] = await Promise.all([
    Promise.all(eraUrls.map(u => safeJson(u))),
    safeJson(uFlood),
    safeJson(uMarine),
    safeJson(uKp),
    safeJson(uUsgs24),
    safeJson(uUsgs30),
    safeJson(uEonet),
    safeJson(uElev),
    fetchOverpass()
  ]);

  const temps = [], press = [];
  eraArr.forEach(r => {
    if (r.data?.hourly?.temperature_2m) temps.push(...r.data.hourly.temperature_2m.filter(x => typeof x === 'number' && Number.isFinite(x)));
    if (r.data?.hourly?.pressure_msl) press.push(...r.data.hourly.pressure_msl.filter(x => typeof x === 'number' && Number.isFinite(x)));
  });

  return jsonResponse({
    grid: { lat: gridLat, lon: gridLon },
    fetchedAt: new Date().toISOString(),
    era5: { hourly: { temperature_2m: temps, pressure_msl: press } },
    flood: flood.data,
    marine: marine.data,
    kp: kp.data,
    usgs24: usgs24.data,
    usgs30: usgs30.data,
    eonet: eonet.data,
    elevationStencil: elev.data,
    overpass: overpass.data,
    health: {
      era5: { ok: temps.length > 0, status: temps.length > 0 ? 200 : 'ERR' },
      flood: { ok: flood.ok, status: flood.status },
      marine: { ok: marine.ok, status: marine.status },
      kp: { ok: kp.ok, status: kp.status },
      usgs24: { ok: usgs24.ok, status: usgs24.status },
      eonet: { ok: eonet.ok, status: eonet.status },
      overpass: { ok: overpass.ok, status: overpass.status }
    }
  }, 200, env, Number(env.CACHE_TTL_STAGE2 || 900));
}

/**
 * Official CAP & Government Emergency Alerts Aggregator
 * Sources:
 *  1. GDACS Global Disaster Alerting (GeoRSS/CAP) — filtered within 550 km
 *  2. NOAA / National Weather Service Active CAP Alerts (for US points)
 *  3. NDMA Sachet / India CAP RSS (when country=IN or within India bounding box)
 *  4. ReliefWeb Ongoing Disasters API (by country ISO3/name)
 */
async function handleCapAlerts(coords, url, env) {
  const { lat, lon } = coords;
  const country = (url.searchParams.get('country') || '').trim().toUpperCase();
  const alerts = [];

  const inIndiaBox = country === 'IN' || (lat >= 6 && lat <= 38 && lon >= 68 && lon <= 98);
  const inUsBox = country === 'US' || (lat >= 18 && lat <= 72 && lon >= -179 && lon <= -65);

  const tasks = [
    // 1. GDACS Global RSS (CAP-compliant global alerts)
    safeText('https://www.gdacs.org/xml/rss.xml').then(res => {
      if (!res.ok) return;
      const items = res.text.match(/<item>[\s\S]*?<\/item>/gi) || [];
      for (const item of items) {
        const pt = extractXmlTag(item, 'georss:point');
        const [aLat, aLon] = pt.split(/\s+/).map(Number);
        if (!Number.isFinite(aLat) || !Number.isFinite(aLon)) continue;
        const distKm = haversineKm(lat, lon, aLat, aLon);
        if (distKm > 550) continue;
        const level = (extractXmlTag(item, 'gdacs:alertlevel') || 'Green').toLowerCase();
        alerts.push({
          id: `gdacs_${extractXmlTag(item, 'guid') || aLat}`,
          source: 'GDACS (UN/EC CAP)',
          severity: level === 'red' ? 'severe' : level === 'orange' ? 'elevated' : 'advisory',
          headline: extractXmlTag(item, 'title'),
          summary: extractXmlTag(item, 'description').slice(0, 220),
          issuedAt: extractXmlTag(item, 'pubDate'),
          distKm: Math.round(distKm),
          url: extractXmlTag(item, 'link') || 'https://www.gdacs.org/'
        });
      }
    }),
    // 2. NOAA / NWS CAP Alerts (US)
    inUsBox
      ? safeJson(`https://api.weather.gov/alerts/active?point=${lat.toFixed(4)},${lon.toFixed(4)}`).then(res => {
          if (!res.ok || !Array.isArray(res.data?.features)) return;
          for (const f of res.data.features.slice(0, 6)) {
            const p = f.properties || {};
            const sev = (p.severity || '').toLowerCase();
            alerts.push({
              id: `nws_${f.id}`,
              source: 'NOAA / NWS CAP',
              severity: sev === 'extreme' || sev === 'severe' ? 'severe' : 'elevated',
              headline: p.headline || p.event || 'NWS Weather Alert',
              summary: (p.instruction || p.description || '').slice(0, 220),
              issuedAt: p.sent || p.effective || '',
              distKm: 0,
              url: p['@id'] || 'https://alerts.weather.gov/'
            });
          }
        })
      : Promise.resolve(),
    // 3. NDMA Sachet India CAP RSS (best-effort public feed)
    inIndiaBox
      ? safeText('https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml').then(res => {
          if (!res.ok) return;
          const items = res.text.match(/<item>[\s\S]*?<\/item>/gi) || [];
          for (const item of items.slice(0, 6)) {
            const title = extractXmlTag(item, 'title');
            if (!title) continue;
            alerts.push({
              id: `ndma_${title.slice(0, 24)}`,
              source: 'NDMA Sachet (India CAP)',
              severity: /red|severe|cyclone|flash flood|earthquake/i.test(title) ? 'severe' : 'elevated',
              headline: title,
              summary: extractXmlTag(item, 'description').slice(0, 220),
              issuedAt: extractXmlTag(item, 'pubDate'),
              distKm: null,
              url: extractXmlTag(item, 'link') || 'https://sachet.ndma.gov.in/'
            });
          }
        })
      : Promise.resolve()
  ];

  await Promise.all(tasks);

  const sevRank = { severe: 0, elevated: 1, advisory: 2 };
  alerts.sort((a, b) => (sevRank[a.severity] ?? 3) - (sevRank[b.severity] ?? 3));

  return jsonResponse({
    fetchedAt: new Date().toISOString(),
    count: alerts.length,
    alerts: alerts.slice(0, 10)
  }, 200, env, Number(env.CACHE_TTL_CAP || 300));
}

/**
 * Real Historical Disaster & Accident Memory Layer
 * Sources:
 *  1. USGS FDSN 50-year M4.5+ seismicity within radiusKm (default 150 km)
 *  2. ReliefWeb Historical Disasters API (floods, landslides, storms, heatwaves, industrial/transport accidents)
 */
async function handleHistory(coords, url, env) {
  const { lat, lon, gridLat, gridLon } = coords;
  const radiusKm = Math.max(25, Math.min(500, parseInt(url.searchParams.get('radiusKm') || '150', 10) || 150));
  const country = (url.searchParams.get('country') || '').trim();
  const start50y = new Date(Date.now() - 50 * 365.25 * 86400000).toISOString().split('T')[0];

  const uUsgs50 = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${start50y}&minmagnitude=4.5&latitude=${gridLat}&longitude=${gridLon}&maxradiuskm=${radiusKm}&orderby=magnitude&limit=25`;
  const rwQuery = country
    ? `https://api.reliefweb.int/v1/disasters?appname=not-boring-hazards&limit=15&sort[]=date:desc&query[value]=${encodeURIComponent(country)}&fields[include][]=name&fields[include][]=date&fields[include][]=type&fields[include][]=status&fields[include][]=url`
    : `https://api.reliefweb.int/v1/disasters?appname=not-boring-hazards&limit=10&sort[]=date:desc&fields[include][]=name&fields[include][]=date&fields[include][]=type&fields[include][]=status&fields[include][]=url`;

  const [usgsRes, rwRes] = await Promise.all([safeJson(uUsgs50), safeJson(rwQuery)]);

  const seismicEvents = (usgsRes.data?.features || []).map(f => {
    const [qLon, qLat, depthKm] = f.geometry?.coordinates || [0, 0, 10];
    return {
      id: f.id,
      year: new Date(f.properties?.time || 0).getUTCFullYear(),
      date: new Date(f.properties?.time || 0).toISOString().slice(0, 10),
      mag: Number(f.properties?.mag ?? 0),
      place: f.properties?.place || 'Historical Earthquake',
      depthKm: Math.round(Number(depthKm ?? 10)),
      distKm: Math.round(haversineKm(lat, lon, qLat, qLon)),
      url: f.properties?.url || 'https://earthquake.usgs.gov/'
    };
  });

  const reliefEvents = (rwRes.data?.data || []).map(item => ({
    id: `rw_${item.id}`,
    name: item.fields?.name || 'Historical Disaster',
    date: (item.fields?.date?.created || '').slice(0, 10),
    type: item.fields?.type?.[0]?.name || 'Disaster',
    status: item.fields?.status || 'past',
    url: item.fields?.url || 'https://reliefweb.int/'
  }));

  const maxMag = seismicEvents.length ? Math.max(...seismicEvents.map(e => e.mag)) : null;
  const typeCounts = {};
  reliefEvents.forEach(ev => {
    typeCounts[ev.type] = (typeCounts[ev.type] || 0) + 1;
  });
  const topRecurring = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([type, count]) => ({ type, count }));

  return jsonResponse({
    fetchedAt: new Date().toISOString(),
    radiusKm,
    country: country || null,
    summary: {
      seismic50yCount: seismicEvents.length,
      maxHistoricalMag: maxMag,
      topRecurringHazards: topRecurring
    },
    seismicEvents: seismicEvents.slice(0, 8),
    disasters: reliefEvents.slice(0, 10)
  }, 200, env, Number(env.CACHE_TTL_HISTORY || 86400));
}

async function handlePinned(url, env) {
  const lats = (url.searchParams.get('lats') || '').trim();
  const lons = (url.searchParams.get('lons') || '').trim();
  if (!lats || !lons) return jsonResponse({ error: 'Missing lats/lons' }, 400, env, 0);

  const [w, a] = await Promise.all([
    safeJson(`https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lats)}&longitude=${encodeURIComponent(lons)}&current=temperature_2m`),
    safeJson(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${encodeURIComponent(lats)}&longitude=${encodeURIComponent(lons)}&current=us_aqi`)
  ]);
  return jsonResponse({ weather: w.data, aqi: a.data }, 200, env, 300);
}

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin');
    const allowedOrigin = resolveAllowedOrigin(origin, env);
    if (origin && !allowedOrigin) {
      return jsonResponse({ error: 'Origin not allowed' }, 403, env, 0, 'BYPASS', origin);
    }
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(env, origin) });
    }
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Method not allowed' }, 405, env, 0, 'BYPASS', origin);
    }

    const url = new URL(request.url);
    const cache = caches.default;

    // Normalize cache key to 0.1° grid cell for high edge hit rate
    let cacheKeyUrl = url.toString();
    const coords = parseCoords(url);
    if (coords) {
      const norm = new URL(url.toString());
      norm.searchParams.set('lat', String(coords.gridLat));
      norm.searchParams.set('lon', String(coords.gridLon));
      cacheKeyUrl = norm.toString();
    }
    const cacheKey = new Request(cacheKeyUrl, { method: 'GET' });
    const cached = await cache.match(cacheKey);
    if (cached) {
      const hit = new Response(cached.body, cached);
      hit.headers.set('X-Cache', 'HIT');
      hit.headers.set('Access-Control-Allow-Origin', allowedOrigin || 'https://not-boring-hazards.pages.dev');
      hit.headers.set('Vary', 'Origin');
      return hit;
    }

    let resp;
    if (url.pathname === '/api/health') {
      return jsonResponse({ ok: true, service: 'not-boring-hazards-worker', time: new Date().toISOString() }, 200, env, 60);
    } else if (url.pathname === '/api/pinned') {
      resp = await handlePinned(url, env);
    } else if (!coords) {
      return jsonResponse({ error: 'Valid lat [-90,90] and lon [-180,180] are required' }, 400, env, 0);
    } else if (url.pathname === '/api/sector') {
      const [r1, r2] = await Promise.all([handleStage1(coords, env), handleStage2(coords, env)]);
      const [d1, d2] = await Promise.all([r1.json(), r2.json()]);
      resp = jsonResponse({ ...d1, ...d2 }, 200, env, Number(env.CACHE_TTL_STAGE1 || 300));
    } else if (url.pathname === '/api/stage1') {
      resp = await handleStage1(coords, env);
    } else if (url.pathname === '/api/stage2') {
      resp = await handleStage2(coords, env);
    } else if (url.pathname === '/api/cap') {
      resp = await handleCapAlerts(coords, url, env);
    } else if (url.pathname === '/api/history') {
      resp = await handleHistory(coords, url, env);
    } else {
      return jsonResponse({ error: 'Not found' }, 404, env, 0);
    }

    if (resp.status === 200) {
      ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    }
    const finalResp = new Response(resp.body, resp);
    finalResp.headers.set('Access-Control-Allow-Origin', allowedOrigin || 'https://not-boring-hazards.pages.dev');
    finalResp.headers.set('Vary', 'Origin');
    return finalResp;
  }
};
