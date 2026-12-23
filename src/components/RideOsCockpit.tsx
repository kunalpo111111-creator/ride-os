import { useCallback, useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Activity,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  Crosshair,
  Fuel,
  Home,
  Loader2,
  MapPin,
  Maximize2,
  Moon,
  Minus,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ManeuverType } from '../types';
import { ManeuverArrow } from './ManeuverArrow';

interface GeoPt {
  lat: number;
  lon: number;
}

function lookaheadBearing(points: GeoPt[]): number {
  if (points.length < 2) return 0;
  const start = points[0];
  let target = points[1];
  for (let i = 1; i < points.length; i++) {
    const d = haversineMeters(start.lat, start.lon, points[i].lat, points[i].lon);
    target = points[i];
    if (d >= 45) break;
  }
  return bearingDeg(start.lat, start.lon, target.lat, target.lon);
}

type ElevationCue = 'UP_FLYOVER' | 'DOWN_UNDERPASS' | 'STAY_BELOW' | '';

interface RouteStep {
  maneuver: ManeuverType;
  instruction: string;
  roadName: string;
  distanceMeters: number;
  durationSec: number;
  lat: number;
  lon: number;
  laneHint?: string;
  elevationCue?: ElevationCue;
}

interface RoutePlan {
  destinationName: string;
  destLat: number;
  destLon: number;
  totalDistanceMeters: number;
  totalDurationSec: number;
  points: GeoPt[];
  steps: RouteStep[];
  isOfflineFallback?: boolean;
}

interface PlaceMatch {
  name: string;
  subtitle: string;
  lat: number;
  lon: number;
  source: 'Offline' | 'Live' | 'OSM' | 'Pin' | 'Recent' | 'Saved';
}

type VoiceVerbosity = 'detailed' | 'compact' | 'quiet';
type FrameMode = 'auto' | 'landscape' | 'portrait';
type ThemeMode = 'auto' | 'dark' | 'day';

// Exact pin resolved from https://maps.app.goo.gl/RjzjYCo5PkV5Xhnk9
const DEFAULT_HOME = {
  name: 'Krish Villa, Jagtap Dairy',
  lat: 18.5918643,
  lon: 73.7838215,
};

const RECENT_KEY = 'rideos_recent_places_v1';
const FUEL_KEY = 'rideos_fuel_v1';
const TRIPS_KEY = 'rideos_trips_v1';
const SAVED_PLACES_KEY = 'rideos_saved_places_v1';
const MAX_SAVED_PLACES = 30;
const MAX_SAVED_TRIPS = 40;
const OSM_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

type SavedPlaceTag = 'Office' | 'Friend' | 'Gym' | 'Other';

interface SavedPlace {
  id: number;
  label: string;
  tag: SavedPlaceTag;
  lat: number;
  lon: number;
}

function loadSavedPlaces(): SavedPlace[] {
  try {
    const raw = localStorage.getItem(SAVED_PLACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SAVED_PLACES) : [];
  } catch {
    return [];
  }
}

function saveSavedPlaces(places: SavedPlace[]) {
  try {
    localStorage.setItem(SAVED_PLACES_KEY, JSON.stringify(places.slice(0, MAX_SAVED_PLACES)));
  } catch {
    // ignore storage errors
  }
}

interface FuelStop {
  id: number;
  timestampMs: number;
  stationName: string;
  odometerKm: number;
  liters: number;
  costTotal: number;
  lat: number;
  lon: number;
}

interface FuelStoreState {
  stops: FuelStop[];
  petrolPrice: number;
  tankLiters: number;
}

function loadFuelStore(): FuelStoreState {
  try {
    const raw = localStorage.getItem(FUEL_KEY);
    if (!raw) return { stops: [], petrolPrice: 104, tankLiters: 12 };
    const parsed = JSON.parse(raw);
    return {
      stops: Array.isArray(parsed?.stops) ? parsed.stops : [],
      petrolPrice: Number(parsed?.petrolPrice) > 0 ? Number(parsed.petrolPrice) : 104,
      tankLiters: Number(parsed?.tankLiters) > 0 ? Number(parsed.tankLiters) : 12,
    };
  } catch {
    return { stops: [], petrolPrice: 104, tankLiters: 12 };
  }
}

function saveFuelStore(next: FuelStoreState) {
  try {
    localStorage.setItem(FUEL_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function summarizeFuel(stops: FuelStop[]) {
  if (stops.length === 0) {
    return { stopsCount: 0, totalLiters: 0, totalCost: 0, distanceKm: 0, avgKmL: 0, costPerKm: 0 };
  }
  const sorted = [...stops].sort((a, b) => a.odometerKm - b.odometerKm);
  const totalLiters = sorted.reduce((acc, s) => acc + s.liters, 0);
  const totalCost = sorted.reduce((acc, s) => acc + s.costTotal, 0);
  const distanceKm = sorted.length >= 2 ? Math.max(0, sorted[sorted.length - 1].odometerKm - sorted[0].odometerKm) : 0;
  const litersForMileage = sorted.length >= 2 ? sorted.slice(1).reduce((acc, s) => acc + s.liters, 0) : 0;
  const avgKmL = distanceKm > 0.1 && litersForMileage > 0.05 ? distanceKm / litersForMileage : 0;
  const costPerKm = distanceKm > 0.1 && totalCost > 0 ? totalCost / distanceKm : 0;
  return { stopsCount: sorted.length, totalLiters, totalCost, distanceKm, avgKmL, costPerKm };
}

function formatStopTime(ts: number): string {
  return new Date(ts).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

interface TripRecord {
  id: number;
  title: string;
  leftFromHome: boolean;
  arrivedHome: boolean;
  startMs: number;
  endMs: number;
  movingSec: number;
  stoppedSec: number;
  stopCount: number;
  longestStopSec: number;
  distanceKm: number;
  avgSpeedKmh: number;
  maxSpeedKmh: number;
  potholeCount: number;
  hardBrakeCount: number;
  maxLeanDeg: number;
  fuelStopCount: number;
  estimatedSec: number;
}

function loadTrips(): TripRecord[] {
  try {
    const raw = localStorage.getItem(TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_SAVED_TRIPS) : [];
  } catch {
    return [];
  }
}

function saveTrips(trips: TripRecord[]) {
  try {
    localStorage.setItem(TRIPS_KEY, JSON.stringify(trips.slice(0, MAX_SAVED_TRIPS)));
  } catch {
    // ignore storage errors
  }
}

function formatDurationCompact(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m`;
  return `${rem}s`;
}

function formatTripClock(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function formatTripDate(ts: number): string {
  return new Date(ts).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

const OFFLINE_PUNE_LANDMARKS: PlaceMatch[] = [
  { name: DEFAULT_HOME.name, subtitle: 'Saved Home · Pimple Nilakh', lat: DEFAULT_HOME.lat, lon: DEFAULT_HOME.lon, source: 'Offline' },
  { name: 'Jagtap Dairy Chowk', subtitle: 'Pimple Nilakh · 411027', lat: 18.59186, lon: 73.78382, source: 'Offline' },
  { name: 'Pimple Nilakh', subtitle: 'PCMC / Pune', lat: 18.5844, lon: 73.785, source: 'Offline' },
  { name: 'Pimple Saudagar', subtitle: 'PCMC · 411027', lat: 18.5987, lon: 73.7979, source: 'Offline' },
  { name: 'Wakad', subtitle: 'West Pune · 411057', lat: 18.5987, lon: 73.7617, source: 'Offline' },
  { name: 'Rahatani', subtitle: 'PCMC · 411017', lat: 18.602, lon: 73.7915, source: 'Offline' },
  { name: 'Kalewadi Phata', subtitle: 'PCMC', lat: 18.6105, lon: 73.7812, source: 'Offline' },
  { name: 'Aundh', subtitle: 'West Pune · 411007', lat: 18.559, lon: 73.8077, source: 'Offline' },
  { name: 'Westend Mall Aundh', subtitle: 'Parihar Chowk, Aundh', lat: 18.5619, lon: 73.8069, source: 'Offline' },
  { name: 'Baner', subtitle: 'West Pune · 411045', lat: 18.559, lon: 73.7868, source: 'Offline' },
  { name: 'Balewadi High Street', subtitle: 'Baner / Balewadi', lat: 18.5718, lon: 73.7731, source: 'Offline' },
  { name: 'Balewadi Stadium', subtitle: 'Mahalunge / Balewadi', lat: 18.5736, lon: 73.761, source: 'Offline' },
  { name: 'Hinjewadi Phase 1', subtitle: 'Infotech Park', lat: 18.5913, lon: 73.7389, source: 'Offline' },
  { name: 'Hinjewadi Phase 2', subtitle: 'Infotech Park', lat: 18.5919, lon: 73.7087, source: 'Offline' },
  { name: 'Hinjewadi Phase 3', subtitle: 'Infotech Park', lat: 18.5793, lon: 73.6889, source: 'Offline' },
  { name: 'Pashan', subtitle: 'West Pune · 411021', lat: 18.5413, lon: 73.7924, source: 'Offline' },
  { name: 'Bavdhan', subtitle: 'West Pune · 411021', lat: 18.5135, lon: 73.7796, source: 'Offline' },
  { name: 'University Circle', subtitle: 'Ganeshkhind Rd', lat: 18.5382, lon: 73.8295, source: 'Offline' },
  { name: 'Shivajinagar', subtitle: 'Central Pune · 411005', lat: 18.5308, lon: 73.8475, source: 'Offline' },
  { name: 'FC Road', subtitle: 'Shivajinagar / Deccan', lat: 18.5236, lon: 73.8412, source: 'Offline' },
  { name: 'JM Road', subtitle: 'Shivajinagar', lat: 18.5223, lon: 73.8468, source: 'Offline' },
  { name: 'Deccan Gymkhana', subtitle: 'Central Pune · 411004', lat: 18.5177, lon: 73.8417, source: 'Offline' },
  { name: 'Pavillion Mall', subtitle: 'SB Road', lat: 18.5335, lon: 73.8299, source: 'Offline' },
  { name: 'Kothrud', subtitle: 'West Pune · 411038', lat: 18.5074, lon: 73.8077, source: 'Offline' },
  { name: 'Karve Nagar', subtitle: 'South-West Pune · 411052', lat: 18.4903, lon: 73.8168, source: 'Offline' },
  { name: 'Warje', subtitle: 'Mumbai-Bangalore Hwy', lat: 18.4865, lon: 73.7968, source: 'Offline' },
  { name: 'Swargate', subtitle: 'Bus Stand, Pune', lat: 18.5018, lon: 73.8636, source: 'Offline' },
  { name: 'Katraj', subtitle: 'South Pune · 411046', lat: 18.4529, lon: 73.8652, source: 'Offline' },
  { name: 'Pune Railway Station', subtitle: 'Agarkar Nagar · 411001', lat: 18.5289, lon: 73.8744, source: 'Offline' },
  { name: 'Shaniwar Wada', subtitle: 'Kasba Peth', lat: 18.5195, lon: 73.8553, source: 'Offline' },
  { name: 'Dagdusheth Ganpati', subtitle: 'Budhwar Peth', lat: 18.5164, lon: 73.8561, source: 'Offline' },
  { name: 'Koregaon Park', subtitle: 'East Pune · 411001', lat: 18.5362, lon: 73.8939, source: 'Offline' },
  { name: 'Kalyani Nagar', subtitle: 'East Pune · 411006', lat: 18.5463, lon: 73.9033, source: 'Offline' },
  { name: 'Viman Nagar', subtitle: 'East Pune · 411014', lat: 18.5679, lon: 73.9143, source: 'Offline' },
  { name: 'Phoenix Marketcity', subtitle: 'Viman Nagar', lat: 18.5621, lon: 73.9167, source: 'Offline' },
  { name: 'Pune Airport (PNQ)', subtitle: 'Lohegaon', lat: 18.5821, lon: 73.9197, source: 'Offline' },
  { name: 'Kharadi', subtitle: 'EON IT Park', lat: 18.5515, lon: 73.9478, source: 'Offline' },
  { name: 'Hadapsar', subtitle: 'East Pune · 411028', lat: 18.5089, lon: 73.926, source: 'Offline' },
  { name: 'Magarpatta City', subtitle: 'Hadapsar', lat: 18.5158, lon: 73.9272, source: 'Offline' },
  { name: 'Seasons Mall', subtitle: 'Magarpatta, Hadapsar', lat: 18.5196, lon: 73.9317, source: 'Offline' },
  { name: 'Pimpri', subtitle: 'PCMC · 411018', lat: 18.6298, lon: 73.7997, source: 'Offline' },
  { name: 'Chinchwad', subtitle: 'PCMC · 411019', lat: 18.6298, lon: 73.781, source: 'Offline' },
  { name: 'Nigdi', subtitle: 'Pradhikaran, PCMC', lat: 18.6517, lon: 73.7684, source: 'Offline' },
  { name: 'Bhosari', subtitle: 'MIDC, PCMC', lat: 18.6368, lon: 73.8482, source: 'Offline' },
  { name: 'Jupiter Hospital', subtitle: 'Baner', lat: 18.5649, lon: 73.7795, source: 'Offline' },
  { name: 'Sahyadri Hospital', subtitle: 'Deccan', lat: 18.5152, lon: 73.8339, source: 'Offline' },
  { name: 'Jehangir Hospital', subtitle: 'Sassoon Rd', lat: 18.5297, lon: 73.8768, source: 'Offline' },
  { name: 'COEP University', subtitle: 'Shivajinagar', lat: 18.5293, lon: 73.8565, source: 'Offline' },
];

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function formatDist(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
  return `${Math.max(0, Math.round(meters))} m`;
}

function extractMapsUrl(raw: string): string | null {
  const m = raw.match(/https:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.)?google\.com\/maps|maps\.google\.com)[^\s<>"']*/i);
  return m ? m[0] : null;
}

function extractInlineCoords(raw: string): { lat: number; lon: number; name?: string } | null {
  const s = raw.trim();
  const d3 = s.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (d3) {
    const placeMatch = s.match(/\/maps\/place\/([^/@?]+)/);
    const name = placeMatch?.[1] ? decodeURIComponent(placeMatch[1].replace(/\+/g, ' ')).trim() : undefined;
    return { lat: Number(d3[1]), lon: Number(d3[2]), name };
  }
  const at = s.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) return { lat: Number(at[1]), lon: Number(at[2]) };
  const plain = s.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (plain) return { lat: Number(plain[1]), lon: Number(plain[2]) };
  return null;
}

function formatEtaClock(offsetMs: number): string {
  return new Date(Date.now() + offsetMs).toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function mapOsrmManeuver(type: string, modifier: string, exit?: number): { m: ManeuverType; label: string } {
  const t = type.toLowerCase();
  const mod = modifier.toLowerCase();
  if (t === 'arrive') return { m: 'arrive', label: 'Arrive' };
  if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn') {
    if (exit === 1) return { m: 'roundabout', label: '1st exit (left)' };
    if (exit === 2) return { m: 'roundabout', label: '2nd exit (straight)' };
    if (exit === 3) return { m: 'roundabout', label: '3rd exit (right)' };
    if (exit && exit > 3) return { m: 'roundabout', label: `${exit}th exit` };
    return { m: 'roundabout', label: 'Roundabout' };
  }
  if (mod === 'sharp left') return { m: 'sharp-left', label: 'Sharp left' };
  if (mod === 'left') return { m: 'left', label: 'Turn left' };
  if (mod === 'slight left') return { m: 'slight-left', label: 'Keep left' };
  if (mod === 'sharp right') return { m: 'sharp-right', label: 'Sharp right' };
  if (mod === 'right') return { m: 'right', label: 'Turn right' };
  if (mod === 'slight right') return { m: 'slight-right', label: 'Keep right' };
  if (mod === 'uturn') return { m: 'u-turn-left', label: 'Make a U-turn' };
  return { m: 'straight', label: t === 'depart' ? 'Start riding' : 'Continue straight' };
}

interface OsrmLane {
  valid?: boolean;
  indications?: string[];
}

interface OsrmStepLike {
  name?: string;
  ref?: string;
  destinations?: string;
  maneuver?: { type?: string; modifier?: string; exit?: number };
  intersections?: Array<{ lanes?: OsrmLane[] }>;
}

function extractLaneHint(step: OsrmStepLike): string {
  const lanes = step.intersections?.[0]?.lanes;
  if (!Array.isArray(lanes) || lanes.length < 2) return '';
  const validIdx: number[] = [];
  lanes.forEach((l, i) => {
    if (l.valid) validIdx.push(i);
  });
  if (validIdx.length === 0 || validIdx.length === lanes.length) return '';
  const total = lanes.length;
  const first = validIdx[0];
  const last = validIdx[validIdx.length - 1];
  if (last === total - 1 && first === total - 1) return 'Stay in far right lane';
  if (first === 0 && last === 0) return 'Stay in far left lane';
  if (first >= Math.floor(total / 2)) return `Take right ${validIdx.length > 1 ? 'lanes' : 'lane'}`;
  if (last < Math.ceil(total / 2)) return `Take left ${validIdx.length > 1 ? 'lanes' : 'lane'}`;
  return 'Keep to middle lane';
}

function detectElevationCue(step: OsrmStepLike): ElevationCue {
  const combined = `${step.name || ''} ${step.destinations || ''} ${step.maneuver?.type || ''}`.toLowerCase();
  if (/flyover|overpass|bridge|elevated|skyway|viaduct/.test(combined)) return 'UP_FLYOVER';
  if (/underpass|subway|tunnel|under bridge/.test(combined)) return 'DOWN_UNDERPASS';
  if (/service\s*road|service\s*rd|slip\s*road|frontage|below/.test(combined)) return 'STAY_BELOW';
  return '';
}

function buildVoiceLine(step: RouteStep, distMeters: number, destName: string): string {
  const prefix = distMeters > 60 ? `In ${formatDist(distMeters)}, ` : '';
  const elev =
    step.elevationCue === 'UP_FLYOVER'
      ? ' go UP onto the flyover.'
      : step.elevationCue === 'DOWN_UNDERPASS'
      ? ' go DOWN into the underpass.'
      : step.elevationCue === 'STAY_BELOW'
      ? ' stay BELOW on the service road.'
      : '';
  const lane = step.laneHint ? ` ${step.laneHint}.` : '';
  const road = step.maneuver === 'arrive' ? destName : step.roadName;
  return `${prefix}${step.instruction} onto ${road}.${elev}${lane}`.replace(/\s+/g, ' ').trim();
}

function loadRecents(): PlaceMatch[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function RideOsCockpit() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routeGlowRef = useRef<L.Polyline | null>(null);
  const routeCoreRef = useRef<L.Polyline | null>(null);
  const homeMarkerRef = useRef<L.Marker | null>(null);
  const destMarkerRef = useRef<L.Marker | null>(null);
  const riderMarkerRef = useRef<L.Marker | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);
  const searchReqIdRef = useRef(0);

  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const [viewportHeight, setViewportHeight] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerHeight : 720
  );
  const [frameMode, setFrameMode] = useState<FrameMode>('auto');
  const [mode3D, setMode3D] = useState(true);
  const [themeMode, setThemeMode] = useState<ThemeMode>('dark');
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : true
  );
  const [autoFollow, setAutoFollow] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [sensorLeanDeg, setSensorLeanDeg] = useState<number | null>(null);
  const [sensorHeadingActive, setSensorHeadingActive] = useState(false);
  const [gpsAltM, setGpsAltM] = useState<number | null>(null);
  const [gpsAccM, setGpsAccM] = useState<number | null>(null);
  const speedRef = useRef(0);
  const darkMap = themeMode === 'auto' ? systemPrefersDark : themeMode === 'dark';

  const [homePin, setHomePin] = useState<GeoPt>({ lat: DEFAULT_HOME.lat, lon: DEFAULT_HOME.lon });
  const [riderPos, setRiderPos] = useState<GeoPt>({ lat: DEFAULT_HOME.lat, lon: DEFAULT_HOME.lon });
  const [heading, setHeading] = useState(0);
  const [activeRoute, setActiveRoute] = useState<RoutePlan | null>(null);
  const [isNavigating, setIsNavigating] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [distToTurn, setDistToTurn] = useState(0);
  const [remMeters, setRemMeters] = useState(0);
  const [remMinutes, setRemMinutes] = useState(0);
  const [etaClock, setEtaClock] = useState('--:--');
  const [speedKmh, setSpeedKmh] = useState(0);
  const [maxSpeedKmh, setMaxSpeedKmh] = useState(0);
  const [tripKm, setTripKm] = useState(0);
  const [lastSpoken, setLastSpoken] = useState('Voice guidance ready');

  const [searchOpen, setSearchOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<PlaceMatch[]>([]);
  const [recents, setRecents] = useState<PlaceMatch[]>(loadRecents);

  const [verbosity, setVerbosity] = useState<VoiceVerbosity>('detailed');
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [speedLimit, setSpeedLimit] = useState(60);
  const [mediaPlaying, setMediaPlaying] = useState(false);

  // Fuel, mileage & trip calculator (kept deep inside Settings — zero main-screen clutter)
  const [fuelExpanded, setFuelExpanded] = useState(false);
  const [fuelStore, setFuelStore] = useState<FuelStoreState>(() => loadFuelStore());
  const [stopStation, setStopStation] = useState('');
  const [stopOdo, setStopOdo] = useState('');
  const [stopLiters, setStopLiters] = useState('');
  const [stopCost, setStopCost] = useState('');
  const [calcDistKm, setCalcDistKm] = useState('50');
  const [calcMileage, setCalcMileage] = useState('42');

  // Trip Insights & History (kept deep inside Settings — zero main-screen clutter)
  const [insightsExpanded, setInsightsExpanded] = useState(false);
  const [trips, setTrips] = useState<TripRecord[]>(() => loadTrips());
  const [confirmClearTrips, setConfirmClearTrips] = useState(false);

  // Saved Frequent Places (Office, Friend's Home, Gym — zero clutter on main screen)
  const [savedPlacesExpanded, setSavedPlacesExpanded] = useState(false);
  const [savedPlaces, setSavedPlaces] = useState<SavedPlace[]>(() => loadSavedPlaces());
  const [newPlaceLabel, setNewPlaceLabel] = useState('');
  const [newPlaceLink, setNewPlaceLink] = useState('');
  const [newPlaceTag, setNewPlaceTag] = useState<SavedPlaceTag>('Friend');
  const [newPlaceStatus, setNewPlaceStatus] = useState<{ text: string; isError: boolean } | null>(null);
  const [resolvingPlaceLink, setResolvingPlaceLink] = useState(false);
  const [liveTripSnapshot, setLiveTripSnapshot] = useState({
    startMs: 0,
    leftFromHome: false,
    destLabel: '',
    estimatedSec: 0,
    totalSec: 0,
    movingSec: 0,
    stoppedSec: 0,
    stopCount: 0,
    longestStopSec: 0,
    potholeCount: 0,
    hardBrakeCount: 0,
    maxLeanDeg: 0,
  });

  const prevGpsRef = useRef<GeoPt | null>(null);
  const tripStartMsRef = useRef(0);
  const tripLeftFromHomeRef = useRef(false);
  const tripMovingSecRef = useRef(0);
  const tripStoppedSecRef = useRef(0);
  const tripStopCountRef = useRef(0);
  const tripLongestStopSecRef = useRef(0);
  const tripStopStreakSecRef = useRef(0);
  const tripStopCountedRef = useRef(false);
  const tripPotholeCountRef = useRef(0);
  const tripHardBrakeCountRef = useRef(0);
  const tripMaxLeanDegRef = useRef(0);
  const tripEstimatedSecRef = useRef(0);
  const tripDestLabelRef = useRef('');
  const lastPotholeMsRef = useRef(0);
  const lastHardBrakeMsRef = useRef(0);
  const lastSpeedSampleRef = useRef<{ spd: number; ts: number }>({ spd: 0, ts: 0 });
  const prevAccelMagRef = useRef(9.81);
  const hasAccelSampleRef = useRef(false);
  const tripKmRef = useRef(0);
  const maxSpeedRef = useRef(0);
  const riderPosRef = useRef<GeoPt>({ lat: DEFAULT_HOME.lat, lon: DEFAULT_HOME.lon });
  const homePinRef = useRef<GeoPt>({ lat: DEFAULT_HOME.lat, lon: DEFAULT_HOME.lon });
  const fuelStopsRef = useRef<FuelStop[]>(fuelStore.stops);
  const isNavigatingRef = useRef(false);
  const activeRouteRef = useRef<RoutePlan | null>(null);
  const syncLiveTripSnapshotRef = useRef<() => void>(() => undefined);
  const archiveCurrentTripRef = useRef<(arrivedHome: boolean) => void>(() => undefined);

  useEffect(() => {
    riderPosRef.current = riderPos;
  }, [riderPos]);
  useEffect(() => {
    homePinRef.current = homePin;
  }, [homePin]);
  useEffect(() => {
    fuelStopsRef.current = fuelStore.stops;
  }, [fuelStore.stops]);
  useEffect(() => {
    isNavigatingRef.current = isNavigating;
  }, [isNavigating]);
  useEffect(() => {
    activeRouteRef.current = activeRoute;
  }, [activeRoute]);
  useEffect(() => {
    tripKmRef.current = tripKm;
  }, [tripKm]);
  useEffect(() => {
    maxSpeedRef.current = maxSpeedKmh;
  }, [maxSpeedKmh]);

  // Track real viewport dimensions so chase camera and layout never clip
  useEffect(() => {
    const onResize = () => {
      setViewportWidth(window.innerWidth);
      setViewportHeight(window.innerHeight);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isWideFrame =
    frameMode === 'landscape' ? true : frameMode === 'portrait' ? false : viewportWidth >= 768;

  const stopSpeechNow = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore TTS restrictions
      }
    }
  }, []);

  const toggleVoiceMute = useCallback(
    (nextMuted?: boolean) => {
      setVoiceMuted((prev) => {
        const target = typeof nextMuted === 'boolean' ? nextMuted : !prev;
        if (target) stopSpeechNow();
        return target;
      });
    },
    [stopSpeechNow]
  );

  const speak = useCallback(
    (text: string, urgent = false) => {
      setLastSpoken(text);
      if (voiceMuted) {
        stopSpeechNow();
        return;
      }
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        if (urgent) window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'en-IN';
        u.rate = voiceSpeed;
        window.speechSynthesis.speak(u);
      } catch {
        // Ignore TTS restrictions
      }
    },
    [voiceMuted, voiceSpeed, stopSpeechNow]
  );

  // Close search dropdown when clicking outside
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setSearchFocused(false);
      }
    };
    window.addEventListener('mousedown', onClick);
    return () => window.removeEventListener('mousedown', onClick);
  }, []);

  // Initialize Leaflet map with silky Google Maps-like inertia, fractional zoom, and clean OSM tiles
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [DEFAULT_HOME.lat, DEFAULT_HOME.lon],
      zoom: 17,
      minZoom: 3,
      maxZoom: 19,
      zoomControl: false,
      attributionControl: false,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 120,
      wheelDebounceTime: 40,
      inertia: true,
      inertiaDeceleration: 2400,
      inertiaMaxSpeed: 1800,
      easeLinearity: 0.2,
      zoomAnimation: true,
      fadeAnimation: true,
      markerZoomAnimation: true,
      scrollWheelZoom: 'center',
      maxBounds: [
        [-85, -180],
        [85, 180],
      ],
      maxBoundsViscosity: 0.85,
    });
    tileLayerRef.current = L.tileLayer(OSM_TILES, {
      maxZoom: 19,
      keepBuffer: 4,
      updateWhenIdle: false,
      updateWhenZooming: false,
    }).addTo(map);

    map.on('dragstart', () => {
      setAutoFollow(false);
    });

    const homeIcon = L.divIcon({
      className: '',
      html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
        <div style="position:absolute;inset:-6px;border-radius:9999px;background:rgba(16,185,129,0.22);border:1.5px solid rgba(52,211,153,0.7);"></div>
        <div style="width:12px;height:12px;border-radius:9999px;background:#10B981;border:2px solid #041016;box-shadow:0 0 10px rgba(16,185,129,0.9);"></div>
      </div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
    homeMarkerRef.current = L.marker([DEFAULT_HOME.lat, DEFAULT_HOME.lon], { icon: homeIcon }).addTo(map);

    const chevronIcon = L.divIcon({
      className: '',
      html: `<div class="rideos-chevron" style="width:40px;height:40px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 2px 10px rgba(14,165,233,0.7));transition:transform 360ms ease-out;">
        <svg width="34" height="34" viewBox="0 0 38 38" fill="none">
          <circle cx="19" cy="19" r="16" fill="rgba(14,165,233,0.18)" stroke="rgba(125,211,252,0.55)" stroke-width="1.5"/>
          <path d="M19 6L29 28L19 23L9 28L19 6Z" fill="#0EA5E9" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>
        </svg>
      </div>`,
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    });
    riderMarkerRef.current = L.marker([DEFAULT_HOME.lat, DEFAULT_HOME.lon], { icon: chevronIcon }).addTo(map);

    mapRef.current = map;
    window.setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  const syncLiveTripSnapshot = useCallback(() => {
    const startMs = tripStartMsRef.current;
    const totalSec = startMs > 0 ? Math.max(0, Math.floor((Date.now() - startMs) / 1000)) : 0;
    setLiveTripSnapshot({
      startMs,
      leftFromHome: tripLeftFromHomeRef.current,
      destLabel: tripDestLabelRef.current,
      estimatedSec: tripEstimatedSecRef.current,
      totalSec,
      movingSec: tripMovingSecRef.current,
      stoppedSec: tripStoppedSecRef.current,
      stopCount: tripStopCountRef.current,
      longestStopSec: tripLongestStopSecRef.current,
      potholeCount: tripPotholeCountRef.current,
      hardBrakeCount: tripHardBrakeCountRef.current,
      maxLeanDeg: tripMaxLeanDegRef.current,
    });
  }, []);

  const resetTripMetrics = useCallback(() => {
    tripStartMsRef.current = 0;
    tripLeftFromHomeRef.current = false;
    tripMovingSecRef.current = 0;
    tripStoppedSecRef.current = 0;
    tripStopCountRef.current = 0;
    tripLongestStopSecRef.current = 0;
    tripStopStreakSecRef.current = 0;
    tripStopCountedRef.current = false;
    tripPotholeCountRef.current = 0;
    tripHardBrakeCountRef.current = 0;
    tripMaxLeanDegRef.current = 0;
    tripEstimatedSecRef.current = 0;
    tripDestLabelRef.current = '';
    tripKmRef.current = 0;
    maxSpeedRef.current = 0;
    setTripKm(0);
    setMaxSpeedKmh(0);
    setSpeedKmh(0);
    syncLiveTripSnapshot();
  }, [syncLiveTripSnapshot]);

  const archiveCurrentTrip = useCallback(
    (arrivedHome: boolean) => {
      const start = tripStartMsRef.current;
      if (start <= 0) {
        resetTripMetrics();
        return;
      }
      const end = Date.now();
      const distKm = tripKmRef.current;
      const totalSec = Math.max(0, Math.floor((end - start) / 1000));
      if (distKm < 0.1 && totalSec < 60) {
        resetTripMetrics();
        return;
      }
      const fuelStopCount = fuelStopsRef.current.filter((s) => s.timestampMs >= start && s.timestampMs <= end).length;
      const movingSec = tripMovingSecRef.current;
      const avgSpeedKmh = movingSec > 5 ? Math.min(220, Math.round(distKm / (movingSec / 3600))) : 0;
      const originLabel = tripLeftFromHomeRef.current ? 'Home' : 'Ride';
      const destLabel = arrivedHome ? 'Home' : tripDestLabelRef.current || 'Local Trip';
      const title = originLabel === 'Ride' && destLabel === 'Local Trip' ? 'Local Ride' : `${originLabel} -> ${destLabel}`;
      const record: TripRecord = {
        id: end,
        title,
        leftFromHome: tripLeftFromHomeRef.current,
        arrivedHome,
        startMs: start,
        endMs: end,
        movingSec,
        stoppedSec: tripStoppedSecRef.current,
        stopCount: tripStopCountRef.current,
        longestStopSec: tripLongestStopSecRef.current,
        distanceKm: Number(distKm.toFixed(2)),
        avgSpeedKmh,
        maxSpeedKmh: maxSpeedRef.current,
        potholeCount: tripPotholeCountRef.current,
        hardBrakeCount: tripHardBrakeCountRef.current,
        maxLeanDeg: tripMaxLeanDegRef.current,
        fuelStopCount,
        estimatedSec: tripEstimatedSecRef.current,
      };
      setTrips((prev) => {
        const next = [record, ...prev].sort((a, b) => b.startMs - a.startMs).slice(0, MAX_SAVED_TRIPS);
        saveTrips(next);
        return next;
      });
      resetTripMetrics();
    },
    [resetTripMetrics]
  );

  useEffect(() => {
    syncLiveTripSnapshotRef.current = syncLiveTripSnapshot;
  }, [syncLiveTripSnapshot]);
  useEffect(() => {
    archiveCurrentTripRef.current = archiveCurrentTrip;
  }, [archiveCurrentTrip]);

  // 1-second trip heartbeat (moving vs stopped time, stops >= 10s, longest stop)
  useEffect(() => {
    const id = window.setInterval(() => {
      const active = isNavigatingRef.current || tripKmRef.current > 0.025;
      if (active && tripStartMsRef.current > 0) {
        if (speedRef.current >= 3) {
          tripMovingSecRef.current += 1;
          tripStopStreakSecRef.current = 0;
          tripStopCountedRef.current = false;
        } else {
          tripStoppedSecRef.current += 1;
          tripStopStreakSecRef.current += 1;
          if (tripStopStreakSecRef.current > tripLongestStopSecRef.current) {
            tripLongestStopSecRef.current = tripStopStreakSecRef.current;
          }
          if (!tripStopCountedRef.current && tripStopStreakSecRef.current >= 10) {
            tripStopCountRef.current += 1;
            tripStopCountedRef.current = true;
          }
        }
        if (insightsExpanded && drawerOpen) {
          syncLiveTripSnapshotRef.current();
        }
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [insightsExpanded, drawerOpen]);

  // Live GPS tracking (when browser permission granted)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        const cur = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        const prev = prevGpsRef.current;
        const spd = pos.coords.speed && pos.coords.speed > 0 ? Math.round(pos.coords.speed * 3.6) : 0;
        const now = Date.now();
        let nextDistKm = tripKmRef.current;

        if (prev) {
          const moved = haversineMeters(prev.lat, prev.lon, cur.lat, cur.lon);
          if (moved > 3 && moved < 500) {
            nextDistKm = Number((tripKmRef.current + moved / 1000).toFixed(3));
            tripKmRef.current = nextDistKm;
            setTripKm(Number(nextDistKm.toFixed(2)));
          }
          if (pos.coords.heading !== null && !Number.isNaN(pos.coords.heading)) {
            setHeading(pos.coords.heading);
          } else if (moved > 5) {
            setHeading(bearingDeg(prev.lat, prev.lon, cur.lat, cur.lon));
          }
        }

        // Start trip tracking automatically on movement
        if (tripStartMsRef.current === 0 && (spd >= 5 || nextDistKm > 0.025)) {
          tripStartMsRef.current = now;
          const distFromHome = haversineMeters(cur.lat, cur.lon, homePinRef.current.lat, homePinRef.current.lon);
          tripLeftFromHomeRef.current = distFromHome <= 250;
        }

        // Real hard-brake detection (GPS speed drop >= 14 km/h in 0.4–2.8s from >= 20 km/h)
        const prevSample = lastSpeedSampleRef.current;
        if (prevSample.ts > 0) {
          const dt = now - prevSample.ts;
          if (dt >= 400 && dt <= 2800 && prevSample.spd >= 20 && prevSample.spd - spd >= 14 && now - lastHardBrakeMsRef.current > 4000) {
            tripHardBrakeCountRef.current += 1;
            lastHardBrakeMsRef.current = now;
          }
        }
        lastSpeedSampleRef.current = { spd, ts: now };

        prevGpsRef.current = cur;
        setRiderPos(cur);
        speedRef.current = spd;
        setSpeedKmh(spd);
        if (spd > maxSpeedRef.current) maxSpeedRef.current = spd;
        setMaxSpeedKmh((m) => Math.max(m, spd));
        setGpsAltM(pos.coords.altitude !== null ? Math.round(pos.coords.altitude) : null);
        setGpsAccM(Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null);

        // Auto-archive on real GPS arrival
        const route = activeRouteRef.current;
        if (isNavigatingRef.current && route) {
          const distToDest = haversineMeters(cur.lat, cur.lon, route.destLat, route.destLon);
          if (distToDest <= 35) {
            const arrivedHome = haversineMeters(route.destLat, route.destLon, homePinRef.current.lat, homePinRef.current.lon) <= 250;
            archiveCurrentTripRef.current(arrivedHome);
            setIsNavigating(false);
            setActiveRoute(null);
            setRemMeters(0);
            setRemMinutes(0);
            setEtaClock('--:--');
            setSearchOpen(true);
            setLastSpoken(`Arrived at ${route.destinationName}`);
          }
        }
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Follow system Day/Night preference when Theme is set to Auto
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Real phone gyroscope / compass heading + accelerometer pothole detection
  const enableDeviceSensors = useCallback(async () => {
    if (typeof window === 'undefined') return;
    if ('DeviceOrientationEvent' in window) {
      const req = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> })
        .requestPermission;
      if (typeof req === 'function') {
        try {
          const res = await req();
          if (res !== 'granted') return;
        } catch {
          return;
        }
      }
      setSensorHeadingActive(true);
    }
    if ('DeviceMotionEvent' in window) {
      const reqMotion = (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> })
        .requestPermission;
      if (typeof reqMotion === 'function') {
        try {
          await reqMotion();
        } catch {
          // motion optional
        }
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) return;
    let lastEmit = 0;
    const onOrient = (e: DeviceOrientationEvent) => {
      const now = Date.now();
      if (now - lastEmit < 140) return;
      lastEmit = now;
      const webkitHdg = (e as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      const compassHdg =
        typeof webkitHdg === 'number' && !Number.isNaN(webkitHdg)
          ? webkitHdg
          : typeof e.alpha === 'number'
          ? (360 - e.alpha) % 360
          : null;
      if (compassHdg !== null) {
        setSensorHeadingActive(true);
        if (speedRef.current < 8) {
          setHeading(compassHdg);
        }
      }
      if (typeof e.gamma === 'number' && Number.isFinite(e.gamma)) {
        const lean = Math.round(Math.max(-60, Math.min(60, e.gamma)));
        setSensorLeanDeg(lean);
        const absLean = Math.abs(lean);
        if (tripStartMsRef.current > 0 && absLean > tripMaxLeanDegRef.current) {
          tripMaxLeanDegRef.current = absLean;
        }
      }
    };
    window.addEventListener('deviceorientation', onOrient, true);
    return () => window.removeEventListener('deviceorientation', onOrient, true);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return;
    const onMotion = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (!acc || acc.x === null || acc.y === null || acc.z === null) return;
      const mag = Math.sqrt(acc.x * acc.x + acc.y * acc.y + acc.z * acc.z);
      if (hasAccelSampleRef.current) {
        const delta = Math.abs(mag - prevAccelMagRef.current);
        const now = Date.now();
        if (
          tripStartMsRef.current > 0 &&
          speedRef.current >= 12 &&
          delta > 11.5 &&
          mag > 16.5 &&
          now - lastPotholeMsRef.current > 3000
        ) {
          tripPotholeCountRef.current += 1;
          lastPotholeMsRef.current = now;
        }
      } else {
        hasAccelSampleRef.current = true;
      }
      prevAccelMagRef.current = mag;
    };
    window.addEventListener('devicemotion', onMotion, true);
    return () => window.removeEventListener('devicemotion', onMotion, true);
  }, []);

  // Clean neutral charcoal dark map (grayscale eliminates muddy inverted greens, zero API key needed)
  useEffect(() => {
    const pane = mapRef.current?.getPane('tilePane');
    if (!pane) return;
    pane.style.filter = darkMap
      ? 'grayscale(100%) invert(94%) contrast(1.08) brightness(0.92)'
      : 'saturate(1.04) contrast(1.02)';
  }, [darkMap]);

  // Refresh map dimensions strictly on real viewport or layout-mode changes (never jump mid-pan/zoom)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const t = window.setTimeout(() => {
      map.invalidateSize({ pan: false });
    }, 120);
    return () => window.clearTimeout(t);
  }, [isWideFrame, viewportWidth, viewportHeight]);

  // Draw glowing dual-layer route ribbon + destination pin and snap chase camera behind arrow facing down the road
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (routeGlowRef.current) map.removeLayer(routeGlowRef.current);
    if (routeCoreRef.current) map.removeLayer(routeCoreRef.current);
    if (destMarkerRef.current) map.removeLayer(destMarkerRef.current);
    if (!activeRoute || activeRoute.points.length === 0) return;

    const coords = activeRoute.points.map((p) => [p.lat, p.lon] as [number, number]);
    const isOffline = Boolean(activeRoute.isOfflineFallback);
    routeGlowRef.current = L.polyline(coords, {
      color: isOffline ? 'rgba(245,158,11,0.34)' : 'rgba(56,189,248,0.38)',
      weight: 20,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);
    routeCoreRef.current = L.polyline(coords, {
      color: isOffline ? '#FBBF24' : '#38BDF8',
      weight: 8,
      lineCap: 'round',
      lineJoin: 'round',
    }).addTo(map);

    const destIcon = L.divIcon({
      className: '',
      html: `<div style="width:18px;height:18px;border-radius:9999px;background:#F43F5E;border:3px solid #FFFFFF;box-shadow:0 0 12px rgba(244,63,94,0.85);"></div>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
    destMarkerRef.current = L.marker([activeRoute.destLat, activeRoute.destLon], { icon: destIcon }).addTo(map);

    if (mode3D) {
      const startPt = activeRoute.points[0];
      map.setView([startPt.lat, startPt.lon], 17, { animate: true, duration: 0.5 });
      setAutoFollow(true);
    } else {
      map.fitBounds(routeCoreRef.current.getBounds(), { padding: [70, 90], maxZoom: 16 });
    }
  }, [activeRoute, mode3D]);

  // Keep rider marker positioned & hidden only when screen-pinned 3D chase arrow is shown
  const chaseActive = mode3D && autoFollow;

  useEffect(() => {
    homeMarkerRef.current?.setLatLng([homePin.lat, homePin.lon]);
    riderMarkerRef.current?.setLatLng([riderPos.lat, riderPos.lon]);
    riderMarkerRef.current?.setOpacity(chaseActive ? 0 : 1);
    const el = riderMarkerRef.current?.getElement();
    const chevron = el?.querySelector('.rideos-chevron') as HTMLElement | null;
    if (chevron) {
      chevron.style.transform = `rotate(${Math.round(chaseActive ? 0 : heading)}deg)`;
    }
    if (mapRef.current && autoFollow) {
      mapRef.current.panTo([riderPos.lat, riderPos.lon], { animate: true, duration: 0.5 });
    }
  }, [homePin, riderPos, heading, autoFollow, chaseActive]);

  // Live Google Maps-style type-ahead autocomplete & automatic short-link resolution
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSuggestions([]);
      setSearchError(null);
      setSearching(false);
      return;
    }

    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    const savedMatches: PlaceMatch[] = savedPlaces
      .filter((p) => {
        const hay = `${p.label} ${p.tag}`.toLowerCase();
        return tokens.every((t) => hay.includes(t)) || hay.includes(q.toLowerCase());
      })
      .map((p) => ({
        name: p.label,
        subtitle: `${p.tag} · Saved place`,
        lat: p.lat,
        lon: p.lon,
        source: 'Saved' as const,
      }));

    const offlineMatches = OFFLINE_PUNE_LANDMARKS.filter((item) => {
      const hay = `${item.name} ${item.subtitle}`.toLowerCase();
      return tokens.every((t) => hay.includes(t)) || hay.includes(q.toLowerCase());
    }).slice(0, 4);

    if (!extractMapsUrl(q) && !extractInlineCoords(q)) {
      setSuggestions([...savedMatches, ...offlineMatches].slice(0, 6));
    }

    const reqId = ++searchReqIdRef.current;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      setSearchError(null);

      try {
        const inline = extractInlineCoords(q);
        if (inline) {
          if (reqId !== searchReqIdRef.current) return;
          setSuggestions([
            {
              name: inline.name || 'Pinned Location',
              subtitle: `${inline.lat.toFixed(5)}, ${inline.lon.toFixed(5)}`,
              lat: inline.lat,
              lon: inline.lon,
              source: 'Pin',
            },
          ]);
          return;
        }

        const mapsUrl = extractMapsUrl(q);
        if (mapsUrl) {
          const res = await fetch(`/api/resolve-maps-link?url=${encodeURIComponent(mapsUrl)}`);
          if (reqId !== searchReqIdRef.current) return;
          if (!res.ok) {
            setSuggestions([]);
            setSearchError('Could not expand that Google Maps link. Verify the URL and try again.');
            return;
          }
          const data = await res.json();
          setSuggestions([
            {
              name: data.name || 'Google Maps Pin',
              subtitle: `${Number(data.lat).toFixed(5)}, ${Number(data.lon).toFixed(5)}`,
              lat: Number(data.lat),
              lon: Number(data.lon),
              source: 'Pin',
            },
          ]);
          return;
        }

        if (q.length < 2) return;

        const [photonRes, nomRes] = await Promise.allSettled([
          fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&lat=${homePin.lat}&lon=${homePin.lon}&limit=6&lang=en`),
          fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=jsonv2&countrycodes=in&limit=6&viewbox=${homePin.lon - 0.35},${homePin.lat + 0.35},${homePin.lon + 0.35},${homePin.lat - 0.35}`),
        ]);
        if (reqId !== searchReqIdRef.current) return;

        const combined: PlaceMatch[] = [...savedMatches, ...offlineMatches];

        if (photonRes.status === 'fulfilled' && photonRes.value.ok) {
          const pData = await photonRes.value.json();
          for (const f of pData?.features || []) {
            const [lon, lat] = f.geometry.coordinates as [number, number];
            const props = f.properties || {};
            const name = props.name || props.street || q;
            const sub = [props.district, props.city, props.state].filter(Boolean).join(' · ');
            combined.push({ name, subtitle: sub, lat, lon, source: 'Live' });
          }
        }

        if (nomRes.status === 'fulfilled' && nomRes.value.ok) {
          const arr = await nomRes.value.json();
          for (const o of arr || []) {
            const name = o.name || o.display_name?.split(',')[0] || q;
            const sub = (o.display_name || '').split(',').slice(1, 3).join(', ').trim();
            combined.push({ name, subtitle: sub, lat: Number(o.lat), lon: Number(o.lon), source: 'OSM' });
          }
        }

        const deduped: PlaceMatch[] = [];
        for (const item of combined) {
          if (!Number.isFinite(item.lat) || !Number.isFinite(item.lon)) continue;
          const dup = deduped.some((d) => haversineMeters(d.lat, d.lon, item.lat, item.lon) < 110);
          if (!dup) deduped.push(item);
        }
        deduped.sort((a, b) => {
          if (a.source === 'Saved' && b.source !== 'Saved') return -1;
          if (b.source === 'Saved' && a.source !== 'Saved') return 1;
          return haversineMeters(riderPos.lat, riderPos.lon, a.lat, a.lon) - haversineMeters(riderPos.lat, riderPos.lon, b.lat, b.lon);
        });
        setSuggestions(deduped.slice(0, 6));
      } catch {
        if (reqId === searchReqIdRef.current && offlineMatches.length === 0) {
          setSearchError('Search offline — showing Pune landmarks only.');
        }
      } finally {
        if (reqId === searchReqIdRef.current) setSearching(false);
      }
    }, extractMapsUrl(q) ? 80 : 250);

    return () => window.clearTimeout(timer);
  }, [searchQuery, homePin.lat, homePin.lon, riderPos.lat, riderPos.lon, savedPlaces]);

  const addSavedPlace = (label: string, tag: SavedPlaceTag, lat: number, lon: number) => {
    const cleanLabel = label.trim() || tag;
    const entry: SavedPlace = { id: Date.now(), label: cleanLabel, tag, lat, lon };
    setSavedPlaces((prev) => {
      const filtered = prev.filter(
        (p) => !(haversineMeters(p.lat, p.lon, lat, lon) < 35 && p.label.toLowerCase() === cleanLabel.toLowerCase())
      );
      const next = [entry, ...filtered].slice(0, MAX_SAVED_PLACES);
      saveSavedPlaces(next);
      return next;
    });
    return cleanLabel;
  };

  const deleteSavedPlace = (id: number) => {
    setSavedPlaces((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveSavedPlaces(next);
      return next;
    });
  };

  const handleSavePlaceFromLink = async () => {
    const raw = newPlaceLink.trim();
    if (!raw) {
      setNewPlaceStatus({ text: 'Paste a Google Maps link or coordinates, or tap Save Current GPS.', isError: true });
      return;
    }
    setResolvingPlaceLink(true);
    setNewPlaceStatus({ text: 'Finding location...', isError: false });
    try {
      const inline = extractInlineCoords(raw);
      if (inline) {
        const savedName = addSavedPlace(newPlaceLabel || inline.name || newPlaceTag, newPlaceTag, inline.lat, inline.lon);
        setNewPlaceLabel('');
        setNewPlaceLink('');
        setNewPlaceStatus({ text: `Saved "${savedName}".`, isError: false });
        return;
      }
      const mapsUrl = extractMapsUrl(raw);
      if (!mapsUrl) {
        setNewPlaceStatus({ text: 'Paste a valid Google Maps link or "lat, lon" coordinates.', isError: true });
        return;
      }
      const res = await fetch(`/api/resolve-maps-link?url=${encodeURIComponent(mapsUrl)}`);
      if (!res.ok) {
        setNewPlaceStatus({ text: 'Could not expand that Google Maps link. Check the URL.', isError: true });
        return;
      }
      const data = await res.json();
      const lat = Number(data.lat);
      const lon = Number(data.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        setNewPlaceStatus({ text: 'No coordinates found in that link.', isError: true });
        return;
      }
      const savedName = addSavedPlace(newPlaceLabel || data.name || newPlaceTag, newPlaceTag, lat, lon);
      setNewPlaceLabel('');
      setNewPlaceLink('');
      setNewPlaceStatus({ text: `Saved "${savedName}".`, isError: false });
    } catch {
      setNewPlaceStatus({ text: 'Could not resolve that link. Try again.', isError: true });
    } finally {
      setResolvingPlaceLink(false);
    }
  };

  const quickBookmarkPlace = (s: PlaceMatch) => {
    const lower = s.name.toLowerCase();
    const guessedTag: SavedPlaceTag =
      lower.includes('office') || lower.includes('tech') || lower.includes('infotech')
        ? 'Office'
        : lower.includes('gym') || lower.includes('fitness')
        ? 'Gym'
        : lower.includes('home') || lower.includes('villa') || lower.includes('house')
        ? 'Friend'
        : 'Other';
    addSavedPlace(s.name, guessedTag, s.lat, s.lon);
  };

  const saveRecent = (place: PlaceMatch) => {
    const entry: PlaceMatch = { ...place, source: 'Recent' };
    const next = [entry, ...recents.filter((r) => haversineMeters(r.lat, r.lon, place.lat, place.lon) > 120)].slice(0, 5);
    setRecents(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const fetchOsrmRoute = async (from: GeoPt, to: GeoPt, destName: string) => {
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&steps=true`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Route failed');
      const data = await res.json();
      const route = data?.routes?.[0];
      if (!route) throw new Error('No route');
      const pts: GeoPt[] = route.geometry.coordinates.map((c: [number, number]) => ({ lat: c[1], lon: c[0] }));
      const steps: RouteStep[] = [];
      for (const leg of route.legs || []) {
        for (const s of leg.steps || []) {
          const mv = mapOsrmManeuver(s.maneuver?.type || '', s.maneuver?.modifier || '', s.maneuver?.exit);
          steps.push({
            maneuver: mv.m,
            instruction: mv.label,
            roadName: mv.m === 'arrive' ? destName : s.name || s.ref || 'Ahead',
            distanceMeters: Math.round(s.distance || 0),
            durationSec: Math.round(s.duration || 0),
            lat: s.maneuver.location[1],
            lon: s.maneuver.location[0],
            laneHint: extractLaneHint(s),
            elevationCue: detectElevationCue(s),
          });
        }
      }
      const plan: RoutePlan = {
        destinationName: destName,
        destLat: to.lat,
        destLon: to.lon,
        totalDistanceMeters: Math.round(route.distance),
        totalDurationSec: Math.round(route.duration),
        points: pts,
        steps,
      };
      setActiveRoute(plan);
      setIsNavigating(true);
      if (tripStartMsRef.current === 0) {
        tripStartMsRef.current = Date.now();
        tripLeftFromHomeRef.current = haversineMeters(from.lat, from.lon, homePinRef.current.lat, homePinRef.current.lon) <= 250;
      }
      tripDestLabelRef.current = destName;
      tripEstimatedSecRef.current = plan.totalDurationSec;
      syncLiveTripSnapshot();
      setSearchOpen(false);
      setSearchFocused(false);
      setStepIdx(0);
      setRemMeters(plan.totalDistanceMeters);
      const mins = Math.max(1, Math.round(plan.totalDurationSec / 60));
      setRemMinutes(mins);
      setDistToTurn(steps[0]?.distanceMeters || 0);
      setEtaClock(formatEtaClock(plan.totalDurationSec * 1000));
      if (pts.length > 1) {
        setHeading(lookaheadBearing(pts));
      }
      setAutoFollow(true);
      setMode3D(true);
      const firstLine = steps[0] ? ` ${buildVoiceLine(steps[0], steps[0].distanceMeters, destName)}` : '';
      speak(`Navigating to ${destName}. ${(plan.totalDistanceMeters / 1000).toFixed(1)} kilometers, about ${mins} minutes.${firstLine}`, true);
    } catch {
      const dist = Math.round(haversineMeters(from.lat, from.lon, to.lat, to.lon));
      const estSec = Math.round(dist / 8.3);
      setActiveRoute({
        destinationName: destName,
        destLat: to.lat,
        destLon: to.lon,
        totalDistanceMeters: dist,
        totalDurationSec: estSec,
        points: [from, to],
        steps: [
          { maneuver: 'straight', instruction: 'Head toward destination', roadName: destName, distanceMeters: dist, durationSec: estSec, lat: from.lat, lon: from.lon },
          { maneuver: 'arrive', instruction: 'Arrive', roadName: destName, distanceMeters: 0, durationSec: 0, lat: to.lat, lon: to.lon },
        ],
        isOfflineFallback: true,
      });
      setIsNavigating(true);
      if (tripStartMsRef.current === 0) {
        tripStartMsRef.current = Date.now();
        tripLeftFromHomeRef.current = haversineMeters(from.lat, from.lon, homePinRef.current.lat, homePinRef.current.lon) <= 250;
      }
      tripDestLabelRef.current = destName;
      tripEstimatedSecRef.current = estSec;
      syncLiveTripSnapshot();
      setSearchOpen(false);
      setSearchFocused(false);
      setStepIdx(0);
      setRemMeters(dist);
      setRemMinutes(Math.max(1, Math.round(dist / 500)));
      setDistToTurn(dist);
      setEtaClock(formatEtaClock(estSec * 1000));
      setHeading(bearingDeg(from.lat, from.lon, to.lat, to.lon));
      setAutoFollow(true);
      setMode3D(true);
      speak(`Offline direction to ${destName}. ${(dist / 1000).toFixed(1)} kilometers.`, true);
    }
  };

  const handleSelectPlace = async (place: PlaceMatch) => {
    setDrawerOpen(false);
    setSearchQuery(place.name);
    setSearchFocused(false);
    setSearchError(null);
    saveRecent(place);
    await fetchOsrmRoute(riderPos, { lat: place.lat, lon: place.lon }, place.name);
  };

  const handleSearchEnter = () => {
    if (suggestions.length > 0) handleSelectPlace(suggestions[0]);
  };

  const handleEndNav = () => {
    archiveCurrentTrip(false);
    setIsNavigating(false);
    setActiveRoute(null);
    setRemMeters(0);
    setRemMinutes(0);
    setEtaClock('--:--');
    setSearchOpen(true);
    setSearchQuery('');
    setLastSpoken('Navigation ended');
  };

  const currentStep = activeRoute?.steps[stepIdx];
  const nextStep = activeRoute?.steps[stepIdx + 1];
  const isOverSpeed = speedLimit > 0 && speedKmh > speedLimit;
  const showDropdown = searchFocused && (searchQuery.trim().length > 0 || recents.length > 0 || !isNavigating);
  const progressPct =
    activeRoute && activeRoute.totalDistanceMeters > 0
      ? Math.max(3, Math.min(100, Math.round((1 - remMeters / activeRoute.totalDistanceMeters) * 100)))
      : 0;

  const updateFuelStore = (next: FuelStoreState) => {
    setFuelStore(next);
    saveFuelStore(next);
  };

  const handleAddFuelStop = () => {
    const odoVal = Number(stopOdo);
    const litersVal = Number(stopLiters);
    const costVal = Number(stopCost) || (litersVal > 0 ? Number((litersVal * fuelStore.petrolPrice).toFixed(0)) : 0);
    if (!Number.isFinite(odoVal) || odoVal <= 0 || !Number.isFinite(litersVal) || litersVal <= 0) return;
    const newStop: FuelStop = {
      id: Date.now(),
      timestampMs: Date.now(),
      stationName: stopStation.trim() || 'Fuel Stop',
      odometerKm: Number(odoVal.toFixed(1)),
      liters: Number(litersVal.toFixed(2)),
      costTotal: Number(costVal.toFixed(0)),
      lat: riderPos.lat,
      lon: riderPos.lon,
    };
    const nextStops = [newStop, ...fuelStore.stops].sort((a, b) => b.timestampMs - a.timestampMs);
    updateFuelStore({ ...fuelStore, stops: nextStops });
    setStopStation('');
    setStopOdo(String(newStop.odometerKm));
    setStopLiters('');
    setStopCost('');
  };

  const handleDeleteFuelStop = (id: number) => {
    const nextStops = fuelStore.stops.filter((s) => s.id !== id);
    updateFuelStore({ ...fuelStore, stops: nextStops });
  };

  const fuelSummary = summarizeFuel(fuelStore.stops);
  const fuelStopsByOdo = [...fuelStore.stops].sort((a, b) => a.odometerKm - b.odometerKm);
  const segmentKmLById = new Map<number, number>();
  for (let i = 1; i < fuelStopsByOdo.length; i++) {
    const prev = fuelStopsByOdo[i - 1];
    const cur = fuelStopsByOdo[i];
    const delta = cur.odometerKm - prev.odometerKm;
    if (delta > 0.1 && cur.liters > 0.05) {
      segmentKmLById.set(cur.id, delta / cur.liters);
    }
  }
  const effectiveMileage = fuelSummary.avgKmL > 0 ? fuelSummary.avgKmL : Math.max(0, Number(calcMileage) || 0);
  const estTankRangeKm = effectiveMileage > 0 ? Math.round(fuelStore.tankLiters * effectiveMileage) : 0;
  const tripCalcDist = Math.max(0, Number(calcDistKm) || 0);
  const tripCalcLiters = effectiveMileage > 0 ? tripCalcDist / effectiveMileage : 0;
  const tripCalcCost = tripCalcLiters * fuelStore.petrolPrice;

  return (
    <div className="w-screen h-screen bg-[#05080F] flex items-center justify-center overflow-hidden p-0 sm:p-3 select-none">
      <div
        className={`relative bg-[#080C14] text-white overflow-hidden transition-all duration-300 shadow-[0_28px_80px_rgba(0,0,0,0.85)] ${
          frameMode === 'portrait'
            ? 'w-full h-full max-w-[430px] sm:max-h-[860px] sm:rounded-[34px] sm:border sm:border-white/12'
            : frameMode === 'landscape'
            ? 'w-full h-full max-w-[1440px] sm:max-h-[820px] sm:rounded-[26px] sm:border sm:border-white/12'
            : 'w-full h-full'
        }`}
      >
        {/* True Mercedes / Google Maps Heading-Up 3D Chase Camera
            - Leaflet container is ALWAYS inset: 0px (zero DOM resize jump ever, preserving silky drag inertia!).
            - GPU transform applies perspective + heading-up rotation + scale around rider center, shifted down 14% so arrow sits at (50%, 64%).
            - Tapping GPS snaps right back behind the arrow facing down the road. */}
        <div className={`absolute inset-0 overflow-hidden ${darkMap ? 'bg-[#080C14]' : 'bg-[#CFD8E3]'}`}>
          <div
            className="absolute inset-0 will-change-transform"
            style={{
              transformOrigin: '50% 50%',
              transform: chaseActive
                ? `translateY(14%) perspective(950px) rotateX(38deg) rotateZ(${-Math.round(heading)}deg) scale(1.78)`
                : 'none',
              transition: chaseActive
                ? 'transform 460ms cubic-bezier(0.22, 1, 0.36, 1)'
                : 'transform 260ms ease-out',
            }}
          >
            <div ref={mapContainerRef} className="w-full h-full z-0" />
          </div>

          {/* Soft atmospheric horizon fade in 3D chase mode (like Mercedes MBUX night sky) */}
          {chaseActive && (
            <div
              className="absolute inset-x-0 top-0 h-[30%] pointer-events-none z-[200]"
              style={{
                background: darkMap
                  ? 'linear-gradient(180deg, rgba(8,12,20,1) 0%, rgba(8,12,20,0.88) 28%, rgba(8,12,20,0.35) 68%, rgba(8,12,20,0) 100%)'
                  : 'linear-gradient(180deg, rgba(203,213,225,1) 0%, rgba(203,213,225,0.82) 30%, rgba(203,213,225,0.28) 70%, rgba(203,213,225,0) 100%)',
              }}
            />
          )}

          {/* Screen-pinned 3D chase arrow right at (50%, 64%) — feels like driving right behind the vehicle */}
          {chaseActive && (
            <div
              className="absolute left-1/2 pointer-events-none z-[260]"
              style={{
                top: '64%',
                transform: 'translate(-50%, -50%)',
              }}
            >
              {/* Soft breathing forward headlight beam along the road straight ahead */}
              <div
                className="rideos-headlight"
                style={{
                  position: 'absolute',
                  left: '50%',
                  bottom: '50%',
                  width: '148px',
                  height: '165px',
                  transform: 'translateX(-50%)',
                  background:
                    'radial-gradient(ellipse at 50% 100%, rgba(56,189,248,0.34) 0%, rgba(16,185,129,0.12) 40%, rgba(56,189,248,0) 74%)',
                  clipPath: 'polygon(50% 100%, 2% 0%, 98% 0%)',
                }}
              />
              {/* Expanding live GPS radar beacon ring */}
              <div
                className="rideos-beacon-ring absolute left-1/2 top-1/2 -ml-7 -mt-6 w-14 h-12 rounded-full border border-sky-400/60"
                style={{ transformOrigin: 'center center' }}
              />
              {/* Ground contact shadow + tilted 3D machined navigation puck */}
              <div className="relative w-16 h-14 flex items-center justify-center">
                <div
                  style={{
                    position: 'absolute',
                    inset: '10px 7px 3px 7px',
                    borderRadius: '9999px',
                    background: 'rgba(2,6,23,0.72)',
                    filter: 'blur(7px)',
                  }}
                />
                <div
                  style={{
                    transform: 'perspective(320px) rotateX(40deg)',
                    filter: 'drop-shadow(0 6px 16px rgba(14,165,233,0.78))',
                  }}
                >
                  <svg width="52" height="52" viewBox="0 0 52 52" fill="none">
                    <circle cx="26" cy="26" r="22" fill="rgba(14,165,233,0.20)" stroke="rgba(125,211,252,0.75)" strokeWidth="1.4" />
                    <circle cx="26" cy="26" r="16" fill="rgba(2,6,23,0.32)" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
                    <path d="M26 7L40 40L26 32L12 40L26 7Z" fill="url(#rideosArrowGrad)" stroke="#FFFFFF" strokeWidth="2.2" strokeLinejoin="round" />
                    <path d="M26 11L26 30" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" strokeLinecap="round" />
                    <defs>
                      <linearGradient id="rideosArrowGrad" x1="26" y1="7" x2="26" y2="40" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="#38BDF8" />
                        <stop offset="100%" stopColor="#0284C7" />
                      </linearGradient>
                    </defs>
                  </svg>
                </div>
              </div>
            </div>
          )}

          {/* Soft bottom gradient for speedometer readability */}
          <div
            className="absolute inset-x-0 bottom-0 h-32 pointer-events-none z-[200]"
            style={{
              background: darkMap
                ? 'linear-gradient(0deg, rgba(5,8,15,0.92) 0%, rgba(5,8,15,0.38) 60%, rgba(5,8,15,0) 100%)'
                : 'linear-gradient(0deg, rgba(15,23,42,0.45) 0%, rgba(15,23,42,0) 100%)',
            }}
          />
        </div>

        {/* TOP BAR: Full safe width on narrow screens so NOTHING ever clips or collides with icons */}
        {isNavigating && !searchOpen && currentStep ? (
          <div
            className={`rideos-pop-in absolute top-3 left-3 z-[600] ${
              isWideFrame ? 'w-[390px] max-w-[calc(100%-84px)]' : 'right-3'
            }`}
          >
            <div
              className="relative overflow-hidden rounded-2xl backdrop-blur-2xl border border-emerald-300/30 shadow-[0_20px_50px_rgba(0,0,0,0.65)] px-4 py-3 flex items-center gap-3.5"
              style={{
                background: 'linear-gradient(135deg, rgba(10,104,80,0.96) 0%, rgba(6,68,54,0.97) 100%)',
                boxShadow: '0 20px 50px rgba(0,0,0,0.62), inset 0 1px 0 rgba(167,243,208,0.28)',
              }}
            >
              <div className="shrink-0 w-12 h-12 rounded-xl bg-black/20 flex items-center justify-center">
                <ManeuverArrow type={currentStep.maneuver} color="#FFFFFF" size={38} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="font-display font-bold text-2xl sm:text-3xl leading-none tracking-tight tabular-nums text-white">
                    {formatDist(distToTurn)}
                  </div>
                  {currentStep.elevationCue === 'UP_FLYOVER' && (
                    <span className="px-2 py-0.5 rounded-md bg-amber-500/90 text-[10px] font-bold tracking-wide text-amber-950">
                      FLYOVER · GO UP
                    </span>
                  )}
                  {currentStep.elevationCue === 'DOWN_UNDERPASS' && (
                    <span className="px-2 py-0.5 rounded-md bg-sky-400/90 text-[10px] font-bold tracking-wide text-slate-950">
                      UNDERPASS · DOWN
                    </span>
                  )}
                  {currentStep.elevationCue === 'STAY_BELOW' && (
                    <span className="px-2 py-0.5 rounded-md bg-slate-200/90 text-[10px] font-bold tracking-wide text-slate-950">
                      BELOW · SERVICE RD
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold text-emerald-50 truncate mt-1">
                  {currentStep.instruction && currentStep.instruction !== currentStep.roadName
                    ? `${currentStep.instruction} · ${currentStep.roadName}`
                    : currentStep.roadName}
                </div>
                {currentStep.laneHint && (
                  <div className="text-[11px] font-medium text-emerald-200/95 truncate mt-0.5">
                    {currentStep.laneHint}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearchOpen(true);
                  setSearchFocused(true);
                  window.setTimeout(() => searchInputRef.current?.focus(), 60);
                }}
                title="Search new place"
                className="w-10 h-10 rounded-xl bg-black/22 hover:bg-black/38 active:scale-95 flex items-center justify-center text-emerald-50 shrink-0 transition-all duration-150"
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
            {nextStep && (
              <div className="inline-flex items-center gap-2 ml-4 px-3 py-1 rounded-b-xl bg-[#063B2E]/96 border border-t-0 border-emerald-300/20 text-xs text-emerald-100 shadow-lg backdrop-blur-xl">
                <span className="text-emerald-300/80">Then</span>
                <ManeuverArrow type={nextStep.maneuver} color="#6EE7B7" size={14} />
                <span className="font-medium truncate max-w-[200px]">{nextStep.instruction}</span>
              </div>
            )}
          </div>
        ) : (
          <div
            ref={searchBoxRef}
            className={`absolute top-3 left-3 z-[700] ${
              isWideFrame ? 'w-[410px] max-w-[calc(100%-84px)]' : 'right-3'
            }`}
          >
            <div className="rideos-glass flex items-center gap-2.5 h-12 px-4 rounded-2xl backdrop-blur-2xl border border-white/14 focus-within:border-sky-400/75 transition-all duration-200">
              {searching ? (
                <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
              ) : (
                <Search className="w-4 h-4 text-slate-400 shrink-0" />
              )}
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearchEnter()}
                placeholder="Search place or paste Maps link"
                className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder-slate-400 focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSuggestions([]);
                    setSearchError(null);
                    searchInputRef.current?.focus();
                  }}
                  className="p-1.5 rounded-lg hover:bg-white/10 active:scale-95 text-slate-400 hover:text-white shrink-0 transition-all duration-150"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : isNavigating ? (
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="text-xs font-semibold text-sky-300 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10 shrink-0 transition-colors"
                >
                  Back
                </button>
              ) : null}
            </div>

            {showDropdown && (
              <div className="rideos-pop-in rideos-glass rideos-scroll mt-2 rounded-2xl backdrop-blur-2xl border border-white/14 overflow-hidden max-h-[340px] overflow-y-auto">
                {searchError && (
                  <div className="px-3.5 py-2.5 text-xs text-rose-300 border-b border-white/10">
                    {searchError}
                  </div>
                )}

                {searchQuery.trim().length === 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectPlace({
                          name: DEFAULT_HOME.name,
                          subtitle: 'Saved Home · Offline ready',
                          lat: homePin.lat,
                          lon: homePin.lon,
                          source: 'Offline',
                        })
                      }
                      className="w-full px-3.5 py-3 flex items-center gap-3 hover:bg-white/8 text-left border-b border-white/8 transition-colors"
                    >
                      <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center shrink-0">
                        <Home className="w-4 h-4 text-emerald-400" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">Home · {DEFAULT_HOME.name}</div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {homePin.lat.toFixed(5)}, {homePin.lon.toFixed(5)}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-emerald-300 shrink-0 pl-1">
                        {(haversineMeters(riderPos.lat, riderPos.lon, homePin.lat, homePin.lon) / 1000).toFixed(1)} km
                      </span>
                    </button>

                    {savedPlaces.length > 0 && (
                      <>
                        <div className="px-3.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          Saved Places
                        </div>
                        {savedPlaces.slice(0, 6).map((p) => {
                          const km = haversineMeters(riderPos.lat, riderPos.lon, p.lat, p.lon) / 1000;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() =>
                                handleSelectPlace({
                                  name: p.label,
                                  subtitle: `${p.tag} · Saved place`,
                                  lat: p.lat,
                                  lon: p.lon,
                                  source: 'Saved',
                                })
                              }
                              className="w-full px-3.5 py-2.5 flex items-center gap-3 hover:bg-white/8 text-left border-b border-white/6 transition-colors"
                            >
                              <div className="w-8 h-8 rounded-xl bg-sky-500/15 border border-sky-400/20 flex items-center justify-center shrink-0">
                                <Bookmark className="w-3.5 h-3.5 text-sky-300" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-white truncate">{p.label}</div>
                                <div className="text-[11px] text-slate-400 truncate">{p.tag} · Saved place</div>
                              </div>
                              <span className="text-[11px] font-mono text-sky-300 shrink-0 pl-1">
                                {km.toFixed(1)} km
                              </span>
                            </button>
                          );
                        })}
                      </>
                    )}

                    {recents.length > 0 && (
                      <>
                        <div className="px-3.5 pt-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          Recent
                        </div>
                        {recents.map((r, i) => (
                          <button
                            key={`${r.name}-${i}`}
                            type="button"
                            onClick={() => handleSelectPlace(r)}
                            className="w-full px-3.5 py-2.5 flex items-center gap-3 hover:bg-white/8 text-left transition-colors"
                          >
                            <Clock className="w-4 h-4 text-slate-500 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium text-white truncate">{r.name}</div>
                              {r.subtitle && <div className="text-[11px] text-slate-400 truncate">{r.subtitle}</div>}
                            </div>
                          </button>
                        ))}
                      </>
                    )}
                  </>
                ) : suggestions.length > 0 ? (
                  suggestions.map((s, idx) => {
                    const km = haversineMeters(riderPos.lat, riderPos.lon, s.lat, s.lon) / 1000;
                    const isSaved = savedPlaces.some((p) => haversineMeters(p.lat, p.lon, s.lat, s.lon) < 50);
                    return (
                      <div
                        key={`${s.name}-${idx}`}
                        className="w-full px-3.5 py-2.5 flex items-center gap-2.5 hover:bg-white/8 border-b border-white/6 last:border-b-0 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => handleSelectPlace(s)}
                          className="flex-1 min-w-0 flex items-center gap-3 text-left"
                        >
                          <div
                            className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                              s.source === 'Pin'
                                ? 'bg-rose-500/15 text-rose-400'
                                : s.source === 'Saved'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-sky-500/15 text-sky-400'
                            }`}
                          >
                            {s.source === 'Saved' ? <Bookmark className="w-4 h-4" /> : <MapPin className="w-4 h-4" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-white truncate">{s.name}</div>
                            {s.subtitle && <div className="text-[11px] text-slate-400 truncate mt-0.5">{s.subtitle}</div>}
                          </div>
                          <div className="text-right shrink-0 pl-1">
                            <div className="text-[11px] font-mono text-slate-200">{km.toFixed(1)} km</div>
                            <div className="text-[10px] text-slate-500">{s.source}</div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!isSaved) quickBookmarkPlace(s);
                          }}
                          title={isSaved ? 'Already saved' : 'Save to frequent places'}
                          aria-label={isSaved ? 'Already saved' : 'Save place'}
                          className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                            isSaved
                              ? 'bg-emerald-600/25 border-emerald-400/40 text-emerald-300'
                              : 'bg-white/5 hover:bg-emerald-600/20 border-white/10 text-slate-300 hover:text-emerald-300'
                          }`}
                        >
                          <Bookmark className="w-3.5 h-3.5" fill={isSaved ? 'currentColor' : 'none'} />
                        </button>
                      </div>
                    );
                  })
                ) : !searching && !searchError ? (
                  <div className="px-3.5 py-3 text-xs text-slate-400">
                    No match yet. Keep typing or paste a Google Maps link.
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}

        {/* RIGHT-EDGE RAIL: Only GPS, Settings, and a slim +/− zoom pill */}
        <div
          className={`absolute right-3 z-[500] flex flex-col gap-2 ${
            isWideFrame ? 'top-3' : isNavigating && !searchOpen ? 'top-[136px]' : 'top-[72px]'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setAutoFollow(true);
              mapRef.current?.setView([riderPos.lat, riderPos.lon], mode3D ? 17 : 15, { animate: true });
            }}
            title={autoFollow ? 'Following your arrow' : 'Tap to re-center behind arrow'}
            className={`w-11 h-11 rounded-2xl backdrop-blur-2xl border flex items-center justify-center shadow-xl active:scale-95 transition-all duration-150 ${
              autoFollow
                ? 'rideos-glass border-emerald-400/45 text-emerald-300 hover:border-emerald-300/70'
                : 'bg-sky-600/95 border-sky-200/70 text-white shadow-[0_0_24px_rgba(14,165,233,0.45)]'
            }`}
          >
            <Crosshair className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            title="Settings"
            className="rideos-glass w-11 h-11 rounded-2xl backdrop-blur-2xl border border-white/14 hover:border-white/28 flex items-center justify-center text-slate-100 active:scale-95 transition-all duration-150"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          <div className="rideos-glass flex flex-col rounded-2xl backdrop-blur-2xl border border-white/14 overflow-hidden">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn(0.5)}
              title="Zoom in"
              aria-label="Zoom in"
              className="w-11 h-10 hover:bg-white/10 active:scale-95 flex items-center justify-center text-slate-100 border-b border-white/10 transition-all duration-150"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut(0.5)}
              title="Zoom out"
              aria-label="Zoom out"
              className="w-11 h-10 hover:bg-white/10 active:scale-95 flex items-center justify-center text-slate-100 transition-all duration-150"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* BOTTOM DOCK: Compact music controls + HUGE readable ETA / distance / arrival card */}
        <div className="rideos-deck-up absolute bottom-3 inset-x-3 z-[500] flex flex-col items-start gap-2 pointer-events-none">
          <div className="rideos-glass pointer-events-auto inline-flex items-center gap-1 rounded-2xl backdrop-blur-2xl border border-white/12 px-1.5 py-1">
            <button
              type="button"
              onClick={() => setMediaPlaying(true)}
              aria-label="Previous track"
              className="w-9 h-8 rounded-xl hover:bg-white/10 active:scale-95 text-slate-200 inline-flex items-center justify-center transition-all duration-150"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setMediaPlaying((p) => !p)}
              aria-label={mediaPlaying ? 'Pause' : 'Play'}
              className="w-10 h-8 rounded-xl bg-white/10 hover:bg-white/18 active:scale-95 text-white inline-flex items-center justify-center transition-all duration-150"
            >
              {mediaPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setMediaPlaying(true)}
              aria-label="Next track"
              className="w-9 h-8 rounded-xl hover:bg-white/10 active:scale-95 text-slate-200 inline-flex items-center justify-center transition-all duration-150"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            className={`rideos-glass pointer-events-auto rounded-2xl backdrop-blur-2xl border overflow-hidden w-full transition-colors duration-200 ${
              isWideFrame ? 'max-w-[590px]' : ''
            } ${isOverSpeed ? 'rideos-overspeed border-rose-500/85' : 'border-white/14'}`}
          >
            {/* Bright emerald route progress bar with subtle moving sheen */}
            {isNavigating && (
              <div className="h-1.5 w-full bg-white/10 overflow-hidden">
                <div
                  className="rideos-shimmer relative h-full overflow-hidden transition-all duration-500"
                  style={{
                    width: `${progressPct}%`,
                    background: 'linear-gradient(90deg, #10B981 0%, #34D399 100%)',
                  }}
                />
              </div>
            )}

            <div className="flex items-center gap-3.5 px-4 py-3.5">
              {isNavigating ? (
                /* NAVIGATION MODE: BIG GLANCEABLE ETA + REMAINING DISTANCE + ARRIVAL TIME FIRST */
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-3 flex-wrap">
                    <span className="font-display text-3xl sm:text-4xl font-bold text-emerald-400 tabular-nums leading-none tracking-tight">
                      {remMinutes} min
                    </span>
                    <span className="font-mono text-xl sm:text-2xl font-semibold text-white tabular-nums leading-none">
                      {formatDist(remMeters)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 mt-1.5 text-sm text-slate-200 font-medium tabular-nums">
                    <span>Arrive {etaClock}</span>
                    <span className="text-slate-500">·</span>
                    <span className={isOverSpeed ? 'text-rose-400 font-bold' : 'text-slate-300'}>
                      {speedKmh} km/h
                    </span>
                  </div>
                </div>
              ) : (
                /* IDLE MODE: Sleek Radial Arc Speedometer + Limit + Trip Odometer */
                <>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="relative w-14 h-14 flex items-center justify-center">
                      <svg className="absolute inset-0 -rotate-90" width="56" height="56" viewBox="0 0 56 56">
                        <circle
                          cx="28"
                          cy="28"
                          r="23"
                          fill="none"
                          stroke="rgba(255,255,255,0.10)"
                          strokeWidth="3.5"
                        />
                        <circle
                          cx="28"
                          cy="28"
                          r="23"
                          fill="none"
                          stroke={isOverSpeed ? '#F43F5E' : speedKmh >= 45 ? '#10B981' : '#38BDF8'}
                          strokeWidth="3.5"
                          strokeLinecap="round"
                          strokeDasharray={144.5}
                          strokeDashoffset={144.5 - Math.min(1, speedKmh / 120) * 144.5}
                          style={{ transition: 'stroke-dashoffset 280ms ease-out, stroke 220ms ease-out' }}
                        />
                      </svg>
                      <div className="text-center leading-none">
                        <div className={`font-display text-xl font-bold tabular-nums ${isOverSpeed ? 'text-rose-400' : 'text-white'}`}>
                          {speedKmh}
                        </div>
                        <div className="text-[8.5px] tracking-[0.12em] uppercase text-slate-400 mt-0.5">km/h</div>
                      </div>
                    </div>
                    {speedLimit > 0 && (
                      <div
                        className={`w-9 h-9 rounded-full border-[3px] flex items-center justify-center font-mono font-bold text-xs tabular-nums transition-colors ${
                          isOverSpeed ? 'bg-rose-600 border-rose-100 text-white' : 'bg-white border-rose-600 text-slate-950'
                        }`}
                      >
                        {speedLimit}
                      </div>
                    )}
                  </div>
                  <div className="h-10 w-px bg-white/12 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-display text-2xl font-bold text-white tabular-nums leading-none">
                      {tripKm.toFixed(1)} km
                    </div>
                    <div className="text-xs text-slate-400 truncate mt-1 tabular-nums">Max {maxSpeedKmh} km/h</div>
                  </div>
                </>
              )}

              {/* Clean thumb-friendly action buttons */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleVoiceMute()}
                  title={voiceMuted ? 'Unmute voice guidance' : 'Mute voice immediately'}
                  className={`w-11 h-11 rounded-xl border inline-flex items-center justify-center active:scale-95 transition-all duration-150 ${
                    voiceMuted
                      ? 'bg-rose-950/80 border-rose-500/45 text-rose-300 hover:bg-rose-900/80'
                      : 'bg-emerald-950/70 border-emerald-400/35 text-emerald-300 hover:bg-emerald-900/70'
                  }`}
                >
                  {voiceMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => speak(lastSpoken, true)}
                  disabled={voiceMuted}
                  title="Repeat last direction"
                  className="h-11 px-3 rounded-xl bg-white/8 hover:bg-white/15 active:scale-95 disabled:opacity-35 border border-white/10 text-[11px] font-bold tracking-wider text-slate-200 transition-all duration-150"
                >
                  RPT
                </button>
                {isNavigating && (
                  <button
                    type="button"
                    onClick={handleEndNav}
                    className="h-11 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 active:scale-95 text-white text-xs font-bold shadow-lg shadow-rose-950/50 transition-all duration-150"
                  >
                    End
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Settings Drawer (Clean, production-only — zero test/demo buttons) */}
        {drawerOpen && (
          <div
            onClick={() => setDrawerOpen(false)}
            className="rideos-backdrop-in absolute inset-0 z-[800] bg-black/60 backdrop-blur-sm flex justify-end"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="rideos-drawer-in rideos-scroll w-full max-w-[356px] h-full bg-[#090E18]/98 backdrop-blur-2xl border-l border-white/12 p-5 overflow-y-auto space-y-5 text-white shadow-[0_0_60px_rgba(0,0,0,0.85)]"
            >
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <h2 className="font-display font-bold text-lg tracking-tight">Settings</h2>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="h-9 w-9 rounded-xl bg-white/8 hover:bg-white/15 inline-flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Saved Home */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Saved Home</div>
                <div className="rounded-xl bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white truncate">{DEFAULT_HOME.name}</div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                      {homePin.lat.toFixed(5)}, {homePin.lon.toFixed(5)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleSelectPlace({
                        name: DEFAULT_HOME.name,
                        subtitle: 'Saved Home',
                        lat: homePin.lat,
                        lon: homePin.lon,
                        source: 'Offline',
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold shrink-0"
                  >
                    Route
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if ('geolocation' in navigator) {
                      navigator.geolocation.getCurrentPosition(
                        (p) => setHomePin({ lat: p.coords.latitude, lon: p.coords.longitude }),
                        () => undefined
                      );
                    }
                  }}
                  className="w-full py-2 rounded-xl bg-white/8 hover:bg-white/12 text-xs font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5 text-emerald-400" />
                  Set Current GPS as Home
                </button>

                {/* Collapsible Saved Frequent Places (Office, Friend's Home, Gym — zero clutter on main screen) */}
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSavedPlacesExpanded((v) => !v);
                      setNewPlaceStatus(null);
                    }}
                    className="w-full py-2.5 px-3 rounded-xl bg-white/6 hover:bg-white/10 border border-white/10 flex items-center justify-between text-xs font-semibold text-white transition-colors"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Bookmark className="w-4 h-4 text-sky-300" />
                      Saved Places
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                      {savedPlaces.length > 0 ? `${savedPlaces.length} saved` : 'Add'}
                      {savedPlacesExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </span>
                  </button>

                  {savedPlacesExpanded && (
                    <div className="mt-2.5 space-y-2.5">
                      <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-2">
                        <input
                          type="text"
                          value={newPlaceLabel}
                          onChange={(e) => setNewPlaceLabel(e.target.value)}
                          placeholder="Name (e.g. Office, Rahul's Home)"
                          className="w-full h-9 px-2.5 rounded-lg bg-black/35 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400/60"
                        />
                        <input
                          type="text"
                          value={newPlaceLink}
                          onChange={(e) => setNewPlaceLink(e.target.value)}
                          placeholder="Paste Google Maps link or lat, lon"
                          className="w-full h-9 px-2.5 rounded-lg bg-black/35 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400/60"
                        />
                        <div className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-black/25 border border-white/8">
                          {(['Office', 'Friend', 'Gym', 'Other'] as SavedPlaceTag[]).map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setNewPlaceTag(tag)}
                              className={`py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
                                newPlaceTag === tag ? 'bg-sky-600 text-white' : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {tag}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <button
                            type="button"
                            onClick={handleSavePlaceFromLink}
                            disabled={resolvingPlaceLink}
                            className="py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-xs font-semibold text-white transition-colors"
                          >
                            {resolvingPlaceLink ? 'Saving...' : 'Save from Link'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const name = addSavedPlace(newPlaceLabel, newPlaceTag, riderPos.lat, riderPos.lon);
                              setNewPlaceLabel('');
                              setNewPlaceLink('');
                              setNewPlaceStatus({ text: `Saved "${name}" at current GPS.`, isError: false });
                            }}
                            className="py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors"
                          >
                            Save Current GPS
                          </button>
                        </div>
                        {newPlaceStatus && (
                          <div className={`text-[11px] ${newPlaceStatus.isError ? 'text-rose-300' : 'text-emerald-300'}`}>
                            {newPlaceStatus.text}
                          </div>
                        )}
                      </div>

                      {savedPlaces.length === 0 ? (
                        <div className="rounded-xl bg-white/4 border border-white/8 px-3 py-2.5 text-[11px] text-slate-400">
                          No saved places yet. Add your office, friend&apos;s home, or regular stops for one-tap routing.
                        </div>
                      ) : (
                        <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                          {savedPlaces.map((p) => {
                            const km = haversineMeters(riderPos.lat, riderPos.lon, p.lat, p.lon) / 1000;
                            return (
                              <div
                                key={p.id}
                                className="rounded-lg bg-white/5 border border-white/8 px-2.5 py-2 flex items-center justify-between gap-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="text-xs font-semibold text-white truncate">{p.label}</div>
                                  <div className="text-[10px] text-slate-400 font-mono">
                                    {p.tag} · {km.toFixed(1)} km
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleSelectPlace({
                                      name: p.label,
                                      subtitle: `${p.tag} · Saved place`,
                                      lat: p.lat,
                                      lon: p.lon,
                                      source: 'Saved',
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white shrink-0"
                                >
                                  Go
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteSavedPlace(p.id)}
                                  aria-label="Delete saved place"
                                  className="p-1.5 rounded-lg hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Map & Display — instant one-tap segmented controls (no confusing cycling) */}
              <div className="space-y-3 pt-3 border-t border-white/10">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Map &amp; Display
                </div>

                <div>
                  <div className="text-xs text-slate-300 mb-1.5 font-medium">Theme</div>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/8">
                    <button
                      type="button"
                      onClick={() => setThemeMode('auto')}
                      className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                        themeMode === 'auto' ? 'bg-slate-600 text-white shadow' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Auto
                    </button>
                    <button
                      type="button"
                      onClick={() => setThemeMode('dark')}
                      className={`py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors ${
                        themeMode === 'dark' ? 'bg-slate-700 text-white shadow' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Moon className="w-3.5 h-3.5" /> Dark
                    </button>
                    <button
                      type="button"
                      onClick={() => setThemeMode('day')}
                      className={`py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1 transition-colors ${
                        themeMode === 'day' ? 'bg-slate-100 text-slate-900 shadow' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Sun className="w-3.5 h-3.5" /> Day
                    </button>
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-300 mb-1.5 font-medium">Camera</div>
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/8">
                    <button
                      type="button"
                      onClick={() => {
                        setMode3D(true);
                        setAutoFollow(true);
                        mapRef.current?.setView([riderPos.lat, riderPos.lon], 17, { animate: true });
                      }}
                      className={`py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        mode3D ? 'bg-sky-600 text-white shadow' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Compass className="w-3.5 h-3.5" /> 3D Chase
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode3D(false)}
                      className={`py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                        !mode3D ? 'bg-sky-600 text-white shadow' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      2D North
                    </button>
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-300 mb-1.5 font-medium">Screen Layout</div>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/8">
                    {(['auto', 'portrait', 'landscape'] as FrameMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setFrameMode(m)}
                        className={`py-2 rounded-lg text-xs font-semibold capitalize inline-flex items-center justify-center gap-1 transition-colors ${
                          frameMode === m ? 'bg-white/15 text-white shadow' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {m === 'portrait' && <Smartphone className="w-3 h-3" />}
                        {m === 'landscape' && <Maximize2 className="w-3 h-3" />}
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Voice Guidance — all options visible at a glance */}
              <div className="space-y-3 pt-3 border-t border-white/10">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Voice &amp; Speed
                </div>

                <button
                  type="button"
                  onClick={() => toggleVoiceMute()}
                  className={`w-full py-2.5 px-3 rounded-xl text-xs font-semibold flex items-center justify-between border transition-colors ${
                    voiceMuted
                      ? 'bg-rose-950/65 border-rose-500/45 text-rose-200'
                      : 'bg-emerald-950/55 border-emerald-400/35 text-emerald-200'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    {voiceMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                    Voice Guidance
                  </span>
                  <span className="text-[11px] uppercase tracking-wider">
                    {voiceMuted ? 'Muted' : 'On'}
                  </span>
                </button>

                <div>
                  <div className="text-xs text-slate-300 mb-1.5 font-medium">Detail Level</div>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/8">
                    {(
                      [
                        ['detailed', 'Full'],
                        ['compact', 'Short'],
                        ['quiet', 'Alerts'],
                      ] as Array<[VoiceVerbosity, string]>
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setVerbosity(val)}
                        className={`py-2 rounded-lg text-xs font-semibold transition-colors ${
                          verbosity === val ? 'bg-emerald-600 text-white shadow' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-300 mb-1.5 font-medium">Voice Speed</div>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/5 border border-white/8">
                    {[0.85, 1.0, 1.15].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setVoiceSpeed(r)}
                        className={`py-2 rounded-lg text-xs font-mono font-semibold transition-colors ${
                          Math.abs(voiceSpeed - r) < 0.05 ? 'bg-white/15 text-white shadow' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {r.toFixed(2)}×
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="text-xs text-slate-300 mb-1.5 font-medium">Speed Limit Warning (km/h)</div>
                  <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-white/5 border border-white/8">
                    {[40, 50, 60, 80, 0].map((lim) => (
                      <button
                        key={lim}
                        type="button"
                        onClick={() => setSpeedLimit(lim)}
                        className={`py-2 rounded-lg text-xs font-mono font-semibold transition-colors ${
                          speedLimit === lim ? 'bg-rose-600 text-white shadow' : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {lim === 0 ? 'Off' : lim}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Phone Sensors (cleanly tucked inside Settings) */}
              <div className="space-y-2 pt-3 border-t border-white/10">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Phone Sensors
                </div>
                <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5 text-xs font-mono text-slate-200 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-400">Heading</span>
                    <span>{Math.round(heading)}° {sensorHeadingActive ? '(Gyro)' : '(GPS)'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Lean / Tilt</span>
                    <span>{sensorLeanDeg !== null ? `${sensorLeanDeg}°` : 'n/a'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-400">Altitude / GPS</span>
                    <span>{gpsAltM !== null ? `${gpsAltM} m` : 'n/a'} · {gpsAccM !== null ? `±${gpsAccM} m` : 'waiting'}</span>
                  </div>
                </div>
                {!sensorHeadingActive && (
                  <button
                    type="button"
                    onClick={enableDeviceSensors}
                    className="w-full py-2 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold text-sky-300"
                  >
                    Enable Compass &amp; Gyroscope
                  </button>
                )}
              </div>

              {/* Collapsible Trip, Fuel & Mileage Calculator (deep inside Settings — zero main-screen clutter) */}
              <div className="pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    if (!fuelExpanded && !stopOdo && fuelStore.stops.length > 0) {
                      setStopOdo(String(fuelStore.stops[0].odometerKm));
                    } else if (!fuelExpanded && !stopOdo && tripKm > 0) {
                      setStopOdo(tripKm.toFixed(1));
                    }
                    setFuelExpanded((v) => !v);
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-white/6 hover:bg-white/10 border border-white/10 flex items-center justify-between text-xs font-semibold text-white transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Fuel className="w-4 h-4 text-amber-400" />
                    Trip, Fuel &amp; Mileage
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                    {fuelStore.stops.length > 0 ? `${fuelStore.stops.length} stops` : 'Log'}
                    {fuelExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </button>

                {fuelExpanded && (
                  <div className="mt-3 space-y-3">
                    {/* Summary Grid */}
                    <div className="grid grid-cols-2 gap-1.5 text-xs">
                      <div className="rounded-xl bg-white/5 border border-white/8 p-2.5">
                        <div className="text-[10px] text-slate-400">Travelled</div>
                        <div className="font-mono font-bold text-white text-sm mt-0.5">
                          {(fuelSummary.distanceKm > 0 ? fuelSummary.distanceKm : tripKm).toFixed(1)} km
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/5 border border-white/8 p-2.5">
                        <div className="text-[10px] text-slate-400">Avg Mileage</div>
                        <div className="font-mono font-bold text-emerald-300 text-sm mt-0.5">
                          {fuelSummary.avgKmL > 0 ? `${fuelSummary.avgKmL.toFixed(1)} km/L` : '—'}
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/5 border border-white/8 p-2.5">
                        <div className="text-[10px] text-slate-400">Cost / km</div>
                        <div className="font-mono font-bold text-amber-300 text-sm mt-0.5">
                          {fuelSummary.costPerKm > 0 ? `₹${fuelSummary.costPerKm.toFixed(2)}` : '—'}
                        </div>
                      </div>
                      <div className="rounded-xl bg-white/5 border border-white/8 p-2.5">
                        <div className="text-[10px] text-slate-400">Total Spent</div>
                        <div className="font-mono font-bold text-white text-sm mt-0.5">
                          ₹{Math.round(fuelSummary.totalCost)}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-white/4 border border-white/8 px-3 py-2 flex items-center justify-between text-[11px] font-mono text-slate-300">
                      <span>Est. tank range ({fuelStore.tankLiters} L)</span>
                      <span className="text-sky-300 font-semibold">{estTankRangeKm > 0 ? `${estTankRangeKm} km` : '—'}</span>
                    </div>

                    {/* Log Fuel Stop Form */}
                    <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Add Fuel Stop (GPS tagged)
                      </div>
                      <input
                        type="text"
                        value={stopStation}
                        onChange={(e) => setStopStation(e.target.value)}
                        placeholder="Station name (optional)"
                        className="w-full h-9 px-2.5 rounded-lg bg-black/35 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/60"
                      />
                      <div className="grid grid-cols-3 gap-1.5">
                        <input
                          type="number"
                          inputMode="decimal"
                          value={stopOdo}
                          onChange={(e) => setStopOdo(e.target.value)}
                          placeholder="Odo km"
                          className="h-9 px-2 rounded-lg bg-black/35 border border-white/10 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/60"
                        />
                        <input
                          type="number"
                          inputMode="decimal"
                          value={stopLiters}
                          onChange={(e) => setStopLiters(e.target.value)}
                          placeholder="Liters"
                          className="h-9 px-2 rounded-lg bg-black/35 border border-white/10 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/60"
                        />
                        <input
                          type="number"
                          inputMode="decimal"
                          value={stopCost}
                          onChange={(e) => setStopCost(e.target.value)}
                          placeholder="₹ Paid"
                          className="h-9 px-2 rounded-lg bg-black/35 border border-white/10 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400/60"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleAddFuelStop}
                        className="w-full py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white transition-colors"
                      >
                        Save Fuel Stop
                      </button>
                    </div>

                    {/* Quick Trip Cost Calculator */}
                    <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Trip Cost Calculator
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-0.5">Trip km</label>
                          <input
                            type="number"
                            inputMode="decimal"
                            value={calcDistKm}
                            onChange={(e) => setCalcDistKm(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg bg-black/35 border border-white/10 text-xs font-mono text-white focus:outline-none focus:border-sky-400/60"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-0.5">km/L</label>
                          <input
                            type="number"
                            inputMode="decimal"
                            value={calcMileage}
                            onChange={(e) => setCalcMileage(e.target.value)}
                            className="w-full h-8 px-2 rounded-lg bg-black/35 border border-white/10 text-xs font-mono text-white focus:outline-none focus:border-sky-400/60"
                          />
                        </div>
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-0.5">₹ / L</label>
                          <input
                            type="number"
                            inputMode="decimal"
                            value={fuelStore.petrolPrice}
                            onChange={(e) =>
                              updateFuelStore({ ...fuelStore, petrolPrice: Number(e.target.value) || 0 })
                            }
                            className="w-full h-8 px-2 rounded-lg bg-black/35 border border-white/10 text-xs font-mono text-white focus:outline-none focus:border-sky-400/60"
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-1 text-xs font-mono">
                        <span className="text-slate-300">Fuel: {tripCalcLiters.toFixed(2)} L</span>
                        <span className="text-emerald-300 font-bold">Est. ₹{Math.round(tripCalcCost)}</span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>Bike tank size (L)</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          value={fuelStore.tankLiters}
                          onChange={(e) =>
                            updateFuelStore({ ...fuelStore, tankLiters: Math.max(1, Number(e.target.value) || 12) })
                          }
                          className="w-16 h-7 px-2 rounded-md bg-black/35 border border-white/10 text-xs font-mono text-white text-right focus:outline-none"
                        />
                      </div>
                    </div>

                    {/* Saved Fuel Stops History */}
                    {fuelStore.stops.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Fuel Stop Summary
                        </div>
                        <div className="max-h-44 overflow-y-auto space-y-1.5 pr-0.5">
                          {fuelStore.stops.map((st) => {
                            const seg = segmentKmLById.get(st.id);
                            return (
                              <div
                                key={st.id}
                                className="rounded-lg bg-white/5 border border-white/8 px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-white truncate">{st.stationName}</div>
                                  <div className="text-slate-400 font-mono truncate">
                                    {st.odometerKm} km · {st.liters} L · ₹{Math.round(st.costTotal)}
                                    {seg ? ` · ${seg.toFixed(1)} km/L` : ''}
                                  </div>
                                  <div className="text-[10px] text-slate-500">{formatStopTime(st.timestampMs)}</div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFuelStop(st.id)}
                                  aria-label="Delete fuel stop"
                                  className="p-1.5 rounded-lg hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Collapsible Trip Insights & History (deep inside Settings — zero main-screen clutter) */}
              <div className="pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => {
                    const next = !insightsExpanded;
                    setInsightsExpanded(next);
                    setConfirmClearTrips(false);
                    if (next) syncLiveTripSnapshot();
                  }}
                  className="w-full py-2.5 px-3 rounded-xl bg-white/6 hover:bg-white/10 border border-white/10 flex items-center justify-between text-xs font-semibold text-white transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <Activity className="w-4 h-4 text-emerald-400" />
                    Trip Insights &amp; History
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                    {trips.length > 0 ? `${trips.length} trips` : 'Open'}
                    {insightsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </span>
                </button>

                {insightsExpanded && (
                  <div className="mt-3 space-y-3">
                    {/* Current Trip Card */}
                    <div className="rounded-xl bg-white/5 border border-emerald-400/20 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                          Current Trip
                        </span>
                        {liveTripSnapshot.startMs > 0 && (
                          <span className="text-[10px] font-mono text-slate-300 truncate">
                            {liveTripSnapshot.leftFromHome ? 'Left Home' : 'Started'} · {formatTripClock(liveTripSnapshot.startMs)}
                          </span>
                        )}
                      </div>

                      {liveTripSnapshot.startMs > 0 ? (
                        <>
                          {liveTripSnapshot.destLabel && (
                            <div className="text-xs font-semibold text-white truncate">
                              To {liveTripSnapshot.destLabel}
                            </div>
                          )}
                          <div className="grid grid-cols-2 gap-1.5 text-xs">
                            <div className="rounded-lg bg-black/25 border border-white/8 p-2">
                              <div className="text-[10px] text-slate-400">Total / Est.</div>
                              <div className="font-mono font-bold text-white mt-0.5">
                                {formatDurationCompact(liveTripSnapshot.totalSec)}
                                {liveTripSnapshot.estimatedSec > 0 && (
                                  <span className="text-[10px] font-normal text-slate-400 ml-1">
                                    / {formatDurationCompact(liveTripSnapshot.estimatedSec)}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="rounded-lg bg-black/25 border border-white/8 p-2">
                              <div className="text-[10px] text-slate-400">Moving</div>
                              <div className="font-mono font-bold text-emerald-300 mt-0.5">
                                {formatDurationCompact(liveTripSnapshot.movingSec)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-black/25 border border-white/8 p-2">
                              <div className="text-[10px] text-slate-400">Stopped · Stops</div>
                              <div className="font-mono font-bold text-white mt-0.5">
                                {formatDurationCompact(liveTripSnapshot.stoppedSec)} · {liveTripSnapshot.stopCount}
                              </div>
                            </div>
                            <div className="rounded-lg bg-black/25 border border-white/8 p-2">
                              <div className="text-[10px] text-slate-400">Longest Stop</div>
                              <div className="font-mono font-bold text-white mt-0.5">
                                {formatDurationCompact(liveTripSnapshot.longestStopSec)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-black/25 border border-white/8 p-2">
                              <div className="text-[10px] text-slate-400">Potholes · Brakes</div>
                              <div className="font-mono font-bold text-amber-300 mt-0.5">
                                {liveTripSnapshot.potholeCount} · {liveTripSnapshot.hardBrakeCount}
                              </div>
                            </div>
                            <div className="rounded-lg bg-black/25 border border-white/8 p-2">
                              <div className="text-[10px] text-slate-400">Max Lean · Fuel</div>
                              <div className="font-mono font-bold text-sky-300 mt-0.5">
                                {liveTripSnapshot.maxLeanDeg}° ·{' '}
                                {fuelStore.stops.filter((s) => s.timestampMs >= liveTripSnapshot.startMs).length}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-mono text-slate-300 pt-0.5">
                            <span>{tripKm.toFixed(2)} km</span>
                            <span>
                              Avg{' '}
                              {liveTripSnapshot.movingSec > 5
                                ? Math.min(220, Math.round(tripKm / (liveTripSnapshot.movingSec / 3600)))
                                : 0}{' '}
                              · Max {maxSpeedKmh} km/h
                            </span>
                          </div>
                        </>
                      ) : (
                        <div className="text-[11px] text-slate-400 leading-relaxed">
                          Waiting to ride. Leave Home or start a route to automatically track actual time, stops, potholes, hard brakes, and lean angle.
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => archiveCurrentTrip(false)}
                        className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors"
                      >
                        Save &amp; Start New Trip
                      </button>
                    </div>

                    {/* Previous Trips List */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Previous Trips
                      </div>
                      {trips.length === 0 ? (
                        <div className="rounded-xl bg-white/4 border border-white/8 px-3 py-2.5 text-[11px] text-slate-400">
                          No saved trips yet. Completed rides appear here automatically.
                        </div>
                      ) : (
                        <div className="max-h-64 overflow-y-auto space-y-2 pr-0.5">
                          {trips.map((t) => {
                            const actualSec = Math.max(0, Math.floor((t.endMs - t.startMs) / 1000));
                            return (
                              <div
                                key={t.id}
                                className="rounded-xl bg-white/5 border border-white/8 p-2.5 space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-white truncate">{t.title}</div>
                                    <div className="text-[10px] text-slate-400 truncate mt-0.5">
                                      {formatTripDate(t.startMs)} · {formatTripClock(t.startMs)} → {formatTripClock(t.endMs)}
                                    </div>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTrips((prev) => {
                                        const next = prev.filter((item) => item.id !== t.id);
                                        saveTrips(next);
                                        return next;
                                      });
                                      setConfirmClearTrips(false);
                                    }}
                                    aria-label="Delete trip"
                                    className="p-1 rounded-lg hover:bg-rose-950/60 text-slate-400 hover:text-rose-300 shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>

                                {(t.leftFromHome || t.arrivedHome) && (
                                  <div className="text-[10px] font-medium text-emerald-300">
                                    {[t.leftFromHome ? 'Left Home' : '', t.arrivedHome ? 'Arrived Home' : '']
                                      .filter(Boolean)
                                      .join(' · ')}
                                  </div>
                                )}

                                <div className="text-[10.5px] font-mono text-slate-200 space-y-0.5">
                                  <div>
                                    Actual {formatDurationCompact(actualSec)}
                                    {t.estimatedSec > 0 ? ` (est ${formatDurationCompact(t.estimatedSec)})` : ''}
                                  </div>
                                  <div className="text-slate-300">
                                    Move {formatDurationCompact(t.movingSec)} · Stop {formatDurationCompact(t.stoppedSec)} · {t.stopCount} stops
                                    {t.longestStopSec > 0 ? ` (max ${formatDurationCompact(t.longestStopSec)})` : ''}
                                  </div>
                                  <div className="text-slate-300">
                                    {t.distanceKm.toFixed(2)} km · Avg {t.avgSpeedKmh} / Max {t.maxSpeedKmh} km/h
                                  </div>
                                  <div className="text-slate-400">
                                    Potholes {t.potholeCount} · Brakes {t.hardBrakeCount} · Lean {t.maxLeanDeg}° · Fuel {t.fuelStopCount}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {trips.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!confirmClearTrips) {
                              setConfirmClearTrips(true);
                            } else {
                              setTrips([]);
                              saveTrips([]);
                              setConfirmClearTrips(false);
                            }
                          }}
                          className="w-full py-2 rounded-lg bg-white/6 hover:bg-rose-950/60 border border-white/10 text-[11px] font-semibold text-rose-300 transition-colors"
                        >
                          {confirmClearTrips ? 'Tap again to clear all trips' : 'Clear Trip History'}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Trip Reset */}
              <div className="pt-3 border-t border-white/10">
                <button
                  type="button"
                  onClick={() => archiveCurrentTrip(false)}
                  className="w-full py-2.5 rounded-xl bg-white/8 hover:bg-white/14 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" />
                  Save &amp; Reset Trip Counter
                </button>
              </div>

              {/* Route Steps */}
              {activeRoute && activeRoute.steps.length > 0 && (
                <div className="space-y-1.5 pt-3 border-t border-white/10">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Route Steps</div>
                  {activeRoute.steps.map((s, i) => (
                    <div
                      key={`${s.roadName}-${i}`}
                      className={`px-3 py-2 rounded-lg text-xs flex items-center justify-between ${
                        i === stepIdx ? 'bg-emerald-900/50 text-emerald-100 font-semibold' : 'text-slate-400'
                      }`}
                    >
                      <span className="truncate">
                        {i + 1}. {s.instruction} · {s.roadName}
                      </span>
                      <span className="font-mono ml-2 shrink-0">{formatDist(s.distanceMeters)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
