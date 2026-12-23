import { ManeuverType } from '../types';

export interface ParsedMapsTurn {
  maneuver: ManeuverType;
  instruction: string;
  distanceMeters: number;
  roadName: string;
  remainingKm: number;
  eta: string;
}

export function parseMapsNotification(raw: string): ParsedMapsTurn {
  const text = raw.replace(/\s+/g, ' ').trim();
  const lower = text.toLowerCase();

  let maneuver: ManeuverType = 'straight';
  let instruction = 'Head straight';

  if (lower.includes('arrive') || lower.includes('destination')) {
    maneuver = 'arrive';
    instruction = 'Arrive';
  } else if (lower.includes('u-turn') && lower.includes('right')) {
    maneuver = 'u-turn-right';
    instruction = 'U-turn right';
  } else if (lower.includes('u-turn') || lower.includes('make a u')) {
    maneuver = 'u-turn-left';
    instruction = 'U-turn ahead';
  } else if (lower.includes('roundabout') || lower.includes('traffic circle')) {
    maneuver = 'roundabout';
    instruction = 'Take roundabout';
  } else if (lower.includes('sharp left')) {
    maneuver = 'sharp-left';
    instruction = 'Sharp left';
  } else if (lower.includes('sharp right')) {
    maneuver = 'sharp-right';
    instruction = 'Sharp right';
  } else if (lower.includes('slight left') || lower.includes('keep left')) {
    maneuver = 'slight-left';
    instruction = 'Keep left';
  } else if (lower.includes('slight right') || lower.includes('keep right')) {
    maneuver = 'slight-right';
    instruction = 'Keep right';
  } else if (lower.includes('left')) {
    maneuver = 'left';
    instruction = 'Turn left';
  } else if (lower.includes('right')) {
    maneuver = 'right';
    instruction = 'Turn right';
  }

  // Extract first distance mention for turn distance (m / km / ft / mi)
  const distMatch = text.match(/(\d+(?:\.\d+)?)\s*(km|m|mi|ft)\b/i);
  let distanceMeters = 300;
  if (distMatch) {
    const val = parseFloat(distMatch[1]);
    const unit = distMatch[2].toLowerCase();
    if (unit === 'km') distanceMeters = Math.round(val * 1000);
    else if (unit === 'm') distanceMeters = Math.round(val);
    else if (unit === 'mi') distanceMeters = Math.round(val * 1609.34);
    else if (unit === 'ft') distanceMeters = Math.round(val * 0.3048);
  }
  distanceMeters = Math.max(10, Math.min(25000, distanceMeters));

  // Extract road name after "onto", "toward", "on", or "via"
  const roadMatch = text.match(/\b(?:onto|toward|towards|on|via)\s+([^·|\-,\n]+?)(?=\s*(?:·|\||\(|\d+(?:\.\d+)?\s*(?:km|m|mi|ft|min)|$))/i);
  const roadName = roadMatch ? roadMatch[1].trim().slice(0, 28) : 'Ahead';

  // Extract ETA time like "07:42" or "7:42 PM"
  const etaMatch = text.match(/\b(\d{1,2}:\d{2})\s*(?:AM|PM)?\b/i);
  const eta = etaMatch ? etaMatch[1] : '--:--';

  // Extract total remaining distance inside parentheses or after last separator
  const allDists = Array.from(text.matchAll(/(\d+(?:\.\d+)?)\s*(km|mi)\b/gi));
  let remainingKm = 0;
  if (allDists.length > 0) {
    const last = allDists[allDists.length - 1];
    const v = parseFloat(last[1]);
    remainingKm = last[2].toLowerCase() === 'mi' ? Number((v * 1.60934).toFixed(1)) : Number(v.toFixed(1));
  }

  return {
    maneuver,
    instruction,
    distanceMeters,
    roadName,
    remainingKm,
    eta,
  };
}

export const SAMPLE_MAPS_NOTIFICATIONS = [
  'Turn right onto MG Road · 250 m · 14 min (4.2 km) · 07:42 ETA',
  'Slight left onto Ring Road · 600 m · 22 min (9.8 km) · 07:50 ETA',
  'Make a U-turn at Metro Pillar 42 · 150 m · 8 min (2.1 km) · 07:36 ETA',
  'Take the roundabout onto Station Rd · 400 m · 6 min (1.6 km) · 07:34 ETA',
  'Arrive at destination on Park Street · 50 m · 1 min (0.1 km) · 07:29 ETA',
];
