// ============================================================================
// (! Not Boring) Hazards — Client-Side Geophysics, Solar & Statistical Engine
// ============================================================================

export const PRESET_STATIONS = [
  { id: 'paonta', name: 'Paonta Sahib', region: 'Himachal Pradesh, IN', country: 'IN', lat: 30.4380, lon: 77.6194 },
  { id: 'tokyo', name: 'Tokyo', region: 'Kanto, JP', country: 'JP', lat: 35.6895, lon: 139.6917 },
  { id: 'sf', name: 'San Francisco', region: 'California, US', country: 'US', lat: 37.7749, lon: -122.4194 },
  { id: 'reykjavik', name: 'Reykjavik', region: 'Capital Region, IS', country: 'IS', lat: 64.1355, lon: -21.8954 },
  { id: 'manila', name: 'Manila', region: 'Metro Manila, PH', country: 'PH', lat: 14.5995, lon: 120.9842 },
  { id: 'naples', name: 'Naples', region: 'Campania, IT', country: 'IT', lat: 40.8563, lon: 14.2464 }
];

export const THEME_LIST = [
  { id: 'liquid', label: 'Liquid Glass', short: '◈ Glass', desc: 'Tactile translucent glass with specular rims and ambient sky bleed.' },
  { id: 'metamorphic', label: 'Metamorphic', short: '▣ Stone', desc: 'Matte travertine & basalt blocks with recessed instrument wells.' },
  { id: 'neoswiss', label: 'Neo-Swiss', short: '⊞ Swiss', desc: 'High-contrast architectural grid with crisp 1px rules and bold ink.' },
  { id: 'eink', label: 'Stoic E-Ink', short: '▤ E-Ink', desc: 'Distraction-free archival bone paper with ultra-low glare.' }
];

export const STORAGE_KEYS = {
  CACHE: 'nbh_v2_cache',
  PINNED: 'nbh_v2_pinned',
  THEME: 'nbh_v2_theme',
  LUM: 'nbh_v2_lum',
  UNIT: 'nbh_v2_unit',
  INTRO: 'nbh_v2_intro_seen',
  ATLAS: 'nbh_world_atlas_110m'
};

export const safeStore = {
  getLocal(k, fb = null) {
    try {
      const v = localStorage.getItem(k);
      return v ? JSON.parse(v) : fb;
    } catch {
      return fb;
    }
  },
  setLocal(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {}
  },
  removeLocal(k) {
    try {
      localStorage.removeItem(k);
    } catch {}
  }
};

export function copyTextSafe(text, onDone) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => onDone && onDone()).catch(() => {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      if (onDone) onDone();
    });
  } else {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    if (onDone) onDone();
  }
}

export const fmt = {
  temp(c, u) {
    if (c == null || !Number.isFinite(c)) return '—';
    return u === 'imperial' ? `${((c * 9) / 5 + 32).toFixed(1)}°F` : `${Number(c).toFixed(1)}°C`;
  },
  dist(km, u) {
    if (km == null || !Number.isFinite(km)) return '—';
    return u === 'imperial' ? `${(km * 0.621371).toFixed(1)} mi` : `${Number(km).toFixed(1)} km`;
  },
  wind(kmh, u) {
    if (kmh == null || !Number.isFinite(kmh)) return '—';
    return u === 'imperial' ? `${(kmh * 0.621371).toFixed(1)} mph` : `${Number(kmh).toFixed(1)} km/h`;
  },
  precip(mm, u) {
    if (mm == null || !Number.isFinite(mm)) return '—';
    return u === 'imperial' ? `${(mm * 0.0393701).toFixed(2)} in` : `${Number(mm).toFixed(1)} mm`;
  },
  elev(m, u) {
    if (m == null || !Number.isFinite(m)) return '—';
    return u === 'imperial' ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;
  },
  discharge(cms, u) {
    if (cms == null || !Number.isFinite(cms)) return '—';
    return u === 'imperial' ? `${(cms * 35.3147).toFixed(1)} ft³/s` : `${Number(cms).toFixed(1)} m³/s`;
  }
};

export function calcMeanStd(arr) {
  const v = (arr || []).filter(x => typeof x === 'number' && Number.isFinite(x));
  if (!v.length) return { mean: null, std: null };
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const std = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return { mean, std };
}

export function calcZScore(x, mean, std) {
  if (x == null || mean == null || std == null || !Number.isFinite(x)) return null;
  return std < 1e-6 ? 0 : (x - mean) / std;
}

export function calcStullWetBulb(T, RH) {
  if (T == null || RH == null || !Number.isFinite(T) || !Number.isFinite(RH)) return null;
  const rh = Math.max(5, Math.min(100, RH));
  return (
    T * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(T + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) -
    4.686035
  );
}

export function calcSolarElevationDeg(lat, lon, utcDate) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(utcDate instanceof Date) || !Number.isFinite(utcDate.getTime())) return null;
  const rad = Math.PI / 180;
  const jd = utcDate.getTime() / 86400000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * rad;
  const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
  const eps = (23.439 - 0.0000004 * n) * rad;
  const dec = Math.asin(Math.max(-1, Math.min(1, Math.sin(eps) * Math.sin(lambda))));
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
  const lst = ((gmst * 15 + lon) % 360 + 360) % 360;
  let ha = (lst - ra / rad) % 360;
  if (ha > 180) ha -= 360;
  if (ha < -180) ha += 360;
  const sinAlt = Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha * rad);
  return Math.asin(Math.max(-1, Math.min(1, sinAlt))) / rad;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0;
  const r = d => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calcBearing(lat1, lon1, lat2, lon2) {
  const r = d => (d * Math.PI) / 180;
  const y = Math.sin(r(lon2 - lon1)) * Math.cos(r(lat2));
  const x = Math.cos(r(lat1)) * Math.sin(r(lat2)) - Math.sin(r(lat1)) * Math.cos(r(lat2)) * Math.cos(r(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function bearingToCompass(deg) {
  if (deg == null || !Number.isFinite(deg)) return '—';
  const dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return dirs[Math.round(deg / 22.5) % 16];
}

export function calcTerrainSlopeDeg(lat, lon, elevArr) {
  if (!Array.isArray(elevArr) || elevArr.length !== 5 || !elevArr.every(x => typeof x === 'number' && Number.isFinite(x))) return null;
  const [z0, zN, zS, zE, zW] = elevArr;
  const dNS = Math.max(100, haversineKm(lat, lon, Math.min(89.99, lat + 0.005), lon) * 1000);
  const dEW = Math.max(100, haversineKm(lat, lon, lat, lon + 0.005) * 1000);
  const maxGrad = Math.max(
    Math.abs(zN - z0) / dNS,
    Math.abs(zS - z0) / dNS,
    Math.abs(zE - z0) / dEW,
    Math.abs(zW - z0) / dEW
  );
  return Math.atan(maxGrad) * (180 / Math.PI);
}

export function calcPGV(mag, distKm, depthKm = 10) {
  if (mag == null || distKm == null) return 0;
  const rHyp = Math.sqrt(distKm * distKm + Math.max(1, depthKm) ** 2);
  const lnPGV = -2.2 + 1.05 * (mag - 5.0) - 1.18 * Math.log(Math.sqrt(rHyp * rHyp + 42.25)) - 0.0025 * rHyp;
  return Math.max(0.01, Math.exp(lnPGV) * 18.0);
}

export function calcPSLeadSec(distKm, depthKm = 10) {
  if (distKm == null) return 0;
  const rHyp = Math.sqrt(distKm * distKm + Math.max(1, depthKm) ** 2);
  return Math.max(0, rHyp * (1 / 3.4 - 1 / 5.8));
}

export function calcDownwindPlume(station, eonetEvents, windDirFrom, windSpeedKmh) {
  const smoke = (eonetEvents || []).filter(e => e.categoryId === 'wildfires' || e.categoryId === 'volcanoes');
  if (!smoke.length) return { inPlume: false, nearest: null, windTo: windDirFrom != null ? (windDirFrom + 180) % 360 : null };
  const nearest = [...smoke].sort((a, b) => a.distKm - b.distKm)[0];
  if (windDirFrom == null) return { inPlume: false, nearest, windTo: null };
  const windTo = (windDirFrom + 180) % 360;
  const brg = calcBearing(nearest.lat, nearest.lon, station.lat, station.lon);
  let diff = Math.abs(windTo - brg);
  if (diff > 180) diff = 360 - diff;
  return { inPlume: diff <= 35 && nearest.distKm < 1200 && (windSpeedKmh ?? 0) >= 5, nearest, windTo, angleDelta: diff };
}

export function destPoint(lat, lon, brgDeg, distKm) {
  const R = 6371, d = distKm / R;
  const p1 = (lat * Math.PI) / 180, l1 = (lon * Math.PI) / 180, b = (brgDeg * Math.PI) / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [(((l2 * 180) / Math.PI + 540) % 360) - 180, (p2 * 180) / Math.PI];
}

export function formatRelativeAge(epochOrIso) {
  if (!epochOrIso) return '—';
  const ms = typeof epochOrIso === 'number' ? epochOrIso : new Date(epochOrIso).getTime();
  if (!Number.isFinite(ms)) return '—';
  const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function formatLocalIso(iso, dateOnly = false, tzAbbr = '') {
  if (!iso || typeof iso !== 'string') return 'LIVE';
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return iso;
  const mon = MONTHS_SHORT[Math.max(0, Math.min(11, parseInt(m[2], 10) - 1))] || m[2];
  const day = parseInt(m[3], 10);
  if (dateOnly || !m[4]) return `${mon} ${day}`;
  return `${mon} ${day} · ${m[4]}:${m[5]}${tzAbbr ? ` ${tzAbbr}` : ''}`;
}

export function urgencyCopy(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'DANGER' || s === 'SEVERE' || s === 'HIGH') return 'ACT IMMEDIATELY';
  if (s === 'ELEVATED') return 'PREPARE NOW';
  if (s === 'MODERATE') return 'MONITOR CONDITIONS';
  return 'ALL CLEAR';
}

export const PROTOCOL_STEPS = {
  SEISMIC: [
    'DROP, COVER head/neck under sturdy furniture, and HOLD ON until shaking stops.',
    'Stay away from glass and exterior masonry; expect aftershocks.',
    'Check gas/water lines and route to the nearest hospital below if injured.'
  ],
  FLOOD: [
    'Move immediately to higher ground — never walk or drive through floodwaters.',
    'Avoid bridges over fast-rising channels and disconnect ground-level power if safe.',
    'Take your waterproof go-bag and route to the nearest emergency shelter.'
  ],
  'STORM CAPE': [
    'Move indoors to a sturdy interior room on the lowest floor away from windows.',
    'Unplug sensitive electronics and avoid plumbing during active lightning.',
    'Monitor rapid barometric pressure drops until severe cells clear.'
  ],
  'SMOKE AQI': [
    'Keep windows/doors sealed and run HVAC on recirculate with HEPA/MERV-13.',
    'Wear a fitted N95/KN95 respirator outdoors and avoid vigorous exertion.',
    'Monitor downwind plume direction on the Global Map.'
  ],
  'HEAT / WET-BULB': [
    'Move immediately to air-conditioned shelter; high wet-bulb impairs sweat cooling.',
    'Hydrate continuously with electrolytes and halt heavy outdoor activity.',
    'Monitor vulnerable people for confusion, hot dry skin, or rapid pulse.'
  ],
  'SOLAR STORM': [
    'Expect GPS, compass, and drone navigation drift during geomagnetic storm conditions.',
    'Keep backup power banks charged and protect sensitive electronics with surge protectors.',
    'Monitor NOAA SWPC and local utility advisories for HF radio or grid fluctuations.'
  ],
  NOMINAL: [
    'Telemetry is nominal — verify your 72-hour water, flashlight, and first-aid kit.',
    'Review the nearest verified Overpass hospital route for offline readiness.',
    'Pin family cities to monitor live temperature and air quality.'
  ]
};
