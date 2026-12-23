import { HudState } from '../types';
import { MANEUVER_META } from '../data/verifiedData';

export function formatTurnDistance(meters: number, unit: 'km/h' | 'mph'): string {
  if (unit === 'mph') {
    const feet = meters * 3.28084;
    if (feet >= 1000) {
      return `${(meters / 1609.344).toFixed(1)} mi`;
    }
    return `${Math.max(10, Math.round(feet / 10) * 10)} ft`;
  }
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
}

export function formatSpeed(speedKmh: number, unit: 'km/h' | 'mph'): number {
  if (unit === 'mph') {
    return Math.round(speedKmh * 0.621371);
  }
  return Math.round(speedKmh);
}

export function formatRemaining(remainingKm: number, unit: 'km/h' | 'mph'): string {
  if (unit === 'mph') {
    return `${(remainingKm * 0.621371).toFixed(1)} mi`;
  }
  return `${remainingKm.toFixed(1)} km`;
}

export function formatCompactNotification(state: HudState): string {
  const glyph = MANEUVER_META[state.maneuver].shortCode;
  const dist = formatTurnDistance(state.distanceToTurnMeters, state.unit);
  const rem = formatRemaining(state.remainingKm, state.unit);
  const road = state.roadName.trim() || 'Ahead';
  return `${glyph} ${dist} ${road} | ${rem} | ETA ${state.eta}`;
}

export function parseHexString(input: string): number[] | null {
  const cleaned = input.replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '');
  if (cleaned.length === 0 || cleaned.length % 2 !== 0) {
    return null;
  }
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i += 2) {
    bytes.push(parseInt(cleaned.slice(i, i + 2), 16));
  }
  return bytes;
}

export function bytesToHex(bytes: number[] | Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

export function bytesToAscii(bytes: number[] | Uint8Array): string {
  return Array.from(bytes)
    .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
    .join('');
}

export interface ChecksumResults {
  sum8AllButLast: string;
  xor8AllButLast: string;
  crc8AllButLast: string;
  crc16ModbusAllButLast2: string;
  lastByte: string;
  lastTwoBytesLe: string;
  lastTwoBytesBe: string;
}

export function computeChecksums(bytes: number[]): ChecksumResults | null {
  if (bytes.length < 3) return null;
  const body1 = bytes.slice(0, -1);
  const sum8 = body1.reduce((acc, b) => (acc + b) & 0xff, 0);
  const xor8 = body1.reduce((acc, b) => acc ^ b, 0);

  let crc8 = 0x00;
  for (const b of body1) {
    crc8 ^= b;
    for (let i = 0; i < 8; i++) {
      crc8 = crc8 & 0x80 ? ((crc8 << 1) ^ 0x07) & 0xff : (crc8 << 1) & 0xff;
    }
  }

  const body2 = bytes.slice(0, -2);
  let crc16 = 0xffff;
  for (const b of body2) {
    crc16 ^= b;
    for (let i = 0; i < 8; i++) {
      crc16 = crc16 & 0x0001 ? (crc16 >> 1) ^ 0xa001 : crc16 >> 1;
    }
  }

  const last = bytes[bytes.length - 1];
  const prev = bytes[bytes.length - 2];

  return {
    sum8AllButLast: sum8.toString(16).padStart(2, '0').toUpperCase(),
    xor8AllButLast: xor8.toString(16).padStart(2, '0').toUpperCase(),
    crc8AllButLast: crc8.toString(16).padStart(2, '0').toUpperCase(),
    crc16ModbusAllButLast2: crc16.toString(16).padStart(4, '0').toUpperCase(),
    lastByte: last.toString(16).padStart(2, '0').toUpperCase(),
    lastTwoBytesLe: ((last << 8) | prev).toString(16).padStart(4, '0').toUpperCase(),
    lastTwoBytesBe: ((prev << 8) | last).toString(16).padStart(4, '0').toUpperCase(),
  };
}

export function getNowTimestamp(): string {
  const d = new Date();
  return d.toTimeString().slice(0, 8) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}
