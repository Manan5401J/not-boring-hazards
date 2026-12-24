    import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import * as THREE from 'three';
import * as d3 from 'd3';
import * as topojson from 'topojson-client';
import HistoricalMemoryCard from './components/HistoricalMemoryCard';
import { fetchOfficialCapAlerts, fetchHistoricalMemory } from './services/apiClient';

    // =========================================================================
    // 1. CONSTANTS, DETERMINISTIC HASH, STORAGE & SANDBOX-SAFE SW
    // =========================================================================
    const PRESET_STATIONS = [
      { id: 'paonta', name: 'Paonta Sahib', region: 'Himachal Pradesh, IN', lat: 30.4380, lon: 77.6194 },
      { id: 'tokyo', name: 'Tokyo', region: 'Kantō, JP', lat: 35.6895, lon: 139.6917 },
      { id: 'sf', name: 'San Francisco', region: 'California, US', lat: 37.7749, lon: -122.4194 },
      { id: 'reykjavik', name: 'Reykjavik', region: 'Capital Region, IS', lat: 64.1355, lon: -21.8954 },
      { id: 'manila', name: 'Manila', region: 'Metro Manila, PH', lat: 14.5995, lon: 120.9842 },
      { id: 'naples', name: 'Naples', region: 'Campania, IT', lat: 40.8563, lon: 14.2464 }
    ];

    const CACHE_KEY = 'nbh_v6_eco_cache';
    const PINNED_KEY = 'nbh_v6_eco_pinned';
    const THEME_KEY = 'nbh_v10_theme';
    const LUM_KEY = 'nbh_v10_lum';
    const THEME_LIST = [
      { id: 'liquid', label: 'Liquid Glass', short: '✦ Liquid', desc: 'Refractive meniscus & sky bleed' },
      { id: 'metamorphic', label: 'Metamorphic', short: '🪨 Stone', desc: 'Travertine / carved basalt relief' },
      { id: 'neoswiss', label: 'Neo-Swiss', short: '⊞ Swiss', desc: 'Stark 1px grid & Safety Orange' },
      { id: 'eink', label: 'Stoic E-Ink', short: '📄 E-Ink', desc: 'Calm archival paper, zero motion' }
    ];
    const UNIT_KEY = 'nbh_v6_eco_unit';
    const INTRO_KEY = 'nbh_v6_eco_intro_seen';

    function detHash(i, salt = 1) {
      const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
      return x - Math.floor(x);
    }

    const safeStore = {
      getLocal(k, fb = null) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fb; } catch { return fb; } },
      setLocal(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
      getSession(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
      setSession(k, v) { try { sessionStorage.setItem(k, String(v)); } catch {} },
      removeSession(k) { try { sessionStorage.removeItem(k); } catch {} }
    };

    // Offline telemetry caching is handled via localStorage snapshots (same-origin /sw.js requires a hosted file).

    function copyTextSafe(text, onDone) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => onDone && onDone()).catch(() => {
          const ta = document.createElement('textarea');
          ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
          if (onDone) onDone();
        });
      } else {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        if (onDone) onDone();
      }
    }

    // =========================================================================
    // 2. UNIT CONVERTER & CLIENT-SIDE GEOPHYSICS / STATISTICAL ENGINE
    // =========================================================================
    const fmt = {
      temp(c, u) { if (c == null || !Number.isFinite(c)) return '—'; return u === 'imperial' ? `${((c * 9) / 5 + 32).toFixed(1)}°F` : `${Number(c).toFixed(1)}°C`; },
      tempNum(c, u) { if (c == null || !Number.isFinite(c)) return '—'; return u === 'imperial' ? ((c * 9) / 5 + 32).toFixed(1) : Number(c).toFixed(1); },
      tempDelta(dc, u) { if (dc == null || !Number.isFinite(dc)) return '—'; const v = u === 'imperial' ? dc * 1.8 : dc; return `${v >= 0 ? '+' : ''}${v.toFixed(1)}°${u === 'imperial' ? 'F' : 'C'}`; },
      dist(km, u) { if (km == null || !Number.isFinite(km)) return '—'; return u === 'imperial' ? `${(km * 0.621371).toFixed(1)} mi` : `${Number(km).toFixed(1)} km`; },
      wind(kmh, u) { if (kmh == null || !Number.isFinite(kmh)) return '—'; return u === 'imperial' ? `${(kmh * 0.621371).toFixed(1)} mph` : `${Number(kmh).toFixed(1)} km/h`; },
      precip(mm, u) { if (mm == null || !Number.isFinite(mm)) return '—'; return u === 'imperial' ? `${(mm * 0.0393701).toFixed(2)} in` : `${Number(mm).toFixed(1)} mm`; },
      wave(m, u) { if (m == null || !Number.isFinite(m)) return '—'; return u === 'imperial' ? `${(m * 3.28084).toFixed(1)} ft` : `${Number(m).toFixed(2)} m`; },
      elev(m, u) { if (m == null || !Number.isFinite(m)) return '—'; return u === 'imperial' ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`; },
      discharge(cms, u) { if (cms == null || !Number.isFinite(cms)) return '—'; return u === 'imperial' ? `${(cms * 35.3147).toFixed(1)} ft³/s` : `${Number(cms).toFixed(1)} m³/s`; }
    };

    // Pure-JS NOAA Astronomical Solar Elevation Angle (degrees) — accurate at all latitudes (incl. polar night / midnight sun)
    function calcSolarElevationDeg(lat, lon, utcDate) {
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(utcDate instanceof Date) || !Number.isFinite(utcDate.getTime())) return null;
      const rad = Math.PI / 180;
      const jd = utcDate.getTime() / 86400000 + 2440587.5;
      const n = jd - 2451545.0;
      const L = (280.460 + 0.9856474 * n) % 360;
      const g = ((357.528 + 0.9856003 * n) % 360) * rad;
      const lambda = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * rad;
      const eps = (23.439 - 0.0000004 * n) * rad;
      const sinDec = Math.sin(eps) * Math.sin(lambda);
      const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
      const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
      const gmst = (18.697374558 + 24.06570982441908 * n) % 24;
      const lst = ((gmst * 15 + lon) % 360 + 360) % 360;
      let ha = (lst - (ra / rad)) % 360;
      if (ha > 180) ha -= 360;
      if (ha < -180) ha += 360;
      const sinAlt = Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(ha * rad);
      return Math.asin(Math.max(-1, Math.min(1, sinAlt))) / rad;
    }

    function calcMeanStd(arr) {
      const v = (arr || []).filter(x => typeof x === 'number' && Number.isFinite(x));
      if (!v.length) return { mean: null, std: null };
      const mean = v.reduce((a, b) => a + b, 0) / v.length;
      const std = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
      return { mean, std };
    }

    function calcZScore(x, mean, std) {
      if (x == null || mean == null || std == null || !Number.isFinite(x)) return null;
      return std < 1e-6 ? 0 : (x - mean) / std;
    }

    function calcStullWetBulb(T, RH) {
      if (T == null || RH == null || !Number.isFinite(T) || !Number.isFinite(RH)) return null;
      const rh = Math.max(5, Math.min(100, RH));
      return T * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(T + rh) - Math.atan(rh - 1.676331) + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) - 4.686035;
    }

    function haversineKm(lat1, lon1, lat2, lon2) {
      const R = 6371.0;
      const r = d => (d * Math.PI) / 180;
      const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
      return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    }

    function calcBearing(lat1, lon1, lat2, lon2) {
      const r = d => (d * Math.PI) / 180;
      const y = Math.sin(r(lon2 - lon1)) * Math.cos(r(lat2));
      const x = Math.cos(r(lat1)) * Math.sin(r(lat2)) - Math.sin(r(lat1)) * Math.cos(r(lat2)) * Math.cos(r(lon2 - lon1));
      return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    }

    function bearingToCompass(deg) {
      if (deg == null || !Number.isFinite(deg)) return '—';
      const dirs = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
      return dirs[Math.round(deg / 22.5) % 16];
    }

    function formatRelativeAge(epochOrIso) {
      if (!epochOrIso) return '—';
      const ms = typeof epochOrIso === 'number' ? epochOrIso : new Date(epochOrIso).getTime();
      if (!Number.isFinite(ms)) return '—';
      const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
      if (sec < 60) return 'just now';
      if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
      if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
      return `${Math.floor(sec / 86400)}d ago`;
    }

    // Campbell-Bozorgnia NGA-West2 PGV (cm/s)
    function calcPGV(mag, distKm, depthKm = 10) {
      if (mag == null || distKm == null) return 0;
      const rHyp = Math.sqrt(distKm * distKm + Math.max(1, depthKm) ** 2);
      const lnPGV = -2.2 + 1.05 * (mag - 5.0) - 1.18 * Math.log(Math.sqrt(rHyp * rHyp + 42.25)) - 0.0025 * rHyp;
      return Math.max(0.01, Math.exp(lnPGV) * 18.0);
    }

    // Tajima & Hayashida P/S-Wave Lead Time: Δt = R_hyp * (1/3.4 - 1/5.8)
    function calcPSLeadSec(distKm, depthKm = 10) {
      if (distKm == null) return 0;
      const rHyp = Math.sqrt(distKm * distKm + Math.max(1, depthKm) ** 2);
      return Math.max(0, rHyp * (1 / 3.4 - 1 / 5.8));
    }

    function calcDownwindPlume(station, eonetEvents, windDirFrom, windSpeedKmh) {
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

    const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    function formatLocalIso(iso, dateOnly = false, tzAbbr = '') {
      if (!iso || typeof iso !== 'string') return 'LIVE';
      const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
      if (!m) return iso;
      const mon = MONTHS_SHORT[Math.max(0, Math.min(11, parseInt(m[2], 10) - 1))] || m[2];
      const day = parseInt(m[3], 10);
      if (dateOnly || !m[4]) return `${mon} ${day}`;
      return `${mon} ${day} · ${m[4]}:${m[5]}${tzAbbr ? ` ${tzAbbr}` : ''}`;
    }

    function destPoint(lat, lon, brgDeg, distKm) {
      const R = 6371, d = distKm / R;
      const p1 = (lat * Math.PI) / 180, l1 = (lon * Math.PI) / 180, b = (brgDeg * Math.PI) / 180;
      const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
      const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
      return [(((l2 * 180) / Math.PI + 540) % 360) - 180, (p2 * 180) / Math.PI];
    }

    // Rule #14: Explicit plain-English urgency copy (never rely on color alone)
    function urgencyCopy(status) {
      const s = String(status || '').toUpperCase();
      if (s === 'DANGER' || s === 'SEVERE') return 'ACT IMMEDIATELY · SEVERE HAZARD';
      if (s === 'ELEVATED') return 'PREPARE NOW · ELEVATED RISK';
      if (s === 'MODERATE' || s === 'WATCH') return 'MONITOR CONDITIONS';
      return 'ALL CLEAR · NOMINAL';
    }

    function wmoText(code) {
      const m = {
        0: 'Clear Sky', 1: 'Mainly Clear', 2: 'Partly Cloudy', 3: 'Overcast',
        45: 'Fog', 48: 'Rime Fog', 51: 'Light Drizzle', 53: 'Drizzle', 55: 'Dense Drizzle',
        61: 'Light Rain', 63: 'Moderate Rain', 65: 'Heavy Rain', 71: 'Light Snow', 73: 'Snow',
        75: 'Heavy Snow', 80: 'Rain Showers', 81: 'Heavy Showers', 82: 'Violent Showers',
        95: 'Thunderstorm', 96: 'Thunderstorm + Hail', 99: 'Severe Thunderstorm'
      };
      return m[code] || 'Atmospheric Nominal';
    }

    // =========================================================================
    // 3. WEB AUDIO PROCEDURAL SYNTH & 2800Hz ITU-R MORSE SOS SIREN
    // =========================================================================
    class AudioSynth {
      constructor() { this.ctx = null; this.muted = true; this.sosOn = false; this.timer = null; }
      ensure() {
        if (!this.ctx) { const AC = window.AudioContext || window.webkitAudioContext; if (AC) this.ctx = new AC(); }
        if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return this.ctx;
      }
      tick(freq = 620, dur = 0.028) {
        if (this.muted) return;
        const ctx = this.ensure(); if (!ctx) return;
        try {
          const osc = ctx.createOscillator(), g = ctx.createGain();
          osc.type = 'sine'; osc.frequency.setValueAtTime(freq, ctx.currentTime);
          g.gain.setValueAtTime(0.04, ctx.currentTime);
          g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
          osc.connect(g); g.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + dur);
        } catch {}
      }
      // 1. Mechanical Detent Click (high-pass filtered 1100Hz, 12ms)
      detent(pitchShift = 0) {
        if (this.muted) return;
        const ctx = this.ensure(); if (!ctx) return;
        try {
          const t = ctx.currentTime;
          const osc = ctx.createOscillator(), filt = ctx.createBiquadFilter(), g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(1100 + pitchShift, t);
          filt.type = 'highpass'; filt.frequency.setValueAtTime(850, t);
          g.gain.setValueAtTime(0.06, t);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 0.012);
          osc.connect(filt); filt.connect(g); g.connect(ctx.destination);
          osc.start(t); osc.stop(t + 0.014);
        } catch {}
      }
      // 2. Soft Glass Chime (528Hz + 792Hz dual-harmonic sine bell)
      cityChime() {
        if (this.muted) return;
        const ctx = this.ensure(); if (!ctx) return;
        try {
          const t = ctx.currentTime;
          [[528, 0.055, 0.42], [792, 0.032, 0.34]].forEach(([f, amp, dur]) => {
            const osc = ctx.createOscillator(), g = ctx.createGain();
            osc.type = 'sine'; osc.frequency.setValueAtTime(f, t);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(amp, t + 0.014);
            g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            osc.connect(g); g.connect(ctx.destination);
            osc.start(t); osc.stop(t + dur + 0.02);
          });
        } catch {}
      }
      // 3. Protocol Check Chime (ascending two-note harmonic pulse)
      checkChime() {
        if (this.muted) return;
        const ctx = this.ensure(); if (!ctx) return;
        try {
          const t = ctx.currentTime;
          [[587.33, 0, 0.14], [880, 0.065, 0.22]].forEach(([f, off, dur]) => {
            const osc = ctx.createOscillator(), g = ctx.createGain();
            osc.type = 'sine'; osc.frequency.setValueAtTime(f, t + off);
            g.gain.setValueAtTime(0.0001, t + off);
            g.gain.linearRampToValueAtTime(0.048, t + off + 0.01);
            g.gain.exponentialRampToValueAtTime(0.0001, t + off + dur);
            osc.connect(g); g.connect(ctx.destination);
            osc.start(t + off); osc.stop(t + off + dur + 0.02);
          });
        } catch {}
      }
      startSOS() {
        const ctx = this.ensure(); if (!ctx) return;
        this.stopSOS(); this.sosOn = true;
        this.activeNodes = [];
        const master = ctx.createGain();
        master.gain.setValueAtTime(1.0, ctx.currentTime);
        master.connect(ctx.destination);
        this.sosGainNode = master;
        const u = 0.11, seq = [1,1,1,1,1,3, 3,1,3,1,3,3, 1,1,1,1,1,7];
        const run = () => {
          if (!this.sosOn || !this.sosGainNode) return;
          let t = ctx.currentTime + 0.03;
          for (let i = 0; i < seq.length; i++) {
            const d = seq[i] * u;
            if (i % 2 === 0) {
              const osc = ctx.createOscillator(), g = ctx.createGain();
              osc.type = 'sine'; osc.frequency.setValueAtTime(2800, t);
              g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.16, t + 0.008);
              g.gain.setValueAtTime(0.16, t + d - 0.008); g.gain.linearRampToValueAtTime(0.0001, t + d);
              osc.connect(g); g.connect(this.sosGainNode);
              osc.start(t); osc.stop(t + d + 0.01);
              this.activeNodes.push(osc);
              osc.onended = () => { this.activeNodes = (this.activeNodes || []).filter(n => n !== osc); };
            }
            t += d;
          }
          this.timer = setTimeout(run, seq.reduce((a, b) => a + b, 0) * u * 1000);
        };
        run();
      }
      stopSOS() {
        this.sosOn = false;
        if (this.timer) { clearTimeout(this.timer); this.timer = null; }
        const ctx = this.ctx;
        if (this.sosGainNode && ctx) {
          try {
            const now = ctx.currentTime;
            this.sosGainNode.gain.cancelScheduledValues(now);
            this.sosGainNode.gain.setValueAtTime(Math.max(0.0001, this.sosGainNode.gain.value), now);
            this.sosGainNode.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);
          } catch {}
        }
        (this.activeNodes || []).forEach(osc => {
          try { osc.stop(); } catch {}
          try { osc.disconnect(); } catch {}
        });
        this.activeNodes = [];
        if (this.sosGainNode) {
          const oldGain = this.sosGainNode;
          this.sosGainNode = null;
          setTimeout(() => { try { oldGain.disconnect(); } catch {} }, 35);
        }
      }
    }
    const audioSynth = new AudioSynth();

    // =========================================================================
    // 3B. ROLLING ODOMETER NUMBER (<RollingNumber />) & SEPARATED VALUE/UNIT
    // =========================================================================
    function RollingNumber({ value, decimals = 1, fallback = '—' }) {
      const valid = typeof value === 'number' && Number.isFinite(value);
      const [display, setDisplay] = useState(valid ? value : null);
      const curRef = useRef(valid ? value : null);

      useEffect(() => {
        if (!valid) { curRef.current = null; setDisplay(null); return; }
        const startVal = curRef.current != null && Number.isFinite(curRef.current) ? curRef.current : value;
        if (Math.abs(value - startVal) < 1e-4) { curRef.current = value; setDisplay(value); return; }
        const dur = 280;
        const t0 = performance.now();
        let raf = null;
        const step = (now) => {
          const p = Math.min(1, (now - t0) / dur);
          const ease = 1 - Math.pow(1 - p, 3);
          const next = startVal + (value - startVal) * ease;
          curRef.current = next;
          setDisplay(next);
          if (p < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => { if (raf) cancelAnimationFrame(raf); };
      }, [value, valid]);

      if (display == null || !Number.isFinite(display)) return <span>{fallback}</span>;
      return <span className="tabular-nums">{display.toFixed(decimals)}</span>;
    }

    function MetricUnitValue({ value, decimals = 1, unit = '', unitClass = 'text-lg font-medium opacity-60 align-top ml-0.5' }) {
      return (
        <span className="inline-flex items-start leading-none">
          <RollingNumber value={value} decimals={decimals} />
          {unit && <span className={unitClass}>{unit}</span>}
        </span>
      );
    }

    // =========================================================================
    // 4. 28-TICK FLIGHT PROGRESS BAR (<SegmentedTickBar />)
    // =========================================================================
    function SegmentedTickBar({ ratio = 0.5, accent = '#111111', showPlane = true, leftLabel, rightLabel }) {
      const total = 28;
      const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
      const filled = Math.round(clamped * total);
      return (
        <div className="w-full">
          <div className="flex items-center justify-between gap-[2px] h-5">
            {Array.from({ length: total }).map((_, i) => {
              if (showPlane && i === Math.min(total - 1, Math.max(0, filled - 1))) {
                return <span key={i} className="text-[11px] font-bold leading-none px-0.5 select-none" style={{ color: accent }}>✈</span>;
              }
              return (
                <span
                  key={i}
                  className="flex-1 rounded-full transition-all duration-300"
                  style={{ height: i < filled ? '12px' : '7px', maxWidth: '4px', backgroundColor: i < filled ? accent : 'rgba(28, 27, 25, 0.14)' }}
                />
              );
            })}
          </div>
          {(leftLabel || rightLabel) && (
            <div className="flex justify-between text-[11px] font-mono-num text-[#57534E] mt-1">
              <span>{leftLabel}</span><span>{rightLabel}</span>
            </div>
          )}
        </div>
      );
    }

    // =========================================================================
    // 5. CLICK-TO-DISMISS LIQUID GLASS INTRO SPLASH (NO TIMER, made by - Manan)
    // =========================================================================
    function IntroSplash({ onFinish }) {
      const [exiting, setExiting] = useState(false);
      const dismiss = useCallback(() => {
        if (exiting) return;
        setExiting(true);
        safeStore.setLocal(INTRO_KEY, '1');
        setTimeout(() => onFinish(), 500);
      }, [exiting, onFinish]);

      return (
        <div
          onClick={dismiss}
          role="button"
          tabIndex={0}
          aria-label="Enter Not Boring Hazards"
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') dismiss(); }}
          className={`fixed inset-0 overlay-svh fade-group z-[120] flex flex-col items-center justify-center p-6 cursor-pointer select-none transition-[opacity,transform] duration-500 ${
            exiting ? 'opacity-0 scale-105 pointer-events-none' : 'opacity-100 scale-100'
          }`}
          style={{ background: 'var(--surface-canvas, #F7F4EE)' }}
        >
          <div className="aurora-orb orb-1" />
          <div className="aurora-orb orb-2" />
          <div className="aurora-orb orb-3" />
          <div className="aurora-orb orb-4" />

          <div className="bento-card liquid-glass-card has-ear p-10 sm:p-12 max-w-lg w-full text-center flex flex-col items-center gap-5 relative z-10">
            <div className="matte-sphere-red animate-float-sphere w-24 h-24 rounded-full flex items-center justify-center">
              <span className="font-display text-white text-5xl font-bold leading-none">!</span>
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-mono-num font-bold uppercase tracking-widest bg-black/5 text-[#57534E] mb-3">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FF331F] animate-pulse" />
                ZERO-BACKEND EDGE · 12 LIVE SCIENTIFIC APIS
              </div>
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#1C1B19]">
                (! Not Boring) Hazards
              </h1>
              <p className="hanging-quote text-sm sm:text-base font-medium text-[#57534E] mt-2 max-w-md mx-auto">
                “Global Omni-Hazard Early Warning &amp; Environmental Intelligence”
              </p>
            </div>
            <div className="pt-2 text-xs font-mono-num font-semibold uppercase tracking-widest text-[#57534E] animate-pulse">
              Click anywhere to enter
            </div>
          </div>

          <div className="fixed bottom-6 right-7 z-10 glass-btn px-3.5 py-1.5 rounded-full text-xs font-mono-num text-[#57534E]">
            made by - <span className="font-bold text-[#1C1B19]">Manan</span>
          </div>
        </div>
      );
    }

    // =========================================================================
    // 6A. LIVING SKY STAGE (SCENE A: MULTI-LAYER CSS SKY + 60FPS 2D CANVAS FX)
    // =========================================================================
    function LivingSkyStage({ activeSlice, airData, kpData, unitSystem, fxOverride, onFxOverride }) {
      const canvasRef = useRef(null);
      const [parallax, setParallax] = useState({ x: 0, y: 0 });
      const propsRef = useRef({});

      // Resolve effective sky mode (defaults strictly to Auto Live API data unless user clicks FX preview)
      const resolved = useMemo(() => {
        const sl = activeSlice || {};
        const aqi = airData?.usAqi ?? 0;
        const kp = Number.isFinite(kpData?.kp) ? kpData.kp : 0;

        if (fxOverride && fxOverride !== 'auto') {
          if (fxOverride === 'clear') return { mode: 'clear', windSpeed: 8, windGusts: 14, windDir: 210, precip: 0, cloudCover: 10, aqi, kp, isNight: false, isGolden: false };
          if (fxOverride === 'windy') return { mode: 'cloudy', windSpeed: 34, windGusts: 52, windDir: 250, precip: 0, cloudCover: 58, aqi, kp, isNight: false, isGolden: false };
          if (fxOverride === 'rain') return { mode: 'rain', windSpeed: 22, windGusts: 34, windDir: 230, precip: 6.5, cloudCover: 88, aqi, kp, isNight: false, isGolden: false };
          if (fxOverride === 'storm') return { mode: 'storm', windSpeed: 42, windGusts: 68, windDir: 245, precip: 14.0, cloudCover: 96, aqi, kp, isNight: false, isGolden: false };
          if (fxOverride === 'night') return { mode: 'night', windSpeed: 9, windGusts: 14, windDir: 180, precip: 0, cloudCover: 15, aqi, kp, isNight: true, isGolden: false };
        }

        const wc = sl.weatherCode ?? 0;
        const cape = sl.cape ?? 0;
        const pMm = sl.precip ?? 0;
        const cc = sl.cloudCover ?? 20;
        const isNight = Boolean(sl.isNight);
        const isGolden = Boolean(sl.isGolden);

        let mode = 'clear';
        if (wc >= 95 || cape >= 1400) mode = 'storm';
        else if ((wc >= 71 && wc <= 77) || ((sl.temp ?? 20) <= 0 && pMm > 0.1)) mode = 'snow';
        else if (wc === 45 || wc === 48) mode = 'fog';
        else if ((wc >= 51 && wc <= 67) || (wc >= 80 && wc <= 82) || pMm > 0.1) mode = 'rain';
        else if (isNight) mode = 'night';
        else if (isGolden && cc < 65) mode = 'golden';
        else if (cc >= 55 || (wc >= 2 && wc <= 3)) mode = 'cloudy';
        else mode = 'clear';

        return {
          mode,
          windSpeed: sl.windSpeed ?? 6,
          windGusts: sl.windGusts ?? 10,
          windDir: sl.windDir ?? 180,
          precip: pMm,
          cloudCover: cc,
          temp: sl.temp ?? 20,
          wetBulb: sl.wetBulb ?? 16,
          inPlume: Boolean(sl.inPlume),
          aqi,
          kp,
          isNight,
          isGolden
        };
      }, [activeSlice, airData, kpData, fxOverride]);

      useEffect(() => { propsRef.current = resolved; }, [resolved]);

      // Sky Gradient Palette per Atmospheric State
      const skyBg = {
        clear: 'linear-gradient(180deg, #094596 0%, #1060BD 22%, #1D82DE 46%, #45ACF0 72%, #7DD3FC 100%)',
        golden: 'linear-gradient(180deg, #1B2560 0%, #6A2167 24%, #BE185D 46%, #EC5B24 72%, #FDE047 100%)',
        night: 'linear-gradient(180deg, #040812 0%, #091328 28%, #102040 56%, #172E52 80%, #1E3A5F 100%)',
        cloudy: 'linear-gradient(180deg, #1B3456 0%, #2B486E 28%, #3F6088 56%, #5E7D9F 80%, #7C98B6 100%)',
        rain: 'linear-gradient(180deg, #091222 0%, #11233B 28%, #1C3654 56%, #284460 80%, #334E68 100%)',
        storm: 'linear-gradient(180deg, #060914 0%, #10112A 28%, #1B1A42 56%, #252252 80%, #2E2A5E 100%)',
        snow: 'linear-gradient(180deg, #1C3658 0%, #2E4F75 28%, #476A8F 56%, #6D90B2 80%, #93B5D1 100%)',
        fog: 'linear-gradient(180deg, #283C52 0%, #3E546C 28%, #5B738C 56%, #7C93AA 80%, #9FB3C8 100%)'
      }[resolved.mode] || 'linear-gradient(180deg, #094596 0%, #1060BD 22%, #1D82DE 46%, #45ACF0 72%, #7DD3FC 100%)';

      // 60 FPS HTML5 2D Canvas Weather Physics Loop
      useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        let W = canvas.clientWidth || 560;
        let H = canvas.clientHeight || 340;
        const resize = () => {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          W = canvas.clientWidth || 560;
          H = canvas.clientHeight || 340;
          canvas.width = Math.round(W * dpr);
          canvas.height = Math.round(H * dpr);
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
        if (ro) ro.observe(canvas);
        window.addEventListener('resize', resize);

        // Deterministic particle pools (zero Math.random)
        const stars = Array.from({ length: 58 }, (_, i) => ({
          x: detHash(i, 11), y: detHash(i, 12) * 0.68, r: 0.7 + detHash(i, 13) * 1.4, phase: detHash(i, 14) * 6.28
        }));
        const motes = Array.from({ length: 24 }, (_, i) => ({
          x: detHash(i, 21), y: detHash(i, 22), r: 1.2 + detHash(i, 23) * 2.2, spd: 0.08 + detHash(i, 24) * 0.14, phase: detHash(i, 25) * 6.28
        }));
        const rainStreaks = Array.from({ length: 85 }, (_, i) => ({
          x: detHash(i, 31) * 1.2 - 0.1, y: detHash(i, 32), len: 14 + detHash(i, 33) * 20, spd: 9 + detHash(i, 34) * 8
        }));
        const glassDrops = Array.from({ length: 26 }, (_, i) => ({
          x: 0.06 + detHash(i, 41) * 0.88,
          y: 0.08 + detHash(i, 42) * 0.78,
          r: 2.2 + detHash(i, 43) * 4.2,
          sliding: i % 4 === 0,
          vy: 0.15 + detHash(i, 44) * 0.45,
          trail: []
        }));
        const windRibbons = Array.from({ length: 9 }, (_, i) => ({
          x: detHash(i, 51) * 1.3 - 0.3,
          y: 0.12 + detHash(i, 52) * 0.68,
          len: 95 + detHash(i, 53) * 130,
          amp: 6 + detHash(i, 54) * 14,
          phase: detHash(i, 55) * 6.28,
          spd: 0.004 + detHash(i, 56) * 0.006
        }));
        const cloudRibbons = Array.from({ length: 6 }, (_, i) => ({
          x: detHash(i, 61), y: 0.14 + (i / 6) * 0.48, w: 180 + detHash(i, 62) * 200, h: 16 + detHash(i, 63) * 24, spd: 0.0005 + detHash(i, 64) * 0.0007
        }));
        const snowFlakes = Array.from({ length: 48 }, (_, i) => ({
          x: detHash(i, 71), y: detHash(i, 72), r: 1.4 + detHash(i, 73) * 2.8, spd: 0.4 + detHash(i, 74) * 1.1, phase: detHash(i, 75) * 6.28
        }));
        const embers = Array.from({ length: 28 }, (_, i) => ({
          x: detHash(i, 91), y: 0.55 + detHash(i, 92) * 0.45, r: 1.1 + detHash(i, 93) * 2.0, spd: 0.35 + detHash(i, 94) * 0.7, phase: detHash(i, 95) * 6.28
        }));

        let raf = null;
        let t0 = performance.now();
        let lastTime = t0;
        let lightningFlash = 0;
        let lastBoltSec = -10;
        let boltPts = [];

        const drawFrame = (now) => {
          raf = requestAnimationFrame(drawFrame);
          if (document.hidden) { lastTime = now; return; }
          const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
          lastTime = now;
          const step = dt * 60;
          const t = (now - t0) * 0.001;
          const st = propsRef.current;
          ctx.clearRect(0, 0, W, H);

          // 1. Twinkling Stars (Night)
          if (st.mode === 'night') {
            stars.forEach(s => {
              const alpha = 0.35 + 0.6 * (0.5 + 0.5 * Math.sin(t * 2.2 + s.phase));
              ctx.fillStyle = `rgba(248, 250, 252, ${alpha.toFixed(2)})`;
              ctx.beginPath();
              ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
              ctx.fill();
            });
          }

          // 2. Shimmering Silk Aurora Ribbons (Space Weather Kp >= 5)
          if (st.kp >= 5) {
            for (let b = 0; b < 3; b++) {
              ctx.save();
              ctx.beginPath();
              const baseY = H * (0.14 + b * 0.09);
              for (let x = 0; x <= W; x += 18) {
                const y = baseY + Math.sin(x * 0.012 + t * (1.2 + b * 0.3) + b) * 18;
                if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
              }
              const ag = ctx.createLinearGradient(0, baseY - 24, 0, baseY + 34);
              ag.addColorStop(0, b % 2 === 0 ? 'rgba(52, 211, 153, 0.38)' : 'rgba(167, 139, 250, 0.34)');
              ag.addColorStop(1, 'rgba(52, 211, 153, 0)');
              ctx.strokeStyle = ag;
              ctx.lineWidth = 22;
              ctx.stroke();
              ctx.restore();
            }
          }

          // 3. Silky Parallax Horizontal Cloud & Mist Ribbons (Cloudy / Fog / Rain / Storm)
          if (st.mode === 'cloudy' || st.mode === 'fog' || st.mode === 'rain' || st.mode === 'storm') {
            cloudRibbons.forEach((cr, idx) => {
              const cx = (((cr.x + t * cr.spd * (1 + (st.windSpeed || 8) * 0.05)) % 1.4) - 0.2) * W;
              const cy = cr.y * H;
              const cg = ctx.createRadialGradient(cx, cy, cr.h * 0.2, cx, cy, cr.w * 0.65);
              const op = st.mode === 'fog' ? 0.30 : st.mode === 'storm' ? 0.16 : 0.22;
              cg.addColorStop(0, `rgba(226, 232, 240, ${op})`);
              cg.addColorStop(1, 'rgba(226, 232, 240, 0)');
              ctx.fillStyle = cg;
              ctx.beginPath();
              ctx.ellipse(cx, cy, cr.w, cr.h, 0, 0, Math.PI * 2);
              ctx.fill();
            });
          }

          // 4. Floating Golden Light Motes (Clear Day / Golden Hour)
          if (st.mode === 'clear' || st.mode === 'golden') {
            motes.forEach(m => {
              const mx = ((m.x + Math.sin(t * m.spd + m.phase) * 0.04 + 1) % 1) * W;
              const my = ((m.y - t * 0.012 * m.spd + 10) % 0.85) * H;
              const a = 0.22 + 0.35 * (0.5 + 0.5 * Math.sin(t * 2 + m.phase));
              ctx.fillStyle = `rgba(254, 240, 138, ${a.toFixed(2)})`;
              ctx.beginPath();
              ctx.arc(mx, my, m.r, 0, Math.PI * 2);
              ctx.fill();
            });
          }

          // 5. Hazard-Reactive: Wildfire Embers (AQI > 100 or inPlume) & Heatwave Shimmer (wetBulb >= 27 or temp >= 34)
          if (st.aqi > 100 || st.inPlume) {
            embers.forEach((em, idx) => {
              em.y -= em.spd * 0.0018 * step;
              em.x = (em.x + Math.sin(t * 1.6 + em.phase) * 0.0008 * step + 1) % 1;
              if (em.y < 0.18) { em.y = 0.98; em.x = detHash(Math.floor(t * 20) + idx * 13, 91); }
              const glow = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * 4.5 + em.phase));
              const ex = em.x * W, ey = em.y * H;
              ctx.save();
              ctx.fillStyle = idx % 3 === 0 ? `rgba(254, 215, 170, ${glow.toFixed(2)})` : `rgba(251, 113, 33, ${glow.toFixed(2)})`;
              ctx.shadowColor = '#F97316';
              ctx.shadowBlur = 7;
              ctx.beginPath();
              ctx.arc(ex, ey, em.r, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            });
          }
          if ((st.wetBulb ?? 0) >= 27 || (st.temp ?? 0) >= 34) {
            for (let w = 0; w < 4; w++) {
              const baseY = H * (0.72 + w * 0.055);
              ctx.save();
              ctx.beginPath();
              for (let x = 0; x <= W; x += 22) {
                const y = baseY + Math.sin(x * 0.025 + t * (2.6 + w * 0.4) + w) * 4.5;
                if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
              }
              ctx.strokeStyle = 'rgba(254, 243, 199, 0.16)';
              ctx.lineWidth = 6;
              ctx.stroke();
              ctx.restore();
            }
          }

          // 6. Aerodynamic Flowing Wind-Gust Ribbons (subtle >= 5 km/h, intense >= 18 or gusts >= 28)
          const ws = st.windSpeed || 0, wg = st.windGusts || 0;
          if (ws >= 5 || wg >= 18) {
            const intense = ws >= 18 || wg >= 28;
            const count = intense ? windRibbons.length : 4;
            const speedMult = Math.max(0.7, Math.min(3.2, (ws + wg * 0.4) / 14));
            const windTiltY = Math.sin((((st.windDir ?? 220) - 180) * Math.PI) / 180) * 18;
            for (let i = 0; i < count; i++) {
              const r = windRibbons[i];
              r.x = (r.x + r.spd * speedMult * step * 0.25) % 1.45;
              const prog = r.x;
              const startX = (prog - 0.25) * W;
              const baseY = r.y * H;
              const fade = Math.sin(Math.min(1, Math.max(0, prog / 1.35)) * Math.PI);
              ctx.save();
              ctx.beginPath();
              for (let s = 0; s <= 18; s++) {
                const frac = s / 18;
                const px = startX + frac * r.len;
                const py = baseY + frac * windTiltY + Math.sin(frac * Math.PI * 2 + t * 3 + r.phase) * r.amp * (0.4 + frac * 0.6);
                if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
              }
              const lg = ctx.createLinearGradient(startX, baseY, startX + r.len, baseY + windTiltY);
              const peakAlpha = (intense ? 0.48 : 0.24) * fade;
              lg.addColorStop(0, 'rgba(255,255,255,0)');
              lg.addColorStop(0.5, `rgba(224, 242, 254, ${peakAlpha.toFixed(2)})`);
              lg.addColorStop(1, 'rgba(255,255,255,0)');
              ctx.strokeStyle = lg;
              ctx.lineWidth = intense ? 2.1 : 1.3;
              ctx.lineCap = 'round';
              ctx.stroke();
              ctx.restore();
            }
          }

          // 7. Thunderstorm Forked Lightning Bolts + Sky Flash
          if (st.mode === 'storm') {
            if (t - lastBoltSec > 3.4 + (Math.floor(t) % 3)) {
              lastBoltSec = t;
              lightningFlash = 0.55;
              const bx = W * (0.28 + detHash(Math.floor(t), 81) * 0.48);
              boltPts = [[bx, 0]];
              let cx = bx, cy = 0;
              for (let s = 0; s < 7; s++) {
                cx += (detHash(s + Math.floor(t), 82) - 0.5) * 44;
                cy += H * 0.11;
                boltPts.push([cx, cy]);
              }
            }
            if (lightningFlash > 0.01) {
              ctx.fillStyle = `rgba(224, 242, 254, ${(lightningFlash * 0.35).toFixed(2)})`;
              ctx.fillRect(0, 0, W, H);
              if (boltPts.length > 1) {
                ctx.save();
                ctx.strokeStyle = `rgba(255, 255, 255, ${Math.min(1, lightningFlash * 2).toFixed(2)})`;
                ctx.shadowColor = '#38BDF8';
                ctx.shadowBlur = 14;
                ctx.lineWidth = 2.6;
                ctx.beginPath();
                boltPts.forEach(([x, y], idx) => idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y));
                ctx.stroke();
                // Branch fork
                if (boltPts[3]) {
                  ctx.lineWidth = 1.4;
                  ctx.beginPath();
                  ctx.moveTo(boltPts[3][0], boltPts[3][1]);
                  ctx.lineTo(boltPts[3][0] + 26, boltPts[3][1] + 28);
                  ctx.lineTo(boltPts[3][0] + 18, boltPts[3][1] + 52);
                  ctx.stroke();
                }
                ctx.restore();
              }
              lightningFlash *= Math.pow(0.86, step);
            }
          }

          // 8. Rain Streaks + Realistic On-Glass Translucent Water Droplets
          if (st.mode === 'rain' || st.mode === 'storm') {
            const windTilt = Math.sin(((st.windDir || 220) * Math.PI) / 180) * Math.min(10, (st.windSpeed || 15) * 0.25);
            ctx.strokeStyle = 'rgba(186, 230, 253, 0.45)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            rainStreaks.forEach((d, idx) => {
              d.y += (d.spd * 0.0045) * step;
              d.x += windTilt * 0.0005 * step;
              if (d.y > 1.05) { d.y = -0.08; d.x = detHash(Math.floor(t * 60) + idx * 17, 31) * 1.2 - 0.1; }
              const px = d.x * W, py = d.y * H;
              ctx.moveTo(px, py);
              ctx.lineTo(px + windTilt * 0.9, py + d.len);
            });
            ctx.stroke();

            // Foreground On-Glass Water Droplets with top specular highlight + dark lower refraction rim + sliding wet trail
            glassDrops.forEach((gd, i) => {
              if (gd.sliding) {
                gd.y += gd.vy * 0.0014 * step;
                if (gd.y > 0.96) { gd.y = 0.05; gd.trail = []; }
                if (Math.floor(t * 20) % 2 === 0) {
                  gd.trail.push({ x: gd.x * W, y: gd.y * H });
                  if (gd.trail.length > 14) gd.trail.shift();
                }
                if (gd.trail.length > 2) {
                  ctx.strokeStyle = 'rgba(224, 242, 254, 0.22)';
                  ctx.lineWidth = gd.r * 0.55;
                  ctx.lineCap = 'round';
                  ctx.beginPath();
                  gd.trail.forEach((tp, idx) => idx === 0 ? ctx.moveTo(tp.x, tp.y) : ctx.lineTo(tp.x, tp.y));
                  ctx.stroke();
                }
              }
              const gx = gd.x * W, gy = gd.y * H;
              // Dark lower refraction rim
              ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
              ctx.beginPath();
              ctx.ellipse(gx, gy + 1.1, gd.r, gd.r * 1.15, 0, 0, Math.PI * 2);
              ctx.fill();
              // Translucent glass body
              const dg = ctx.createRadialGradient(gx - gd.r * 0.3, gy - gd.r * 0.3, 0.4, gx, gy, gd.r * 1.1);
              dg.addColorStop(0, 'rgba(255, 255, 255, 0.65)');
              dg.addColorStop(0.55, 'rgba(224, 242, 254, 0.22)');
              dg.addColorStop(1, 'rgba(14, 165, 233, 0.16)');
              ctx.fillStyle = dg;
              ctx.beginPath();
              ctx.ellipse(gx, gy, gd.r, gd.r * 1.12, 0, 0, Math.PI * 2);
              ctx.fill();
              // Crisp bright top specular highlight
              ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
              ctx.beginPath();
              ctx.arc(gx - gd.r * 0.32, gy - gd.r * 0.34, Math.max(0.8, gd.r * 0.26), 0, Math.PI * 2);
              ctx.fill();
            });
          }

          // 9. Multi-Depth Snowflakes
          if (st.mode === 'snow') {
            snowFlakes.forEach(sf => {
              sf.y += sf.spd * 0.0025 * step;
              if (sf.y > 1.04) sf.y = -0.04;
              const sx = ((sf.x + Math.sin(t * 1.4 + sf.phase) * 0.03 + 1) % 1) * W;
              ctx.fillStyle = sf.r > 2.6 ? 'rgba(255,255,255,0.92)' : 'rgba(224,242,254,0.55)';
              ctx.beginPath();
              ctx.arc(sx, sf.y * H, sf.r, 0, Math.PI * 2);
              ctx.fill();
            });
          }
        };
        raf = requestAnimationFrame(drawFrame);

        return () => {
          if (raf) cancelAnimationFrame(raf);
          if (ro) ro.disconnect();
          window.removeEventListener('resize', resize);
        };
      }, []);

      const handlePointerMove = (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setParallax({
          x: ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 16,
          y: ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 10
        });
      };

      const fxButtons = [
        { id: 'auto', label: 'Auto (Live)' },
        { id: 'clear', label: '☀ Clear' },
        { id: 'windy', label: '💨 Windy' },
        { id: 'rain', label: '🌧 Rain' },
        { id: 'storm', label: '⛈ Storm' },
        { id: 'night', label: '🌙 Night' }
      ];

      return (
        <div
          onPointerMove={handlePointerMove}
          onPointerLeave={() => setParallax({ x: 0, y: 0 })}
          className="relative w-full h-full overflow-hidden select-none"
          style={{ background: skyBg, transition: 'background 0.9s ease' }}
        >
          {/* Radiant Golden Sun Aura + Diagonal Volumetric Sunbeams (Clear Day / Golden Hour) */}
          {(resolved.mode === 'clear' || resolved.mode === 'golden') && (
            <div
              className="absolute inset-0 pointer-events-none transition-transform duration-300"
              style={{ transform: `translate3d(${parallax.x * -0.5}px, ${parallax.y * -0.5}px, 0)` }}
            >
              <div
                className="absolute -top-14 -right-12 w-64 h-64 rounded-full"
                style={{
                  background: 'radial-gradient(circle, rgba(254,240,138,0.95) 0%, rgba(251,146,60,0.45) 42%, rgba(251,146,60,0) 74%)',
                  filter: 'blur(14px)'
                }}
              />
              {/* Diagonal volumetric god rays */}
              <div
                className="absolute top-[-30%] right-[8%] w-28 h-[160%] rotate-[28deg] opacity-20"
                style={{ background: 'linear-gradient(180deg, rgba(254,240,138,0.85) 0%, rgba(254,240,138,0) 75%)' }}
              />
              <div
                className="absolute top-[-25%] right-[24%] w-16 h-[150%] rotate-[34deg] opacity-15"
                style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0) 75%)' }}
              />
            </div>
          )}

          {/* Crisp Glowing Crescent Moon & Silver Halo (Night) */}
          {resolved.mode === 'night' && (
            <div
              className="absolute top-7 right-10 pointer-events-none transition-transform duration-300"
              style={{ transform: `translate3d(${parallax.x * -0.4}px, ${parallax.y * -0.4}px, 0)` }}
            >
              <div className="relative w-16 h-16 flex items-center justify-center">
                <div className="absolute -inset-5 rounded-full" style={{ background: 'radial-gradient(circle, rgba(226,232,240,0.38) 0%, rgba(148,163,184,0) 70%)' }} />
                <svg viewBox="0 0 64 64" className="w-12 h-12 drop-shadow-[0_0_12px_rgba(248,250,252,0.75)]">
                  <path d="M40 10 A22 22 0 1 0 54 44 A17 17 0 1 1 40 10 Z" fill="#F8FAFC" />
                </svg>
              </div>
            </div>
          )}

          {/* Warm Amber-Ochre Horizon Glow when Smoke / High AQI > 100 or In Plume */}
          {(resolved.aqi > 100 || resolved.inPlume) && (
            <div
              className="absolute inset-x-0 bottom-0 h-[44%] pointer-events-none"
              style={{ background: 'linear-gradient(0deg, rgba(234, 88, 12, 0.38) 0%, rgba(234, 88, 12, 0.28) 22%, rgba(251, 146, 60, 0.16) 48%, rgba(251, 146, 60, 0.05) 76%, transparent 100%)' }}
            />
          )}

          {/* 60 FPS HTML5 2D Canvas Weather Physics Layer */}
          <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />

          {/* Procedural Photographic Film Grain Overlay (2.5% opacity, mix-blend-mode: overlay) */}
          <div
            className="absolute inset-0 pointer-events-none"
            style={{
              opacity: 0.025,
              mixBlendMode: 'overlay',
              backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")"
            }}
          />

          {/* 3-Layer Depth-Parallax Mountain Ridges (0.2x far mist, 0.45x mid, 0.8x foreground) */}
          <svg
            viewBox="0 0 600 120"
            preserveAspectRatio="none"
            className="absolute -inset-x-4 bottom-0 w-[calc(100%+2rem)] h-28 pointer-events-none transition-transform duration-300"
            style={{ transform: `translate3d(${parallax.x * 0.2}px, ${parallax.y * 0.12}px, 0)` }}
          >
            <path d="M0 120 L0 64 Q80 28 168 50 T340 34 T510 48 T600 36 L600 120 Z" fill="rgba(226, 232, 240, 0.20)" />
          </svg>
          <svg
            viewBox="0 0 600 120"
            preserveAspectRatio="none"
            className="absolute -inset-x-4 bottom-0 w-[calc(100%+2rem)] h-24 pointer-events-none transition-transform duration-300"
            style={{ transform: `translate3d(${parallax.x * 0.45}px, ${parallax.y * 0.25}px, 0)` }}
          >
            <path d="M0 120 L0 74 Q95 44 185 66 T375 54 T520 68 L600 56 L600 120 Z" fill="rgba(15, 23, 42, 0.30)" />
          </svg>
          <svg
            viewBox="0 0 600 120"
            preserveAspectRatio="none"
            className="absolute -inset-x-4 bottom-0 w-[calc(100%+2rem)] h-20 pointer-events-none transition-transform duration-300"
            style={{ transform: `translate3d(${parallax.x * 0.8}px, ${parallax.y * 0.4}px, 0)` }}
          >
            <path d="M0 120 L0 90 Q110 64 225 84 T440 76 T600 82 L600 120 Z" fill="rgba(9, 13, 24, 0.54)" />
          </svg>

          {/* Crisp Pure-White High-Contrast Hero Typography Overlay with Rolling Odometer */}
          <div className="absolute top-4 left-4 pointer-events-none z-10">
            <div className="font-display text-5xl sm:text-6xl font-bold text-white leading-none" style={{ textShadow: '0 2px 16px rgba(0,0,0,0.34)' }}>
              <MetricUnitValue
                value={activeSlice?.temp != null ? (unitSystem === 'imperial' ? activeSlice.temp * 9 / 5 + 32 : activeSlice.temp) : null}
                decimals={1}
                unit={unitSystem === 'imperial' ? '°F' : '°C'}
                unitClass="text-xl sm:text-2xl font-medium opacity-75 align-top ml-1"
              />
            </div>
            <div className="text-xs font-semibold text-white/95 mt-1.5 flex items-center gap-1.5" style={{ textShadow: '0 2px 10px rgba(0,0,0,0.38)' }}>
              <span className="font-serif-accent text-base font-medium tracking-wide">{wmoText(activeSlice?.weatherCode)}</span>
              <span className="opacity-70">·</span>
              <span className="font-mono-num text-[11px]">Wind {fmt.wind(activeSlice?.windSpeed, unitSystem)} (Gusts {fmt.wind(activeSlice?.windGusts, unitSystem)})</span>
            </div>
          </div>

          {/* Unobtrusive Weather FX Preview Switcher (Bottom-Left, Defaults to Auto Live) */}
          <div className="absolute bottom-3 left-3 z-20 flex flex-wrap items-center gap-1 px-1.5 py-1 rounded-full bg-black/30 backdrop-blur-md border border-white/20">
            {fxButtons.map(b => (
              <button
                key={b.id}
                onClick={() => onFxOverride(b.id)}
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold transition cursor-pointer ${
                  fxOverride === b.id ? 'bg-white text-[#1C1B19] shadow-sm' : 'text-white/85 hover:text-white'
                }`}
              >
                {b.label}
              </button>
            ))}
          </div>

          {/* Bottom-Right Translucent Frosted Telemetry Pill */}
          <div className="hidden sm:block absolute bottom-3 right-3 z-10 px-3 py-1 rounded-full bg-black/30 backdrop-blur-md border border-white/25 font-mono-num text-[11px] font-bold text-white">
            MSL {activeSlice?.pres != null ? `${activeSlice.pres.toFixed(1)} hPa` : '—'} · CAPE {Math.round(activeSlice?.cape ?? 0)} J/kg
          </div>
        </div>
      );
    }

    // =========================================================================
    // 6B. THREE.JS 3D TERRAIN VIEWPORT (STRICTLY SCENE B · TERRAIN / FLOOD ONLY)
    // =========================================================================
    function ThreeDioramaViewport({ seismicData, marineData, activeSlice }) {
      const mountRef = useRef(null);
      const propsRef = useRef({});

      useEffect(() => {
        propsRef.current = { seismicData, marineData, activeSlice };
      }, [seismicData, marineData, activeSlice]);

      useEffect(() => {
        const container = mountRef.current;
        if (!container) return;
        

        const w = container.clientWidth || 540;
        const h = container.clientHeight || 340;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100);
        camera.position.set(0, 1.25, 6.2);
        camera.lookAt(0, 0, 0);

        let renderer;
        try {
          renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
        } catch { return; }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 1.05));
        const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
        keyLight.position.set(4.5, 7, 5.5);
        scene.add(keyLight);

        // SCENE B: Isometric Crustal Terrain Slice (Flood, Swell, Seismic Rings)
        const groupB = new THREE.Group();
        scene.add(groupB);

        const slabMat = new THREE.MeshStandardMaterial({ color: 0xd6cab8, roughness: 0.65 });
        const slab = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.70, 2.45), slabMat);
        slab.position.y = -0.35;
        groupB.add(slab);

        const mantle = new THREE.Mesh(new THREE.BoxGeometry(3.52, 0.40, 2.38), new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.85 }));
        mantle.position.y = -0.90;
        groupB.add(mantle);

        const riverMat = new THREE.MeshPhysicalMaterial({ color: 0x0ea5e9, roughness: 0.16, clearcoat: 1.0, transparent: true, opacity: 0.88 });
        const riverMesh = new THREE.Mesh(new THREE.BoxGeometry(3.62, 0.26, 0.84), riverMat);
        riverMesh.position.set(0, 0.06, 0.05);
        groupB.add(riverMesh);

        const waveGeo = new THREE.PlaneGeometry(3.5, 0.88, 18, 6);
        const waveMat = new THREE.MeshPhysicalMaterial({ color: 0x38bdf8, roughness: 0.18, clearcoat: 1.0, side: THREE.DoubleSide, transparent: true, opacity: 0 });
        const waveMesh = new THREE.Mesh(waveGeo, waveMat);
        waveMesh.rotation.x = -Math.PI / 2; waveMesh.position.set(0, 0.22, 0.84);
        groupB.add(waveMesh);

        const qRings = [0, 1, 2].map(i => {
          const rm = new THREE.Mesh(
            new THREE.RingGeometry(0.28 + i * 0.30, 0.35 + i * 0.30, 48),
            new THREE.MeshBasicMaterial({ color: 0xff331f, side: THREE.DoubleSide, transparent: true, opacity: 0 })
          );
          rm.rotation.x = -Math.PI / 2; rm.position.set(0.35, -0.82 - i * 0.05, -0.15);
          groupB.add(rm);
          return rm;
        });

        let dragging = false, lx = 0, ly = 0, rotY = 0.28, rotX = 0.16, curY = 0.28, curX = 0.16;
        const onDown = (e) => { dragging = true; lx = e.clientX; ly = e.clientY; };
        const onMove = (e) => {
          if (!dragging) return;
          rotY += (e.clientX - lx) * 0.008;
          rotX = Math.max(-0.45, Math.min(0.6, rotX + (e.clientY - ly) * 0.006));
          lx = e.clientX; ly = e.clientY;
        };
        const onUp = () => { dragging = false; };
        const onResize = () => {
          if (!container) return;
          const nw = container.clientWidth || 540, nh = container.clientHeight || 340;
          camera.aspect = nw / nh; camera.updateProjectionMatrix(); renderer.setSize(nw, nh);
        };

        let ctxLost = false;
        const onCtxLost = (e) => { e.preventDefault(); ctxLost = true; };
        const onCtxRestored = () => { ctxLost = false; onResize(); };
        renderer.domElement.addEventListener('webglcontextlost', onCtxLost, false);
        renderer.domElement.addEventListener('webglcontextrestored', onCtxRestored, false);
        renderer.domElement.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('resize', onResize);

        let raf = null;
        const clock = new THREE.Clock();
        const animate = () => {
          raf = requestAnimationFrame(animate);
          if (document.hidden || ctxLost) return;
          const t = clock.getElapsedTime();
          const { seismicData: sd, marineData: md, activeSlice: sl } = propsRef.current;
          curY += (rotY - curY) * 0.08; curX += (rotX - curX) * 0.08;

          groupB.rotation.y = curY + Math.sin(t * 0.25) * 0.15;
          groupB.rotation.x = 0.34 + curX * 0.3;
          const fr = Math.max(0.2, Math.min(2.6, sl?.floodRatio ?? 0.45));
          riverMesh.scale.y = 0.6 + fr * 0.85;
          riverMesh.position.y = 0.02 + (fr - 0.4) * 0.14;
          riverMat.color.setHex(fr >= 1.6 ? 0xff331f : fr >= 1.15 ? 0xf59e0b : 0x0ea5e9);
          slabMat.color.setHex((sl?.soilSatPct ?? 20) >= 55 ? 0x8c7b68 : 0xd6cab8);

          if (md?.hasWaves) {
            waveMat.opacity = 0.78;
            const pa = waveGeo.attributes.position;
            const amp = Math.min(0.26, Math.max(0.04, (md.waveHeight ?? 0.8) * 0.08));
            for (let i = 0; i < pa.count; i++) pa.setZ(i, Math.sin(pa.getX(i) * 2.6 + t * 2.8) * amp);
            pa.needsUpdate = true;
          } else { waveMat.opacity = 0; }

          const nq = sd?.nearest;
          const showQ = Boolean(nq && nq.mag >= 2.5 && nq.distKm <= 600);
          qRings.forEach((ring, idx) => {
            if (showQ) {
              const ph = (t * 0.9 + idx * 0.33) % 1;
              ring.scale.set(0.6 + ph * 1.4, 0.6 + ph * 1.4, 1);
              ring.material.opacity = (1 - ph) * (nq.mag >= 5 ? 0.9 : 0.55);
            } else { ring.material.opacity = 0; }
          });

          renderer.render(scene, camera);
        };
        animate();

        return () => {
          if (raf) cancelAnimationFrame(raf);
          renderer.domElement.removeEventListener('webglcontextlost', onCtxLost);
          renderer.domElement.removeEventListener('webglcontextrestored', onCtxRestored);
          renderer.domElement.removeEventListener('pointerdown', onDown);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('resize', onResize);
          scene.traverse(obj => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
              if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
              else obj.material.dispose();
            }
          });
          renderer.dispose();
          if (container) container.innerHTML = '';
        };
      }, []);

      return <div ref={mountRef} className="w-full h-full touch-none cursor-grab active:cursor-grabbing select-none" title="Drag to orbit terrain cross-section" />;
    }

    // =========================================================================
    // 7. 5-DOMAIN TIMELINE SCRUBBER (28-TICK BAR + LIVE MARKER + RESET TO LIVE)
    // =========================================================================
    const SCRUB_DOMAINS = [
      { id: 'weather', label: 'Weather', sub: 'TEMP', color: '#FF331F', unitM: '°C', unitI: '°F' },
      { id: 'cape', label: 'Storm Risk', sub: 'CAPE', color: '#8B5CF6', unitM: 'J/kg', unitI: 'J/kg' },
      { id: 'pressure', label: 'Pressure', sub: 'MSL', color: '#0EA5E9', unitM: 'hPa', unitI: 'hPa' },
      { id: 'vpd', label: 'Fire Dryness', sub: 'VPD', color: '#F59E0B', unitM: 'kPa', unitI: 'kPa' },
      { id: 'flood', label: 'River Flood', sub: 'GloFAS', color: '#0284C7', unitM: 'm³/s', unitI: 'ft³/s' }
    ];

    function TimelineScrubber({ domain, onDomainChange, series, index, liveIdx, isLive, obsLabel, obsTz, onResetLive, onIndexChange, isPlaying, onTogglePlay, unitSystem }) {
      const meta = SCRUB_DOMAINS.find(d => d.id === domain) || SCRUB_DOMAINS[0];
      const safe = series && series.length ? series : [{ time: new Date().toISOString(), value: 0 }];
      const maxIdx = Math.max(1, safe.length - 1);
      const cIdx = Math.max(0, Math.min(safe.length - 1, index));
      const cLive = Math.max(0, Math.min(safe.length - 1, liveIdx ?? Math.floor(safe.length / 2)));
      const pt = safe[cIdx] || safe[0];

      const vals = safe.map(p => (typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : 0));
      const minV = Math.min(...vals), maxV = Math.max(...vals);
      const span = Math.max(1e-3, maxV - minV);
      const W = 600, H = 74;
      const pts = vals.map((v, i) => [safe.length > 1 ? (i / maxIdx) * W : W / 2, H - 8 - ((v - minV) / span) * (H - 18)]);
      const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
      const areaD = `${lineD} L${W},${H} L0,${H} Z`;
      const ratio = safe.length > 1 ? cIdx / maxIdx : 0.5;
      const livePct = safe.length > 1 ? (cLive / maxIdx) * 100 : 50;
      const idxPct = safe.length > 1 ? (cIdx / maxIdx) * 100 : 50;
      const dotYPct = pts[cIdx] ? (pts[cIdx][1] / H) * 100 : 50;

      // Semantic threshold mapping for vertical severity gradient (safe teal -> watch amber -> danger vermilion)
      const valY = (v) => Math.max(0, Math.min(H, H - 8 - ((v - minV) / span) * (H - 18)));
      const sevThresh = {
        weather: { warn: 28, danger: 35, invert: false },
        cape: { warn: 900, danger: 1800, invert: false },
        pressure: { warn: 1004, danger: 992, invert: true },
        vpd: { warn: 1.6, danger: 2.8, invert: false },
        flood: { warn: minV + span * 0.58, danger: minV + span * 0.82, invert: false }
      }[domain] || { warn: minV + span * 0.55, danger: minV + span * 0.8, invert: false };

      const warnPct = Math.max(22, Math.min(72, sevThresh.invert ? 38 : (1 - valY(sevThresh.warn) / H) * 100));
      const dangerPct = Math.max(warnPct + 12, Math.min(94, sevThresh.invert ? 76 : (1 - valY(sevThresh.danger) / H) * 100));

      const activeSeverityColor = (() => {
        const v = pt.value;
        if (!Number.isFinite(v)) return '#0D9488';
        if (sevThresh.invert) return v <= sevThresh.danger ? '#FF331F' : v <= sevThresh.warn ? '#F59E0B' : '#0D9488';
        return v >= sevThresh.danger ? '#FF331F' : v >= sevThresh.warn ? '#F59E0B' : '#0D9488';
      })();

      const valStr = domain === 'weather'
        ? fmt.temp(pt.value, unitSystem)
        : domain === 'flood'
        ? fmt.discharge(pt.value, unitSystem)
        : `${Number.isFinite(pt.value) ? pt.value.toFixed(domain === 'vpd' ? 2 : 1) : '—'} ${unitSystem === 'imperial' ? meta.unitI : meta.unitM}`;

      const formatTs = (iso) => {
        if (!iso) return 'LIVE';
        return formatLocalIso(iso, domain === 'flood', domain === 'flood' ? '' : (obsTz || ''));
      };

      // Teenage Engineering precision ruler ticks (major every 24h / 5d, minor every 3h / 1d)
      const rulerTicks = useMemo(() => {
        const total = Math.max(1, safe.length - 1);
        const stepMinor = domain === 'flood' ? 1 : 3;
        const stepMajor = domain === 'flood' ? 5 : 24;
        const arr = [];
        for (let i = 0; i <= total; i += stepMinor) {
          arr.push({ i, pct: (i / total) * 100, major: i % stepMajor === 0, label: safe[i]?.time ? formatLocalIso(safe[i].time, true) : '' });
        }
        return arr;
      }, [safe, domain]);

      return (
        <div className="bento-card liquid-glass-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="nb-glass-capsule-light rounded-full p-1 flex flex-wrap gap-1">
              {SCRUB_DOMAINS.map(d => (
                <button
                  key={d.id}
                  onClick={() => onDomainChange(d.id)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer inline-flex items-center gap-1 ${
                    domain === d.id ? 'nb-chromatic-pill' : 'text-[#57534E] hover:text-[#1C1B19]'
                  }`}
                >
                  <span>{d.label}</span>
                  <span className="font-mono-num text-[11px] opacity-65 hidden sm:inline">{d.sub}</span>
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={onResetLive}
                className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer active:scale-[0.97] transition ${
                  isLive ? 'bg-[#10B981]/18 text-[#065F46] border border-[#10B981]/40' : 'bg-[#FF331F] text-white shadow-sm'
                }`}
              >
                {isLive ? '● Live' : '↺ Reset to Live'}
              </button>
              <button onClick={onTogglePlay} className="glass-btn px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer">
                {isPlaying ? '❚❚ Pause' : '▶ Play'}
              </button>
            </div>
          </div>

          {domain === 'flood' && (
            <div className="px-3 py-1.5 rounded-xl liquid-subtile text-[11px] font-mono-num text-[#57534E] flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#0284C7] shrink-0" />
              <span>Scrubbing ±30d river discharge (GloFAS) — sky &amp; temperature stay anchored to today.</span>
            </div>
          )}

          <div className="relative pt-10">
            {/* Refractive Frosted Glass Lens Indicator gliding above the curve */}
            <div
              className="absolute top-0 -translate-x-1/2 pointer-events-none z-20 transition-all duration-75"
              style={{ left: `clamp(108px, ${ratio * 100}%, calc(100% - 108px))` }}
            >
              <div className="glass-lens-pill px-3.5 py-1 rounded-full text-[11px] font-mono-num font-bold whitespace-nowrap flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full shadow-sm" style={{ backgroundColor: activeSeverityColor }} />
                <span className="text-[#1C1B19]">{valStr}</span>
                <span className="text-[#57534E] font-medium">· {isLive && obsLabel ? obsLabel : formatTs(pt.time)}</span>
              </div>
            </div>

            <div className="relative h-[82px] w-full">
              <div className="stone-well absolute inset-0 rounded-2xl overflow-hidden bg-white/40 border border-white/80">
                <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-full h-full block">
                  <defs>
                    <linearGradient id={`sev-stroke-${domain}`} gradientUnits="userSpaceOnUse" x1="0" y1={H} x2="0" y2="0">
                      <stop offset="0%" stopColor={sevThresh.invert ? '#FF331F' : '#0D9488'} />
                      <stop offset={`${warnPct.toFixed(0)}%`} stopColor="#F59E0B" />
                      <stop offset={`${dangerPct.toFixed(0)}%`} stopColor={sevThresh.invert ? '#0EA5E9' : '#FF331F'} />
                      <stop offset="100%" stopColor={sevThresh.invert ? '#0D9488' : '#DC2626'} />
                    </linearGradient>
                    <linearGradient id={`sev-fill-${domain}`} gradientUnits="userSpaceOnUse" x1="0" y1={H} x2="0" y2="0">
                      <stop offset="0%" stopColor={sevThresh.invert ? '#FF331F' : '#0EA5E9'} stopOpacity="0.01" />
                      <stop offset="22%" stopColor={sevThresh.invert ? '#F59E0B' : '#0EA5E9'} stopOpacity="0.07" />
                      <stop offset={`${warnPct.toFixed(0)}%`} stopColor="#F59E0B" stopOpacity="0.18" />
                      <stop offset="82%" stopColor={sevThresh.invert ? '#0D9488' : '#FF331F'} stopOpacity="0.28" />
                      <stop offset="100%" stopColor={sevThresh.invert ? '#0D9488' : '#FF331F'} stopOpacity="0.36" />
                    </linearGradient>
                  </defs>
                  <line x1="0" y1="22" x2={W} y2="22" stroke="rgba(28,27,25,0.08)" strokeWidth="1" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
                  <line x1="0" y1="50" x2={W} y2="50" stroke="rgba(28,27,25,0.08)" strokeWidth="1" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
                  <path d={areaD} fill={`url(#sev-fill-${domain})`} />
                  <path d={lineD} fill="none" stroke={`url(#sev-stroke-${domain})`} strokeWidth="2.4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                </svg>
                {/* Vertical green dashed LIVE line */}
                <div
                  className="absolute top-0 bottom-0 border-l-[1.5px] border-dashed border-[#10B981] pointer-events-none"
                  style={{ left: `${livePct}%` }}
                />
                {/* Frosted Refractive Glass Lens Bar framing the active data point */}
                <div
                  className="absolute top-0 bottom-0 w-7 pointer-events-none"
                  style={{
                    left: `${idxPct}%`,
                    transform: 'translateX(-50%)',
                    background: 'linear-gradient(180deg, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0.16) 100%)',
                    backdropFilter: 'blur(3px) saturate(180%)',
                    WebkitBackdropFilter: 'blur(3px) saturate(180%)',
                    borderLeft: '1px solid rgba(255,255,255,0.85)',
                    borderRight: '1px solid rgba(255,255,255,0.85)'
                  }}
                />
              </div>
              {/* Crisp unstretched HTML LIVE pill docked above chart border */}
              <span
                className="absolute -top-2.5 px-1.5 py-[1px] rounded-full bg-[#10B981] text-white font-mono-num text-[11px] font-bold leading-tight shadow-sm pointer-events-none z-10 whitespace-nowrap"
                style={{ left: `clamp(4px, calc(${livePct}% + 3px), calc(100% - 36px))` }}
              >
                LIVE
              </span>
              {/* Unstretched Circular Halo + Illuminated Active Data Point */}
              {pts[cIdx] && (
                <span
                  className="absolute w-5 h-5 rounded-full flex items-center justify-center pointer-events-none z-10"
                  style={{
                    left: `${idxPct}%`,
                    top: `${dotYPct}%`,
                    transform: 'translate(-50%, -50%)',
                    background: 'rgba(255, 255, 255, 0.55)',
                    boxShadow: `0 0 0 1.5px ${activeSeverityColor}55, 0 2px 8px rgba(0,0,0,0.18)`
                  }}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full border-2 border-white shadow-sm"
                    style={{ backgroundColor: activeSeverityColor }}
                  />
                </span>
              )}
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(0, safe.length - 1)}
              value={cIdx}
              onChange={(e) => { const v = Number(e.target.value); onIndexChange(v); audioSynth.detent((v % 12) * 24); }}
              aria-label="Timeline Scrubber"
              className="scrubber-range w-full mt-2"
            />

            {/* Teenage Engineering Precision Instrument Ruler */}
            <div className="relative h-7 mt-0.5 select-none">
              <div className="relative h-3.5 w-full">
                {rulerTicks.map(tk => (
                  <span
                    key={tk.i}
                    className="absolute bottom-0 block"
                    style={{
                      left: `${tk.pct}%`,
                      width: tk.major ? '1.5px' : '1px',
                      height: tk.major ? '12px' : '6px',
                      backgroundColor: tk.major ? 'rgba(28, 27, 25, 0.42)' : 'rgba(28, 27, 25, 0.16)',
                      transform: 'translateX(-50%)'
                    }}
                  />
                ))}
                {/* Active needle marker on ruler */}
                <span
                  className="absolute bottom-0 w-0.5 h-3.5 rounded-full"
                  style={{ left: `${idxPct}%`, backgroundColor: activeSeverityColor, transform: 'translateX(-50%)' }}
                />
              </div>
              <div className="flex justify-between items-center text-[11px] font-mono-num text-[#57534E] mt-0.5">
                <span>{domain === 'flood' ? '−30D PAST' : '−7D PAST'}</span>
                <span className="text-[#065F46] font-bold">● LIVE NOW</span>
                <span>{domain === 'flood' ? '+30D FORECAST' : '+7D FORECAST'}</span>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // =========================================================================
    // 8. D3 ZOOMABLE VECTOR MAP + 3-COLUMN LIVE CALAMITY BULLET-POINT FEED
    // =========================================================================
    const MAP_CATS = [
      { id: 'earthquakes', label: 'Earthquakes', color: '#F43F5E', glyph: '●' },
      { id: 'wildfires', label: 'Wildfires', color: '#FB923C', glyph: '●' },
      { id: 'floods', label: 'Floods', color: '#38BDF8', glyph: '◎' },
      { id: 'severeStorms', label: 'Severe Storms', color: '#A78BFA', glyph: '◌' },
      { id: 'volcanoes', label: 'Volcanoes', color: '#FBBF24', glyph: '▲' },
      { id: 'seaLakeIce', label: 'Sea/Lake Ice', color: '#22D3EE', glyph: '■' },
      { id: 'hospitals', label: 'Hospitals', color: '#10B981', glyph: '✚' }
    ];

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

    function ArchitectureModal({ onClose, initialTab, apiHealth, phys, unitSystem, onToast, glassConfig, onGlassChange, theme, onThemeChange, lumPref, onLumChange, resolvedMode }) {
      const [tab, setTab] = useState(initialTab || 'health');
      useEffect(() => { setTab(initialTab || 'health'); }, [initialTab]);
      const kitBlur = glassConfig?.blur ?? 22;
      const kitRim = glassConfig?.rim ?? 0.80;
      const kitSat = glassConfig?.sat ?? 210;

      const kitCss = `.liquid-glass-card {\n  border-radius: 30px;\n  background: linear-gradient(135deg, rgba(255,255,255,0.48) 0%, rgba(255,255,255,0.15) 50%, rgba(245,238,230,0.30) 100%);\n  backdrop-filter: blur(${kitBlur}px) saturate(${kitSat}%) contrast(106%);\n  border: 1.5px solid rgba(255,255,255,${kitRim.toFixed(2)});\n}`;

      return (
        <>
          {/* Transparent click-outside catcher — NO dark blocking backdrop so live dashboard stays visible */}
          <div className="fixed inset-0 z-[105]" onClick={onClose} aria-hidden="true" />
          <aside
            className="fade-group fixed top-4 right-4 bottom-4 w-[calc(100%-2rem)] max-w-md z-[110] frosted-popover rounded-[28px] p-5 flex flex-col overflow-hidden drawer-slide-in"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-black/10 shrink-0">
              <div>
                <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1]">LIVE MATERIALITY &amp; ARCHITECTURE</div>
                <h2 className="font-display text-lg font-bold text-[#1C1B19]">⚙ Glass &amp; System Drawer</h2>
              </div>
              <button onClick={onClose} className="glass-btn px-3 py-1 rounded-full text-xs font-bold cursor-pointer">✕</button>
            </div>

            <div className="nb-glass-capsule-light rounded-full p-1 flex flex-wrap gap-1 my-3 shrink-0">
              {[
                { id: 'kit', label: '✦ Live Glass' },
                { id: 'health', label: '12-API Health' },
                { id: 'math', label: 'Geophysics' },
                { id: 'flow', label: 'Blueprint' }
              ].map(t => (
                <button key={t.id} onClick={() => setTab(t.id)} className={`flex-1 px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer ${tab === t.id ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}>
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto pr-1 space-y-3">
              {tab === 'kit' && (
                <div className="space-y-4">
                  {/* 3-Way Circadian Luminance Switch */}
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">Luminance &amp; Circadian Solar</span>
                      <span className="font-mono-num text-[11px] font-bold text-[#059669]">
                        {lumPref === 'auto' ? `AUTO · ${resolvedMode.toUpperCase()}` : resolvedMode.toUpperCase()}
                      </span>
                    </div>
                    <div className="nb-glass-capsule-light rounded-full p-1 grid grid-cols-3 gap-1">
                      {[
                        { id: 'light', label: '☀ Light' },
                        { id: 'auto', label: '◐ Auto-Solar' },
                        { id: 'dark', label: '☾ Dark' }
                      ].map(m => (
                        <button
                          key={m.id}
                          onClick={() => onLumChange(m.id)}
                          className={`py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${lumPref === m.id ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 4-Philosophy Theme Engine */}
                  <div>
                    <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E] mb-1.5">4-Philosophy Theme Engine</div>
                    <div className="grid grid-cols-2 gap-2">
                      {THEME_LIST.map(th => (
                        <button
                          key={th.id}
                          onClick={() => onThemeChange(th.id)}
                          className={`btn-multiline text-left p-2.5 rounded-2xl border cursor-pointer transition ${
                            theme === th.id ? 'nb-chromatic-pill' : 'glass-btn'
                          }`}
                        >
                          <div className="text-xs font-bold">{th.label}</div>
                          <div className={`text-[11px] mt-0.5 ${theme === th.id ? 'text-white/75' : 'text-[#57534E]'}`}>{th.desc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="text-xs text-[#57534E] leading-relaxed">
                    {theme === 'liquid'
                      ? <>Drag the optical sliders below to tune <code className="font-mono-num text-[#1C1B19]">--glass-blur</code>, <code className="font-mono-num text-[#1C1B19]">--glass-rim</code>, and <code className="font-mono-num text-[#1C1B19]">--glass-sat</code> live.</>
                      : 'Switch to Liquid Glass above to see real-time optical refraction slider adjustments.'}
                  </p>
                  <div className="divide-y divide-black/10">
                    <label className="py-3 block text-xs">
                      <div className="flex justify-between font-mono-num mb-1.5"><span className="font-semibold text-[#1C1B19]">Optical Blur</span><strong>{kitBlur}px</strong></div>
                      <input type="range" min="8" max="36" value={kitBlur} onChange={e => onGlassChange({ blur: Number(e.target.value) })} className="scrubber-range w-full" />
                    </label>
                    <label className="py-3 block text-xs">
                      <div className="flex justify-between font-mono-num mb-1.5"><span className="font-semibold text-[#1C1B19]">Meniscus Rim Specular</span><strong>{Math.round(kitRim * 100)}%</strong></div>
                      <input type="range" min="0.20" max="1.00" step="0.02" value={kitRim} onChange={e => onGlassChange({ rim: Number(e.target.value) })} className="scrubber-range w-full" />
                    </label>
                    <label className="py-3 block text-xs">
                      <div className="flex justify-between font-mono-num mb-1.5"><span className="font-semibold text-[#1C1B19]">Refractive Saturation</span><strong>{kitSat}%</strong></div>
                      <input type="range" min="120" max="260" step="5" value={kitSat} onChange={e => onGlassChange({ sat: Number(e.target.value) })} className="scrubber-range w-full" />
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => onGlassChange({ blur: 22, rim: 0.80, sat: 210 })} className="glass-btn flex-1 py-2 rounded-full text-xs font-bold cursor-pointer">Reset Defaults</button>
                    <button onClick={() => copyTextSafe(kitCss, () => onToast('Copied Liquid Glass CSS'))} className="nb-chromatic-pill flex-1 py-2 rounded-full text-xs font-bold cursor-pointer">Copy CSS</button>
                  </div>
                  <pre className="rounded-2xl bg-[#1C1B19] text-[#F7F4EE] p-3 text-[11px] font-mono-num overflow-x-auto">{kitCss}</pre>
                </div>
              )}

              {tab === 'health' && (
                <div className="divide-y divide-black/10 text-xs">
                  {Object.values(apiHealth || {}).map(ep => (
                    <div key={ep.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#1C1B19] truncate">{ep.name}</div>
                        <div className="font-mono-num text-[11px] text-[#57534E]">HTTP {ep.http || '—'}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className={`font-mono-num text-[11px] font-bold ${ep.status === 'LIVE' ? 'text-[#059669]' : ep.status === 'FAILOVER' ? 'text-[#D97706]' : 'text-[#DC2626]'}`}>{ep.status}</div>
                        <div className="font-mono-num text-[11px] font-bold text-[#1C1B19]">{ep.ms != null ? `${Math.round(ep.ms)} ms` : '—'}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'math' && (
                <div className="divide-y divide-black/10 text-xs">
                  {[
                    ['Z-Score Anomaly', 'Z = (X_live − μ_hist) / σ_hist', `Temp ${phys.zTemp != null ? phys.zTemp.toFixed(2)+'σ' : '—'} · Flood ${phys.zFlood != null ? phys.zFlood.toFixed(2)+'σ' : '—'}`],
                    ['Stull (2011) Wet-Bulb', 'Tw = T·atan(0.151977√(RH+8.31)) + ...', fmt.temp(phys.wetBulb, unitSystem)],
                    ['Campbell-Bozorgnia PGV', 'ln(PGV) = f(M, √(d² + z²))', `${phys.pgv.toFixed(2)} cm/s`],
                    ['Tajima & Hayashida P/S Lead', 'Δt = R_hyp · (1/3.4 − 1/5.8)', `${phys.psLead.toFixed(1)} s`],
                    ['Barometric dP/dt (MSL)', 'P_msl(t) − P_msl(t − 3h)', `${phys.dp3h >= 0 ? '+' : ''}${phys.dp3h.toFixed(2)} hPa/3h`],
                    ['Monsoon / Landslide Slope Risk', 'f(soil_moisture, 7d_rain, elevation)', `${phys.slopeLevel} (Sat ${phys.soilSatPct ?? '—'}%)`]
                  ].map(([t, f, o]) => (
                    <div key={t} className="py-3">
                      <div className="flex justify-between items-baseline gap-2">
                        <span className="font-display font-bold text-sm text-[#1C1B19]">{t}</span>
                        <span className="font-mono-num font-bold text-[#FF331F] text-[11px]">{o}</span>
                      </div>
                      <div className="font-mono-num text-[11px] text-[#57534E] mt-1">{f}</div>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'flow' && (
                <div className="divide-y divide-black/10 text-xs">
                  {[
                    ['STAGE 01', '2-Stage 12-API Fetch', 'Stage 1 Forecast+AQI (~250ms), Stage 2 background stream with AbortController & Overpass failover.'],
                    ['STAGE 02', 'Geophysics & Z-Scores', 'ERA5 Z-scores, Stull Wet-Bulb, Campbell-Bozorgnia PGV, Tajima P/S lead, Plume Cone, Slope Risk.'],
                    ['STAGE 03', 'Living Sky & 3D Globe', '60 FPS dt-scaled weather canvas, 3D Orthographic Globe with fly-to interpolation, procedural Web Audio.'],
                    ['STAGE 04', 'Ecosystem & Hardware', 'Offline snapshot cache, ESP32 Serial/BLE fusion, WhatsApp Brief, SITREP .txt, ?embed=widget.']
                  ].map(([st, title, desc]) => (
                    <div key={st} className="py-3">
                      <div className="font-mono-num text-[11px] font-bold text-[#FF331F]">{st}</div>
                      <div className="font-display font-bold text-sm text-[#1C1B19] mt-0.5">{title}</div>
                      <p className="text-xs text-[#57534E] mt-1 leading-relaxed">{desc}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </>
      );
    }

    function CommunityBriefModal({ onClose, station, eff, facilities, unitSystem, onToast }) {
      const hosp = (facilities || [])[0];
      const hUrl = hosp ? `https://www.google.com/maps/dir/?api=1&destination=${hosp.lat},${hosp.lon}` : `https://www.google.com/maps/search/hospital/@${station.lat},${station.lon},13z`;
      const text = [
        `📍 *(! Not Boring) Hazards — Community & Campus Brief*`,
        `Location: ${station.name} (${station.lat.toFixed(3)}°, ${station.lon.toFixed(3)}°) · Elev ${fmt.elev(eff.elevation, unitSystem)}`,
        `Status: ${eff.dominant} [${eff.severity.toUpperCase()}]`,
        `Temp: ${fmt.temp(eff.temp, unitSystem)} · Wet-Bulb: ${fmt.temp(eff.wetBulb, unitSystem)} · AQI: ${eff.usAqi ?? '—'}`,
        `Monsoon / Landslide Risk: ${eff.slopeLevel} (Soil Sat ${eff.soilSatPct ?? '—'}% · 7d Rain ${fmt.precip(eff.rain7d, unitSystem)})`,
        `Nearest Hospital: ${hosp ? `${hosp.name} (${fmt.dist(hosp.distKm, unitSystem)})` : 'Google Maps'} — ${hUrl}`
      ].join('\n');

      return (
        <div className="fixed inset-0 z-[110] bg-black/30 flex items-center justify-center p-4" onClick={onClose}>
          <div className="frosted-popover rounded-[28px] max-w-lg w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start">
              <div>
                <div className="font-mono-num text-[11px] font-bold text-[#FF331F] uppercase">WHATSAPP / TELEGRAM GROUP ALERT</div>
                <h2 className="font-display text-xl font-bold text-[#1C1B19]">📍 Community &amp; Campus Brief</h2>
              </div>
              <button onClick={onClose} className="glass-btn px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer">✕</button>
            </div>
            <pre className="liquid-subtile p-3.5 text-xs font-mono-num whitespace-pre-wrap text-[#1C1B19]">{text}</pre>
            <div className="flex gap-2">
              <button onClick={() => copyTextSafe(text, () => onToast('Copied Group Briefing'))} className="flex-1 py-2.5 rounded-full bg-[#111111] text-white text-xs font-bold cursor-pointer">Copy Group Briefing</button>
              <button
                onClick={async () => {
                  if (navigator.share) { try { await navigator.share({ title: `Safety Brief: ${station.name}`, text }); return; } catch {} }
                  copyTextSafe(text, () => onToast('Copied Group Briefing'));
                }}
                className="flex-1 py-2.5 rounded-full glass-btn text-xs font-bold cursor-pointer"
              >
                Share ↗
              </button>
            </div>
          </div>
        </div>
      );
    }

    function HardwareIoTModal({ onClose, iotReading, iotStatus, onSerial, onBLE, onDisconnect, eff, unitSystem, onToast }) {
      return (
        <div className="fixed inset-0 z-[110] bg-black/30 flex items-center justify-center p-4" onClick={onClose}>
          <div className="frosted-popover rounded-[28px] max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start">
              <div>
                <div className="font-mono-num text-[11px] font-bold text-[#059669] uppercase">WEB SERIAL &amp; WEB BLUETOOTH SENSOR FUSION</div>
                <h2 className="font-display text-xl font-bold text-[#1C1B19]">🔌 Connect ESP32 Hardware IoT</h2>
              </div>
              <button onClick={onClose} className="glass-btn px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer">✕</button>
            </div>
            <div className="liquid-subtile p-4 space-y-3">
              <div className="flex justify-between items-center text-xs font-mono-num font-bold">
                <span>{iotReading ? '● CONNECTED — LIVE HARDWARE FUSION' : iotStatus}</span>
                {iotReading && <button onClick={onDisconnect} className="text-[#FF331F] cursor-pointer">Disconnect</button>}
              </div>
              <div className="flex flex-wrap gap-2">
                <button onClick={onSerial} className="px-4 py-2 rounded-full bg-[#111111] text-white text-xs font-bold cursor-pointer">Connect USB Serial (115200)</button>
                <button onClick={onBLE} className="px-4 py-2 rounded-full glass-btn text-xs font-bold cursor-pointer">Connect Wireless BLE</button>
              </div>
              {iotReading && (
                <div className="grid grid-cols-3 gap-2 text-xs font-mono-num pt-2 border-t border-black/10">
                  <div>Temp: <strong>{fmt.temp(iotReading.temp, unitSystem)}</strong> (Δ {iotReading.temp != null && eff.satTemp != null ? fmt.tempDelta(iotReading.temp - eff.satTemp, unitSystem) : '—'})</div>
                  <div>Pres: <strong>{iotReading.pres ?? '—'} hPa</strong></div>
                  <div>AQI: <strong>{iotReading.aqi ?? '—'}</strong></div>
                </div>
              )}
            </div>
            <div>
              <div className="flex justify-between items-center mb-2">
                <span className="font-display font-bold text-sm text-[#1C1B19]">Ready-to-Flash ESP32 Firmware (.ino)</span>
                <button onClick={() => copyTextSafe(ESP32_SKETCH, () => onToast('Copied ESP32 Firmware (.ino)'))} className="px-3 py-1 rounded-full bg-[#111111] text-white text-[11px] font-bold cursor-pointer">Copy Firmware (.ino)</button>
              </div>
              <pre className="rounded-2xl bg-[#1C1B19] text-[#F7F4EE] p-3.5 text-[11px] font-mono-num overflow-x-auto">{ESP32_SKETCH}</pre>
            </div>
          </div>
        </div>
      );
    }

    function EmbedMicroCard({ station, eff, unitSystem, fullUrl }) {
      return (
        <div className="bento-card liquid-glass-card p-4 max-w-[420px] w-full mx-auto space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="matte-sphere-red w-7 h-7 rounded-full flex items-center justify-center text-white font-display font-bold text-xs">!</div>
              <div>
                <div className="font-display font-bold text-sm text-[#1C1B19]">{station.name}</div>
                <div className="font-mono-num text-[11px] text-[#57534E]">{station.lat.toFixed(2)}°, {station.lon.toFixed(2)}°</div>
              </div>
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-mono-num font-bold bg-[#111111] text-white">{eff.dominant}</span>
          </div>
          <div className="flex items-baseline justify-between">
            <div className="font-display text-4xl font-bold text-[#1C1B19]">{fmt.temp(eff.temp, unitSystem)}</div>
            <div className="font-mono-num text-[11px] text-[#57534E] text-right">
              <div>Wet-Bulb <strong className="text-[#1C1B19]">{fmt.temp(eff.wetBulb, unitSystem)}</strong></div>
              <div>AQI <strong className="text-[#1C1B19]">{eff.usAqi ?? '—'}</strong> · River <strong className="text-[#1C1B19]">{eff.riverDischarge != null ? `${eff.riverDischarge.toFixed(1)}` : '—'}</strong></div>
            </div>
          </div>
          <SegmentedTickBar ratio={Math.min(1, (eff.usAqi ?? 35) / 200)} accent="#FF331F" showPlane={true} />
          <div className="flex justify-between text-[11px] pt-1 border-t border-black/10">
            <span className="font-mono-num text-[#57534E]">(! Not Boring) Hazards</span>
            <a href={fullUrl} target="_blank" rel="noopener noreferrer" className="font-bold text-[#1C1B19] hover:text-[#FF331F]">Open Full Radar ↗</a>
          </div>
        </div>
      );
    }

    function EmbedGeneratorModal({ onClose, station, eff, unitSystem, onToast }) {
      const [u, setU] = useState(unitSystem);
      const base = window.location.href.startsWith('http') ? window.location.href.split('?')[0] : 'https://your-site.com/index.html';
      const code = `<iframe src="${base}?embed=widget&lat=${station.lat.toFixed(4)}&lon=${station.lon.toFixed(4)}&name=${encodeURIComponent(station.name)}&unit=${u}" width="420" height="280" style="border:0;border-radius:30px;overflow:hidden;" loading="lazy"></iframe>`;
      return (
        <div className="fixed inset-0 z-[110] bg-black/30 flex items-center justify-center p-4" onClick={onClose}>
          <div className="frosted-popover rounded-[28px] max-w-xl w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start">
              <h2 className="font-display text-xl font-bold text-[#1C1B19]">⟨/⟩ Embeddable Micro-Widget (?embed=widget)</h2>
              <button onClick={onClose} className="glass-btn px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer">✕</button>
            </div>
            <div className="flex justify-end gap-1">
              <button onClick={() => setU('metric')} className={`px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer ${u === 'metric' ? 'nb-chromatic-pill' : 'glass-btn'}`}>°C · KM</button>
              <button onClick={() => setU('imperial')} className={`px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer ${u === 'imperial' ? 'nb-chromatic-pill' : 'glass-btn'}`}>°F · MI</button>
            </div>
            <EmbedMicroCard station={station} eff={eff} unitSystem={u} fullUrl={base} />
            <pre className="rounded-2xl bg-[#1C1B19] text-[#F7F4EE] p-3 text-[11px] font-mono-num whitespace-pre-wrap break-all">{code}</pre>
            <button onClick={() => copyTextSafe(code, () => onToast('Copied <iframe> Embed Code'))} className="w-full py-2.5 rounded-full bg-[#111111] text-white text-xs font-bold cursor-pointer">Copy &lt;iframe&gt; Embed Code</button>
          </div>
        </div>
      );
    }

    function StandaloneEmbedView({ params }) {
      const st = useMemo(() => {
        const cleanName = String(params.name || 'Paonta Sahib').replace(/[<>\r\n]/g, '').trim().slice(0, 60) || 'Paonta Sahib';
        const rawLat = Number.isFinite(params.lat) ? params.lat : 30.4380;
        const rawLon = Number.isFinite(params.lon) ? params.lon : 77.6194;
        return {
          name: cleanName,
          lat: Math.max(-90, Math.min(90, rawLat)),
          lon: Math.max(-180, Math.min(180, rawLon))
        };
      }, [params]);
      const [d, setD] = useState({ temp: null, hum: null, cape: null, usAqi: null, riverDischarge: null, floodZ: null });
      useEffect(() => {
        const ctrl = new AbortController();
        Promise.all([
          fetch(`https://api.open-meteo.com/v1/forecast?latitude=${st.lat}&longitude=${st.lon}&current=temperature_2m,relative_humidity_2m,cape&timezone=auto`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
          fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${st.lat}&longitude=${st.lon}&current=us_aqi&timezone=auto`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
          fetch(`https://flood-api.open-meteo.com/v1/flood?latitude=${st.lat}&longitude=${st.lon}&daily=river_discharge&past_days=30&forecast_days=1`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null)
        ]).then(([w, a, f]) => {
          if (ctrl.signal.aborted) return;
          const arr = (f?.daily?.river_discharge || []).filter(x => typeof x === 'number' && Number.isFinite(x));
          const curFlow = arr.length ? arr[arr.length - 1] : null;
          const fStats = calcMeanStd(arr.slice(0, Math.max(1, arr.length - 1)));
          const floodZ = calcZScore(curFlow, fStats.mean, fStats.std);
          setD({
            temp: w?.current?.temperature_2m ?? null,
            hum: w?.current?.relative_humidity_2m ?? null,
            cape: w?.current?.cape ?? null,
            usAqi: a?.current?.us_aqi ?? null,
            riverDischarge: curFlow,
            floodZ
          });
        });
        return () => ctrl.abort();
      }, [st]);
      const wb = calcStullWetBulb(d.temp, d.hum);
      const embedDominant = (d.floodZ ?? 0) >= 2.2 ? 'FLOOD'
        : (d.cape ?? 0) >= 1800 ? 'STORM CAPE'
        : (d.usAqi ?? 0) >= 150 ? 'SMOKE AQI'
        : (wb ?? 0) >= 30.5 ? 'HEAT / WET-BULB'
        : (d.usAqi ?? 0) >= 100 ? 'SMOKE AQI'
        : 'NOMINAL';
      return (
        <div className="full-svh flex items-center justify-center p-4 relative overflow-x-clip">
          <div className="liquid-world-backdrop"><div className="aurora-orb orb-1" /><div className="aurora-orb orb-2" /><div className="aurora-orb orb-3" /><div className="aurora-orb orb-4" /></div>
          <EmbedMicroCard
            station={st}
            eff={{ ...d, wetBulb: wb, dominant: embedDominant }}
            unitSystem={params.unit === 'imperial' ? 'imperial' : 'metric'}
            fullUrl={window.location.href.split('?')[0]}
          />
        </div>
      );
    }

    // =========================================================================
    // 10. MAIN APPLICATION (`(! Not Boring) Hazards` — v6 Liquid Glass × Ecosystem)
    // =========================================================================
    function App() {
      const isDemoMode = useMemo(() => new URLSearchParams(window.location.search).get('demo') === '1', []);
      const [showIntro, setShowIntro] = useState(() => isDemoMode || !safeStore.getLocal(INTRO_KEY, null));
      const [simSosPreview, setSimSosPreview] = useState(null);
      const [geoOptIn, setGeoOptIn] = useState(false);
      const lastAlertKeyRef = useRef('');
      const [station, setStation] = useState(PRESET_STATIONS[0]);
      const [sourceTag, setSourceTag] = useState('PRESET');
      const [view, setView] = useState('diorama'); // 'diorama' | 'analytics' | 'map'
      const [sceneMode, setSceneMode] = useState('A');
      const [skyFxOverride, setSkyFxOverride] = useState('auto');
      const [unitSystem, setUnitSystem] = useState(() => safeStore.getLocal(UNIT_KEY, 'metric'));
      const [audioOn, setAudioOn] = useState(false);
      const [showTech, setShowTech] = useState(false);
      const [toast, setToast] = useState(null);

      // Search & Pinned Popup
      const [searchQ, setSearchQ] = useState('');
      const [searchHits, setSearchHits] = useState([]);
      const [searchOpen, setSearchOpen] = useState(false);
      const [searchLoading, setSearchLoading] = useState(false);
      const [searchEmpty, setSearchEmpty] = useState(false);
      const [searchHighlight, setSearchHighlight] = useState(-1);
      const searchRef = useRef(null);
      const searchInputRef = useRef(null);

      const [pinned, setPinned] = useState(() => safeStore.getLocal(PINNED_KEY, [PRESET_STATIONS[0], PRESET_STATIONS[1]]));
      const [pinnedStats, setPinnedStats] = useState({});
      const [pinnedOpen, setPinnedOpen] = useState(false);
      const pinnedRef = useRef(null);

      // Dropdowns & Modals
      const [simMode, setSimMode] = useState(null);
      const [simOpen, setSimOpen] = useState(false);
      const simRef = useRef(null);
      const [toolsOpen, setToolsOpen] = useState(false);
      const toolsRef = useRef(null);
      const [presetsOpen, setPresetsOpen] = useState(false);
      const presetsRef = useRef(null);
      const [archOpen, setArchOpen] = useState(false);
      const [archTab, setArchTab] = useState('kit');
      const [glassConfig, setGlassConfig] = useState({ blur: 22, rim: 0.80, sat: 210 });
      const [theme, setTheme] = useState(() => safeStore.getLocal(THEME_KEY, 'liquid'));
      const [lumPref, setLumPref] = useState(() => safeStore.getLocal(LUM_KEY, 'auto'));
      const prevStationIdRef = useRef(station.id);
      const [commOpen, setCommOpen] = useState(false);
      const [iotOpen, setIotOpen] = useState(false);
      const [embedOpen, setEmbedOpen] = useState(false);

      // Hardware IoT & Alerts
      const [iotReading, setIotReading] = useState(null);
      const [iotStatus, setIotStatus] = useState('Standby · Awaiting ESP32 Serial/BLE Stream');
      const iotRef = useRef({ port: null, reader: null, dev: null });
      const [alertsOn, setAlertsOn] = useState(false);
      const [sosSirenOn, setSosSirenOn] = useState(false);
      const [sosStrobeOn, setSosStrobeOn] = useState(false);
      const [checkedSteps, setCheckedSteps] = useState({});

      // Scrubber & Auto-Sync
      const [scrubDomain, setScrubDomain] = useState('weather');
      const scrubDomainRef = useRef(scrubDomain);
      useEffect(() => { scrubDomainRef.current = scrubDomain; }, [scrubDomain]);
      const [scrubIndex, setScrubIndex] = useState(168);
      const [scrubPlaying, setScrubPlaying] = useState(false);
      const [autoSync, setAutoSync] = useState(true);
      const [syncSec, setSyncSec] = useState(300);

      // Telemetry & API Health
      const [stage1Loading, setStage1Loading] = useState(false);
      const [offlineSnapshot, setOfflineSnapshot] = useState(false);
      const [capAlerts, setCapAlerts] = useState([]);
      const [historyData, setHistoryData] = useState(null);
      const [historyLoading, setHistoryLoading] = useState(false);
      const [historyRadius, setHistoryRadius] = useState(100);
      const [apiHealth, setApiHealth] = useState({});
      const [tel, setTel] = useState({
        weather: null, aqi: null, era5: null, flood: null, marine: { hasWaves: false, waveHeight: null },
        kp: { kp: null, history: [] }, quakes24h: [], quakes30d: [], quakes10y: [], eonet: [], facilities: [],
        slopeDeg: null, liveIdx: 168, floodTodayIdx: 30
      });
      const abortRef = useRef(null);

      const notify = useCallback((m) => {
        setToast(m);
        setTimeout(() => setToast(prev => (prev === m ? null : prev)), 3500);
      }, []);

      // Global passive pointermove listener updating --mouse-x / --mouse-y on Liquid Glass cards
      useEffect(() => {
        const onMove = (e) => {
          const card = e.target.closest?.('.liquid-glass-card');
          if (!card) return;
          const r = card.getBoundingClientRect();
          card.style.setProperty('--mouse-x', `${e.clientX - r.left}px`);
          card.style.setProperty('--mouse-y', `${e.clientY - r.top}px`);
        };
        window.addEventListener('pointermove', onMove, { passive: true });
        return () => window.removeEventListener('pointermove', onMove);
      }, []);

      // Outside-click close for all dropdowns + Keyboard Shortcuts
      useEffect(() => {
        const onDown = (e) => {
          if (searchRef.current && !searchRef.current.contains(e.target)) setSearchOpen(false);
          if (pinnedRef.current && !pinnedRef.current.contains(e.target)) setPinnedOpen(false);
          if (simRef.current && !simRef.current.contains(e.target)) setSimOpen(false);
          if (toolsRef.current && !toolsRef.current.contains(e.target)) setToolsOpen(false);
          if (presetsRef.current && !presetsRef.current.contains(e.target)) setPresetsOpen(false);
        };
        const onKey = (e) => {
          const tag = (e.target?.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
          if (e.code === 'Space') {
            if (tag === 'button' || tag === 'a') return;
            e.preventDefault();
            setScrubPlaying(p => !p);
          }
          else if (e.key === '1') setView('diorama');
          else if (e.key === '2') setView('analytics');
          else if (e.key === '3') setView('map');
          else if (e.key === 's' || e.key === 'S') setSceneMode(m => (m === 'A' ? 'B' : 'A'));
          else if (e.key === 'm' || e.key === 'M') setAudioOn(p => !p);
          else if (e.key === '/') { e.preventDefault(); searchInputRef.current?.focus(); }
        };
        document.addEventListener('mousedown', onDown);
        window.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey); };
      }, []);

      useEffect(() => { safeStore.setLocal(UNIT_KEY, unitSystem); }, [unitSystem]);
      useEffect(() => { safeStore.setLocal(PINNED_KEY, pinned); }, [pinned]);
      useEffect(() => { audioSynth.muted = !audioOn; }, [audioOn]);

      // Sync Live Liquid Glass CSS variables directly to :root
      useEffect(() => {
        const root = document.documentElement;
        root.style.setProperty('--glass-blur', `${glassConfig.blur}px`);
        root.style.setProperty('--glass-rim', `${glassConfig.rim.toFixed(2)}`);
        root.style.setProperty('--glass-sat', `${glassConfig.sat}%`);
      }, [glassConfig]);

      // Soft Glass Chime on city switch
      useEffect(() => {
        if (prevStationIdRef.current !== station.id) {
          prevStationIdRef.current = station.id;
          audioSynth.cityChime();
        }
      }, [station.id]);

      const selectSearchResult = useCallback((r) => {
        if (!r) return;
        setSourceTag('SEARCHED');
        setStation({
          id: `geo_${r.id}`,
          name: r.name,
          region: [r.admin1, r.country_code].filter(Boolean).join(', ') || 'Global Station',
          lat: r.latitude,
          lon: r.longitude
        });
        setSearchQ('');
        setSearchHits([]);
        setSearchEmpty(false);
        setSearchHighlight(-1);
        setSearchOpen(false);
        notify(`Station locked to ${r.name}`);
      }, [notify]);

      const handleSearchSubmit = useCallback(async (e) => {
        e.preventDefault();
        const q = searchQ.trim();
        if (!q) return;
        if (searchHits.length > 0) {
          const idx = searchHighlight >= 0 && searchHighlight < searchHits.length ? searchHighlight : 0;
          selectSearchResult(searchHits[idx]);
          return;
        }
        setSearchLoading(true);
        setSearchEmpty(false);
        setSearchOpen(true);
        try {
          const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json`);
          if (r.ok) {
            const d = await r.json();
            const hits = d.results || [];
            if (hits.length > 0) {
              selectSearchResult(hits[0]);
              return;
            }
            setSearchHits([]);
            setSearchEmpty(true);
            notify(`No location matched "${q}"`);
          }
        } catch {
          setSearchEmpty(true);
          notify(`Search failed for "${q}"`);
        } finally {
          setSearchLoading(false);
        }
      }, [searchQ, searchHits, searchHighlight, selectSearchResult, notify]);

      // Autocomplete Search
      useEffect(() => {
        const q = searchQ.trim();
        if (q.length < 2) {
          setSearchHits([]);
          setSearchEmpty(false);
          setSearchLoading(false);
          setSearchHighlight(-1);
          return;
        }
        const ctrl = new AbortController();
        setSearchLoading(true);
        setSearchEmpty(false);
        setSearchOpen(true);
        const t = setTimeout(async () => {
          try {
            const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json`, { signal: ctrl.signal });
            if (r.ok) {
              const d = await r.json();
              const hits = d.results || [];
              setSearchHits(hits);
              setSearchEmpty(hits.length === 0);
              setSearchHighlight(-1);
              setSearchOpen(true);
            }
          } catch (e) {
            if (e?.name === 'AbortError') return;
          } finally {
            setSearchLoading(false);
          }
        }, 220);
        return () => { clearTimeout(t); ctrl.abort(); };
      }, [searchQ]);

      // Batched Background Live Stats for Pinned Popup (single multi-coordinate request + AbortController)
      useEffect(() => {
        if (!pinned.length) return;
        const ctrl = new AbortController();
        const lats = pinned.map(c => c.lat.toFixed(4)).join(',');
        const lons = pinned.map(c => c.lon.toFixed(4)).join(',');
        Promise.all([
          fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}&current=temperature_2m`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
          fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lats}&longitude=${lons}&current=us_aqi`, { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null)
        ]).then(([wData, aData]) => {
          if (ctrl.signal.aborted) return;
          const wArr = Array.isArray(wData) ? wData : (wData ? [wData] : []);
          const aArr = Array.isArray(aData) ? aData : (aData ? [aData] : []);
          const next = {};
          pinned.forEach((c, idx) => {
            const temp = wArr[idx]?.current?.temperature_2m ?? null;
            const aqi = aArr[idx]?.current?.us_aqi ?? null;
            const dot = aqi == null ? '#94A3B8' : aqi >= 150 ? '#FF331F' : aqi >= 100 ? '#F59E0B' : '#10B981';
            next[c.id] = { temp, aqi, dot };
          });
          setPinnedStats(next);
        }).catch(() => {});
        return () => ctrl.abort();
      }, [pinned]);

      // Tracked Fetch Wrapper
      const tFetch = useCallback(async (id, name, url, signal) => {
        const t0 = performance.now();
        try {
          const r = await fetch(url, { signal });
          const ms = performance.now() - t0;
          if (!r.ok) { setApiHealth(p => ({ ...p, [id]: { id, name, status: 'ERROR', http: r.status, ms } })); return { ok: false, data: null }; }
          const data = await r.json();
          setApiHealth(p => ({ ...p, [id]: { id, name, status: 'LIVE', http: r.status, ms } }));
          return { ok: true, data };
        } catch (e) {
          if (e?.name === 'AbortError') throw e;
          setApiHealth(p => ({ ...p, [id]: { id, name, status: 'ERROR', http: 'NET', ms: performance.now() - t0 } }));
          return { ok: false, data: null };
        }
      }, []);

      // 2-Stage Progressive Telemetry Fetcher (All 12 Live APIs)
      const fetchAllTelemetry = useCallback(async (target) => {
        if (abortRef.current) abortRef.current.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        const { signal } = ctrl;
        const { lat, lon } = target;
        setStage1Loading(true);
        setOfflineSnapshot(false);

        const now = new Date();
        const isoD = d => d.toISOString().split('T')[0];
        const ago24 = new Date(now.getTime() - 86400000).toISOString();
        const ago30 = new Date(now.getTime() - 30 * 86400000).toISOString();
        const ago10y = new Date(now.getFullYear() - 10, now.getMonth(), now.getDate()).toISOString();

        const uWeather = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,showers,snowfall,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,cape,vapour_pressure_deficit&hourly=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m,weather_code,cloud_cover,uv_index,cape,lifted_index,soil_moisture_0_to_7cm,vapour_pressure_deficit&daily=sunrise,sunset&past_days=7&forecast_days=7&timezone=auto`;
        const uAqi = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone,dust,uv_index&hourly=pm2_5,us_aqi,uv_index&past_days=5&forecast_days=2&timezone=auto`;
        const uElevStencil = `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(4)},${Math.min(89.99, lat + 0.005).toFixed(4)},${Math.max(-89.99, lat - 0.005).toFixed(4)},${lat.toFixed(4)},${lat.toFixed(4)}&longitude=${lon.toFixed(4)},${lon.toFixed(4)},${lon.toFixed(4)},${(lon + 0.005).toFixed(4)},${(lon - 0.005).toFixed(4)}`;

        // 5-Year Multi-Year Calendar Baseline (ECMWF ERA5 across 5 prior years with 30-year Climate API fallback)
        const fetchMultiYearBaseline = async () => {
          const t0 = performance.now();
          const yearUrls = [1, 2, 3, 4, 5].map(yr => {
            const center = new Date(now.getFullYear() - yr, now.getMonth(), now.getDate());
            const s = new Date(center.getTime() - 7 * 86400000);
            const e = new Date(center.getTime() + 7 * 86400000);
            return `https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${isoD(s)}&end_date=${isoD(e)}&hourly=temperature_2m,pressure_msl&timezone=auto`;
          });
          try {
            const res = await Promise.all(yearUrls.map(u => fetch(u, { signal }).then(r => r.ok ? r.json() : null).catch(() => null)));
            const temps = [], press = [];
            res.forEach(d => {
              if (d?.hourly?.temperature_2m) temps.push(...d.hourly.temperature_2m.filter(x => typeof x === 'number' && Number.isFinite(x)));
              if (d?.hourly?.pressure_msl) press.push(...d.hourly.pressure_msl.filter(x => typeof x === 'number' && Number.isFinite(x)));
            });
            if (temps.length >= 24) {
              setApiHealth(p => ({ ...p, era5: { id: 'era5', name: '3. ECMWF ERA5 5-Yr Baseline', status: 'LIVE', http: 200, ms: performance.now() - t0 } }));
              return { ok: true, data: { hourly: { temperature_2m: temps, pressure_msl: press } } };
            }
          } catch (e) { if (e?.name === 'AbortError') throw e; }
          try {
            const uClim = `https://climate-api.open-meteo.com/v1/climate?latitude=${lat}&longitude=${lon}&start_date=1991-01-01&end_date=2020-12-31&models=EC_Earth3P_HR&daily=temperature_2m_mean`;
            const rc = await fetch(uClim, { signal });
            if (rc.ok) {
              const cd = await rc.json();
              const mo = now.getMonth() + 1;
              const times = cd?.daily?.time || [];
              const vals = cd?.daily?.temperature_2m_mean || [];
              const moTemps = [];
              for (let i = 0; i < times.length; i++) {
                if (parseInt(times[i].slice(5, 7), 10) === mo && typeof vals[i] === 'number' && Number.isFinite(vals[i])) moTemps.push(vals[i]);
              }
              setApiHealth(p => ({ ...p, era5: { id: 'era5', name: '3. Open-Meteo 30-Yr Climate', status: 'LIVE', http: rc.status, ms: performance.now() - t0 } }));
              return { ok: true, data: { hourly: { temperature_2m: moTemps, pressure_msl: [] } } };
            }
          } catch (e) { if (e?.name === 'AbortError') throw e; }
          setApiHealth(p => ({ ...p, era5: { id: 'era5', name: '3. ECMWF ERA5 5-Yr Baseline', status: 'ERROR', http: 'ERR', ms: performance.now() - t0 } }));
          return { ok: false, data: null };
        };
        const uFlood = `https://flood-api.open-meteo.com/v1/flood?latitude=${lat}&longitude=${lon}&daily=river_discharge,river_discharge_mean,river_discharge_max&past_days=30&forecast_days=30`;
        const uMarine = `https://marine-api.open-meteo.com/v1/marine?latitude=${lat}&longitude=${lon}&current=wave_height,wave_direction,wave_period,swell_wave_height`;
        const uKp = `https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json`;
        const uUsgs24 = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago24)}&minmagnitude=2.5`;
        const uUsgs30 = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago30)}&minmagnitude=2.5&latitude=${lat}&longitude=${lon}&maxradiuskm=500`;
        const uUsgs10 = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(ago10y)}&minmagnitude=4.5&latitude=${lat}&longitude=${lon}&maxradiuskm=500&limit=300`;
        const uEonet = `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=300`;
        const uEonetDiv = `https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=severeStorms,floods,volcanoes,seaLakeIce&limit=100`;
        const uRev = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`;

        const fetchOverpass = async () => {
          const q = `[out:json][timeout:12];nwr["amenity"~"hospital|fire_station|police|shelter"](around:15000,${lat},${lon});out center 30;`;
          const eps = [
            ['https://overpass-api.de/api/interpreter', 'LIVE'],
            ['https://overpass.kumi.systems/api/interpreter', 'FAILOVER']
          ];
          for (const [url, tag] of eps) {
            const t0 = performance.now();
            try {
              const r = await fetch(url, { method: 'POST', body: `data=${encodeURIComponent(q)}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal });
              if (r.ok) {
                const data = await r.json();
                setApiHealth(p => ({ ...p, overpass: { id: 'overpass', name: '12. OSM Overpass Hospitals', status: tag, http: r.status, ms: performance.now() - t0 } }));
                return data;
              }
            } catch (e) { if (e?.name === 'AbortError') throw e; }
          }
          setApiHealth(p => ({ ...p, overpass: { id: 'overpass', name: '12. OSM Overpass Hospitals', status: 'ERROR', http: 'ERR', ms: 0 } }));
          return null;
        };

        try {
          // STAGE 1: Fast Core Path (~250ms)
          const [rW, rA] = await Promise.all([
            tFetch('weather', '1. Open-Meteo Forecast (±7d)', uWeather, signal),
            tFetch('aqi', '2. Open-Meteo Air Quality', uAqi, signal)
          ]);
          const hTimes = rW.data?.hourly?.time || [];
          const curTime = rW.data?.current?.time || '';
          let liveIdx = Math.floor(hTimes.length / 2);
          if (hTimes.length && curTime) {
            const exact = hTimes.findIndex(t => t.startsWith(curTime.slice(0, 13)));
            if (exact >= 0) liveIdx = exact;
          }
          if (rW.ok || rA.ok) {
            setTel(prev => ({ ...prev, weather: rW.data || prev.weather, aqi: rA.data || prev.aqi, liveIdx }));
            if (scrubDomainRef.current !== 'flood') setScrubIndex(liveIdx);
          }
          setStage1Loading(false);

          // STAGE 2: Background Scientific Streams (BigDataCloud only when region needs hydration)
          const needsRevGeo = target.region === 'Coordinates';
          const revPromise = needsRevGeo
            ? tFetch('revgeo', '11. BigDataCloud Reverse Geo', uRev, signal)
            : Promise.resolve({ ok: true, data: null });
          if (!needsRevGeo) {
            setApiHealth(p => ({ ...p, revgeo: p.revgeo || { id: 'revgeo', name: '11. BigDataCloud Reverse Geo', status: 'LIVE', http: 200, ms: 0 } }));
          }
          const [rEra, rFl, rMar, rKp, rQ24, rQ30, rQ10, rEo, rEoDiv, rRev, opData, rElev] = await Promise.all([
            fetchMultiYearBaseline(),
            tFetch('flood', '4. Copernicus GloFAS Flood', uFlood, signal),
            tFetch('marine', '5. Open-Meteo Marine Waves', uMarine, signal),
            tFetch('kp', '6. NOAA SWPC Planetary Kp', uKp, signal),
            tFetch('usgs24', '7. USGS Earthquakes (24h)', uUsgs24, signal),
            tFetch('usgs30', '8. USGS Regional (30d)', uUsgs30, signal),
            tFetch('usgs10', '9. USGS Historical (10y)', uUsgs10, signal),
            tFetch('eonet', '10. NASA EONET v3 Events', uEonet, signal),
            fetch(uEonetDiv, { signal }).then(r => r.ok ? r.json() : null).catch(() => null),
            revPromise,
            fetchOverpass(),
            fetch(uElevStencil, { signal }).then(r => r.ok ? r.json() : null).catch(() => null)
          ]);
          if (needsRevGeo && rRev?.ok && rRev.data) {
            const hydratedRegion = [rRev.data.principalSubdivision, rRev.data.countryCode].filter(Boolean).join(', ');
            if (hydratedRegion) {
              setStation(prev => (prev.id === target.id && prev.region === 'Coordinates' ? { ...prev, region: hydratedRegion } : prev));
            }
          }

          if (!rW.ok && !rA.ok && !rQ24.ok && !rFl.ok) {
            const cached = safeStore.getLocal(CACHE_KEY, null);
            if (cached?.tel) { setTel(cached.tel); setOfflineSnapshot(true); notify('Offline — serving cached telemetry snapshot'); }
            return;
          }

          const parseQ = (fc) => (fc?.features || []).map(f => {
            const [qLon, qLat, dep] = f.geometry?.coordinates || [0, 0, 10];
            return { id: f.id, mag: Number(f.properties?.mag ?? 0), place: f.properties?.place || 'Seismic Event', time: f.properties?.time || Date.now(), lat: qLat, lon: qLon, depthKm: Math.max(1, Number(dep ?? 10)), distKm: haversineKm(lat, lon, qLat, qLon) };
          }).sort((a, b) => a.distKm - b.distKm);

          const quakes24h = parseQ(rQ24.data);
          const quakes30d = parseQ(rQ30.data);
          const quakes10y = parseQ(rQ10.data);

          const eonetMap = new Map();
          [...(rEo.data?.events || []), ...(rEoDiv?.events || [])].forEach(ev => { if (ev?.id && !eonetMap.has(ev.id)) eonetMap.set(ev.id, ev); });
          const eonet = Array.from(eonetMap.values()).map(ev => {
            const g = ev.geometry?.[ev.geometry.length - 1];
            let eLon = null, eLat = null;
            if (g && Array.isArray(g.coordinates)) {
              if (g.type === 'Point') [eLon, eLat] = g.coordinates;
              else if (g.type === 'Polygon' && Array.isArray(g.coordinates[0]?.[0])) [eLon, eLat] = g.coordinates[0][0];
            }
            if (eLat == null || eLon == null) return null;
            const cat = ev.categories?.[0] || { id: 'other', title: 'Natural Event' };
            return { id: ev.id, title: ev.title, categoryId: cat.id, categoryTitle: cat.title, date: g?.date || '', lat: eLat, lon: eLon, distKm: haversineKm(lat, lon, eLat, eLon) };
          }).filter(Boolean).sort((a, b) => a.distKm - b.distKm);

          // Safe NOAA Kp parser (array or object rows, strictly finite — NEVER NaN) + history
          let kpNum = null;
          const kpHistory = [];
          if (Array.isArray(rKp.data)) {
            for (let i = 0; i < rKp.data.length; i++) {
              const row = rKp.data[i];
              const v = Array.isArray(row) ? parseFloat(row[1]) : parseFloat(row?.kp_index ?? row?.Kp ?? row?.kp);
              if (Number.isFinite(v)) { kpHistory.push(v); kpNum = v; }
            }
          }

          // Exact YYYY-MM-DD match for GloFAS Flood
          const fTimes = rFl.data?.daily?.time || [];
          const todayYMD = curTime ? curTime.slice(0, 10) : new Date().toLocaleDateString('en-CA');
          let floodTodayIdx = fTimes.indexOf(todayYMD);
          if (floodTodayIdx < 0 && fTimes.length) floodTodayIdx = Math.min(30, fTimes.length - 1);

          const facilities = (opData?.elements || []).map(el => {
            const fLat = el.center?.lat ?? el.lat;
            const fLon = el.center?.lon ?? el.lon;
            if (!Number.isFinite(fLat) || !Number.isFinite(fLon)) return null;
            const dKm = haversineKm(lat, lon, fLat, fLon);
            const brg = calcBearing(lat, lon, fLat, fLon);
            const am = el.tags?.amenity || 'hospital';
            return { id: `${el.type || 'n'}_${el.id}`, name: el.tags?.name || `${am.replace('_', ' ').toUpperCase()} (${dKm.toFixed(1)} km)`, amenity: am, lat: fLat, lon: fLon, distKm: dKm, bearing: brg, compass: bearingToCompass(brg) };
          }).filter(Boolean).sort((a, b) => a.distKm - b.distKm).slice(0, 12);

          // True Local Terrain Slope Angle (degrees) from 5-point DEM stencil
          let slopeDeg = null;
          const eArr = rElev?.elevation;
          if (Array.isArray(eArr) && eArr.length === 5 && eArr.every(x => typeof x === 'number' && Number.isFinite(x))) {
            const [z0, zN, zS, zE, zW] = eArr;
            const dNS = Math.max(100, haversineKm(lat, lon, Math.min(89.99, lat + 0.005), lon) * 1000);
            const dEW = Math.max(100, haversineKm(lat, lon, lat, lon + 0.005) * 1000);
            const maxGrad = Math.max(
              Math.abs(zN - z0) / dNS,
              Math.abs(zS - z0) / dNS,
              Math.abs(zE - z0) / dEW,
              Math.abs(zW - z0) / dEW
            );
            slopeDeg = Math.atan(maxGrad) * (180 / Math.PI);
          }

          const marCur = rMar.data?.current || null;
          const nextTel = {
            weather: rW.data, aqi: rA.data, era5: rEra.data, flood: rFl.data,
            marine: { hasWaves: Boolean(marCur && Number.isFinite(marCur.wave_height)), waveHeight: marCur?.wave_height ?? null },
            kp: { kp: kpNum, history: kpHistory.slice(-32) }, quakes24h, quakes30d, quakes10y, eonet, facilities, slopeDeg, liveIdx, floodTodayIdx
          };
          setTel(nextTel);
          if (scrubDomainRef.current === 'flood') setScrubIndex(floodTodayIdx);
          setSyncSec(300);
          safeStore.setLocal(CACHE_KEY, { station: target, tel: nextTel });
        } catch (e) {
          if (e?.name === 'AbortError') return;
        } finally {
          setStage1Loading(false);
        }
      }, [tFetch, notify]);

      useEffect(() => {
        const ctrl = new AbortController();
        const country = (station.region || '').split(',').pop()?.trim() || '';
        fetchOfficialCapAlerts({ ...station, country }, ctrl.signal)
          .then(d => { if (!ctrl.signal.aborted) setCapAlerts(d?.alerts || []); })
          .catch(() => {});
        return () => ctrl.abort();
      }, [station]);

      useEffect(() => {
        const ctrl = new AbortController();
        const country = (station.region || '').split(',').pop()?.trim() || '';
        setHistoryLoading(true);
        fetchHistoricalMemory({ ...station, country }, historyRadius, ctrl.signal)
          .then(d => { if (!ctrl.signal.aborted) setHistoryData(d); })
          .catch(() => {})
          .finally(() => { if (!ctrl.signal.aborted) setHistoryLoading(false); });
        return () => ctrl.abort();
      }, [station, historyRadius]);

      useEffect(() => {
        fetchAllTelemetry(station);
        return () => { if (abortRef.current) abortRef.current.abort(); };
      }, [station, fetchAllTelemetry]);

      // 5-Minute Auto-Sync Countdown (pauses when tab hidden; side effect decoupled from updater)
      useEffect(() => {
        if (!autoSync) return;
        const iv = setInterval(() => {
          if (document.hidden) return;
          setSyncSec(s => (s <= 0 ? 0 : s - 1));
        }, 1000);
        return () => clearInterval(iv);
      }, [autoSync]);

      useEffect(() => {
        if (autoSync && syncSec === 0) {
          setSyncSec(300);
          fetchAllTelemetry(station);
        }
      }, [autoSync, syncSec, station, fetchAllTelemetry]);

      // Reverse-Geocode Teleport & GPS with GeoJS IP Fallback
      const teleportToCoords = useCallback(async (lat, lon, knownName = null, tag = 'SEARCHED') => {
        let name = knownName || `${lat.toFixed(2)}°, ${lon.toFixed(2)}°`;
        let region = 'Coordinates';
        if (!knownName) {
          try {
            const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
            if (r.ok) { const d = await r.json(); name = d.city || d.locality || d.principalSubdivision || name; region = [d.principalSubdivision, d.countryCode].filter(Boolean).join(', ') || region; }
          } catch {}
        }
        setSourceTag(tag);
        setStation({ id: `pt_${lat.toFixed(2)}_${lon.toFixed(2)}`, name, region, lat, lon });
        notify(`Station locked to ${name}`);
      }, [notify]);

      const runIpFallback = useCallback(async () => {
        setGeoOptIn(false);
        try {
          const r = await fetch('https://get.geojs.io/v1/ip/geo.json');
          if (r.ok) {
            const d = await r.json();
            const lat = parseFloat(d.latitude), lon = parseFloat(d.longitude);
            if (Number.isFinite(lat) && Number.isFinite(lon)) {
              setSourceTag('GPS');
              setStation({ id: `ip_${lat.toFixed(2)}_${lon.toFixed(2)}`, name: d.city || 'Detected City', region: [d.region, d.country_code].filter(Boolean).join(', '), lat, lon });
              notify(`Located via IP: ${d.city || 'Detected'}`);
              return;
            }
          }
        } catch {}
        notify('IP geolocation unavailable');
      }, [notify]);

      const handleGPS = useCallback(() => {
        if (!navigator.geolocation) { setGeoOptIn(true); return; }
        navigator.geolocation.getCurrentPosition(
          p => { setGeoOptIn(false); teleportToCoords(p.coords.latitude, p.coords.longitude, null, 'GPS'); },
          () => setGeoOptIn(true),
          { timeout: 5000 }
        );
      }, [teleportToCoords]);

      // Hardened ESP32 Web Serial & BLE Handlers (strict numeric bounds + buffer caps + BLE chunk reassembly)
      const parseIotLine = useCallback((line) => {
        const t = (line || '').trim();
        if (!t.startsWith('{') || t.length > 512) return;
        try {
          const raw = JSON.parse(t);
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
          const clean = {};
          const valid = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
          if (valid(raw.temp, -60, 70)) clean.temp = raw.temp;
          if (valid(raw.hum, 0, 100)) clean.hum = raw.hum;
          if (valid(raw.pres, 850, 1100)) clean.pres = raw.pres;
          if (valid(raw.aqi, 0, 500)) clean.aqi = Math.round(raw.aqi);
          if (Object.keys(clean).length > 0) setIotReading(prev => ({ ...(prev || {}), ...clean }));
        } catch {}
      }, []);

      const connectSerial = async () => {
        if (!('serial' in navigator)) { setIotStatus('Web Serial requires Chrome/Edge HTTPS'); notify('Web Serial unavailable'); return; }
        try {
          const port = await navigator.serial.requestPort(); await port.open({ baudRate: 115200 });
          const dec = new TextDecoderStream(); port.readable.pipeTo(dec.writable).catch(() => {});
          const reader = dec.readable.getReader(); iotRef.current = { port, reader };
          setIotStatus('Connected via USB Serial'); notify('ESP32 Serial connected');
          let buf = '';
          while (true) {
            const { value, done } = await reader.read(); if (done) break;
            buf += value;
            if (buf.length > 4096) buf = buf.slice(-1024);
            const lines = buf.split('\n'); buf = lines.pop() || ''; lines.forEach(parseIotLine);
          }
        } catch { setIotStatus('Standby · Awaiting ESP32 Serial/BLE Stream'); }
      };

      const connectBLE = async () => {
        if (!('bluetooth' in navigator)) { setIotStatus('Web Bluetooth requires Chrome/Edge HTTPS'); notify('Web Bluetooth unavailable'); return; }
        try {
          const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e', '0000ffe0-0000-1000-8000-00805f9b34fb'] });
          const srv = await dev.gatt.connect(); iotRef.current = { dev };
          const svcs = await srv.getPrimaryServices(); const dec = new TextDecoder();
          let bleBuf = '';
          for (const s of svcs) for (const c of await s.getCharacteristics()) if (c.properties.notify) {
            await c.startNotifications();
            c.addEventListener('characteristicvaluechanged', ev => {
              bleBuf += dec.decode(ev.target.value, { stream: true });
              if (bleBuf.length > 4096) bleBuf = bleBuf.slice(-1024);
              const lines = bleBuf.split('\n');
              bleBuf = lines.pop() || '';
              lines.forEach(parseIotLine);
              if (bleBuf.trim().startsWith('{') && bleBuf.trim().endsWith('}')) {
                parseIotLine(bleBuf);
                bleBuf = '';
              }
            });
          }
          setIotStatus(`Connected BLE: ${dev.name || 'ESP32'}`); notify('ESP32 BLE connected');
        } catch { setIotStatus('Standby · Awaiting ESP32 Serial/BLE Stream'); }
      };

      const disconnectIoT = async () => {
        try { if (iotRef.current.reader) await iotRef.current.reader.cancel(); if (iotRef.current.port) await iotRef.current.port.close(); if (iotRef.current.dev?.gatt?.connected) iotRef.current.dev.gatt.disconnect(); } catch {}
        setIotReading(null); setIotStatus('Standby · Awaiting ESP32 Serial/BLE Stream'); notify('ESP32 disconnected');
      };

      // Browser Hazard Alerts (Notification API + In-App Liquid Glass Toast Fallback)
      const handleBrowserAlerts = async () => {
        if (!alertsOn && 'Notification' in window) {
          try {
            const perm = await Notification.requestPermission();
            if (perm === 'granted') {
              setAlertsOn(true);
              new Notification('(! Not Boring) Hazards Alerts Enabled', { body: `Monitoring ${station.name} across 12 live feeds.` });
              notify('Browser Hazard Alerts enabled');
              return;
            }
          } catch {}
        }
        setAlertsOn(a => !a);
        notify(!alertsOn ? 'Hazard Alerts active (in-app toast mode)' : 'Hazard Alerts muted');
      };

      // Scrubber Series & Playback
      const scrubSeries = useMemo(() => {
        const hw = tel.weather?.hourly, hf = tel.flood?.daily;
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

      // Effective Slice & Physics Synthesis (Synced for Live vs Simulation)
      const eff = useMemo(() => {
        const wCur = tel.weather?.current || {};
        const wH = tel.weather?.hourly || {};
        const aCur = tel.aqi?.current || {};
        const aH = tel.aqi?.hourly || {};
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
        let windGusts = useLive ? (wCur.wind_gusts_10m ?? 0) : (wH.wind_gusts_10m?.[hIdx] ?? 0);
        let windDir = useLive ? (wCur.wind_direction_10m ?? 0) : (wH.wind_direction_10m?.[hIdx] ?? 0);
        let precip = useLive ? (wCur.precipitation ?? 0) : (wH.precipitation?.[hIdx] ?? 0);
        let cloudCover = useLive ? (wCur.cloud_cover ?? 30) : (wH.cloud_cover?.[hIdx] ?? 30);
        let weatherCode = useLive ? (wCur.weather_code ?? 0) : (wH.weather_code?.[hIdx] ?? 0);
        let cape = wH.cape?.[hIdx] ?? wCur.cape ?? 0;
        let vpd = wH.vapour_pressure_deficit?.[hIdx] ?? wCur.vapour_pressure_deficit ?? 0;
        let soil = wH.soil_moisture_0_to_7cm?.[hIdx] ?? null;
        let elevation = tel.weather?.elevation ?? null;

        let usAqi = aCur.us_aqi ?? null, pm25 = aCur.pm2_5 ?? null, uv = aCur.uv_index ?? wH.uv_index?.[hIdx] ?? null;
        if (!useLive && scrubSeries[safeIdx]?.time && Array.isArray(aH.time)) {
          const ai = aH.time.findIndex(t => t.startsWith(scrubSeries[safeIdx].time.slice(0, 13)));
          if (ai >= 0) { usAqi = aH.us_aqi?.[ai] ?? usAqi; pm25 = aH.pm2_5?.[ai] ?? pm25; }
        }

        const satTemp = temp;
        if (iotReading && !simMode) {
          if (iotReading.temp != null) temp = iotReading.temp;
          if (iotReading.hum != null) hum = iotReading.hum;
          if (iotReading.pres != null) pres = iotReading.pres;
          if (iotReading.aqi != null) usAqi = iotReading.aqi;
        }

        // Dynamic 3-hour dP/dt at active hIdx (pressure_msl)
        const pArr = wH.pressure_msl || [];
        const dp3h = (pArr[hIdx] != null && pArr[Math.max(0, hIdx - 3)] != null) ? (pArr[hIdx] - pArr[Math.max(0, hIdx - 3)]) : 0;

        // GloFAS Flood exact date match
        const fArr = (fD.river_discharge || []).filter(x => typeof x === 'number');
        const fStats = calcMeanStd(fArr.slice(0, 30));
        let riverDischarge = scrubDomain === 'flood' ? scrubSeries[safeIdx]?.value : (fD.river_discharge?.[tel.floodTodayIdx] ?? fArr[fArr.length - 1] ?? null);

        // True DEM Slope-Angle Landslide & Monsoon Risk Index (5-point elevation stencil + soil saturation + 7d rain)
        const rain7d = (wH.precipitation || []).slice(Math.max(0, tel.liveIdx - 168), tel.liveIdx + 1).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
        const soilSatPct = soil != null ? Math.min(100, Math.round((soil / 0.45) * 100)) : null;
        const slopeDeg = tel.slopeDeg;
        const slopeMult = slopeDeg != null ? (slopeDeg >= 20 ? 1.5 : slopeDeg >= 10 ? 1.2 : slopeDeg >= 4 ? 0.95 : 0.55) : 0.85;
        const slopeScore = ((soilSatPct ?? 20) * 0.45 + Math.min(100, rain7d * 0.7) * 0.55) * slopeMult;
        const slopeLevel = slopeScore >= 62 ? 'HIGH' : slopeScore >= 32 ? 'MODERATE' : 'LOW';

        // Baselines & Z-Scores
        const eraT = calcMeanStd(eraH.temperature_2m);
        const eraP = calcMeanStd(eraH.pressure_msl);
        let zTemp = calcZScore(temp, eraT.mean, eraT.std);
        let zPres = calcZScore(pres, eraP.mean, eraP.std);
        let zFlood = calcZScore(riverDischarge, fStats.mean, fStats.std);

        let nearestQuake = tel.quakes24h[0] || tel.quakes30d[0] || null;
        let plumeInfo = calcDownwindPlume(station, tel.eonet, windDir, windSpeed);

        // Pitch Demo Crisis Overlays
        let simLabel = null;
        if (simMode === 'quake') {
          simLabel = 'M 6.2 Himalayan Earthquake (48 km NE)';
          nearestQuake = { id: 'sim_q', mag: 6.2, place: '48 km NE · Himalayan Thrust (SIM)', time: Date.now() - 25000, lat: station.lat + 0.3, lon: station.lon + 0.3, depthKm: 12, distKm: 48 };
        } else if (simMode === 'flood') {
          simLabel = 'Yamuna Flash Flood Surge (+3.4σ)';
          riverDischarge = (fStats.mean || 180) + 3.4 * (fStats.std || 45);
          zFlood = 3.4; precip = 26.5; cloudCover = 96;
        } else if (simMode === 'supercell') {
          simLabel = 'Supercell CAPE 2400 + Wildfire Smoke AQI 185';
          cape = 2400; usAqi = 185; pm25 = 112; windSpeed = 62; windGusts = 90; precip = 14; cloudCover = 94;
          const simPlumeSrc = destPoint(station.lat, station.lon, windDir, 32);
          plumeInfo = { inPlume: true, nearest: { title: 'Simulated Ridge Wildfire', distKm: 32, lon: simPlumeSrc[0], lat: simPlumeSrc[1] }, windTo: (windDir + 180) % 360 };
        }

        const wetBulb = calcStullWetBulb(temp, hum);
        const pgv = nearestQuake ? calcPGV(nearestQuake.mag, nearestQuake.distKm, nearestQuake.depthKm) : 0;
        const psLead = nearestQuake ? calcPSLeadSec(nearestQuake.distKm, nearestQuake.depthKm) : 0;
        const quake24h = Boolean(nearestQuake && (Date.now() - nearestQuake.time <= 86400000));
        const hasSeismicAlert = simMode === 'quake' || (quake24h && nearestQuake.mag >= 4.5 && nearestQuake.distKm <= 250);
        const floodRatio = (riverDischarge != null && fStats.mean) ? riverDischarge / Math.max(1, fStats.mean) : 0.4;

        let dominant = 'NOMINAL', severity = 'nominal';
        if (hasSeismicAlert) { dominant = 'SEISMIC'; severity = 'severe'; }
        else if (simMode === 'flood' || (zFlood ?? 0) >= 2.2) { dominant = 'FLOOD'; severity = 'severe'; }
        else if (simMode === 'supercell' || cape >= 1800) { dominant = 'STORM CAPE'; severity = 'severe'; }
        else if ((usAqi ?? 0) >= 150) { dominant = 'SMOKE AQI'; severity = 'severe'; }
        else if ((wetBulb ?? 0) >= 30.5) { dominant = 'HEAT / WET-BULB'; severity = 'severe'; }
        else if (dp3h <= -3) { dominant = 'STORM CAPE'; severity = 'elevated'; }
        else if ((usAqi ?? 0) >= 100) { dominant = 'SMOKE AQI'; severity = 'elevated'; }
        else if ((tel.kp.kp ?? 0) >= 5) { dominant = 'SOLAR STORM'; severity = 'elevated'; }

        const obsTzStr = tel.weather?.timezone_abbreviation || '';
        const obsTime = wCur.time ? formatLocalIso(wCur.time, false, obsTzStr) : '';
        const floodTodayIso = fD.time?.[tel.floodTodayIdx] || (wCur.time ? wCur.time.slice(0, 10) : '');
        const floodObsLabel = floodTodayIso ? `${formatLocalIso(floodTodayIso, true)} · Daily Mean` : 'Today · Daily Mean';
        const activeTimeIso = useLive ? (wCur.time || '') : (scrubSeries[safeIdx]?.time || wCur.time || '');
        let activeUtcDate = new Date();
        if (activeTimeIso && activeTimeIso.length >= 16) {
          const m = activeTimeIso.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
          if (m) {
            const offsetSec = Number.isFinite(tel.weather?.utc_offset_seconds) ? tel.weather.utc_offset_seconds : 0;
            const localAsUtcMs = Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), parseInt(m[4], 10), parseInt(m[5], 10));
            activeUtcDate = new Date(localAsUtcMs - offsetSec * 1000);
          }
        }
        const solarElev = calcSolarElevationDeg(station.lat, station.lon, activeUtcDate);
        const isNight = solarElev != null ? solarElev < -0.833 : false;
        const isGolden = solarElev != null ? (solarElev >= -4 && solarElev <= 6) : false;

        return {
          temp, satTemp, hum, pres, dp3h, windSpeed, windGusts, windDir, precip, cloudCover, weatherCode,
          cape, vpd, elevation, usAqi, pm25, uv, riverDischarge, floodMean: fStats.mean, floodRatio,
          rain7d, soilSatPct, slopeDeg, slopeLevel, zTemp, zPres, zFlood, nearestQuake, plumeInfo,
          wetBulb, pgv, psLead, hasSeismicAlert, dominant, severity, simLabel, isLive, obsTime,
          isNight, isGolden, solarElev, floodObsLabel, obsHHMM: wCur.time ? wCur.time.slice(11, 16) : '—',
          obsTz: obsTzStr
        };
      }, [tel, scrubSeries, scrubIndex, scrubDomain, station, simMode, iotReading]);

      // Circadian Autonomy: Auto-Solar tracks live city sunrise/sunset at scrubbed timestamp
      const resolvedMode = useMemo(() => {
        if (lumPref === 'light' || lumPref === 'dark') return lumPref;
        if (skyFxOverride === 'night') return 'dark';
        if (skyFxOverride === 'clear' || skyFxOverride === 'windy') return 'light';
        return eff.isNight ? 'dark' : 'light';
      }, [lumPref, eff.isNight, skyFxOverride]);

      useEffect(() => {
        safeStore.setLocal(THEME_KEY, theme);
        document.documentElement.dataset.theme = theme;
      }, [theme]);

      useEffect(() => {
        safeStore.setLocal(LUM_KEY, lumPref);
        document.documentElement.dataset.mode = resolvedMode;
        const meta = document.getElementById('meta-theme-color');
        if (meta) {
          const lightHex = { liquid: '#F7F4EE', metamorphic: '#E8E2D9', neoswiss: '#FFFFFF', eink: '#F3EFE6' }[theme] || '#F7F4EE';
          const darkHex = { liquid: '#07090E', metamorphic: '#15161A', neoswiss: '#000000', eink: '#161614' }[theme] || '#07090E';
          meta.setAttribute('content', resolvedMode === 'dark' ? darkHex : lightHex);
        }
      }, [lumPref, resolvedMode, theme]);

      // Sync Full-Page Ambient Sky Bleed CSS variables with live sky state
      useEffect(() => {
        const root = document.documentElement;
        const wc = eff.weatherCode ?? 0;
        let palette = ['rgba(56, 189, 248, 0.22)', 'rgba(253, 224, 71, 0.14)']; // Clear Day
        if ((eff.usAqi ?? 0) > 100 || eff.plumeInfo?.inPlume) {
          palette = ['rgba(234, 88, 12, 0.22)', 'rgba(251, 191, 36, 0.14)']; // Smoke / Wildfire
        } else if (skyFxOverride === 'night' || (skyFxOverride === 'auto' && eff.isNight)) {
          palette = ['rgba(30, 58, 138, 0.22)', 'rgba(99, 102, 241, 0.14)']; // Night / Twilight
        } else if (skyFxOverride === 'storm' || skyFxOverride === 'rain' || (skyFxOverride === 'auto' && (wc >= 51 || (eff.cape ?? 0) >= 1400 || (eff.precip ?? 0) > 0.1))) {
          palette = ['rgba(51, 65, 85, 0.22)', 'rgba(56, 189, 248, 0.16)']; // Rain / Storm
        } else if (skyFxOverride === 'auto' && eff.isGolden) {
          palette = ['rgba(251, 146, 60, 0.24)', 'rgba(244, 114, 182, 0.16)']; // Golden Hour
        }
        root.style.setProperty('--sky-bleed-primary', palette[0]);
        root.style.setProperty('--sky-bleed-secondary', palette[1]);
      }, [eff.weatherCode, eff.cape, eff.precip, eff.isNight, eff.isGolden, eff.usAqi, eff.plumeInfo, skyFxOverride]);

      // Ready.gov 3-Step Survival Protocol
      const protocolSteps = useMemo(() => ({
        SEISMIC: ['DROP, COVER head/neck under sturdy furniture, and HOLD ON until shaking stops.', 'Stay away from glass and exterior masonry; expect aftershocks.', 'Check gas/water lines and route to the nearest hospital below if injured.'],
        FLOOD: ['Move immediately to higher ground — never walk or drive through floodwaters.', 'Avoid bridges over fast-rising channels and disconnect ground-level power if safe.', 'Take your waterproof go-bag and route to the nearest emergency shelter.'],
        'STORM CAPE': ['Move indoors to a sturdy interior room on the lowest floor away from windows.', 'Unplug sensitive electronics and avoid plumbing during active lightning.', 'Monitor rapid barometric pressure drops until severe cells clear.'],
        'SMOKE AQI': ['Keep windows/doors sealed and run HVAC on recirculate with HEPA/MERV-13.', 'Wear a fitted N95/KN95 respirator outdoors and avoid vigorous exertion.', 'Monitor downwind plume direction on the Global Map.'],
        'HEAT / WET-BULB': ['Move immediately to air-conditioned shelter; high wet-bulb impairs sweat cooling.', 'Hydrate continuously with electrolytes and halt heavy outdoor activity.', 'Monitor vulnerable people for confusion, hot dry skin, or rapid pulse.'],
        'SOLAR STORM': ['Expect GPS, compass, and drone navigation drift during geomagnetic storm conditions.', 'Keep backup power banks charged and protect sensitive electronics with surge protectors.', 'Monitor NOAA SWPC and local utility advisories for HF radio or grid voltage fluctuations.'],
        NOMINAL: ['Telemetry is nominal — verify your 72-hour water, flashlight, and first-aid kit.', 'Review the nearest verified Overpass hospital route for offline readiness.', 'Pin family cities in ★ Pinned to monitor live temperature and AQI.']
      }[eff.dominant] || []), [eff.dominant]);

      // Wire Real Browser Hazard Alerts on live escalation (deduped via lastAlertKeyRef)
      useEffect(() => {
        if (!alertsOn || simMode) return;
        if (eff.severity !== 'elevated' && eff.severity !== 'severe') return;
        const alertKey = `${station.id}:${eff.dominant}:${eff.severity}`;
        if (lastAlertKeyRef.current === alertKey) return;
        lastAlertKeyRef.current = alertKey;
        const title = `${eff.severity === 'severe' ? 'SEVERE' : 'ELEVATED'} HAZARD · ${station.name}`;
        const body = `${eff.dominant} detected — open (! Not Boring) Hazards for survival steps.`;
        if ('Notification' in window && Notification.permission === 'granted') {
          try { new Notification(title, { body }); } catch { notify(`${title}: ${eff.dominant}`); }
        } else {
          notify(`${title}: ${eff.dominant}`);
        }
      }, [alertsOn, simMode, eff.dominant, eff.severity, station.id, station.name, notify]);

      // Emotional De-escalation: bind --calm-factor (0 -> 1) and pulse tempo from Survival Protocol completion
      const prepDoneCount = protocolSteps.filter((_, i) => Boolean(checkedSteps[`${eff.dominant}_${i}`])).length;
      const prepRatio = prepDoneCount / Math.max(1, protocolSteps.length);
      useEffect(() => {
        const root = document.documentElement;
        root.style.setProperty('--calm-factor', prepRatio.toFixed(2));
        root.style.setProperty('--hazard-pulse-dur', prepRatio >= 1 ? '0s' : `${(2 + prepRatio * 2.5).toFixed(2)}s`);
      }, [prepRatio]);

      const isSamePin = (a, b) => a.id === b.id || haversineKm(a.lat, a.lon, b.lat, b.lon) < 5;
      const isPinned = pinned.some(p => isSamePin(p, station));
      const togglePin = () => {
        if (isPinned) { setPinned(p => p.filter(x => !isSamePin(x, station))); notify(`Unpinned ${station.name}`); }
        else { setPinned(p => [...p.slice(-9), station]); notify(`Pinned ${station.name}`); }
      };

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
          `Station: ${station.name} (${station.lat.toFixed(4)}, ${station.lon.toFixed(4)}) · Elev ${fmt.elev(eff.elevation, unitSystem)}`,
          `Dominant Status: ${eff.dominant} [${eff.severity.toUpperCase()}]`,
          `Temp: ${fmt.temp(eff.temp, unitSystem)} · Wet-Bulb: ${fmt.temp(eff.wetBulb, unitSystem)} · MSL: ${eff.pres ?? '—'} hPa (${eff.dp3h.toFixed(2)} hPa/3h)`,
          `AQI: ${eff.usAqi ?? '—'} · Flood: ${fmt.discharge(eff.riverDischarge, unitSystem)} · Slope: ${eff.slopeLevel}${eff.slopeDeg != null ? ` (${eff.slopeDeg.toFixed(1)}°)` : ''} · Kp: ${Number.isFinite(tel.kp.kp) ? tel.kp.kp.toFixed(1) : '--'}`,
          `\nNEAREST 3 HOSPITALS:`,
          ...(top3.length ? top3.map((h, i) => `${i + 1}. ${h.name} (${fmt.dist(h.distKm, unitSystem)} ${h.compass}) — https://www.google.com/maps/dir/?api=1&destination=${h.lat},${h.lon}`) : ['None within 15 km']),
          `\nSURVIVAL PROTOCOL:`, ...protocolSteps.map((s, i) => `${i + 1}. ${s}`)
        ].join('\n');
        const blob = new Blob([body], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a'); a.href = url;
        a.download = `SITREP_${station.name.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notify('Exported SITREP.txt');
      };

      const toggleSiren = () => {
        if (sosSirenOn) { audioSynth.stopSOS(); setSosSirenOn(false); setSosStrobeOn(false); notify('SOS Siren stopped'); }
        else { audioSynth.startSOS(); setSosSirenOn(true); notify('2800Hz ITU-R Morse SOS ACTIVE'); }
      };

      const syncM = Math.floor(syncSec / 60), syncS = String(syncSec % 60).padStart(2, '0');

      return (
        <div className="relative full-svh flex flex-col overflow-x-clip">
          {/* LAYER 1: Living Ambient Chromatic Mesh Backdrop */}
          <div className={`liquid-world-backdrop ${eff.severity === 'severe' || simMode ? 'severe-glow' : ''}`} aria-hidden="true">
            <div className="sky-bleed-layer" />
            <div className="aurora-orb orb-1" /><div className="aurora-orb orb-2" /><div className="aurora-orb orb-3" /><div className="aurora-orb orb-4" />
          </div>

          {sosStrobeOn && (
            <div className="fixed inset-0 overlay-svh fade-group z-[130] sos-strobe-overlay flex items-center justify-center p-6">
              <div className="bg-[#111111] text-white p-8 rounded-3xl text-center max-w-md shadow-2xl">
                <div className="font-mono-num text-xs text-[#FFC700] font-bold">2800Hz ITU-R MORSE SOS</div>
                <div className="font-display text-3xl font-bold mt-2">• • •  — — —  • • •</div>
                <button onClick={toggleSiren} className="mt-5 px-6 py-2.5 rounded-full bg-[#FF331F] text-white font-bold text-sm cursor-pointer">STOP SOS SIREN &amp; STROBE</button>
              </div>
            </div>
          )}

          {showIntro && <IntroSplash onFinish={() => setShowIntro(false)} />}

          {toast && (
            <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[125] fade-group nb-chromatic-pill px-4 py-2 rounded-full text-xs font-semibold shadow-xl max-w-[calc(100vw-2rem)] truncate">
              {toast}
            </div>
          )}

          {simMode && (
            <div className="sticky top-0 z-[90] bg-[#FF331F] text-white px-4 py-2.5 shadow-lg">
              <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num font-bold">
                <span>⚡ [SIMULATION MODE ACTIVE — {eff.simLabel}]</span>
                <button onClick={() => { setSimMode(null); notify('Returned to Live Telemetry'); }} className="px-3 py-1 rounded-full bg-white text-[#1C1B19] font-bold cursor-pointer">
                  RETURN TO LIVE TELEMETRY ✕
                </button>
              </div>
            </div>
          )}

          <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-3 pb-24 flex-1 flex flex-col gap-5">
            {/* STREAMLINED SINGLE-ROW FLOATING LIQUID GLASS HEADER (z-[60]) */}
            <header className="bento-card liquid-glass-card px-4 py-2.5 relative z-[60]">
              {/* Row 1 */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="matte-sphere-red w-9 h-9 rounded-full flex items-center justify-center shrink-0">
                    <span className="font-display text-white text-lg font-bold leading-none">!</span>
                  </div>
                  <span className="font-display font-bold text-lg text-[#1C1B19] tracking-tight">(! Not Boring) Hazards</span>

                  {/* Prominent Active Location Pill */}
                  <div className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-0.5 rounded-full bg-[#1C1B19] text-white text-xs font-semibold">
                    <span className={`w-1.5 h-1.5 rounded-full ${stage1Loading ? 'bg-[#FFC700] animate-ping' : 'bg-[#10B981]'}`} />
                    <span>Viewing: {station.name}</span>
                    <span className="text-[11px] font-mono-num bg-white/15 px-1.5 py-0.5 rounded-full">
                      {sourceTag === 'SEARCHED' ? '🔍 SEARCHED' : sourceTag === 'PINNED' ? '★ PINNED' : sourceTag === 'GPS' ? '📍 GPS' : '◎ PRESET'}
                    </span>
                    <button onClick={togglePin} className="px-1 hover:bg-white/20 rounded-full cursor-pointer" title={isPinned ? 'Unpin' : 'Pin'}>{isPinned ? '★' : '☆'}</button>
                  </div>

                  <span className="px-2.5 py-0.5 rounded-full liquid-subtile font-mono-num text-[11px] font-bold text-[#1C1B19]">
                    {offlineSnapshot ? '[OFFLINE SNAPSHOT]' : `VERIFIED · ${eff.obsHHMM} ${eff.obsTz}`}
                  </span>
                  {iotReading != null && (
                    <span className="px-2.5 py-0.5 rounded-full bg-[#10B981]/20 border border-[#10B981]/50 font-mono-num text-[11px] font-bold text-[#065F46] shadow-[0_0_12px_rgba(16,185,129,0.35)]">
                      ● HARDWARE IOT FUSED (ESP32)
                    </span>
                  )}
                </div>

                {/* Global Search */}
                <div ref={searchRef} className="relative flex-1 min-w-[200px] max-w-xs">
                  <form onSubmit={handleSearchSubmit} className="flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-white/65 border border-white/90">
                    <span className="text-[#57534E] text-xs select-none">⌕</span>
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQ}
                      onFocus={() => (searchHits.length > 0 || searchLoading || searchEmpty) && setSearchOpen(true)}
                      onChange={e => setSearchQ(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') { setSearchOpen(false); setSearchHighlight(-1); }
                        else if (e.key === 'ArrowDown' && searchHits.length > 0) {
                          e.preventDefault();
                          setSearchOpen(true);
                          setSearchHighlight(h => (h + 1) % searchHits.length);
                        } else if (e.key === 'ArrowUp' && searchHits.length > 0) {
                          e.preventDefault();
                          setSearchOpen(true);
                          setSearchHighlight(h => (h <= 0 ? searchHits.length - 1 : h - 1));
                        }
                      }}
                      placeholder="Search any city (/) ..."
                      className="w-full min-w-0 bg-transparent text-xs font-medium text-[#1C1B19] placeholder-[#57534E] rounded-full px-1"
                    />
                    {searchQ && (
                      <button
                        type="button"
                        onClick={() => { setSearchQ(''); setSearchHits([]); setSearchEmpty(false); setSearchHighlight(-1); setSearchOpen(false); }}
                        className="text-xs text-[#57534E] px-1 cursor-pointer"
                        aria-label="Clear search"
                      >
                        ✕
                      </button>
                    )}
                    <button
                      type="submit"
                      className="px-2.5 py-0.5 rounded-full bg-[#1C1B19] text-white text-[11px] font-bold hover:bg-[#33312E] transition cursor-pointer shrink-0"
                    >
                      Go
                    </button>
                  </form>
                  {searchOpen && (searchLoading || searchHits.length > 0 || searchEmpty) && (
                    <div className="frosted-popover absolute left-0 right-0 top-10 rounded-2xl overflow-hidden">
                      {searchLoading && (
                        <div className="px-3.5 py-2.5 text-xs font-mono-num text-[#57534E]">Searching...</div>
                      )}
                      {!searchLoading && searchHits.length > 0 && searchHits.map((r, i) => (
                        <button
                          key={r.id}
                          type="button"
                          onMouseDown={(e) => { e.preventDefault(); selectSearchResult(r); }}
                          className={`w-full text-left px-3.5 py-2 text-xs flex justify-between border-b border-black/5 last:border-none cursor-pointer ${
                            searchHighlight === i ? 'bg-[#1C1B19]/10' : 'hover:bg-black/5'
                          }`}
                        >
                          <span className="font-bold text-[#1C1B19]">{r.name}</span>
                          <span className="text-[#57534E]">{[r.admin1, r.country_code].filter(Boolean).join(', ')}</span>
                        </button>
                      ))}
                      {!searchLoading && searchHits.length === 0 && searchEmpty && (
                        <div className="px-3.5 py-2.5 text-xs text-[#57534E]">
                          No matching cities found{searchQ.trim() ? ` for "${searchQ.trim()}"` : ''}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* ★ Pinned Popup (right beside search in single-row header) */}
                <div ref={pinnedRef} className="relative">
                  <button onClick={() => setPinnedOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${pinnedOpen ? 'nb-chromatic-pill' : 'glass-btn'}`}>
                    ★ Pinned ({pinned.length})
                  </button>
                  {pinnedOpen && (
                    <div className="frosted-popover absolute right-0 top-10 w-72 rounded-2xl p-2 space-y-1.5">
                      <div className="flex justify-between px-2 py-1 text-[11px] font-mono-num font-bold uppercase text-[#57534E]">
                        <span>Pinned Locations</span>
                        <button onClick={togglePin} className="text-[#FF331F] cursor-pointer">{isPinned ? 'Unpin' : '+ Pin Active'}</button>
                      </div>
                      {pinned.map(c => {
                        const st = pinnedStats[c.id];
                        const cur = isSamePin(c, station);
                        return (
                          <div key={c.id} className={`flex items-center justify-between p-2 rounded-xl ${cur ? 'bg-[#1C1B19] text-white' : 'hover:bg-black/5 text-[#1C1B19]'}`}>
                            <button onClick={() => { setSourceTag('PINNED'); setStation(c); setPinnedOpen(false); }} className="flex-1 flex justify-between items-center text-xs cursor-pointer pr-2">
                              <span className="flex items-center gap-1.5 font-semibold">
                                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: st?.dot || '#94A3B8' }} />
                                {c.name}
                              </span>
                              <span className={`font-mono-num text-[11px] ${cur ? 'text-white/80' : 'text-[#57534E]'}`}>
                                {st?.temp != null ? fmt.temp(st.temp, unitSystem) : '…'} · AQI {st?.aqi ?? '—'}
                              </span>
                            </button>
                            <button onClick={() => setPinned(prev => prev.filter(x => x.id !== c.id))} className="text-xs px-1 cursor-pointer">×</button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Tactile Live | Grid | Map Switcher */}
                <div className="nb-glass-capsule-light rounded-full p-1 flex items-center gap-1">
                  {[
                    { id: 'diorama', label: '◉ Live' },
                    { id: 'analytics', label: '⊞ Grid' },
                    { id: 'map', label: '⊕ Map' }
                  ].map(v => (
                    <button key={v.id} onClick={() => setView(v.id)} className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${view === v.id ? 'nb-chromatic-pill' : 'text-[#57534E] hover:text-[#1C1B19]'}`}>
                      {v.label}
                    </button>
                  ))}
                </div>
              </div>
            </header>

            {geoOptIn && (
              <div className="bento-card liquid-glass-card px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[#1C1B19]">📍 GPS unavailable — estimate your city from IP via GeoJS?</span>
                <div className="flex items-center gap-2">
                  <button onClick={runIpFallback} className="px-3 py-1 rounded-full nb-chromatic-pill text-[11px] font-bold cursor-pointer">Allow</button>
                  <button onClick={() => setGeoOptIn(false)} className="glass-btn px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer">Dismiss</button>
                </div>
              </div>
            )}

            {/* MAIN CONTENT STAGE (z-10) */}
            <main className="relative z-10 flex-1 flex flex-col gap-5">
              {/* 5-SECOND CITIZEN SAFETY BANNER */}
              {(() => {
                const isSevere = eff.severity === 'severe';
                const isElev = eff.severity === 'elevated';
                const headline = isSevere ? 'Act Immediately' : isElev ? 'Action Recommended' : (eff.usAqi ?? 0) > 50 || eff.slopeLevel === 'MODERATE' ? 'Monitor Conditions' : 'All Clear Right Now';
                const reason = eff.dominant === 'SEISMIC'
                  ? `Significant seismic activity (${eff.nearestQuake ? `M ${eff.nearestQuake.mag.toFixed(1)}, ${fmt.dist(eff.nearestQuake.distKm, unitSystem)} away` : 'nearby'}) — follow drop, cover, and hold on steps.`
                  : eff.dominant === 'FLOOD'
                  ? `River discharge is surging (${fmt.discharge(eff.riverDischarge, unitSystem)}) — avoid low-lying crossings and move to higher ground.`
                  : eff.dominant === 'STORM CAPE'
                  ? `Severe storm energy or rapid pressure drop (${eff.dp3h.toFixed(1)} hPa/3h) — move indoors away from windows.`
                  : eff.dominant === 'SMOKE AQI'
                  ? `Air quality is unhealthy (AQI ${eff.usAqi ?? '—'}) — limit outdoor exertion and keep indoor air filtered.`
                  : eff.dominant === 'HEAT / WET-BULB'
                  ? `Dangerous humid heat (Wet-Bulb ${fmt.temp(eff.wetBulb, unitSystem)}) — seek cooled shelter and hydrate now.`
                  : eff.dominant === 'SOLAR STORM'
                  ? `Geomagnetic storm active (Kp ${Number.isFinite(tel.kp.kp) ? tel.kp.kp.toFixed(1) : '5+'}) — expect minor GPS or radio drift.`
                  : `No active severe hazards detected around ${station.name} (${fmt.temp(eff.temp, unitSystem)}, AQI ${eff.usAqi ?? '—'}).`;
                const badgeCls = isSevere ? 'bg-[#FF331F] text-white' : isElev ? 'bg-[#FFC700] text-[#1C1B19]' : 'bg-[#10B981]/20 text-[#065F46]';
                const jumpToProtocol = () => {
                  if (view !== 'diorama') setView('diorama');
                  setTimeout(() => document.getElementById('survival-protocol')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
                };
                return (
                  <section aria-label="Citizen Safety Summary" className="bento-card liquid-glass-card px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className={`px-3 py-1 rounded-full font-mono-num text-[11px] font-bold uppercase shrink-0 ${badgeCls}`}>{headline}</span>
                      <p className="text-xs sm:text-sm font-medium text-[#1C1B19] leading-snug">{reason}</p>
                    </div>
                    {(isSevere || isElev) && (
                      <button onClick={jumpToProtocol} className="px-3.5 py-1.5 rounded-full bg-[#1C1B19] text-white text-xs font-bold cursor-pointer active:scale-[0.97] transition">
                        Jump to Survival Steps ↓
                      </button>
                    )}
                    {capAlerts.length > 0 && (
                      <div className="w-full pt-2.5 mt-1 border-t border-black/10 grid grid-cols-1 md:grid-cols-2 gap-2">
                        {capAlerts.slice(0, 4).map(a => (
                          <a key={a.id} href={a.url} target="_blank" rel="noopener noreferrer" className="block p-2.5 rounded-xl liquid-subtile hover:bg-white/60 transition-colors">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono-num">
                              <span className="font-bold text-[#FF331F] uppercase">{a.source}</span>
                              {a.distKm != null && <span className="text-[#57534E]">{fmt.dist(a.distKm, unitSystem)}</span>}
                            </div>
                            <div className="text-xs font-bold text-[#1C1B19] mt-0.5 truncate">{a.headline}</div>
                          </a>
                        ))}
                      </div>
                    )}
                  </section>
                );
              })()}
              {/* SCREEN 1: 3D LIQUID GLASS DIORAMA + DE-CLUSTERED TELEMETRY */}
              {view === 'diorama' && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                    {/* 7-col 3D Diorama Card */}
                    <div className="bento-card liquid-glass-card has-ear lg:col-span-7 min-w-0 p-5 flex flex-col justify-between gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="nb-glass-capsule-light rounded-full p-1 flex gap-1">
                          <button onClick={() => setSceneMode('A')} className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${sceneMode === 'A' ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}>SCENE A · ATMOSPHERE</button>
                          <button onClick={() => setSceneMode('B')} className={`px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer ${sceneMode === 'B' ? 'nb-chromatic-pill' : 'text-[#57534E]'}`}>SCENE B · TERRAIN</button>
                        </div>
                        <span className="font-mono-num text-[11px] font-bold px-2.5 py-1 rounded-full liquid-subtile text-[#1C1B19]">
                          {eff.isLive ? '● LIVE' : '● SCRUBBED'} · {urgencyCopy(eff.severity)}
                        </span>
                      </div>

                      <div
                        className="relative w-full h-[320px] lg:h-[360px] rounded-2xl overflow-hidden border border-white/80"
                        style={{ background: sceneMode === 'B' ? '#E6EEF4' : '#0A4DA2' }}
                      >
                        {sceneMode === 'A' ? (
                          <LivingSkyStage
                            activeSlice={{
                              temp: eff.temp, precip: eff.precip, windSpeed: eff.windSpeed, windGusts: eff.windGusts,
                              windDir: eff.windDir, cloudCover: eff.cloudCover, weatherCode: eff.weatherCode,
                              cape: eff.cape, pres: eff.pres, wetBulb: eff.wetBulb, inPlume: eff.plumeInfo?.inPlume, isNight: eff.isNight, isGolden: eff.isGolden
                            }}
                            airData={{ usAqi: eff.usAqi }}
                            kpData={tel.kp}
                            unitSystem={unitSystem}
                            fxOverride={skyFxOverride}
                            onFxOverride={setSkyFxOverride}
                          />
                        ) : (
                          <>
                            <ThreeDioramaViewport
                              seismicData={{ nearest: eff.nearestQuake }}
                              marineData={tel.marine}
                              activeSlice={{ floodRatio: eff.floodRatio, soilSatPct: eff.soilSatPct }}
                            />
                            <div className="absolute top-4 left-4 pointer-events-none">
                              <div className="font-display text-5xl sm:text-6xl font-bold text-[#1C1B19] leading-none">
                                <MetricUnitValue
                                  value={eff.temp != null ? (unitSystem === 'imperial' ? eff.temp * 9 / 5 + 32 : eff.temp) : null}
                                  decimals={1}
                                  unit={unitSystem === 'imperial' ? '°F' : '°C'}
                                  unitClass="text-xl sm:text-2xl font-medium opacity-60 align-top ml-1"
                                />
                              </div>
                              <div className="text-xs font-semibold text-[#57534E] mt-1">
                                Terrain Cross-Section · River {eff.riverDischarge != null ? `${eff.riverDischarge.toFixed(1)} m³/s` : '—'}
                              </div>
                            </div>
                            <div className="absolute bottom-3 right-3 px-3 py-1 rounded-full liquid-subtile font-mono-num text-[11px] font-bold text-[#1C1B19]">
                              SOIL SAT {eff.soilSatPct ?? '—'}% · {tel.marine.hasWaves ? `WAVE ${fmt.wave(tel.marine.waveHeight, unitSystem)}` : 'INLAND BASIN'}
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    {/* 5-col AQI / Seismic / Physics Telemetry Stack */}
                    <div className="bento-card liquid-glass-card has-ear lg:col-span-5 min-w-0 p-5 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-3">
                          <div>
                            <div className="font-mono-num text-[11px] font-bold uppercase text-[#57534E]">OMNI-HAZARD TELEMETRY</div>
                            <h2 className="font-display text-lg font-bold text-[#1C1B19]">Live Physics &amp; Z-Scores</h2>
                          </div>
                          <div className="matte-sphere-cyan w-7 h-7 rounded-full" />
                        </div>

                        <div className="divide-y divide-black/10 text-xs">
                          <div className="py-3 flex justify-between items-center">
                            <div>
                              <div className="font-bold text-[#1C1B19]">Seismic PGV &amp; P/S Lead</div>
                              <div className="text-[11px] text-[#57534E]">
                                {eff.nearestQuake ? `M ${eff.nearestQuake.mag.toFixed(1)} (${formatRelativeAge(eff.nearestQuake.time)}) · ${fmt.dist(eff.nearestQuake.distKm, unitSystem)} · Δt ${eff.psLead.toFixed(1)}s` : 'No M2.5+ in feed'}
                              </div>
                            </div>
                            <div className="font-mono-num font-bold text-sm text-[#1C1B19]">{eff.pgv.toFixed(2)} cm/s</div>
                          </div>

                          <div className="py-3 flex justify-between items-center">
                            <div>
                              <div className="font-bold text-[#1C1B19]">Air Quality &amp; Smoke</div>
                              <div className="text-[11px] text-[#57534E]">PM2.5 {eff.pm25 != null ? `${eff.pm25.toFixed(1)} µg/m³` : '—'} · {eff.plumeInfo?.inPlume ? 'IN PLUME' : 'Clear Cone'}</div>
                            </div>
                            <div className="font-mono-num font-bold text-sm text-[#1C1B19]">AQI {eff.usAqi ?? '—'}</div>
                          </div>

                          <div className="py-3 flex justify-between items-center">
                            <div>
                              <div className="font-bold text-[#1C1B19]">GloFAS River Discharge</div>
                              <div className="text-[11px] text-[#57534E]">30d Mean {eff.floodMean != null ? `${eff.floodMean.toFixed(1)} m³/s` : '—'} · Z {eff.zFlood != null ? `${eff.zFlood >= 0 ? '+' : ''}${eff.zFlood.toFixed(1)}σ` : '—'}</div>
                            </div>
                            <div className="font-mono-num font-bold text-sm text-[#1C1B19]">{eff.riverDischarge != null ? `${eff.riverDischarge.toFixed(1)} m³/s` : '—'}</div>
                          </div>

                          <div className="py-3 flex justify-between items-center">
                            <div>
                              <div className="font-bold text-[#1C1B19]">Stull Wet-Bulb &amp; Slope Risk</div>
                              <div className="text-[11px] text-[#57534E]">Landslide: <strong>{eff.slopeLevel}</strong> (Sat {eff.soilSatPct ?? '—'}% · 7d {fmt.precip(eff.rain7d, unitSystem)})</div>
                            </div>
                            <div className="font-mono-num font-bold text-sm text-[#1C1B19]">{fmt.temp(eff.wetBulb, unitSystem)}</div>
                          </div>
                        </div>

                        <div className="mt-2">
                          <SegmentedTickBar ratio={Math.min(1, (eff.usAqi ?? 30) / 200)} accent="#FF331F" showPlane={true} leftLabel="AQI / HAZARD INDEX" rightLabel={`KP ${Number.isFinite(tel.kp.kp) ? tel.kp.kp.toFixed(1) : '--'}`} />
                        </div>

                        {showTech && (
                          <div className="mt-3 pt-2 border-t border-black/10 space-y-1.5 text-xs font-mono-num">
                            <div className="flex justify-between"><span className="text-[#57534E]">Barometric dP/dt (MSL 3h)</span><strong>{eff.dp3h >= 0 ? '+' : ''}{eff.dp3h.toFixed(2)} hPa</strong></div>
                            <div className="flex justify-between"><span className="text-[#57534E]">Wildfire VPD / UV Index</span><strong>{(eff.vpd ?? 0).toFixed(2)} kPa · UV {eff.uv != null ? eff.uv.toFixed(1) : '—'}</strong></div>
                            <div className="flex justify-between"><span className="text-[#57534E]">Marine Swell</span><strong>{tel.marine.hasWaves ? fmt.wave(tel.marine.waveHeight, unitSystem) : 'Inland'}</strong></div>
                          </div>
                        )}
                      </div>

                      <button onClick={() => setShowTech(s => !s)} className="mt-3 w-full py-2 rounded-2xl glass-btn text-xs font-bold cursor-pointer">
                        {showTech ? 'Hide Technical Telemetry' : 'Show Technical Telemetry (+3)'}
                      </button>
                    </div>
                  </div>

                  {/* 5-Domain Timeline Scrubber */}
                  <TimelineScrubber
                    domain={scrubDomain}
                    onDomainChange={d => { setScrubDomain(d); setScrubIndex(d === 'flood' ? tel.floodTodayIdx : tel.liveIdx); }}
                    series={scrubSeries}
                    index={scrubIndex}
                    liveIdx={scrubDomain === 'flood' ? tel.floodTodayIdx : tel.liveIdx}
                    isLive={eff.isLive}
                    obsLabel={scrubDomain === 'flood' ? eff.floodObsLabel : eff.obsTime}
                    obsTz={eff.obsTz}
                    onResetLive={() => { setScrubPlaying(false); setScrubIndex(scrubDomain === 'flood' ? tel.floodTodayIdx : tel.liveIdx); }}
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
                    slopeDeg={eff.slopeDeg}
                    unitSystem={unitSystem}
                  />

                  {/* Symmetrical Row 2: Editorial Survival Protocol + 15km Overpass Emergency Response */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                    {(() => {
                      const doneCount = protocolSteps.filter((_, i) => Boolean(checkedSteps[`${eff.dominant}_${i}`])).length;
                      const totalSteps = Math.max(1, protocolSteps.length);
                      const ringR = 14, ringC = 2 * Math.PI * ringR;
                      const ringOff = ringC * (1 - doneCount / totalSteps);
                      const allDone = doneCount === totalSteps;
                      return (
                        <div id="survival-protocol" className="bento-card liquid-glass-card p-5 flex flex-col justify-between gap-4 scroll-mt-6">
                          <div>
                            <div className="flex items-center justify-between mb-2">
                              <div>
                                <div className={`font-mono-num text-[11px] font-bold uppercase ${allDone ? 'text-[#059669]' : 'text-[#FF331F]'}`}>
                                  {allDone ? '✓ SECTOR PREPARED · CALM STATE ACTIVE' : `${urgencyCopy(eff.severity)} · ${eff.dominant}`}
                                </div>
                                <h3 className="font-display text-lg font-bold text-[#1C1B19]">(! Not Boring) Survival Protocol</h3>
                              </div>
                              {/* Animated Circular Progress Ring (0/3 -> 3/3) */}
                              <div className="flex items-center gap-2">
                                <div className="relative w-10 h-10 flex items-center justify-center">
                                  <svg className="w-10 h-10 -rotate-90" viewBox="0 0 36 36">
                                    <circle cx="18" cy="18" r={ringR} fill="none" stroke="rgba(28,27,25,0.12)" strokeWidth="3" />
                                    <circle
                                      cx="18" cy="18" r={ringR} fill="none"
                                      stroke={allDone ? '#10B981' : '#FF331F'}
                                      strokeWidth="3" strokeLinecap="round"
                                      strokeDasharray={ringC} strokeDashoffset={ringOff}
                                      style={{ transition: 'stroke-dashoffset 0.4s cubic-bezier(0.34, 1.56, 0.64, 1), stroke 0.3s ease' }}
                                    />
                                  </svg>
                                  <span className={`absolute font-mono-num text-[11px] font-bold ${allDone ? 'text-[#059669]' : 'text-[#1C1B19]'}`}>{doneCount}/{totalSteps}</span>
                                </div>
                              </div>
                            </div>
                            <div className="divide-y divide-black/[0.08]">
                              {protocolSteps.map((s, i) => {
                                const k = `${eff.dominant}_${i}`, done = Boolean(checkedSteps[k]);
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
                                        setCheckedSteps(p => ({ ...p, [k]: nextVal }));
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
                              <button onClick={toggleSiren} className={`px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer active:scale-[0.97] transition ${sosSirenOn ? 'bg-[#FF331F] text-white' : 'glass-btn'}`}>
                                {sosSirenOn ? '■ Stop SOS' : '▶ SOS Siren'}
                              </button>
                              <button onClick={() => { if (!sosSirenOn) toggleSiren(); setSosStrobeOn(s => !s); }} className="glass-btn px-3 py-1.5 rounded-full text-xs font-bold text-[#B91C1C] cursor-pointer">⚡ Strobe</button>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    <div className="bento-card liquid-glass-card p-5">
                      <div className="flex items-center justify-between mb-2">
                        <div>
                          <div className="font-mono-num text-[11px] font-bold uppercase text-[#0369A1]">OSM OVERPASS · 15 KM RADIUS</div>
                          <h3 className="font-display text-lg font-bold text-[#1C1B19]">Nearest Emergency Response</h3>
                        </div>
                        <div className="matte-sphere-graphite w-6 h-6 rounded-full" />
                      </div>
                      <div className="divide-y divide-black/[0.08] max-h-[260px] overflow-y-auto pr-1">
                        {tel.facilities.length ? tel.facilities.slice(0, 6).map(f => (
                          <div key={f.id} className="-mx-2 px-2 py-3.5 rounded-xl hover:bg-white/45 transition-colors flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="font-bold text-[#1C1B19] truncate">{f.name}</div>
                              <div className="font-mono-num text-[11px] text-[#57534E] mt-0.5">{f.amenity.replace('_', ' ').toUpperCase()} · {fmt.dist(f.distKm, unitSystem)} · {f.compass}</div>
                            </div>
                            <a href={`https://www.google.com/maps/dir/?api=1&destination=${f.lat},${f.lon}`} target="_blank" rel="noopener noreferrer" className="shrink-0 px-3 py-1.5 rounded-full bg-[#111111] text-white text-[11px] font-bold active:scale-[0.97] transition">Route ↗</a>
                          </div>
                        )) : <div className="py-4 px-2 text-xs text-[#57534E]">Querying OSM Overpass (with Kumi failover)...</div>}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* SCREEN 2: ANALYTICS / BENTO WIDGETS WITH HUMAN-FRIENDLY REFERENCE SCALES */}
              {view === 'analytics' && (() => {
                const spark = (arr, color) => {
                  const v = (arr || []).filter(x => typeof x === 'number' && Number.isFinite(x)).slice(-32);
                  if (v.length < 2) return null;
                  const mn = Math.min(...v), mx = Math.max(...v), sp = Math.max(1e-3, mx - mn);
                  const d = v.map((n, i) => `${i === 0 ? 'M' : 'L'}${((i / (v.length - 1)) * 220).toFixed(1)},${(42 - 4 - ((n - mn) / sp) * 34).toFixed(1)}`).join(' ');
                  return (
                    <svg viewBox="0 0 220 42" preserveAspectRatio="none" className="stone-well w-full h-10 rounded-xl bg-white/40">
                      <path d={`${d} L220,42 L0,42 Z`} fill={color} fillOpacity="0.16" />
                      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                    </svg>
                  );
                };
                const pill = (s) => s === 'DANGER' ? 'bg-[#FF331F] text-white' : s === 'ELEVATED' || s === 'MODERATE' ? 'bg-[#FFC700] text-[#1C1B19]' : 'bg-[#10B981]/20 text-[#065F46]';
                const tempDisp = eff.temp != null ? (unitSystem === 'imperial' ? eff.temp * 9 / 5 + 32 : eff.temp) : null;
                const cards = [
                  { title: 'Temperature & Wet-Bulb', val: tempDisp, dec: 1, unit: unitSystem === 'imperial' ? '°F' : '°C', sub: `Wet-Bulb ${fmt.temp(eff.wetBulb, unitSystem)} · RH ${eff.hum ?? '—'}%`, status: (eff.wetBulb ?? 0) >= 30 ? 'DANGER' : (eff.wetBulb ?? 0) >= 27 ? 'ELEVATED' : 'SAFE', ref: 'Wet-Bulb: Comfort <24°C · Caution 27°C · Danger >30°C', data: tel.weather?.hourly?.temperature_2m, color: '#FF331F' },
                  { title: 'Seismic PGV & P/S Lead', val: eff.pgv, dec: 2, unit: 'cm/s', sub: eff.nearestQuake ? `M ${eff.nearestQuake.mag.toFixed(1)} (${formatRelativeAge(eff.nearestQuake.time)}) · Δt ${eff.psLead.toFixed(1)}s` : 'No recent quake', status: eff.pgv >= 15 ? 'DANGER' : eff.pgv >= 1 ? 'ELEVATED' : 'SAFE', ref: 'PGV: Imperceptible <0.1 · Felt >1.0 · Damaging >15 cm/s', data: [...(tel.quakes24h.length >= 2 ? tel.quakes24h : tel.quakes30d)].sort((a, b) => a.time - b.time).map(q => q.mag), color: '#FF331F' },
                  { title: 'Copernicus GloFAS Flood', val: eff.riverDischarge != null ? (unitSystem === 'imperial' ? eff.riverDischarge * 35.3147 : eff.riverDischarge) : null, dec: 1, unit: unitSystem === 'imperial' ? 'ft³/s' : 'm³/s', sub: `30d Mean ${fmt.discharge(eff.floodMean, unitSystem)} · Z ${eff.zFlood != null ? eff.zFlood.toFixed(1) + 'σ' : '—'}`, status: (eff.zFlood ?? 0) >= 2 ? 'DANGER' : (eff.zFlood ?? 0) >= 1.5 ? 'ELEVATED' : 'SAFE', ref: 'Flood: Normal ±1σ · Watch >+1.5σ · Flood >+2.0σ', data: tel.flood?.daily?.river_discharge, color: '#0EA5E9' },
                  { title: 'Air Quality & Smoke', val: eff.usAqi, dec: 0, unit: 'AQI', sub: `PM2.5 ${eff.pm25 != null ? eff.pm25.toFixed(1) + ' µg/m³' : '—'} · VPD ${(eff.vpd ?? 0).toFixed(2)} kPa`, status: (eff.usAqi ?? 0) > 150 ? 'DANGER' : (eff.usAqi ?? 0) > 100 ? 'ELEVATED' : (eff.usAqi ?? 0) > 50 ? 'MODERATE' : 'GOOD', ref: 'AQI: Good 0–50 · Moderate 51–100 · Unhealthy >100', data: tel.aqi?.hourly?.us_aqi, color: '#F97316' },
                  { title: 'Barometric MSL & CAPE', val: eff.pres, dec: 1, unit: 'hPa', sub: `3h dP/dt ${eff.dp3h >= 0 ? '+' : ''}${eff.dp3h.toFixed(2)} · CAPE ${Math.round(eff.cape ?? 0)} J/kg`, status: eff.dp3h <= -3 || eff.cape >= 1800 ? 'DANGER' : eff.cape >= 1000 ? 'ELEVATED' : 'SAFE', ref: 'MSL: Standard ~1013 hPa · Storm Drop <-3 hPa/3h', data: tel.weather?.hourly?.pressure_msl, color: '#8B5CF6' },
                  { title: 'NOAA Kp & Landslide', val: Number.isFinite(tel.kp.kp) ? tel.kp.kp : null, dec: 1, unit: 'Kp', sub: `Slope ${eff.slopeLevel}${eff.slopeDeg != null ? ` (${eff.slopeDeg.toFixed(1)}°)` : ''} · Soil Sat ${eff.soilSatPct ?? '—'}%`, status: (tel.kp.kp ?? 0) >= 5 || eff.slopeLevel === 'HIGH' ? 'DANGER' : eff.slopeLevel === 'MODERATE' ? 'MODERATE' : 'SAFE', ref: 'NOAA Kp: Quiet 0–3 · Storm ≥5 · Steep DEM ≥20°', data: (tel.kp?.history?.length >= 2 ? tel.kp.history : (tel.weather?.hourly?.soil_moisture_0_to_7cm || []).map(x => (typeof x === 'number' ? +(x * 100).toFixed(1) : null))), color: '#10B981' }
                ];
                return (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {cards.map(c => {
                      const isDanger = c.status === 'DANGER';
                      const isWarn = c.status === 'ELEVATED' || c.status === 'MODERATE';
                      const darkMode = resolvedMode === 'dark';
                      const cardStyle = isDanger && !darkMode && theme === 'liquid'
                        ? { background: 'linear-gradient(135deg, rgba(255, 51, 31, 0.14) 0%, rgba(255, 255, 255, 0.42) 100%)', borderColor: 'rgba(255, 51, 31, 0.42)', boxShadow: 'inset 0 2px 4px rgba(255,255,255,0.85), 0 18px 42px -10px rgba(255, 51, 31, 0.24)' }
                        : isWarn && !darkMode && theme === 'liquid'
                        ? { background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.12) 0%, rgba(255, 255, 255, 0.44) 100%)', borderColor: 'rgba(245, 158, 11, 0.38)' }
                        : undefined;
                      const emberBg = isDanger
                        ? 'radial-gradient(circle at 80% 15%, rgba(225, 29, 72, 0.18) 0%, transparent 65%)'
                        : isWarn
                        ? 'radial-gradient(circle at 80% 15%, rgba(217, 119, 6, 0.15) 0%, transparent 65%)'
                        : null;
                      return (
                        <div key={c.title} style={cardStyle} className="bento-card liquid-glass-card relative overflow-hidden p-5 min-h-[225px] flex flex-col justify-between gap-2.5">
                          {emberBg && <div className="hazard-ember-bloom" style={{ background: emberBg }} />}
                          <div className="relative z-10 flex items-center justify-between gap-2">
                            <span className="font-display font-bold text-sm text-[#1C1B19] flex items-center gap-2">
                              {isDanger && (
                                <span className="relative flex h-2.5 w-2.5">
                                  {prepRatio < 1 && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#E11D48] opacity-75" style={{ animationDuration: 'var(--hazard-pulse-dur, 2s)' }} />}
                                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#E11D48]" />
                                </span>
                              )}
                              {isWarn && <span className={`w-2 h-2 rounded-full bg-[#D97706] ${prepRatio < 1 ? 'hazard-pulse-beacon' : ''}`} />}
                              {c.title}
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full font-mono-num text-[11px] font-bold whitespace-nowrap ${pill(c.status)}`}>{urgencyCopy(c.status)}</span>
                          </div>
                          <div className="font-display text-3xl sm:text-4xl font-bold text-[#1C1B19]">
                            <MetricUnitValue value={c.val} decimals={c.dec} unit={c.unit} unitClass="text-sm sm:text-base font-medium opacity-60 align-top ml-1" />
                          </div>
                          <div className="text-xs text-[#57534E]">{c.sub}</div>
                          {spark(c.data, c.color)}
                          <div className="text-[11px] font-mono-num text-[#57534E] pt-1.5 border-t border-black/10 truncate" title={c.ref}>{c.ref}</div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* SCREEN 3: D3 ZOOMABLE VECTOR MAP + CALAMITY FEED */}
              {view === 'map' && (
                <GlobalHazardVectorMap
                  station={station}
                  earthquakes={tel.quakes24h}
                  eonetEvents={tel.eonet}
                  facilities={tel.facilities}
                  floodSummary={{ live: eff.riverDischarge, mean: eff.floodMean, z: eff.zFlood }}
                  plumeInfo={eff.plumeInfo}
                  unitSystem={unitSystem}
                  resolvedMode={resolvedMode}
                  onSelectCoords={(lat, lon, name) => teleportToCoords(lat, lon, name, 'SEARCHED')}
                />
              )}
            </main>

            {/* PORTFOLIO FOOTER & SAFETY DISCLAIMER */}
            <footer className="bento-card liquid-glass-card px-5 py-3.5 mt-auto flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5">
                <div className="font-medium text-[#1C1B19]">
                  Built by <strong>Manan</strong> · <span className="text-[#57534E]">Zero-Backend Edge Architecture</span>
                </div>
                <div className="text-[11px] text-[#57534E]">Informational telemetry — always follow official local emergency alerts.</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href="#github-repo" className="glass-btn px-3 py-1 rounded-full text-[11px] font-semibold">GitHub Repo</a>
                <a href="#linkedin-profile" className="glass-btn px-3 py-1 rounded-full text-[11px] font-semibold">LinkedIn</a>
                <button onClick={() => { setArchTab('health'); setArchOpen(true); }} className="glass-btn px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer">System Architecture</button>
                <button onClick={() => { try { localStorage.removeItem(INTRO_KEY); } catch {} setShowIntro(true); }} className="glass-btn px-3 py-1 rounded-full text-[11px] font-semibold text-[#FF331F] cursor-pointer">↻ Replay Intro</button>
              </div>
            </footer>
          </div>

          {/* PROGRESSIVE BOTTOM SCRIM UNDER FLOATING DOCK */}
          <div className="bottom-dock-scrim" aria-hidden="true" />

          {/* COMPACT FLOATING GLASS DOCK (Bottom-Center, z-[70]) */}
          <nav aria-label="Control Dock" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[70] max-w-[calc(100vw-1rem)]">
            <div className="floating-dock rounded-full px-2 py-1.5 flex items-center gap-1 sm:gap-1.5 justify-center">
              {/* 1. Presets & GPS Popover */}
              <div ref={presetsRef} className="relative">
                <button aria-label="Observatory Presets and GPS" onClick={() => setPresetsOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${presetsOpen ? 'nb-chromatic-pill' : 'glass-btn'}`}>
                  ◎ <span className="hidden sm:inline">Presets</span>
                </button>
                {presetsOpen && (
                  <div className="frosted-popover fixed inset-x-3 bottom-20 sm:absolute sm:inset-x-auto sm:left-0 sm:bottom-12 sm:w-56 rounded-2xl p-2 space-y-1 z-[95]">
                    <div className="px-2 py-1 text-[11px] font-mono-num font-bold uppercase text-[#57534E]">Observatory Stations</div>
                    {PRESET_STATIONS.map(p => (
                      <button
                        key={p.id}
                        onClick={() => { setSourceTag('PRESET'); setStation(p); setPresetsOpen(false); }}
                        className={`w-full text-left px-3 py-1.5 rounded-xl text-xs font-semibold flex justify-between cursor-pointer ${station.id === p.id ? 'bg-[#1C1B19] text-white' : 'hover:bg-black/5 text-[#1C1B19]'}`}
                      >
                        <span>{p.name}</span>
                        <span className={`text-[11px] ${station.id === p.id ? 'text-white/70' : 'text-[#57534E]'}`}>{p.region.split(',').pop()?.trim()}</span>
                      </button>
                    ))}
                    <button onClick={() => { setPresetsOpen(false); handleGPS(); }} className="w-full text-left px-3 py-1.5 rounded-xl bg-[#0EA5E9]/15 text-[#0369A1] text-xs font-bold cursor-pointer">
                      📍 Locate Me (GPS)
                    </button>
                  </div>
                )}
              </div>

              {/* 2. ⊞ Tools & Demo Popover (includes Pitch Demo, ESP32, Embed, Alerts, Quick Mobile Controls) */}
              <div ref={toolsRef} className="relative">
                <button aria-label="Tools and Demo Controls" onClick={() => setToolsOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${toolsOpen || simMode ? 'nb-chromatic-pill' : 'glass-btn'}`}>
                  ⊞ <span className="hidden sm:inline">Tools</span>
                </button>
                {toolsOpen && (
                  <div className="frosted-popover fixed inset-x-3 bottom-20 sm:absolute sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:bottom-12 sm:w-72 rounded-2xl p-2.5 space-y-1 text-xs z-[95] max-h-[70vh] overflow-y-auto">
                    <div className="px-2 py-1 text-[11px] font-mono-num font-bold uppercase text-[#57534E]">Citizen &amp; Lab Tools</div>
                    <button onClick={() => { setToolsOpen(false); setCommOpen(true); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] cursor-pointer">📍 Community &amp; Campus Brief</button>
                    <button onClick={() => { setToolsOpen(false); setIotOpen(true); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] cursor-pointer">🔌 Connect ESP32 Hardware IoT</button>
                    <button onClick={() => { setToolsOpen(false); setEmbedOpen(true); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] cursor-pointer">⟨/⟩ Embeddable Micro-Widget</button>
                    <button onClick={() => { setToolsOpen(false); handleBrowserAlerts(); }} className="w-full text-left px-3 py-2 rounded-xl hover:bg-black/5 font-semibold text-[#1C1B19] flex justify-between cursor-pointer">
                      <span>🔔 Browser Hazard Alerts</span>
                      <span className="font-mono-num text-[11px] text-[#059669]">{alertsOn ? 'ON' : 'OFF'}</span>
                    </button>
                    <div className="pt-1.5 mt-1 border-t border-black/10 space-y-1">
                      <div className="px-2 py-0.5 text-[11px] font-mono-num font-bold uppercase text-[#57534E]">⚡ Crisis Simulator (Demo)</div>
                      {[
                        ['quake', 'M 6.2 Himalayan Earthquake', 'PGV + P/S Lead + Ripple'],
                        ['flood', 'Yamuna Flash Flood (+3.4σ)', 'Scene B Flood + Protocol'],
                        ['supercell', 'Supercell + Smoke AQI 185', 'Lightning + Plume Cone']
                      ].map(([id, title, sub]) => (
                        <button key={id} onClick={() => { setSimMode(id); setSkyFxOverride('auto'); setToolsOpen(false); if (id === 'flood') setSceneMode('B'); }} className={`btn-multiline w-full text-left px-3 py-1.5 rounded-xl text-xs cursor-pointer ${simMode === id ? 'bg-[#1C1B19] text-white' : 'hover:bg-black/5 text-[#1C1B19]'}`}>
                          <div className="font-bold">{title}</div>
                          <div className={`text-[11px] ${simMode === id ? 'text-white/75' : 'text-[#57534E]'}`}>{sub}</div>
                        </button>
                      ))}
                      {simMode && <button onClick={() => { setSimMode(null); setToolsOpen(false); }} className="w-full py-1.5 rounded-xl bg-[#FF331F]/15 text-[#B91C1C] text-xs font-bold cursor-pointer">Return to Live Telemetry</button>}
                    </div>
                    <div className="sm:hidden pt-1.5 mt-1 border-t border-black/10 flex flex-wrap gap-1.5 px-1">
                      <button onClick={() => setUnitSystem(u => u === 'metric' ? 'imperial' : 'metric')} className="glass-btn px-2.5 py-1 rounded-full text-[11px] font-mono-num font-bold cursor-pointer">Units: {unitSystem === 'metric' ? '°C · KM' : '°F · MI'}</button>
                      <button onClick={() => { const n = !audioOn; setAudioOn(n); if (n) { audioSynth.muted = false; audioSynth.cityChime(); } }} className="glass-btn px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer">{audioOn ? '🔊 Sound ON' : '🔇 Sound OFF'}</button>
                      <button onClick={() => { setToolsOpen(false); fetchAllTelemetry(station); }} className="glass-btn px-2.5 py-1 rounded-full text-[11px] font-mono-num font-bold cursor-pointer">↻ Sync ({syncM}:{syncS})</button>
                    </div>
                  </div>
                )}
              </div>

              {/* 3. Architecture & Theme Drawer */}
              <button aria-label="Theme, Glass, and System Architecture" onClick={() => { setArchTab('kit'); setArchOpen(o => !o); }} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${archOpen ? 'nb-chromatic-pill' : 'glass-btn'}`}>
                ⚙ <span className="hidden md:inline">Glass &amp; Arch</span>
              </button>

              {/* 4. SITREP Export */}
              <button aria-label="Export SITREP Situation Report" onClick={handleExportSitrep} className="glass-btn px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer">
                ↓ <span className="hidden md:inline">SITREP</span>
              </button>

              {/* 5. SOS Share */}
              <button aria-label="Share Emergency SOS Beacon" onClick={handleShareSOS} className="sos-tinted-shadow px-3 py-1.5 rounded-full bg-[#FF331F] text-white text-[11px] font-bold active:scale-[0.97] transition cursor-pointer">
                ▲ SOS
              </button>

              {/* Desktop-only Quick Controls (hidden on mobile <640px to keep a single sleek 5-button row) */}
              <span className="w-px h-5 bg-black/10 mx-0.5 hidden sm:block" />

              {isDemoMode && (
                <div ref={simRef} className="relative hidden sm:block">
                  <button aria-label="Pitch Demo Crisis Simulator" onClick={() => setSimOpen(o => !o)} className={`px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${simMode ? 'bg-[#FF331F] text-white' : 'glass-btn'}`}>
                    ⚡ Pitch
                  </button>
                  {simOpen && (
                    <div className="frosted-popover absolute left-1/2 -translate-x-1/2 bottom-12 w-72 rounded-2xl p-2 space-y-1 z-[95]">
                      {[
                        ['quake', 'M 6.2 Himalayan Earthquake (48 km NE)', 'PGV + P/S Lead + Seismic Ripple'],
                        ['flood', 'Yamuna Flash Flood (+3.4σ)', 'Crimson Scene B Flood + Protocol'],
                        ['supercell', 'Supercell CAPE 2400 + Smoke AQI 185', 'Lightning + Embers + Plume Cone']
                      ].map(([id, title, sub]) => (
                        <button key={id} onClick={() => { setSimMode(id); setSkyFxOverride('auto'); setSimOpen(false); if (id === 'flood') setSceneMode('B'); }} className={`btn-multiline w-full text-left p-2 rounded-xl text-xs cursor-pointer ${simMode === id ? 'bg-[#1C1B19] text-white' : 'hover:bg-black/5 text-[#1C1B19]'}`}>
                          <div className="font-bold">{title}</div>
                          <div className={`text-[11px] ${simMode === id ? 'text-white/75' : 'text-[#57534E]'}`}>{sub}</div>
                        </button>
                      ))}
                      {simMode && <button onClick={() => { setSimMode(null); setSimOpen(false); }} className="w-full py-1.5 rounded-xl bg-[#FF331F]/15 text-[#B91C1C] text-xs font-bold cursor-pointer">Return to Live</button>}
                    </div>
                  )}
                </div>
              )}

              <button
                aria-label="Cycle 4-Philosophy Theme"
                onClick={() => {
                  const idx = THEME_LIST.findIndex(x => x.id === theme);
                  const next = THEME_LIST[(idx + 1) % THEME_LIST.length];
                  setTheme(next.id);
                  notify(`Theme: ${next.label}`);
                }}
                title="Cycle 4-Philosophy Theme (Liquid / Metamorphic / Neo-Swiss / E-Ink)"
                className="hidden sm:inline-flex glass-btn px-2.5 py-1.5 rounded-full text-[11px] font-bold cursor-pointer"
              >
                {(THEME_LIST.find(x => x.id === theme) || THEME_LIST[0]).short}
              </button>

              <button
                aria-label="Cycle Circadian Luminance Mode"
                onClick={() => {
                  const order = ['auto', 'light', 'dark'];
                  const next = order[(order.indexOf(lumPref) + 1) % order.length];
                  setLumPref(next);
                  notify(`Luminance: ${next === 'auto' ? 'Auto-Solar' : next === 'dark' ? 'Nocturnal Dark' : 'Alabaster Light'}`);
                }}
                title="Cycle Luminance (Auto-Solar / Light / Dark)"
                className="hidden sm:inline-flex glass-btn px-2 py-1.5 rounded-full text-[11px] font-bold cursor-pointer"
              >
                {lumPref === 'auto' ? '◐' : lumPref === 'dark' ? '☾' : '☀'}
              </button>

              <button aria-label="Toggle Metric or Imperial Units" onClick={() => setUnitSystem(u => u === 'metric' ? 'imperial' : 'metric')} className="hidden sm:inline-flex glass-btn px-2 py-1.5 rounded-full text-[11px] font-mono-num font-bold cursor-pointer">
                {unitSystem === 'metric' ? '°C' : '°F'}
              </button>

              <button
                aria-label={audioOn ? 'Mute Soundscape' : 'Enable Soundscape'}
                onClick={() => { const n = !audioOn; setAudioOn(n); if (n) { audioSynth.muted = false; audioSynth.cityChime(); } }}
                className={`hidden sm:inline-flex px-2 py-1.5 rounded-full text-[11px] font-bold cursor-pointer ${audioOn ? 'nb-chromatic-pill' : 'glass-btn'}`}
                title={audioOn ? 'Mute Soundscape' : 'Enable Soundscape'}
              >
                {audioOn ? '🔊' : '🔇'}
              </button>

              <button
                aria-label="Refresh Live Telemetry"
                onClick={() => fetchAllTelemetry(station)}
                onContextMenu={(e) => { e.preventDefault(); setAutoSync(a => !a); }}
                title="Refresh Telemetry (Right-click to toggle Auto-Sync)"
                className="hidden sm:inline-flex glass-btn px-2 py-1.5 rounded-full text-[11px] font-mono-num font-bold cursor-pointer"
              >
                ↻ {autoSync ? `${syncM}:${syncS}` : 'OFF'}
              </button>
            </div>
          </nav>

          {/* SIMULATION SOS PREVIEW MODAL (Prevents live SOS broadcast during Pitch Demo) */}
          {simSosPreview && (
            <div className="fixed inset-0 z-[125] bg-black/45 flex items-center justify-center p-4" onClick={() => setSimSosPreview(null)}>
              <div className="frosted-popover rounded-[28px] max-w-lg w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-mono-num text-[11px] font-bold uppercase text-[#FF331F]">[SIMULATION MODE — LIVE SOS DISABLED]</div>
                    <h2 className="font-display text-xl font-bold text-[#1C1B19]">SOS Broadcast Preview (Not Sent)</h2>
                  </div>
                  <button aria-label="Close SOS Preview" onClick={() => setSimSosPreview(null)} className="glass-btn px-2.5 py-1 rounded-full text-xs font-bold cursor-pointer">✕</button>
                </div>
                <p className="text-xs text-[#57534E]">Live SOS sharing and clipboard copying are disabled while Crisis Simulator is active so simulated alerts are never accidentally sent to contacts.</p>
                <pre className="rounded-2xl bg-[#1C1B19] text-[#F7F4EE] p-3.5 text-[11px] font-mono-num whitespace-pre-wrap overflow-x-auto">{simSosPreview}</pre>
                <div className="flex justify-end gap-2">
                  <button onClick={() => { setSimMode(null); setSimSosPreview(null); notify('Returned to Live Telemetry'); }} className="glass-btn px-3.5 py-2 rounded-full text-xs font-bold cursor-pointer">Exit Simulation</button>
                  <button onClick={() => setSimSosPreview(null)} className="px-4 py-2 rounded-full nb-chromatic-pill text-xs font-bold cursor-pointer">Close Preview</button>
                </div>
              </div>
            </div>
          )}

          {/* LIVE RIGHT-EDGE DRAWER & ECOSYSTEM MODALS */}
          {archOpen && (
            <ArchitectureModal
              onClose={() => setArchOpen(false)}
              initialTab={archTab}
              apiHealth={apiHealth}
              phys={{ zTemp: eff.zTemp, zFlood: eff.zFlood, wetBulb: eff.wetBulb, pgv: eff.pgv, psLead: eff.psLead, dp3h: eff.dp3h, slopeLevel: eff.slopeLevel, soilSatPct: eff.soilSatPct }}
              unitSystem={unitSystem}
              onToast={notify}
              glassConfig={glassConfig}
              onGlassChange={(patch) => setGlassConfig(prev => ({ ...prev, ...patch }))}
              theme={theme}
              onThemeChange={(t) => { setTheme(t); notify(`Theme: ${(THEME_LIST.find(x => x.id === t) || {}).label || t}`); }}
              lumPref={lumPref}
              onLumChange={(m) => { setLumPref(m); notify(`Luminance: ${m === 'auto' ? 'Auto-Solar' : m === 'dark' ? 'Nocturnal Dark' : 'Alabaster Light'}`); }}
              resolvedMode={resolvedMode}
            />
          )}
          {commOpen && <CommunityBriefModal onClose={() => setCommOpen(false)} station={station} eff={eff} facilities={tel.facilities} unitSystem={unitSystem} onToast={notify} />}
          {iotOpen && <HardwareIoTModal onClose={() => setIotOpen(false)} iotReading={iotReading} iotStatus={iotStatus} onSerial={connectSerial} onBLE={connectBLE} onDisconnect={disconnectIoT} eff={eff} unitSystem={unitSystem} onToast={notify} />}
          {embedOpen && <EmbedGeneratorModal onClose={() => setEmbedOpen(false)} station={station} eff={eff} unitSystem={unitSystem} onToast={notify} />}
        </div>
      );
    }

    function RootRouter() {
      const params = useMemo(() => new URLSearchParams(window.location.search), []);
      if (params.get('embed') === 'widget') {
        return <StandaloneEmbedView params={{ lat: parseFloat(params.get('lat')), lon: parseFloat(params.get('lon')), name: params.get('name'), unit: params.get('unit') }} />;
      }
      return <App />;
    }

    export default RootRouter;
