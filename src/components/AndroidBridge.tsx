import { useState } from 'react';
import { ArrowRight, Check, Download, ShieldAlert } from 'lucide-react';
import { HudState } from '../types';
import { generateAndroidProjectEntries } from '../utils/androidProjectGenerator';
import { formatRemaining, formatTurnDistance } from '../utils/formatters';
import { parseMapsNotification, SAMPLE_MAPS_NOTIFICATIONS } from '../utils/mapsParser';
import { downloadZip } from '../utils/zipBuilder';
import { ManeuverArrow } from './ManeuverArrow';

interface AndroidBridgeProps {
  hud: HudState;
  onApplyTurnToHud: (next: HudState) => void;
}

export function AndroidBridge({ hud, onApplyTurnToHud }: AndroidBridgeProps) {
  const [cooldownSeconds, setCooldownSeconds] = useState(15);
  const [vibrateOnTurn, setVibrateOnTurn] = useState(true);
  const [vibrateDistanceMeters, setVibrateDistanceMeters] = useState(150);
  const [downloaded, setDownloaded] = useState(false);

  const [sampleInput, setSampleInput] = useState(SAMPLE_MAPS_NOTIFICATIONS[0]);
  const parsed = parseMapsNotification(sampleInput);

  const handleDownload = () => {
    const entries = generateAndroidProjectEntries(hud, {
      cooldownSeconds,
      vibrateOnTurn,
      vibrateDistanceMeters,
      turnThresholdsMeters: [200],
    });
    downloadZip('VerveNeoNavBridge.zip', entries);
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 2600);
  };

  const handleLoadIntoHud = () => {
    onApplyTurnToHud({
      ...hud,
      maneuver: parsed.maneuver,
      instruction: parsed.instruction,
      distanceToTurnMeters: parsed.distanceMeters,
      roadName: parsed.roadName,
      remainingKm: parsed.remainingKm || hud.remainingKm,
      eta: parsed.eta === '--:--' ? hud.eta : parsed.eta,
    });
  };

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Android Companion Project Export */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-md p-6 space-y-6">
          <div className="pb-5 border-b border-slate-200">
            <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
              Android Google Maps Bridge
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Exports a ready-to-build Kotlin Android app pre-loaded with your live-verified <span className="font-mono">0x83</span> HUD uploader, <span className="font-mono">0x0B</span> turn buzz, <span className="font-mono">0x68</span> time sync, and <span className="font-mono">0x6D</span> keepalive.
            </p>
          </div>

          {/* Pre-baked HUD settings summary */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="border border-slate-200 rounded p-3 bg-slate-50">
              <div className="text-[11px] text-slate-500">Theme</div>
              <div className="text-sm font-medium text-slate-900 capitalize mt-0.5">{hud.theme}</div>
            </div>
            <div className="border border-slate-200 rounded p-3 bg-slate-50">
              <div className="text-[11px] text-slate-500">Layout</div>
              <div className="text-sm font-medium text-slate-900 capitalize mt-0.5">{hud.density}</div>
            </div>
            <div className="border border-slate-200 rounded p-3 bg-slate-50">
              <div className="text-[11px] text-slate-500">Clock safe area</div>
              <div className="text-sm font-medium text-slate-900 capitalize mt-0.5">{hud.clockZone ?? 'none'}</div>
            </div>
            <div className="border border-slate-200 rounded p-3 bg-slate-50">
              <div className="text-[11px] text-slate-500">Units</div>
              <div className="text-sm font-mono font-medium text-slate-900 mt-0.5">{hud.unit}</div>
            </div>
          </div>

          {/* Ride & Flash-Wear Settings */}
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <label htmlFor="bridge-cooldown" className="font-medium text-slate-700">
                  Minimum time between watch-face uploads
                </label>
                <span className="font-mono font-medium tabular-nums text-slate-900">
                  {cooldownSeconds}s
                </span>
              </div>
              <input
                id="bridge-cooldown"
                type="range"
                min={10}
                max={60}
                step={5}
                value={cooldownSeconds}
                onChange={(e) => setCooldownSeconds(Number(e.target.value))}
                className="w-full precision-slider"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Only uploads when the turn direction or road name changes, never every second.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border border-slate-200 rounded p-3.5">
              <div>
                <div className="text-xs font-medium text-slate-800">
                  Vibrate watch on upcoming turn (<span className="font-mono">0x0B</span>)
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Uses the instant vibration command already tested on your watch (zero flash wear).
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVibrateOnTurn((v) => !v)}
                className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors ${
                  vibrateOnTurn
                    ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {vibrateOnTurn ? 'Enabled' : 'Disabled'}
              </button>
            </div>

            {vibrateOnTurn && (
              <div>
                <div className="flex items-center justify-between text-xs mb-2">
                  <label htmlFor="bridge-vib-dist" className="font-medium text-slate-700">
                    Buzz when turn is within
                  </label>
                  <span className="font-mono font-medium tabular-nums text-slate-900">
                    {formatTurnDistance(vibrateDistanceMeters, hud.unit)}
                  </span>
                </div>
                <input
                  id="bridge-vib-dist"
                  type="range"
                  min={50}
                  max={300}
                  step={25}
                  value={vibrateDistanceMeters}
                  onChange={(e) => setVibrateDistanceMeters(Number(e.target.value))}
                  className="w-full precision-slider"
                />
              </div>
            )}
          </div>

          {/* Primary Download Action */}
          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] transition-colors"
            >
              {downloaded ? <Check className="w-4 h-4" /> : <Download className="w-4 h-4" />}
              {downloaded ? 'Downloaded VerveNeoNavBridge.zip' : 'Download Android Project (.zip)'}
            </button>
            <span className="text-xs text-slate-500">
              Includes Kotlin source, Gradle config, and cloud APK workflow
            </span>
          </div>

          {/* Two Simple Install Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-slate-200">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-900">Option A · Android Studio</div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside">
                <li>Unzip <span className="font-mono">VerveNeoNavBridge.zip</span>.</li>
                <li>Open the folder in Android Studio and let Gradle sync.</li>
                <li>Click <strong>Build APK</strong> (or Run with your phone plugged in).</li>
              </ol>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-900">Option B · GitHub (no Studio)</div>
              <ol className="text-xs text-slate-600 space-y-1 list-decimal list-inside">
                <li>Upload the unzipped folder to a GitHub repository.</li>
                <li>Open <strong>Actions → Build Debug APK</strong> (~3 min).</li>
                <li>Download and install <span className="font-mono">app-debug.apk</span> on Android.</li>
              </ol>
            </div>
          </div>

          <div className="border border-amber-200 bg-amber-50 rounded p-3 flex items-start gap-2.5 text-xs text-amber-900">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <span>
              <strong>Important:</strong> Disconnect or close CoolWear Pro before connecting in Verve Neo Nav, and keep the watch face active on the custom dial slot. This bridge runs entirely on your phone with no cloud server.
            </span>
          </div>
        </section>

        {/* Right: Google Maps Notification Parser Tester */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-md p-6 space-y-5">
          <div className="pb-4 border-b border-slate-200">
            <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
              Maps Notification Parser Test
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Test how the Android app reads a Google Maps turn notification before riding.
            </p>
          </div>

          <div className="space-y-2">
            <label htmlFor="maps-sample" className="block text-xs font-medium text-slate-700">
              Sample or pasted Google Maps notification text
            </label>
            <textarea
              id="maps-sample"
              rows={3}
              value={sampleInput}
              onChange={(e) => setSampleInput(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {SAMPLE_MAPS_NOTIFICATIONS.map((line, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setSampleInput(line)}
                  className="px-2 py-1 text-[11px] font-medium border border-slate-200 bg-slate-50 text-slate-700 rounded hover:bg-slate-100"
                >
                  Sample {i + 1}
                </button>
              ))}
            </div>
          </div>

          {/* Parsed Output Card */}
          <div className="border border-slate-200 rounded-md bg-slate-950 text-white p-5 flex items-center gap-4">
            <div className="shrink-0">
              <ManeuverArrow
                type={parsed.maneuver}
                color={parsed.maneuver === 'arrive' ? '#34D399' : '#FBBF24'}
                size={68}
              />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-display font-bold text-3xl leading-none tabular-nums">
                {formatTurnDistance(parsed.distanceMeters, hud.unit)}
              </div>
              <div className="text-xs text-slate-300 truncate">{parsed.instruction}</div>
              <div className="text-sm font-medium text-white truncate">{parsed.roadName}</div>
              <div className="text-[11px] font-mono text-slate-400 tabular-nums">
                {formatRemaining(parsed.remainingKm, hud.unit)} · ETA {parsed.eta}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLoadIntoHud}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 border border-slate-300 bg-white rounded hover:bg-slate-50 transition-colors"
          >
            Load into HUD Simulator
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Google Maps wording varies slightly by phone language and version — check a few real notifications from your Android phone after installing if a road name or distance parses differently.
          </p>
        </section>
      </div>
    </div>
  );
}
