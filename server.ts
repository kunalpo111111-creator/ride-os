import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'google.com',
  'www.google.com',
  'maps.google.com',
]);

function extractFirstHttpsUrl(raw: string): string | null {
  const match = raw.match(/https:\/\/[^\s<>"']+/i);
  return match ? match[0] : null;
}

function parseGoogleMapsCoords(urlStr: string): { lat: number; lon: number; name: string | null } | null {
  let lat: number | null = null;
  let lon: number | null = null;

  // Prefer exact pin "!3dLAT!4dLON" over map camera "@LAT,LON"
  const pinMatch = urlStr.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pinMatch) {
    lat = Number(pinMatch[1]);
    lon = Number(pinMatch[2]);
  } else {
    const atMatch = urlStr.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
    if (atMatch) {
      lat = Number(atMatch[1]);
      lon = Number(atMatch[2]);
    } else {
      const qMatch = urlStr.match(/[?&](?:q|query|ll)=(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
      if (qMatch) {
        lat = Number(qMatch[1]);
        lon = Number(qMatch[2]);
      }
    }
  }

  if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return null;
  }
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
    return null;
  }

  let name: string | null = null;
  const placeMatch = urlStr.match(/\/maps\/place\/([^/@?]+)/);
  if (placeMatch?.[1]) {
    try {
      name = decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim();
    } catch {
      name = placeMatch[1].replace(/\+/g, ' ').trim();
    }
  }

  return { lat, lon, name };
}

function isAllowedMapsUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (!ALLOWED_MAPS_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function resolveGoogleMapsLink(input: string): Promise<{ name: string; lat: number; lon: number; resolvedUrl: string } | null> {
  const extracted = extractFirstHttpsUrl(input);
  if (!extracted) return null;

  let currentUrl = extracted;
  for (let hop = 0; hop < 5; hop++) {
    const safeUrl = isAllowedMapsUrl(currentUrl);
    if (!safeUrl) return null;

    const direct = parseGoogleMapsCoords(safeUrl.toString());
    if (direct) {
      return {
        name: direct.name || 'Google Maps Pin',
        lat: direct.lat,
        lon: direct.lon,
        resolvedUrl: safeUrl.toString(),
      };
    }

    const res = await fetch(safeUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(6000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; RideOS/6.2)',
      },
    });

    const loc = res.headers.get('location');
    if (!loc) break;
    currentUrl = new URL(loc, safeUrl.toString()).toString();
  }

  const finalParsed = parseGoogleMapsCoords(currentUrl);
  if (!finalParsed) return null;
  return {
    name: finalParsed.name || 'Google Maps Pin',
    lat: finalParsed.lat,
    lon: finalParsed.lon,
    resolvedUrl: currentUrl,
  };
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  // SSRF-safe Google Maps short-link resolver for the web preview
  app.get('/api/resolve-maps-link', async (req, res) => {
    const raw = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!raw || raw.length > 1000) {
      res.status(400).json({ error: 'Provide a valid Google Maps link.' });
      return;
    }

    try {
      const result = await resolveGoogleMapsLink(raw);
      if (!result) {
        res.status(404).json({ error: 'Could not extract coordinates from that Google Maps link.' });
        return;
      }
      res.json(result);
    } catch {
      res.status(502).json({ error: 'Unable to reach Google Maps to expand that link right now.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`RideOS server listening on http://localhost:${port}`);
  });
}

startServer();
