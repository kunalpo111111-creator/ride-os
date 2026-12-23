import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { ROADMAP_CHECKLIST } from '../data/verifiedData';
import { HudState } from '../types';
import { formatCompactNotification } from '../utils/formatters';

interface BuildRoadmapProps {
  completedIds: string[];
  onToggleItem: (id: string) => void;
  hud: HudState;
}

const PHASES: {
  id: 'notification' | 'capture' | 'hardware';
  title: string;
  subtitle: string;
  risk: string;
}[] = [
  {
    id: 'notification',
    title: '01. Notification Bridge (Recommended First)',
    subtitle: 'Working bike turn-by-turn text on your watch today without modifying firmware.',
    risk: 'Low risk · No flashing · Uses CoolWear Pro notification access',
  },
  {
    id: 'capture',
    title: '02. Verified BLE Traffic Capture (Android 15 + Windows)',
    subtitle: 'Record real CoolWear Pro commands to uncover 00 FC framing, B002 opcodes, and why disconnects occur.',
    risk: 'Zero device risk · Read-only packet capture via ADB & Wireshark',
  },
  {
    id: 'hardware',
    title: '03. RTL8762C Firmware & Bike Mount Gate',
    subtitle: 'Evaluate custom firmware only after verifying flash backup, Secure Boot state, and display controller IC.',
    risk: 'High risk · Opening breaks water resistance · Unconfirmed feasibility',
  },
];

export function BuildRoadmap({ completedIds, onToggleItem, hud }: BuildRoadmapProps) {
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCmd(key);
      window.setTimeout(() => setCopiedCmd(null), 1600);
    } catch {
      setCopiedCmd(null);
    }
  };

  const completedCount = completedIds.length;
  const totalCount = ROADMAP_CHECKLIST.length;

  return (
    <div className="space-y-8">
      {/* Architecture Overview Row */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900 font-display tracking-tight">
              Practical Conversion Roadmap
            </h2>
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              Follow the lowest-risk working path first before attempting protocol reverse engineering or physical teardown.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-700 tabular-nums">
            {completedCount} / {totalCount} steps checked
          </div>
        </div>

        {/* Clean inline pipeline diagram */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
            <div className="text-slate-500">1. Navigation source</div>
            <div className="font-semibold text-slate-900 mt-1">Google Maps / OsmAnd</div>
            <div className="text-slate-600 mt-1">Generates active turn-by-turn Android notification.</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
            <div className="text-slate-500">2. Android 15 formatter</div>
            <div className="font-semibold text-slate-900 mt-1">NotificationListenerService</div>
            <div className="text-slate-600 mt-1">Trims prompt into compact line:</div>
            <div className="font-mono text-[11px] text-slate-800 mt-1 truncate">
              {formatCompactNotification(hud)}
            </div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
            <div className="text-slate-500">3. Transport layer</div>
            <div className="font-semibold text-slate-900 mt-1">CoolWear Pro (today)</div>
            <div className="text-slate-600 mt-1">Or a custom BLE client only after F618/B002 capture.</div>
          </div>
          <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
            <div className="text-slate-500">4. Handlebar display</div>
            <div className="font-semibold text-slate-900 mt-1">TAGG Verve Neo</div>
            <div className="text-slate-600 mt-1">240 × 280 px · Check glare, timeout, and vibration mount.</div>
          </div>
        </div>
      </section>

      {/* Checklists by Phase */}
      <div className="space-y-6">
        {PHASES.map((phase) => {
          const items = ROADMAP_CHECKLIST.filter((i) => i.phase === phase.id);
          return (
            <section key={phase.id} className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 bg-slate-50/70">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-slate-900 font-display tracking-tight">
                    {phase.title}
                  </h3>
                  <span className="text-xs text-slate-500">{phase.risk}</span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{phase.subtitle}</p>
              </div>

              <div className="divide-y divide-slate-100">
                {items.map((item) => {
                  const done = completedIds.includes(item.id);
                  return (
                    <div key={item.id} className="p-5 flex items-start gap-3.5">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={done}
                        onClick={() => onToggleItem(item.id)}
                        className={`mt-0.5 w-5 h-5 rounded border shrink-0 flex items-center justify-center transition-colors ${
                          done
                            ? 'bg-[#1D4ED8] border-[#1D4ED8] text-white'
                            : 'bg-white border-slate-300 hover:border-[#1D4ED8]'
                        }`}
                      >
                        {done && <Check className="w-3.5 h-3.5" />}
                      </button>

                      <div className="min-w-0 flex-1 space-y-2">
                        <div className={`text-sm font-medium ${done ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                          {item.title}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">
                          {item.detail}
                        </p>

                        {item.command && (
                          <div className="flex items-center justify-between gap-3 bg-slate-900 text-slate-100 rounded px-3 py-2 font-mono text-xs overflow-x-auto">
                            <code className="whitespace-nowrap">{item.command}</code>
                            <button
                              type="button"
                              onClick={() => handleCopy(item.id, item.command!)}
                              className="inline-flex items-center gap-1 text-slate-300 hover:text-white shrink-0 whitespace-nowrap"
                            >
                              {copiedCmd === item.id ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        )}

                        {item.caution && (
                          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                            Caution: {item.caution}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
