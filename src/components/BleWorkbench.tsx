import { useMemo, useRef, useState } from 'react';
import { Bluetooth, Download, FileUp, Send, Trash2, Upload } from 'lucide-react';
import { DEVICE_SPEC } from '../data/verifiedData';
import { PacketLogEntry } from '../types';
import { BtsnoopParseResult, parseCaptureFile } from '../utils/btsnoopParser';
import {
  bytesToAscii,
  computeChecksums,
  parseHexString,
} from '../utils/formatters';

export interface DiscoveredServiceInfo {
  uuid: string;
  characteristics: {
    uuid: string;
    properties: string[];
  }[];
}

interface BleWorkbenchProps {
  supported: boolean;
  connected: boolean;
  deviceName: string;
  statusMessage: string;
  errorMessage: string | null;
  notifyEnabled: boolean;
  services: DiscoveredServiceInfo[];
  packetLog: PacketLogEntry[];
  onConnect: () => void;
  onDisconnect: () => void;
  onToggleNotify: () => void;
  onSendRawHex: (hex: string, withResponse: boolean) => Promise<void>;
  onClearLog: () => void;
  onImportPacketLines: (lines: string[]) => void;
}

export function BleWorkbench({
  supported,
  connected,
  deviceName,
  statusMessage,
  errorMessage,
  notifyEnabled,
  services,
  packetLog,
  onConnect,
  onDisconnect,
  onToggleNotify,
  onSendRawHex,
  onClearLog,
  onImportPacketLines,
}: BleWorkbenchProps) {
  const [hexInput, setHexInput] = useState('');
  const [writeMode, setWriteMode] = useState<'with' | 'without'>('without');
  const [sendError, setSendError] = useState<string | null>(null);
  const [diffInput, setDiffInput] = useState('');

  // Bugreport ZIP / btsnoop_hci.log offline importer state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [snoopResult, setSnoopResult] = useState<BtsnoopParseResult | null>(null);
  const [snoopLoading, setSnoopLoading] = useState(false);
  const [snoopError, setSnoopError] = useState<string | null>(null);
  const [snoopFilter, setSnoopFilter] = useState<'all' | 'tx' | 'rx' | 'disconnect'>('all');
  const [snoopSearch, setSnoopSearch] = useState('');
  const [copiedSnoop, setCopiedSnoop] = useState(false);

  const handleCaptureUpload = async (file: File | undefined) => {
    if (!file) return;
    setSnoopLoading(true);
    setSnoopError(null);
    try {
      const parsed = await parseCaptureFile(file);
      setSnoopResult(parsed);
      setSnoopFilter(parsed.attEvents.length > 0 ? 'all' : 'disconnect');
    } catch (err) {
      setSnoopResult(null);
      setSnoopError(err instanceof Error ? err.message : 'Could not parse capture file.');
    } finally {
      setSnoopLoading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const filteredSnoopRows = useMemo(() => {
    if (!snoopResult) return [];
    const base =
      snoopFilter === 'disconnect'
        ? snoopResult.disconnectEvents
        : snoopFilter === 'tx'
          ? snoopResult.attEvents.filter((e) => e.direction === 'TX')
          : snoopFilter === 'rx'
            ? snoopResult.attEvents.filter((e) => e.direction === 'RX')
            : [...snoopResult.attEvents, ...snoopResult.disconnectEvents].sort((a, b) =>
                a.timeIso.localeCompare(b.timeIso)
              );
    const q = snoopSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (r) =>
        r.timeLocal.toLowerCase().includes(q) ||
        r.hex.toLowerCase().includes(q) ||
        r.ascii.toLowerCase().includes(q) ||
        r.handle.toLowerCase().includes(q) ||
        (r.note || '').toLowerCase().includes(q)
    );
  }, [snoopResult, snoopFilter, snoopSearch]);

  const buildSnoopText = () => {
    const sample = filteredSnoopRows.slice(0, 60);
    return sample
      .map(
        (r) =>
          `${r.timeLocal} | ${r.direction} | ${r.kind} | ${r.handle} | ${r.hex}${r.ascii ? ` | ${r.ascii}` : ''}${r.note ? ` | ${r.note}` : ''}`
      )
      .join('\n');
  };

  const buildCommandSummary = () => {
    if (!snoopResult) return '';
    const lines: string[] = [];
    lines.push(`FILE: ${snoopResult.sourceFileName}`);
    lines.push(`RECORDS: ${snoopResult.totalRecords} | ATT: ${snoopResult.attEvents.length} | DISCONNECTS: ${snoopResult.disconnectEvents.length}`);

    if (Object.keys(snoopResult.handleMap).length > 0) {
      lines.push('HANDLES:');
      for (const [h, u] of Object.entries(snoopResult.handleMap)) {
        lines.push(`  ${h} -> ${u}`);
      }
    }

    const opMap = new Map<
      string,
      { count: number; firstTime: string; lastTime: string; sampleHex: string; maxLen: number; handle: string; dir: string }
    >();

    for (const ev of snoopResult.attEvents) {
      const b = ev.hex.split(' ').filter(Boolean);
      const isFramed = (b[0] === '00' && (b[1] === 'FC' || b[1] === '01')) && b.length >= 6;
      const key = isFramed
        ? `${ev.direction} ${ev.handle} type=${b[4]} cmd=0x${b[5]}`
        : `${ev.direction} ${ev.handle} ${ev.kind} (raw/cont)`;
      const existing = opMap.get(key);
      if (!existing) {
        opMap.set(key, {
          count: 1,
          firstTime: ev.timeLocal,
          lastTime: ev.timeLocal,
          sampleHex: ev.hex.length > 180 ? ev.hex.slice(0, 180) + ' ...' : ev.hex,
          maxLen: ev.byteCount,
          handle: ev.handle,
          dir: ev.direction,
        });
      } else {
        existing.count++;
        existing.lastTime = ev.timeLocal;
        if (ev.byteCount > existing.maxLen) existing.maxLen = ev.byteCount;
      }
    }

    lines.push('UNIQUE COMMANDS / HANDLES:');
    for (const [key, info] of opMap.entries()) {
      lines.push(
        `  ${key} | count=${info.count} | maxLen=${info.maxLen} | ${info.firstTime}..${info.lastTime} | sample: ${info.sampleHex}`
      );
    }

    if (snoopResult.disconnectEvents.length > 0) {
      lines.push('DISCONNECTS:');
      for (const d of snoopResult.disconnectEvents) {
        lines.push(`  ${d.timeLocal} | ${d.handle} | ${d.hex} | ${d.note || ''}`);
      }
    }
    return lines.join('\n');
  };

  const copyTextWithFallback = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.focus();
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    }
  };

  const [copiedSummary, setCopiedSummary] = useState(false);

  const handleCopySummary = async () => {
    const text = buildCommandSummary();
    if (!text) return;
    const ok = await copyTextWithFallback(text);
    setCopiedSummary(ok);
    window.setTimeout(() => setCopiedSummary(false), 1800);
  };

  const handleCopySnoopRows = async () => {
    const text = buildSnoopText();
    if (!text) return;
    const ok = await copyTextWithFallback(text);
    setCopiedSnoop(ok);
    window.setTimeout(() => setCopiedSnoop(false), 1800);
  };

  const handleDownloadSnoopTxt = () => {
    const text = buildSnoopText();
    if (!text) return;
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'verve-neo-packets.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const parsedSendBytes = useMemo(() => parseHexString(hexInput), [hexInput]);

  const handleSend = async () => {
    setSendError(null);
    if (!hexInput.trim()) {
      setSendError('Enter raw hex bytes captured from your own HCI snoop log.');
      return;
    }
    if (!parsedSendBytes) {
      setSendError('Invalid hex string. Use an even number of hex digits (e.g. AA 01 02).');
      return;
    }
    try {
      await onSendRawHex(hexInput, writeMode === 'with');
      setHexInput('');
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Write failed.');
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(packetLog, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `verve-neo-ble-log-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    const header = 'timestamp,direction,characteristic,byte_count,hex,note';
    const rows = packetLog.map(
      (p) =>
        `"${p.timestamp}","${p.direction}","${p.characteristic}",${p.byteCount},"${p.hex}","${(p.note || '').replace(/"/g, '""')}"`
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `verve-neo-ble-log-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Offline byte-diff analyzer
  const parsedFrames = useMemo(() => {
    const sourceLines = diffInput
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    return sourceLines
      .map((raw, idx) => {
        const bytes = parseHexString(raw);
        if (!bytes) return null;
        return { idx, raw, bytes };
      })
      .filter((f): f is { idx: number; raw: string; bytes: number[] } => f !== null);
  }, [diffInput]);

  const maxByteLen = useMemo(
    () => parsedFrames.reduce((m, f) => Math.max(m, f.bytes.length), 0),
    [parsedFrames]
  );

  const varyingOffsets = useMemo(() => {
    const set = new Set<number>();
    if (parsedFrames.length < 2) return set;
    for (let i = 0; i < maxByteLen; i++) {
      const vals = new Set(parsedFrames.map((f) => (i < f.bytes.length ? f.bytes[i] : -1)));
      if (vals.size > 1) set.add(i);
    }
    return set;
  }, [parsedFrames, maxByteLen]);

  const firstFrameChecksums = useMemo(() => {
    if (parsedFrames.length === 0) return null;
    return computeChecksums(parsedFrames[0].bytes);
  }, [parsedFrames]);

  const handleLoadFramesIntoAnalyzer = () => {
    const dataLines = packetLog
      .filter((p) => p.direction === 'RX' || p.direction === 'TX')
      .slice(-12)
      .map((p) => p.hex);
    if (dataLines.length > 0) {
      setDiffInput(dataLines.join('\n'));
    }
  };

  const handleLogManualLines = () => {
    const lines = diffInput
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length > 0) {
      onImportPacketLines(lines);
    }
  };

  return (
    <div className="space-y-8">
      {/* Bugreport ZIP / btsnoop_hci.log Local Reader (No Wireshark required) */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
              Bugreport ZIP / Bluetooth Log Reader
            </h2>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl">
              Open <span className="font-mono">verve_neo_capture.zip</span> or <span className="font-mono">btsnoop_hci.log</span> directly in your browser. Nothing is uploaded — packets stay strictly on your laptop.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.log,.cfa,.curf"
              onChange={(e) => handleCaptureUpload(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={snoopLoading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              <FileUp className="w-3.5 h-3.5" />
              {snoopLoading ? 'Reading file...' : 'Open Capture ZIP / Log'}
            </button>
          </div>
        </div>

        {snoopError && (
          <div className="border border-rose-200 bg-rose-50 rounded p-3 text-xs text-rose-800 leading-relaxed">
            {snoopError}
          </div>
        )}

        {snoopResult && (
          <div className="space-y-4 pt-2 border-t border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
              <div className="font-mono">
                {snoopResult.sourceFileName} · {snoopResult.totalRecords.toLocaleString()} HCI records ·{' '}
                {snoopResult.attEvents.length.toLocaleString()} ATT packets ·{' '}
                {snoopResult.disconnectEvents.length} disconnect(s)
                {snoopResult.has00FC ? ' · 00 FC found' : ''}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopySummary}
                  disabled={!snoopResult || snoopResult.attEvents.length === 0}
                  className="px-3 py-1.5 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {copiedSummary ? 'Summary copied' : 'Copy Command Summary'}
                </button>
                <button
                  type="button"
                  onClick={handleCopySnoopRows}
                  disabled={filteredSnoopRows.length === 0}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {copiedSnoop ? 'Copied' : 'Copy visible (up to 60)'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSnoopTxt}
                  disabled={filteredSnoopRows.length === 0}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  Download TXT
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const hexLines = filteredSnoopRows
                      .filter((r) => r.direction !== 'EVT')
                      .slice(0, 12)
                      .map((r) => r.hex);
                    if (hexLines.length > 0) setDiffInput(hexLines.join('\n'));
                  }}
                  disabled={filteredSnoopRows.filter((r) => r.direction !== 'EVT').length === 0}
                  className="px-3 py-1.5 text-xs font-medium text-[#1D4ED8] border border-blue-200 bg-blue-50 rounded hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  Send to Diff Analyzer
                </button>
              </div>
            </div>

            {snoopResult.attEvents.length === 0 && snoopResult.disconnectEvents.length === 0 && (
              <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded px-3.5 py-2.5 leading-relaxed">
                This log opened cleanly ({snoopResult.totalRecords} HCI record(s)), but it captured <strong>0 watch data packets and 0 disconnects</strong>. Send one fresh WhatsApp message (and open CoolWear Pro to sync the watch) right now, then pull a fresh bugreport ZIP.
              </div>
            )}

            {snoopResult.warnings.length > 0 && (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                {snoopResult.warnings.join(' ')}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded">
                {(
                  [
                    { id: 'all', label: `All (${snoopResult.attEvents.length + snoopResult.disconnectEvents.length})` },
                    { id: 'tx', label: `Writes TX (${snoopResult.attEvents.filter((e) => e.direction === 'TX').length})` },
                    { id: 'rx', label: `Notify RX (${snoopResult.attEvents.filter((e) => e.direction === 'RX').length})` },
                    { id: 'disconnect', label: `Disconnects (${snoopResult.disconnectEvents.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSnoopFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                      snoopFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={snoopSearch}
                onChange={(e) => setSnoopSearch(e.target.value)}
                placeholder="Search time (e.g. 20:21), 00 FC, handle, or text..."
                className="w-full sm:w-80 px-3 py-1.5 text-xs font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
              />
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-200 rounded">
              {filteredSnoopRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  No packets match this filter or search.
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
                    <tr>
                      <th className="py-2 px-3 font-medium">Local Time</th>
                      <th className="py-2 px-2.5 font-medium">Dir</th>
                      <th className="py-2 px-2.5 font-medium">Handle</th>
                      <th className="py-2 px-3 font-medium">Hex / Code</th>
                      <th className="py-2 px-3 font-medium">ASCII / Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {filteredSnoopRows.slice(0, 150).map((r) => (
                      <tr key={`${r.direction}-${r.index}-${r.timeLocal}`} className="hover:bg-slate-50">
                        <td className="py-1.5 px-3 text-slate-500 tabular-nums whitespace-nowrap">{r.timeLocal}</td>
                        <td
                          className={`py-1.5 px-2.5 font-medium whitespace-nowrap ${
                            r.direction === 'RX'
                              ? 'text-emerald-700'
                              : r.direction === 'TX'
                                ? 'text-[#1D4ED8]'
                                : 'text-amber-700'
                          }`}
                        >
                          {r.direction}
                        </td>
                        <td className="py-1.5 px-2.5 text-slate-700 whitespace-nowrap">{r.handle}</td>
                        <td className="py-1.5 px-3 text-slate-900 whitespace-nowrap">
                          {r.hex.startsWith('00 FC') ? (
                            <>
                              <span className="font-semibold text-amber-700">00 FC</span>
                              {r.hex.slice(5)}
                            </>
                          ) : (
                            r.hex || '—'
                          )}
                        </td>
                        <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap font-sans">
                          {r.note ? `${r.note}` : ''}{r.note && r.ascii ? ' · ' : ''}{r.ascii ? r.ascii : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {filteredSnoopRows.length > 150 && (
              <p className="text-xs text-slate-500">
                Showing first 150 of {filteredSnoopRows.length.toLocaleString()} matching rows — type a time like <span className="font-mono">20:21</span> or <span className="font-mono">08:21</span> in the search box to narrow it down.
              </p>
            )}
          </div>
        )}
      </section>

      {/* Connection & Discovery Top Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-md p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
                  Live Web Bluetooth Session
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Target: {DEVICE_SPEC.bluetoothName} · {DEVICE_SPEC.macAddress}
                </p>
              </div>
              <span
                className={`text-xs font-mono font-medium whitespace-nowrap shrink-0 ${
                  connected ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {connected ? '● Connected' : '○ Disconnected'}
              </span>
            </div>

            {!supported && (
              <div className="border border-amber-300 bg-amber-50 rounded p-3 text-xs text-amber-900 leading-relaxed">
                Web Bluetooth is not available in this browser context. Open this page in Chrome on Android 15 or Windows over HTTPS to connect directly to the watch, or use the offline packet analyzer below with nRF Connect / Wireshark captures.
              </div>
            )}

            {errorMessage && (
              <div className="border border-rose-200 bg-rose-50 rounded p-3 text-xs text-rose-800 leading-relaxed">
                {errorMessage}
              </div>
            )}

            <div className="border-t border-slate-200 pt-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Device name</span>
                <span className="font-mono text-slate-900">{deviceName || '—'}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Primary service</span>
                <span className="font-mono text-slate-900 truncate" title={DEVICE_SPEC.serviceUuid}>
                  0000f618-...-9b34fb
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Notify (B001)</span>
                <span className="font-mono text-slate-900">
                  {notifyEnabled ? 'Subscribed' : 'Inactive'}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">Status</span>
                <span className="text-slate-700 text-right">{statusMessage}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
            {!connected ? (
              <button
                type="button"
                onClick={onConnect}
                disabled={!supported}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <Bluetooth className="w-3.5 h-3.5" />
                Connect VERVE NEO
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onToggleNotify}
                  className="px-3.5 py-2 text-xs font-medium bg-[#1D4ED8] text-white rounded hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
                >
                  {notifyEnabled ? 'Disable B001 Notify' : 'Enable B001 Notify'}
                </button>
                <button
                  type="button"
                  onClick={onDisconnect}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  Disconnect
                </button>
              </>
            )}
          </div>
        </section>

        {/* Raw B002 Writer + Honest Guardrail */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-md p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 font-display tracking-tight">
                  Raw Hex Writer — Characteristic B002
                </h2>
                <p className="text-xs text-slate-500 mt-1 font-mono">{DEVICE_SPEC.writeCharUuid}</p>
              </div>
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded">
                <button
                  type="button"
                  onClick={() => setWriteMode('without')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    writeMode === 'without' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Write w/o resp
                </button>
                <button
                  type="button"
                  onClick={() => setWriteMode('with')}
                  className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                    writeMode === 'with' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  Write w/ resp
                </button>
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs text-slate-700 leading-relaxed space-y-2.5">
              <div>
                Verified from your <span className="font-mono">btsnoop_hci_202612222211.cfa</span> capture (unencrypted <span className="font-mono">00 FC</span> framing on <span className="font-mono">B002</span>). Click any safe ping/query packet below to populate the hex field — <span className="font-mono">0x83</span> flash writes are intentionally excluded until full header/checksum details are verified.
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setHexInput('00 FC 00 00 01 0B 00 00 01 00 01 00 00 00 00 00 00 00 00 00')}
                  className="px-2.5 py-1 text-[11px] font-mono font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                >
                  Load 0x0B (Find Watch)
                </button>
                <button
                  type="button"
                  onClick={() => setHexInput('00 FC 00 00 01 6D 00 00 01 00 01 00 00 00 00 00 00 00 00 00')}
                  className="px-2.5 py-1 text-[11px] font-mono font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                >
                  Load 0x6D (Poll/Keepalive)
                </button>
                <button
                  type="button"
                  onClick={() => setHexInput('00 FC 00 00 01 86 00 00 00 00 00 00 00 00 00 00 00 00 00 00')}
                  className="px-2.5 py-1 text-[11px] font-mono font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                >
                  Load 0x86 (Dial Slot Info)
                </button>
                <button
                  type="button"
                  onClick={() => setHexInput('00 FC 00 00 03 84 00 00 00 00 00 00 00 00 00 00 00 00 00 00')}
                  className="px-2.5 py-1 text-[11px] font-mono font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                >
                  Load 0x84 (Watch-Face Query)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const epoch = Math.floor(Date.now() / 1000);
                    const tzOffsetSec = -new Date().getTimezoneOffset() * 60;
                    const toLe4 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff];
                    const pkt = [0x00, 0xfc, 0x00, 0x00, 0x01, 0x68, 0x00, 0x00, 0x09, 0x00, ...toLe4(epoch), ...toLe4(tzOffsetSec), 0x01, 0x00];
                    setHexInput(pkt.map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' '));
                  }}
                  className="px-2.5 py-1 text-[11px] font-mono font-medium bg-white border border-slate-300 text-slate-800 rounded hover:bg-slate-100 whitespace-nowrap"
                >
                  Load 0x68 (Time Sync)
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="b002-hex" className="block text-xs font-medium text-slate-700 mb-1.5">
                Payload bytes (hex)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="b002-hex"
                  type="text"
                  value={hexInput}
                  onChange={(e) => {
                    setHexInput(e.target.value);
                    setSendError(null);
                  }}
                  placeholder="Enter verified hex bytes, e.g. 00 FC ..."
                  className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 rounded bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                />
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!connected}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send to B002
                </button>
              </div>
              <div className="flex items-center justify-between mt-1.5 text-xs">
                <span className="text-slate-500 font-mono tabular-nums">
                  {parsedSendBytes ? `${parsedSendBytes.length} byte(s) valid` : hexInput.trim() ? 'Invalid hex length/chars' : '0 bytes'}
                </span>
                {sendError && <span className="text-rose-700">{sendError}</span>}
              </div>
            </div>
          </div>

          {/* Discovered Services Summary */}
          <div className="border-t border-slate-200 pt-4">
            <div className="text-xs font-medium text-slate-700 mb-2">
              {services.length > 0
                ? `Discovered GATT services (${services.length})`
                : 'Last observed service baseline (from your nRF Connect scan)'}
            </div>
            {services.length > 0 ? (
              <div className="max-h-36 overflow-y-auto space-y-2 pr-1">
                {services.map((svc) => (
                  <div key={svc.uuid} className="text-xs border-b border-slate-100 pb-2">
                    <div className="font-mono font-medium text-slate-900">{svc.uuid}</div>
                    <div className="pl-3 mt-1 space-y-0.5 text-slate-600 font-mono">
                      {svc.characteristics.map((c) => (
                        <div key={c.uuid} className="truncate">
                          {c.uuid} · {c.properties.join(', ')}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs font-mono text-slate-600 space-y-1">
                <div>1800 Generic Access · 1801 Generic Attribute</div>
                <div>{DEVICE_SPEC.serviceUuid}</div>
                <div className="pl-3">B001 (NOTIFY) · B002 (WRITE, WRITE WITHOUT RESPONSE)</div>
                <div className="text-amber-700">FFD0 absent · 12A24D2E-FE14-488E-93D2-173C87620000 absent</div>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Packet Log Table */}
      <section className="bg-white border border-slate-200 rounded-md overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 font-display tracking-tight">
              Packet Capture Log
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {packetLog.length} recorded event(s) · Stored locally in browser storage
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={packetLog.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              disabled={packetLog.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              JSON
            </button>
            <button
              type="button"
              onClick={onClearLog}
              disabled={packetLog.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-rose-700 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>
        </div>

        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          {packetLog.length === 0 ? (
            <div className="px-6 py-10 text-center text-sm text-slate-500">
              No live packets logged yet. Connect your VERVE NEO watch and enable B001 notifications, or import hex lines from nRF Connect / Wireshark below.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 text-slate-600">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Time</th>
                  <th className="py-2.5 px-3 font-medium">Dir</th>
                  <th className="py-2.5 px-3 font-medium">Char</th>
                  <th className="py-2.5 px-3 font-medium text-right">Len</th>
                  <th className="py-2.5 px-4 font-medium">Hex payload</th>
                  <th className="py-2.5 px-4 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {packetLog.map((p) => {
                  const startsWith00FC = p.hex.toUpperCase().startsWith('00 FC');
                  return (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-2 px-4 text-slate-500 tabular-nums whitespace-nowrap">{p.timestamp}</td>
                      <td className={`py-2 px-3 font-medium whitespace-nowrap ${p.direction === 'RX' ? 'text-emerald-700' : p.direction === 'TX' ? 'text-[#1D4ED8]' : 'text-slate-500'}`}>
                        {p.direction}
                      </td>
                      <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{p.characteristic}</td>
                      <td className="py-2 px-3 text-right text-slate-500 tabular-nums">{p.byteCount}</td>
                      <td className="py-2 px-4 text-slate-900 whitespace-nowrap">
                        {startsWith00FC ? (
                          <>
                            <span className="font-semibold text-amber-700">00 FC</span>
                            {p.hex.slice(5)}
                          </>
                        ) : (
                          p.hex
                        )}
                      </td>
                      <td className="py-2 px-4 text-slate-500 font-sans whitespace-nowrap">{p.note || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* Offline Frame Diff & Checksum Analyzer */}
      <section className="bg-white border border-slate-200 rounded-md p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 font-display tracking-tight">
              Frame Diff &amp; Checksum Analyzer
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Paste one captured hex frame per line to highlight changing byte offsets and test common trailing checksum hypotheses.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLoadFramesIntoAnalyzer}
              disabled={packetLog.filter((p) => p.direction === 'RX' || p.direction === 'TX').length === 0}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              Load from log
            </button>
            <button
              type="button"
              onClick={handleLogManualLines}
              disabled={parsedFrames.length === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#1D4ED8] border border-blue-200 bg-blue-50 rounded hover:bg-blue-100 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Save to log
            </button>
          </div>
        </div>

        <textarea
          value={diffInput}
          onChange={(e) => setDiffInput(e.target.value)}
          rows={4}
          placeholder={`Paste your captured hex frames here, one per line.\nExample format:\n00 FC ...\n00 FC ...`}
          className="w-full px-3 py-2.5 text-xs font-mono border border-slate-300 rounded bg-slate-50 text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8] focus:bg-white"
        />

        {parsedFrames.length > 0 && (
          <div className="space-y-4">
            <div className="overflow-x-auto border border-slate-200 rounded">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-3 font-medium">Frame</th>
                    {Array.from({ length: maxByteLen }).map((_, i) => (
                      <th
                        key={i}
                        className={`py-2 px-1.5 text-center font-medium tabular-nums ${
                          varyingOffsets.has(i) ? 'text-amber-700 font-semibold' : ''
                        }`}
                      >
                        {i.toString().padStart(2, '0')}
                      </th>
                    ))}
                    <th className="py-2 px-3 font-medium">ASCII</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsedFrames.map((frame, rowIdx) => (
                    <tr key={frame.idx}>
                      <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">#{rowIdx + 1}</td>
                      {Array.from({ length: maxByteLen }).map((_, colIdx) => {
                        const val = frame.bytes[colIdx];
                        const hex = val === undefined ? '--' : val.toString(16).padStart(2, '0').toUpperCase();
                        const varies = varyingOffsets.has(colIdx);
                        return (
                          <td
                            key={colIdx}
                            className={`py-1.5 px-1.5 text-center tabular-nums ${
                              varies ? 'bg-amber-50 text-amber-900 font-semibold' : 'text-slate-800'
                            }`}
                          >
                            {hex}
                          </td>
                        );
                      })}
                      <td className="py-1.5 px-3 text-slate-500 whitespace-nowrap">
                        {bytesToAscii(frame.bytes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {firstFrameChecksums && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs border-t border-slate-200 pt-4">
                <div>
                  <div className="text-slate-500">Frame #1 last byte</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                    0x{firstFrameChecksums.lastByte}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">SUM-8 (excl. last)</div>
                  <div className={`font-mono font-semibold mt-0.5 tabular-nums ${firstFrameChecksums.sum8AllButLast === firstFrameChecksums.lastByte ? 'text-emerald-700' : 'text-slate-900'}`}>
                    0x{firstFrameChecksums.sum8AllButLast}
                    {firstFrameChecksums.sum8AllButLast === firstFrameChecksums.lastByte ? ' match' : ''}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">XOR-8 (excl. last)</div>
                  <div className={`font-mono font-semibold mt-0.5 tabular-nums ${firstFrameChecksums.xor8AllButLast === firstFrameChecksums.lastByte ? 'text-emerald-700' : 'text-slate-900'}`}>
                    0x{firstFrameChecksums.xor8AllButLast}
                    {firstFrameChecksums.xor8AllButLast === firstFrameChecksums.lastByte ? ' match' : ''}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">CRC-8/07 (excl. last)</div>
                  <div className={`font-mono font-semibold mt-0.5 tabular-nums ${firstFrameChecksums.crc8AllButLast === firstFrameChecksums.lastByte ? 'text-emerald-700' : 'text-slate-900'}`}>
                    0x{firstFrameChecksums.crc8AllButLast}
                    {firstFrameChecksums.crc8AllButLast === firstFrameChecksums.lastByte ? ' match' : ''}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">CRC-16/MODBUS (excl. 2)</div>
                  <div className={`font-mono font-semibold mt-0.5 tabular-nums ${firstFrameChecksums.crc16ModbusAllButLast2 === firstFrameChecksums.lastTwoBytesLe || firstFrameChecksums.crc16ModbusAllButLast2 === firstFrameChecksums.lastTwoBytesBe ? 'text-emerald-700' : 'text-slate-900'}`}>
                    0x{firstFrameChecksums.crc16ModbusAllButLast2}
                    {firstFrameChecksums.crc16ModbusAllButLast2 === firstFrameChecksums.lastTwoBytesLe || firstFrameChecksums.crc16ModbusAllButLast2 === firstFrameChecksums.lastTwoBytesBe ? ' match' : ''}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
