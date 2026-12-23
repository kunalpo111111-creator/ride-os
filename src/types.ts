export type AppTab = 'rideos' | 'hud' | 'ble' | 'bridge' | 'dossier' | 'roadmap';

export type ManeuverType =
  | 'straight'
  | 'slight-left'
  | 'left'
  | 'sharp-left'
  | 'slight-right'
  | 'right'
  | 'sharp-right'
  | 'u-turn-left'
  | 'u-turn-right'
  | 'roundabout'
  | 'arrive';

export type HudTheme = 'night' | 'day';
export type HudDensity = 'full' | 'glance';
export type SpeedUnit = 'km/h' | 'mph';
export type ClockZone = 'none' | 'top' | 'bottom';

export interface HudState {
  maneuver: ManeuverType;
  instruction: string;
  distanceToTurnMeters: number;
  roadName: string;
  speedKmh: number;
  remainingKm: number;
  eta: string;
  theme: HudTheme;
  density: HudDensity;
  unit: SpeedUnit;
  clockZone?: ClockZone;
}

export interface RouteStep {
  maneuver: ManeuverType;
  instruction: string;
  distanceMeters: number;
  roadName: string;
  targetSpeedKmh: number;
}

export interface PacketLogEntry {
  id: string;
  timestamp: string;
  direction: 'RX' | 'TX' | 'SYS';
  characteristic: string;
  hex: string;
  byteCount: number;
  note?: string;
}

export type EvidenceStatus = 'verified' | 'partial' | 'unverified';

export interface EvidenceItem {
  id: string;
  topic: string;
  category: 'Hardware' | 'BLE GATT' | 'Companion App' | 'RTL8762C Firmware' | 'Open Source';
  status: EvidenceStatus;
  finding: string;
  evidence: string;
  sourceLabel: string;
  sourceUrl?: string;
  implication: string;
}

export interface RoadmapCheckItem {
  id: string;
  phase: 'notification' | 'capture' | 'hardware';
  title: string;
  detail: string;
  command?: string;
  caution?: string;
}
