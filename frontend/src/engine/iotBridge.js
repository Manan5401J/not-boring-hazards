// ============================================================================
// (! Not Boring) Hazards — Hardened ESP32 Web Serial / BLE / WebSocket Bridge
// ============================================================================

export function parseValidatedSensorLine(line) {
  const t = (line || '').trim();
  if (!t.startsWith('{') || t.length > 512) return null;
  try {
    const raw = JSON.parse(t);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const valid = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    const clean = {};
    if (valid(raw.temp, -60, 70)) clean.temp = raw.temp;
    if (valid(raw.hum, 0, 100)) clean.hum = raw.hum;
    if (valid(raw.pres, 850, 1100)) clean.pres = raw.pres;
    if (valid(raw.aqi, 0, 500)) clean.aqi = Math.round(raw.aqi);
    return Object.keys(clean).length > 0 ? clean : null;
  } catch {
    return null;
  }
}

export class IoTBridge {
  constructor() {
    this.port = null;
    this.reader = null;
    this.bleDevice = null;
    this.ws = null;
  }

  async connectSerial({ onReading, onStatus }) {
    if (!('serial' in navigator)) {
      onStatus('Web Serial requires desktop Chrome/Edge HTTPS');
      return false;
    }
    await this.disconnect();
    try {
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });
      const dec = new TextDecoderStream();
      port.readable.pipeTo(dec.writable).catch(() => {});
      const reader = dec.readable.getReader();
      this.port = port;
      this.reader = reader;
      onStatus('Connected via USB Serial (115200 baud)');

      let buf = '';
      (async () => {
        try {
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += value;
            if (buf.length > 4096) buf = buf.slice(-1024);
            const lines = buf.split('\n');
            buf = lines.pop() || '';
            lines.forEach(l => {
              const parsed = parseValidatedSensorLine(l);
              if (parsed) onReading(parsed);
            });
          }
        } catch {
          onStatus('Serial stream ended');
        }
      })();
      return true;
    } catch {
      onStatus('Standby · Awaiting ESP32 Serial/BLE/WS Stream');
      return false;
    }
  }

  async connectBLE({ onReading, onStatus }) {
    if (!('bluetooth' in navigator)) {
      onStatus('Web Bluetooth requires Chrome/Edge HTTPS');
      return false;
    }
    await this.disconnect();
    try {
      const dev = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [
          '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
          '0000ffe0-0000-1000-8000-00805f9b34fb'
        ]
      });
      const srv = await dev.gatt.connect();
      this.bleDevice = dev;
      const svcs = await srv.getPrimaryServices();
      const dec = new TextDecoder();
      let bleBuf = '';

      for (const s of svcs) {
        for (const c of await s.getCharacteristics()) {
          if (c.properties.notify) {
            await c.startNotifications();
            c.addEventListener('characteristicvaluechanged', ev => {
              bleBuf += dec.decode(ev.target.value, { stream: true });
              if (bleBuf.length > 4096) bleBuf = bleBuf.slice(-1024);
              const lines = bleBuf.split('\n');
              bleBuf = lines.pop() || '';
              lines.forEach(l => {
                const parsed = parseValidatedSensorLine(l);
                if (parsed) onReading(parsed);
              });
              const trimmed = bleBuf.trim();
              if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
                const parsed = parseValidatedSensorLine(trimmed);
                if (parsed) onReading(parsed);
                bleBuf = '';
              }
            });
          }
        }
      }
      onStatus(`Connected BLE: ${dev.name || 'ESP32'}`);
      return true;
    } catch {
      onStatus('Standby · Awaiting ESP32 Serial/BLE/WS Stream');
      return false;
    }
  }

  // Works on iOS Safari & Android Chrome via local Wi-Fi ESP32 WebSocket / MQTT-WS gateway
  connectWebSocket(wsUrl, { onReading, onStatus }) {
    const cleanUrl = (wsUrl || '').trim();
    if (!/^wss?:\/\/[a-zA-Z0-9._:-]+(\/.*)?$/.test(cleanUrl)) {
      onStatus('Invalid WebSocket URL (use ws:// or wss://)');
      return false;
    }
    this.disconnect();
    try {
      const ws = new WebSocket(cleanUrl);
      this.ws = ws;
      ws.onopen = () => onStatus(`Connected WS Gateway: ${cleanUrl}`);
      ws.onmessage = ev => {
        const parsed = parseValidatedSensorLine(String(ev.data || ''));
        if (parsed) onReading(parsed);
      };
      ws.onerror = () => onStatus('WebSocket gateway error');
      ws.onclose = () => onStatus('Standby · WebSocket disconnected');
      return true;
    } catch {
      onStatus('Unable to open WebSocket gateway');
      return false;
    }
  }

  async disconnect() {
    try { if (this.reader) await this.reader.cancel(); } catch {}
    try { if (this.port) await this.port.close(); } catch {}
    try { if (this.bleDevice?.gatt?.connected) this.bleDevice.gatt.disconnect(); } catch {}
    try { if (this.ws) this.ws.close(); } catch {}
    this.port = null;
    this.reader = null;
    this.bleDevice = null;
    this.ws = null;
  }
}

export const iotBridge = new IoTBridge();
