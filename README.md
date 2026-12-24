# (! Not Boring) Hazards — Production Architecture

A modular, offline-capable **Global Omni-Hazard Early Warning & Environmental Intelligence** web app built with **Vite + React 18 + Compiled Tailwind CSS + Workbox PWA + Cloudflare Worker Edge Proxy**.

## Repository Structure

```text
not-boring-hazards/
├── frontend/
│   ├── index.html                   # Minimal shell (zero Babel/Tailwind CDNs)
│   ├── vite.config.js               # Vite + vite-plugin-pwa (Workbox /sw.js)
│   ├── tailwind.config.js
│   ├── postcss.config.js
│   └── src/
│       ├── main.jsx & App.jsx
│       ├── styles/themes.css        # 4-philosophy Theme Engine + Light/Dark/Auto-Solar
│       ├── engine/
│       │   ├── physics.js           # Stull Tw, Campbell-Bozorgnia PGV, Tajima P/S, DEM slope, Solar Elevation
│       │   ├── audioSynth.js        # Web Audio + instant-stop 2800Hz Morse SOS
│       │   └── iotBridge.js         # Validated Web Serial/BLE + optional MQTT/WebSocket bridge
│       ├── services/apiClient.js    # Cloudflare Worker client + direct fallback + IndexedDB/localStorage cache
│       └── components/
│           ├── CitizenSafetyBanner.jsx
│           ├── LivingSkyStage.jsx
│           ├── ThreeTerrainView.jsx     # React.lazy() code-split
│           ├── GlobalHazardGlobe.jsx    # React.lazy() code-split
│           ├── TimelineScrubber.jsx
│           ├── HistoricalMemoryCard.jsx # Real past disasters & accidents by radius
│           ├── SurvivalProtocol.jsx
│           └── ThemeArchDrawer.jsx
└── worker/                          # Cloudflare Worker Edge Proxy (free tier)
    ├── wrangler.toml
    └── src/index.js
```

## Local Development

### 1. Start the Cloudflare Worker Edge Proxy (Port 8787)
```bash
cd worker
npm install
npm run dev
```

### 2. Start the Vite Frontend (Port 5173)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

> **Note:** If the Worker is not running locally, `frontend/src/services/apiClient.js` automatically falls back to direct public scientific APIs where CORS allows, while Official CAP Alerts and grid-cell caching activate automatically once `VITE_API_BASE_URL` points to your Worker.

## Production Deployment (Free Tier)

1. **Deploy Worker:**
   ```bash
   cd worker && npx wrangler deploy
   ```
   Copy your deployed Worker URL (e.g. `https://not-boring-hazards-api.<subdomain>.workers.dev`).

2. **Deploy Frontend (Cloudflare Pages / Vercel):**
   - Set Root Directory to `frontend`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Environment Variable: `VITE_API_BASE_URL=https://not-boring-hazards-api.<subdomain>.workers.dev`

## URL Modes
- `?demo=1` — Presentation / Hackathon mode (shows Intro Splash & quick Pitch Demo crisis simulator pill).
- `?embed=widget&lat=30.4380&lon=77.6194&name=Paonta%20Sahib&unit=metric` — Hardened embeddable multi-hazard micro-widget.

## Safety Notice
Informational environmental telemetry and historical risk context — always follow official local emergency management alerts (e.g., NDMA Sachet, NWS, JMA, GDACS).
