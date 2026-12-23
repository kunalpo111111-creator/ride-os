import { useEffect, useState } from 'react';
import { Copy, Check, Download, Pause, Play, RotateCcw, Upload, X, Zap } from 'lucide-react';
import { DEMO_ROUTE_STEPS, DEVICE_SPEC, MANEUVER_META } from '../data/verifiedData';
import { HudState, ManeuverType } from '../types';

import {
  formatCompactNotification,
  formatRemaining,
  formatTurnDistance,
} from '../utils/formatters';
import { exportHudToPng } from '../utils/exportHudPng';
import { ManeuverArrow } from './ManeuverArrow';

export interface HudUploadState {
  active: boolean;
  status: string;
  currentBlock: number;
  totalBlocks: number;
  done: boolean;
  error: string | null;
}

interface HudSimulatorProps {
  hud: HudState;
  onChange: (next: HudState) => void;
  onGoToBle: () => void;
  connected: boolean;
  uploadState: HudUploadState;
  onConnect: () => void;
  onPushHud: () => void;
  onCancelUpload: () => void;
  onSendFastText: (
    title: string,
    body: string,
    appId?: number
  ) => Promise<{ ok: boolean; acked: boolean; ms: number; error?: string }>;
  onBuzzPattern: (pulses: number) => Promise<void>;
}

const MANEUVER_LIST: ManeuverType[] = [
  'straight',
  'slight-left',
  'left',
  'sharp-left',
  'slight-right',
  'right',
  'sharp-right',
  'u-turn-left',
  'u-turn-right',
  'roundabout',
  'arrive',
];

export function HudSimulator({
  hud,
  onChange,
  onGoToBle,
  connected,
  uploadState,
  onConnect,
  onPushHud,
  onCancelUpload,
  onSendFastText,
  onBuzzPattern,
}: HudSimulatorProps) {
  const [scale, setScale] = useState<1 | 1.5 | 2>(1.5);
  const [isPlaying, setIsPlaying] = useState(false);
  const [routeIndex, setRouteIndex] = useState(0);
  const [copied, setCopied] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(true);
  const [testAppId, setTestAppId] = useState(0x06);
  const [useUnicodeArrow, setUseUnicodeArrow] = useState(true);
  const [fastStatus, setFastStatus] = useState<string | null>(null);
  const [fastBusy, setFastBusy] = useState(false);

  const asciiTagFor = (m: ManeuverType) =>
    ({
      straight: 'STRAIGHT',
      'slight-left': 'KEEP-L',
      left: 'LEFT',
      'sharp-left': 'SHARP-L',
      'slight-right': 'KEEP-R',
      right: 'RIGHT',
      'sharp-right': 'SHARP-R',
      'u-turn-left': 'U-TURN-L',
      'u-turn-right': 'U-TURN-R',
      roundabout: 'RNDABT',
      arrive: 'ARRIVE',
    })[m];

  const handleQuickFastText = async (overrideDist?: number) => {
    if (!connected) {
      onConnect();
      return;
    }
    setFastBusy(true);
    const dist = overrideDist ?? hud.distanceToTurnMeters;
    const distStr = formatTurnDistance(dist, hud.unit);
    const title = useUnicodeArrow
      ? `${MANEUVER_META[hud.maneuver].shortCode} ${distStr}`
      : `${asciiTagFor(hud.maneuver)}  ${distStr}`;
    const body = `${hud.roadName || 'Ahead'} | ${formatRemaining(hud.remainingKm, hud.unit)} | ETA ${hud.eta}`;
    const res = await onSendFastText(title, body, testAppId);
    setFastBusy(false);
    if (!res.ok) {
      setFastStatus(`Error: ${res.error}`);
    } else if (res.acked) {
      setFastStatus(`ACK in ${res.ms} ms · "${title}" (appId 0x${testAppId.toString(16).padStart(2, '0')})`);
    } else {
      setFastStatus(`Sent (${res.ms} ms, no ACK) · "${title}"`);
    }
  };

  const handleCountdownBurst = async () => {
    if (!connected) {
      onConnect();
      return;
    }
    setFastBusy(true);
    for (const d of [300, 200, 100]) {
      const distStr = formatTurnDistance(d, hud.unit);
      const title = useUnicodeArrow
        ? `${MANEUVER_META[hud.maneuver].shortCode} ${distStr}`
        : `${asciiTagFor(hud.maneuver)}  ${distStr}`;
      const body = `${hud.roadName || 'Ahead'} | ${formatRemaining(hud.remainingKm, hud.unit)} | ETA ${hud.eta}`;
      const res = await onSendFastText(title, body, testAppId);
      setFastStatus(`Burst ${distStr}: ${res.acked ? `ACK ${res.ms} ms` : res.ok ? 'sent' : res.error}`);
      if (d > 100) await new Promise((r) => window.setTimeout(r, 1800));
    }
    setFastBusy(false);
  };

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      onChange({
        ...hud,
        distanceToTurnMeters:
          hud.distanceToTurnMeters > 20 ? hud.distanceToTurnMeters - 20 : DEMO_ROUTE_STEPS[(routeIndex + 1) % DEMO_ROUTE_STEPS.length].distanceMeters,
        remainingKm: Math.max(0.1, Number((hud.remainingKm - 0.02).toFixed(2))),
        speedKmh: Math.max(
          12,
          Math.min(
            80,
            DEMO_ROUTE_STEPS[routeIndex].targetSpeedKmh + (Math.round(hud.distanceToTurnMeters / 20) % 2 === 0 ? 1 : -1)
          )
        ),
        maneuver:
          hud.distanceToTurnMeters <= 20
            ? DEMO_ROUTE_STEPS[(routeIndex + 1) % DEMO_ROUTE_STEPS.length].maneuver
            : hud.maneuver,
        instruction:
          hud.distanceToTurnMeters <= 20
            ? DEMO_ROUTE_STEPS[(routeIndex + 1) % DEMO_ROUTE_STEPS.length].instruction
            : hud.instruction,
        roadName:
          hud.distanceToTurnMeters <= 20
            ? DEMO_ROUTE_STEPS[(routeIndex + 1) % DEMO_ROUTE_STEPS.length].roadName
            : hud.roadName,
      });
      if (hud.distanceToTurnMeters <= 20) {
        setRouteIndex((prev) => (prev + 1) % DEMO_ROUTE_STEPS.length);
      }
    }, 900);
    return () => window.clearInterval(timer);
  }, [isPlaying, hud, routeIndex, onChange]);

  const handleResetRoute = () => {
    setIsPlaying(false);
    setRouteIndex(0);
    const first = DEMO_ROUTE_STEPS[0];
    onChange({
      ...hud,
      maneuver: first.maneuver,
      instruction: first.instruction,
      distanceToTurnMeters: first.distanceMeters,
      roadName: first.roadName,
      speedKmh: first.targetSpeedKmh,
      remainingKm: 14.6,
      eta: '07:42',
    });
  };

  const compactNotification = formatCompactNotification(hud);

  const handleCopyNotification = async () => {
    try {
      await navigator.clipboard.writeText(compactNotification);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const isNight = hud.theme === 'night';
  const screenBg = isNight ? 'bg-black' : 'bg-white';
  const screenText = isNight ? 'text-white' : 'text-slate-900';
  const screenMuted = isNight ? 'text-slate-400' : 'text-slate-600';
  const screenSurface = isNight ? 'bg-slate-900' : 'bg-slate-100';
  const screenDivider = isNight ? 'border-slate-800' : 'border-slate-200';
  const arrowColor = hud.maneuver === 'arrive' ? (isNight ? '#34D399' : '#059669') : isNight ? '#FBBF24' : '#D97706';

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Main Canvas Stage: Exact 240x280 Watch Display */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-md p-6 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
                240 × 280 Watch Display Preview
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                {DEVICE_SPEC.model} · {DEVICE_SPEC.displaySize} · Native pixel layout simulation
              </p>
            </div>
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded">
              {([1, 1.5, 2] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setScale(s)}
                  className={`px-2.5 py-1 text-xs font-mono rounded whitespace-nowrap shrink-0 transition-colors ${
                    scale === s
                      ? 'bg-white text-slate-900 shadow-sm font-medium'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s}×
                </button>
              ))}
            </div>
          </div>

          {/* Watch Frame Center */}
          <div className="flex-1 flex flex-col items-center justify-center py-8 overflow-x-auto">
            <div
              className="relative flex items-center justify-center transition-transform duration-200 ease-out origin-center"
              style={{
                width: `${240 * scale}px`,
                height: `${280 * scale}px`,
              }}
            >
              <div
                className="relative shrink-0 origin-center"
                style={{
                  width: 240,
                  height: 280,
                  transform: `scale(${scale})`,
                }}
              >
                {/* Aluminum Chassis Bezel */}
                <div className="absolute -inset-[10px] rounded-[28px] bg-slate-900 border border-slate-700 shadow-md" />
                {/* Side Crown Button */}
                <div className="absolute -right-[15px] top-[98px] w-[6px] h-[38px] rounded-r bg-slate-700 border border-l-0 border-slate-600" />

                {/* Exact 240x280 Inner OLED Viewport (No speed — max arrow & distance) */}
                <div
                  className={`relative w-[240px] h-[280px] rounded-[18px] overflow-hidden flex flex-col justify-between px-[14px] ${screenBg} ${screenText} ${
                    hud.clockZone === 'top'
                      ? 'pt-[102px] pb-[10px]'
                      : hud.clockZone === 'bottom'
                      ? 'pt-[10px] pb-[62px]'
                      : 'py-[12px]'
                  }`}
                >
                  {/* Preview-only guide showing real watch clock band (~y=48..96px, not exported to watch) */}
                  {hud.clockZone === 'top' && (
                    <div
                      className={`absolute top-0 inset-x-0 h-[98px] border-b border-dashed flex flex-col items-center justify-end pb-1.5 pointer-events-none ${
                        isNight ? 'border-slate-700 text-slate-600' : 'border-slate-300 text-slate-400'
                      }`}
                    >
                      <span className="font-display font-bold text-[34px] leading-none tracking-tight opacity-60">11:03</span>
                      <span className="font-mono text-[9px] tracking-wide mt-0.5">WATCH CLOCK ZONE</span>
                    </div>
                  )}
                  {hud.clockZone === 'bottom' && (
                    <div
                      className={`absolute bottom-0 inset-x-0 h-[56px] border-t border-dashed flex items-center justify-center pointer-events-none ${
                        isNight ? 'border-slate-700 text-slate-600' : 'border-slate-300 text-slate-400'
                      }`}
                    >
                      <span className="font-mono text-[10px] tracking-wide">WATCH CLOCK ZONE</span>
                    </div>
                  )}

                  {/* Oversized Turn Arrow & Distance */}
                  {hud.clockZone === 'top' ? (
                    <div className="flex items-center gap-2 pt-1">
                      <div className="shrink-0 -ml-2">
                        <ManeuverArrow
                          type={hud.maneuver}
                          color={arrowColor}
                          size={hud.density === 'glance' ? 88 : 80}
                        />
                      </div>
                      <div className="min-w-0 flex-1 text-left">
                        <div
                          className={`font-display font-bold leading-none tabular-nums tracking-tight ${
                            hud.density === 'glance' ? 'text-[38px]' : 'text-[34px]'
                          }`}
                        >
                          {formatTurnDistance(hud.distanceToTurnMeters, hud.unit)}
                        </div>
                        <div className={`text-[12px] font-medium leading-tight mt-1 truncate ${screenMuted}`}>
                          {hud.instruction}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center text-center">
                      <div className="shrink-0">
                        <ManeuverArrow
                          type={hud.maneuver}
                          color={arrowColor}
                          size={
                            hud.clockZone === 'bottom'
                              ? hud.density === 'glance'
                                ? 86
                                : 72
                              : hud.density === 'glance'
                              ? 114
                              : 96
                          }
                        />
                      </div>
                      <div
                        className={`font-display font-bold leading-none tabular-nums tracking-tight ${
                          hud.clockZone === 'bottom'
                            ? hud.density === 'glance'
                              ? 'text-[42px] mt-1'
                              : 'text-[36px] mt-0.5'
                            : hud.density === 'glance'
                            ? 'text-[46px] mt-1.5'
                            : 'text-[42px] mt-1'
                        }`}
                      >
                        {formatTurnDistance(hud.distanceToTurnMeters, hud.unit)}
                      </div>
                      {hud.density === 'full' && (
                        <div className={`text-[12px] font-medium leading-tight mt-1 truncate max-w-[208px] ${screenMuted}`}>
                          {hud.instruction}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Road Name Strip */}
                  <div className={`rounded px-2.5 py-1 text-center ${screenSurface}`}>
                    <div className="text-[13px] font-semibold leading-tight truncate">
                      {hud.roadName || 'Unnamed road'}
                    </div>
                  </div>

                  {/* Bottom Trip Bar (Remaining + ETA) */}
                  {hud.density === 'full' && hud.clockZone !== 'bottom' ? (
                    <div className={`grid grid-cols-2 gap-3 border-t pt-1.5 ${screenDivider}`}>
                      <div>
                        <div className={`text-[9px] font-mono ${screenMuted}`}>Remaining</div>
                        <div className="text-[14px] font-mono font-semibold tabular-nums leading-tight mt-0.5">
                          {formatRemaining(hud.remainingKm, hud.unit)}
                        </div>
                      </div>
                      <div>
                        <div className={`text-[9px] font-mono ${screenMuted}`}>ETA</div>
                        <div className="text-[14px] font-mono font-semibold tabular-nums leading-tight mt-0.5">
                          {hud.eta}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className={`text-[12px] font-mono tabular-nums text-center pb-0.5 ${screenMuted}`}>
                      {formatRemaining(hud.remainingKm, hud.unit)} · ETA {hud.eta}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Playback, Export & Watch Push Action Row */}
          <div className="pt-5 border-t border-slate-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isPlaying ? 'Pause' : 'Simulate Route'}
                </button>
                <button
                  type="button"
                  onClick={handleResetRoute}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportHudToPng(hud)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 border border-slate-300 bg-white rounded hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  PNG
                </button>
                <button
                  type="button"
                  disabled={fastBusy || uploadState.active}
                  onClick={() => handleQuickFastText()}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    connected
                      ? 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                      : 'border border-blue-300 bg-blue-50 text-[#1D4ED8] hover:bg-blue-100'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5" />
                  {connected ? (fastBusy ? 'Sending...' : 'Test Fast Text (0x6B)') : 'Connect for 0x6B Test'}
                </button>
                <button
                  type="button"
                  disabled={uploadState.active}
                  onClick={() => {
                    if (!connected) {
                      onConnect();
                      return;
                    }
                    setConfirmOpen((prev) => !prev);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    connected
                      ? 'bg-slate-900 text-white hover:bg-slate-800'
                      : 'border border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {connected ? 'Push HUD to Watch' : 'Connect to Push HUD'}
                </button>
              </div>
            </div>

            {labOpen && (
              <div className="border border-blue-200 bg-blue-50/40 rounded p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Laptop Live Test Lab (0x6B Instant Text + 0x0B Buzz)
                  </span>
                  <button
                    type="button"
                    onClick={() => setLabOpen(false)}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    Hide
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 text-slate-700">
                    <span>Icon ID</span>
                    <select
                      value={testAppId}
                      onChange={(e) => setTestAppId(Number(e.target.value))}
                      className="border border-slate-300 bg-white rounded px-2 py-1 text-xs font-mono text-slate-900"
                    >
                      {Array.from({ length: 16 }, (_, i) => (
                        <option key={i} value={i}>
                          0x{i.toString(16).padStart(2, '0').toUpperCase()}
                          {i === 1 ? ' (Call screen)' : i === 6 ? ' (Facebook)' : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => setUseUnicodeArrow((v) => !v)}
                    className="px-2.5 py-1 border border-slate-300 bg-white rounded text-slate-800 hover:bg-slate-50"
                  >
                    Glyph: {useUnicodeArrow ? 'Arrow (→)' : 'ASCII (RIGHT)'}
                  </button>
                  <button
                    type="button"
                    disabled={!connected || fastBusy || uploadState.active}
                    onClick={handleCountdownBurst}
                    className="px-2.5 py-1 bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-40"
                  >
                    Run 300→200→100m Burst
                  </button>
                  <button
                    type="button"
                    disabled={!connected}
                    onClick={() => onBuzzPattern(1)}
                    className="px-2 py-1 border border-amber-300 bg-amber-50 rounded text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                  >
                    Find Watch (0x0B — rings until button press)
                  </button>
                </div>
                {fastStatus && (
                  <div className="font-mono text-[11px] text-blue-900 bg-white border border-blue-200 rounded px-2.5 py-1.5">
                    {fastStatus}
                  </div>
                )}
              </div>
            )}

            {confirmOpen && connected && !uploadState.active && (
              <div className="border border-slate-300 bg-slate-50 rounded p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-700 leading-relaxed max-w-md">
                  Sends this <span className="font-mono font-medium">240×280</span> RGB565 frame (134,410 bytes, 14 blocks) to the watch-face slot over verified <span className="font-mono font-medium">0x83</span> framing (~5–8s). Avoid pushing every second while riding since watch faces sit in flash memory.
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setConfirmOpen(false)}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded hover:bg-slate-100 whitespace-nowrap"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmOpen(false);
                      onPushHud();
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] whitespace-nowrap"
                  >
                    Start Upload
                  </button>
                </div>
              </div>
            )}

            {uploadState.active && (
              <div className="border border-blue-200 bg-blue-50/70 rounded p-3 space-y-2">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium text-slate-900">{uploadState.status}</span>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono tabular-nums text-slate-700">
                      {uploadState.currentBlock} / {uploadState.totalBlocks}
                    </span>
                    <button
                      type="button"
                      onClick={onCancelUpload}
                      className="inline-flex items-center gap-1 text-slate-700 hover:text-slate-900 font-medium"
                    >
                      <X className="w-3.5 h-3.5" />
                      Cancel
                    </button>
                  </div>
                </div>
                <div className="h-1.5 w-full bg-blue-100 rounded overflow-hidden">
                  <div
                    className="h-full bg-[#1D4ED8] transition-all duration-150"
                    style={{
                      width: `${
                        uploadState.totalBlocks > 0
                          ? Math.round((uploadState.currentBlock / uploadState.totalBlocks) * 100)
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {uploadState.done && !uploadState.active && (
              <div className="border border-emerald-200 bg-emerald-50 rounded px-3 py-2 text-xs text-emerald-900">
                <span className="font-medium">{uploadState.status}.</span> Press and hold the watch screen to check the last dial slot if it didn&apos;t switch automatically.
              </div>
            )}

            {uploadState.error && !uploadState.active && (
              <div className="border border-amber-300 bg-amber-50 rounded px-3 py-2 text-xs text-amber-900">
                <span className="font-medium">Upload stopped:</span> {uploadState.error}
              </div>
            )}
          </div>
        </section>

        {/* Right Control Console */}
        <section className="lg:col-span-6 bg-white border border-slate-200 rounded-md p-6 flex flex-col justify-between space-y-6">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
                  Navigation Controls
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Preview locally or push via verified 0x83 RGB565 dial upload
                </p>
              </div>
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded">
                <button
                  type="button"
                  onClick={() => onChange({ ...hud, theme: 'night' })}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    hud.theme === 'night' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Night OLED
                </button>
                <button
                  type="button"
                  onClick={() => onChange({ ...hud, theme: 'day' })}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    hud.theme === 'day' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Day Sunlight
                </button>
              </div>
            </div>

            {/* Maneuver Selector */}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-2">
                Directional maneuver
              </label>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                {MANEUVER_LIST.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...hud,
                        maneuver: m,
                        instruction: MANEUVER_META[m].defaultInstruction,
                      })
                    }
                    className={`px-2.5 py-2 text-xs font-medium rounded border text-left transition-colors whitespace-nowrap truncate ${
                      hud.maneuver === m
                        ? 'border-[#1D4ED8] bg-blue-50 text-[#1D4ED8]'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="font-mono mr-1.5">{MANEUVER_META[m].shortCode}</span>
                    {MANEUVER_META[m].label}
                  </button>
                ))}
              </div>
            </div>

            {/* Instruction & Road Name */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="hud-instruction" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Turn instruction
                </label>
                <input
                  id="hud-instruction"
                  type="text"
                  value={hud.instruction}
                  onChange={(e) => onChange({ ...hud, instruction: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  maxLength={28}
                />
              </div>
              <div>
                <label htmlFor="hud-road" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Road name
                </label>
                <input
                  id="hud-road"
                  type="text"
                  value={hud.roadName}
                  onChange={(e) => onChange({ ...hud, roadName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  maxLength={32}
                />
              </div>
            </div>

            {/* Distance Slider (full width — speed removed for bike speedometer use) */}
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="hud-distance" className="font-medium text-slate-700">
                  Distance to turn
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {formatTurnDistance(hud.distanceToTurnMeters, hud.unit)}
                </span>
              </div>
              <input
                id="hud-distance"
                type="range"
                min={20}
                max={2500}
                step={10}
                value={hud.distanceToTurnMeters}
                onChange={(e) => onChange({ ...hud, distanceToTurnMeters: Number(e.target.value) })}
                className="w-full precision-slider"
              />
            </div>

            {/* Remaining, ETA, Density & Units */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="hud-rem" className="block text-xs font-medium text-slate-700 mb-1.5">
                  Remaining (km)
                </label>
                <input
                  id="hud-rem"
                  type="number"
                  min={0}
                  step={0.1}
                  value={hud.remainingKm}
                  onChange={(e) => onChange({ ...hud, remainingKm: Math.max(0, Number(e.target.value)) })}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
              </div>
              <div>
                <label htmlFor="hud-eta" className="block text-xs font-medium text-slate-700 mb-1.5">
                  ETA
                </label>
                <input
                  id="hud-eta"
                  type="text"
                  value={hud.eta}
                  onChange={(e) => onChange({ ...hud, eta: e.target.value })}
                  className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded bg-white focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  maxLength={8}
                />
              </div>
              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Units</span>
                <div className="flex bg-slate-100 p-0.5 rounded h-[38px]">
                  {(['km/h', 'mph'] as const).map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => onChange({ ...hud, unit: u })}
                      className={`flex-1 text-xs font-mono rounded transition-colors ${
                        hud.unit === u ? 'bg-white text-slate-900 shadow-sm font-medium' : 'text-slate-600'
                      }`}
                    >
                      {u === 'km/h' ? 'km' : 'mi'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="block text-xs font-medium text-slate-700 mb-1.5">Layout</span>
                <div className="flex bg-slate-100 p-0.5 rounded h-[38px]">
                  {(['full', 'glance'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onChange({ ...hud, density: d })}
                      className={`flex-1 text-xs font-medium rounded capitalize transition-colors ${
                        hud.density === d ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                      }`}
                    >
                      {d}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Watch built-in clock safe zone */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-700">Clock safe area</div>
                <div className="text-[11px] text-slate-500">Leave a blank band so the watch&apos;s built-in time won&apos;t cover the arrow or distance</div>
              </div>
              <div className="flex bg-slate-100 p-0.5 rounded">
                {([
                  { id: 'none', label: 'None' },
                  { id: 'top', label: 'Top' },
                  { id: 'bottom', label: 'Bottom' },
                ] as const).map((z) => {
                  const active = (hud.clockZone ?? 'none') === z.id;
                  return (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => onChange({ ...hud, clockZone: z.id })}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                        active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {z.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Notification Fallback String Output */}
          <div className="pt-5 border-t border-slate-200 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-700">
                Compact notification line for CoolWear Pro bridge
              </span>
              <button
                type="button"
                onClick={handleCopyNotification}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : 'Copy text'}
              </button>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded px-3 py-2.5 font-mono text-xs text-slate-800 break-all">
              {compactNotification}
            </div>
            <p className="text-xs text-slate-500">
              {compactNotification.length} characters · Works today through Android notification forwarding without firmware changes.{' '}
              <button
                type="button"
                onClick={onGoToBle}
                className="text-[#1D4ED8] underline underline-offset-2 hover:text-[#1E40AF]"
              >
                Open BLE Workbench
              </button>{' '}
              to capture real watch packets.
            </p>
          </div>
        </section>
      </div>

      {/* Full-width 4-column Device Baseline Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Target display canvas</div>
          <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-1">
            {DEVICE_SPEC.displayResolution}
          </div>
          <div className="text-xs text-slate-500 mt-1">{DEVICE_SPEC.displaySize} panel · Aspect 6:7</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Observed BLE service</div>
          <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-1">
            0xF618
          </div>
          <div className="text-xs text-slate-500 mt-1">B001 Notify · B002 Write</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Standard OTA / DFU</div>
          <div className="text-xl font-mono font-semibold text-amber-700 mt-1">
            Not found
          </div>
          <div className="text-xs text-slate-500 mt-1">FFD0 &amp; 12A24D2E absent</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-md p-4">
          <div className="text-xs text-slate-500">Custom firmware status</div>
          <div className="text-xl font-mono font-semibold text-slate-900 mt-1">
            Unconfirmed
          </div>
          <div className="text-xs text-slate-500 mt-1">No public Verve Neo port</div>
        </div>
      </section>
    </div>
  );
}
