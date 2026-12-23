import { useCallback, useEffect, useRef, useState } from 'react';
import { AndroidBridge } from './components/AndroidBridge';
import { BleWorkbench, DiscoveredServiceInfo } from './components/BleWorkbench';
import { BuildRoadmap } from './components/BuildRoadmap';
import { HudSimulator } from './components/HudSimulator';
import { ProtocolDossier } from './components/ProtocolDossier';
import { DEMO_ROUTE_STEPS, DEVICE_SPEC } from './data/verifiedData';
import { AppTab, HudState, PacketLogEntry } from './types';
import { renderHudToCanvas } from './utils/exportHudPng';
import { bytesToHex, getNowTimestamp, parseHexString } from './utils/formatters';
import {
  WATCH_FACE_COMMANDS,
  build0x6BNotificationWrites,
  build0x83BlockWrites,
  encodeCanvasToRgb565Payload,
  splitPayloadIntoBlocks,
} from './utils/watchFaceUploader';

export interface HudUploadState {
  active: boolean;
  currentBlock: number;
  totalBlocks: number;
  status: string;
  error: string | null;
  done: boolean;
}

interface RxWaiter {
  match: (bytes: Uint8Array) => boolean;
  resolve: (bytes: Uint8Array) => void;
  reject: (err: Error) => void;
  timer: number;
}

interface BleCharacteristicLike {
  uuid: string;
  properties: {
    read: boolean;
    write: boolean;
    writeWithoutResponse: boolean;
    notify: boolean;
    indicate: boolean;
  };
  value?: DataView;
  startNotifications(): Promise<BleCharacteristicLike>;
  stopNotifications(): Promise<BleCharacteristicLike>;
  writeValueWithResponse(value: BufferSource): Promise<void>;
  writeValueWithoutResponse(value: BufferSource): Promise<void>;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

interface BleServiceLike {
  uuid: string;
  getCharacteristics(): Promise<BleCharacteristicLike[]>;
}

interface BleServerLike {
  connected: boolean;
  connect(): Promise<BleServerLike>;
  disconnect(): void;
  getPrimaryServices(): Promise<BleServiceLike[]>;
}

interface BleDeviceLike {
  name?: string;
  gatt?: BleServerLike;
  addEventListener(type: string, listener: EventListener): void;
  removeEventListener(type: string, listener: EventListener): void;
}

interface NavigatorWithBluetooth {
  bluetooth?: {
    requestDevice(options: Record<string, unknown>): Promise<BleDeviceLike>;
  };
}

const STORAGE_HUD = 'verve_neo_lab_hud_v1';
const STORAGE_LOG = 'verve_neo_lab_log_v1';
const STORAGE_CHECKLIST = 'verve_neo_lab_checklist_v1';

const DEFAULT_HUD: HudState = {
  maneuver: DEMO_ROUTE_STEPS[0].maneuver,
  instruction: DEMO_ROUTE_STEPS[0].instruction,
  distanceToTurnMeters: DEMO_ROUTE_STEPS[0].distanceMeters,
  roadName: DEMO_ROUTE_STEPS[0].roadName,
  speedKmh: DEMO_ROUTE_STEPS[0].targetSpeedKmh,
  remainingKm: 14.6,
  eta: '07:42',
  theme: 'night',
  density: 'full',
  unit: 'km/h',
};

const NAV_ITEMS: { id: AppTab; label: string }[] = [
  { id: 'hud', label: 'HUD Simulator' },
  { id: 'ble', label: 'BLE Workbench' },
  { id: 'bridge', label: 'Android Bridge' },
  { id: 'dossier', label: 'Protocol Dossier' },
  { id: 'roadmap', label: 'Build Roadmap' },
];

function extractProps(c: BleCharacteristicLike): string[] {
  const list: string[] = [];
  if (c.properties.read) list.push('READ');
  if (c.properties.write) list.push('WRITE');
  if (c.properties.writeWithoutResponse) list.push('WRITE_NO_RESP');
  if (c.properties.notify) list.push('NOTIFY');
  if (c.properties.indicate) list.push('INDICATE');
  return list;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('hud');

  const [hud, setHud] = useState<HudState>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_HUD);
      return saved ? { ...DEFAULT_HUD, ...JSON.parse(saved) } : DEFAULT_HUD;
    } catch {
      return DEFAULT_HUD;
    }
  });

  const [packetLog, setPacketLog] = useState<PacketLogEntry[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_LOG);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [completedIds, setCompletedIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_CHECKLIST);
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Web Bluetooth state
  const bleSupported = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
  const [connected, setConnected] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [statusMessage, setStatusMessage] = useState('Idle — not connected');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notifyEnabled, setNotifyEnabled] = useState(false);
  const [services, setServices] = useState<DiscoveredServiceInfo[]>([]);
  const [uploadState, setUploadState] = useState<HudUploadState>({
    active: false,
    currentBlock: 0,
    totalBlocks: 0,
    status: '',
    error: null,
    done: false,
  });

  const deviceRef = useRef<BleDeviceLike | null>(null);
  const notifyCharRef = useRef<BleCharacteristicLike | null>(null);
  const writeCharRef = useRef<BleCharacteristicLike | null>(null);
  const rxWaitersRef = useRef<RxWaiter[]>([]);
  const cancelUploadRef = useRef(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_HUD, JSON.stringify(hud));
    } catch {
      // Ignore quota errors
    }
  }, [hud]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_LOG, JSON.stringify(packetLog.slice(-200)));
    } catch {
      // Ignore quota errors
    }
  }, [packetLog]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CHECKLIST, JSON.stringify(completedIds));
    } catch {
      // Ignore quota errors
    }
  }, [completedIds]);

  const appendLog = useCallback((entry: Omit<PacketLogEntry, 'id' | 'timestamp'>) => {
    setPacketLog((prev) => [
      ...prev.slice(-199),
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: getNowTimestamp(),
      },
    ]);
  }, []);

  const rejectPendingWaiters = useCallback((reason: string) => {
    const waiters = rxWaitersRef.current.splice(0);
    for (const w of waiters) {
      window.clearTimeout(w.timer);
      w.reject(new Error(reason));
    }
  }, []);

  const waitForRx = useCallback(
    (match: (bytes: Uint8Array) => boolean, timeoutMs: number, label: string) =>
      new Promise<Uint8Array>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          rxWaitersRef.current = rxWaitersRef.current.filter((w) => w.timer !== timer);
          reject(new Error(`Timed out waiting for ${label}.`));
        }, timeoutMs);
        rxWaitersRef.current.push({ match, resolve, reject, timer });
      }),
    []
  );

  const handleNotification = useCallback(
    (event: Event) => {
      const target = event.target as unknown as BleCharacteristicLike;
      if (!target?.value) return;
      const bytes = new Uint8Array(
        target.value.buffer,
        target.value.byteOffset,
        target.value.byteLength
      );
      const hex = bytesToHex(bytes);

      const waiters = rxWaitersRef.current;
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        if (w.match(bytes)) {
          window.clearTimeout(w.timer);
          waiters.splice(i, 1);
          w.resolve(bytes);
        }
      }

      appendLog({
        direction: 'RX',
        characteristic: 'B001',
        hex,
        byteCount: bytes.length,
        note: hex.startsWith('00 FC') ? 'Matches observed 00 FC prefix' : undefined,
      });

      // Match CoolWear Pro: ACK incoming 0x84 slot-status notifications so the watch stops repeating every 10s
      if (
        bytes.length >= 6 &&
        bytes[0] === 0x00 &&
        bytes[1] === 0xfc &&
        bytes[4] === 0x01 &&
        bytes[5] === 0x84 &&
        writeCharRef.current
      ) {
        const seq = bytes[3];
        void writeCharRef.current
          .writeValueWithoutResponse(new Uint8Array(WATCH_FACE_COMMANDS.ack84(seq)))
          .catch(() => {});
      }
    },
    [appendLog]
  );

  const handleDisconnected = useCallback(() => {
    cancelUploadRef.current = true;
    rejectPendingWaiters('Watch disconnected during transfer.');
    setConnected(false);
    setNotifyEnabled(false);
    notifyCharRef.current = null;
    writeCharRef.current = null;
    setStatusMessage('Device disconnected');
    appendLog({
      direction: 'SYS',
      characteristic: 'GATT',
      hex: '—',
      byteCount: 0,
      note: 'BLE connection dropped',
    });
  }, [appendLog, rejectPendingWaiters]);

  const handleConnect = useCallback(async () => {
    setActiveTab('ble');
    setErrorMessage(null);
    const nav = navigator as unknown as NavigatorWithBluetooth;
    if (!nav.bluetooth) {
      setErrorMessage('Web Bluetooth API is unavailable in this browser. Use Chrome on Android 15 or Windows over HTTPS.');
      return;
    }

    try {
      setStatusMessage('Requesting VERVE NEO...');
      const device = await nav.bluetooth.requestDevice({
        filters: [{ name: DEVICE_SPEC.bluetoothName }, { services: [DEVICE_SPEC.serviceUuid] }],
        optionalServices: [
          DEVICE_SPEC.serviceUuid,
          '00001800-0000-1000-8000-00805f9b34fb',
          '00001801-0000-1000-8000-00805f9b34fb',
          '0000180a-0000-1000-8000-00805f9b34fb',
          '0000180f-0000-1000-8000-00805f9b34fb',
          DEVICE_SPEC.missingOtaShort,
          DEVICE_SPEC.missingRealtekDfu,
        ],
      });

      deviceRef.current = device;
      setDeviceName(device.name || DEVICE_SPEC.bluetoothName);
      device.addEventListener('gattserverdisconnected', handleDisconnected);

      setStatusMessage('Connecting GATT server...');
      const server = await device.gatt?.connect();
      if (!server) {
        throw new Error('Could not obtain GATT server handle.');
      }

      setStatusMessage('Discovering services...');
      const primaryServices = await server.getPrimaryServices();
      const discovered: DiscoveredServiceInfo[] = [];

      for (const svc of primaryServices) {
        const chars = await svc.getCharacteristics();
        discovered.push({
          uuid: svc.uuid,
          characteristics: chars.map((c) => ({
            uuid: c.uuid,
            properties: extractProps(c),
          })),
        });
        for (const c of chars) {
          if (c.uuid.toLowerCase() === DEVICE_SPEC.notifyCharUuid) {
            notifyCharRef.current = c;
          }
          if (c.uuid.toLowerCase() === DEVICE_SPEC.writeCharUuid) {
            writeCharRef.current = c;
          }
        }
      }

      setServices(discovered);
      setConnected(true);
      setStatusMessage(`Connected (${discovered.length} services discovered)`);
      appendLog({
        direction: 'SYS',
        characteristic: 'GATT',
        hex: '—',
        byteCount: 0,
        note: `Connected to ${device.name || 'device'} · ${discovered.length} service(s)`,
      });

      if (notifyCharRef.current) {
        notifyCharRef.current.addEventListener('characteristicvaluechanged', handleNotification);
        await notifyCharRef.current.startNotifications();
        setNotifyEnabled(true);
        setStatusMessage('Connected · B001 notifications active');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth connection cancelled or failed.';
      setErrorMessage(msg);
      setStatusMessage('Connection failed');
    }
  }, [appendLog, handleDisconnected, handleNotification]);

  const handleDisconnect = useCallback(() => {
    cancelUploadRef.current = true;
    rejectPendingWaiters('Disconnected by user.');
    const dev = deviceRef.current;
    if (notifyCharRef.current) {
      notifyCharRef.current.removeEventListener('characteristicvaluechanged', handleNotification);
    }
    if (dev) {
      dev.removeEventListener('gattserverdisconnected', handleDisconnected);
      if (dev.gatt?.connected) {
        dev.gatt.disconnect();
      }
    }
    setConnected(false);
    setNotifyEnabled(false);
    notifyCharRef.current = null;
    writeCharRef.current = null;
    setStatusMessage('Disconnected by user');
  }, [handleDisconnected, handleNotification, rejectPendingWaiters]);

  const handleToggleNotify = useCallback(async () => {
    const c = notifyCharRef.current;
    if (!c) {
      setErrorMessage('Characteristic B001 not found on connected device.');
      return;
    }
    try {
      if (notifyEnabled) {
        await c.stopNotifications();
        c.removeEventListener('characteristicvaluechanged', handleNotification);
        setNotifyEnabled(false);
        setStatusMessage('B001 notifications paused');
      } else {
        c.addEventListener('characteristicvaluechanged', handleNotification);
        await c.startNotifications();
        setNotifyEnabled(true);
        setStatusMessage('Connected · B001 notifications active');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to toggle notifications.');
    }
  }, [notifyEnabled, handleNotification]);

  const handleSendRawHex = useCallback(
    async (hex: string, withResponse: boolean) => {
      const c = writeCharRef.current;
      if (!c) throw new Error('Characteristic B002 is not available.');
      const bytes = parseHexString(hex);
      if (!bytes) throw new Error('Invalid hex payload.');
      const buffer = new Uint8Array(bytes);
      if (withResponse) {
        await c.writeValueWithResponse(buffer);
      } else {
        await c.writeValueWithoutResponse(buffer);
      }
      appendLog({
        direction: 'TX',
        characteristic: 'B002',
        hex: bytesToHex(buffer),
        byteCount: buffer.length,
        note: withResponse ? 'Write w/ response' : 'Write w/o response',
      });
    },
    [appendLog]
  );

  const handleImportPacketLines = useCallback(
    (lines: string[]) => {
      lines.forEach((line) => {
        const bytes = parseHexString(line);
        if (bytes) {
          appendLog({
            direction: 'RX',
            characteristic: 'IMPORT',
            hex: bytesToHex(bytes),
            byteCount: bytes.length,
            note: 'Imported from analyzer',
          });
        }
      });
    },
    [appendLog]
  );

  const handleCancelUpload = useCallback(() => {
    cancelUploadRef.current = true;
    rejectPendingWaiters('Upload cancelled by user.');
  }, [rejectPendingWaiters]);

  const handleSendFastText = useCallback(
    async (
      title: string,
      body: string,
      appId = 0x06
    ): Promise<{ ok: boolean; acked: boolean; ms: number; error?: string }> => {
      const writeChar = writeCharRef.current;
      if (!writeChar) {
        return { ok: false, acked: false, ms: 0, error: 'Connect VERVE NEO first.' };
      }
      const started = performance.now();
      try {
        if (notifyCharRef.current && !notifyEnabled) {
          notifyCharRef.current.addEventListener('characteristicvaluechanged', handleNotification);
          await notifyCharRef.current.startNotifications();
          setNotifyEnabled(true);
        }

        const ackPromise = waitForRx(
          (b) => b.length >= 6 && b[0] === 0x00 && b[1] === 0xfc && b[4] === 0x04 && b[5] === 0x6b,
          1800,
          '0x6B notification ACK'
        ).catch(() => null);

        let writes = build0x6BNotificationWrites(title, body, appId, 240);
        try {
          for (const chunk of writes) {
            await writeChar.writeValueWithoutResponse(new Uint8Array(chunk));
          }
        } catch {
          writes = build0x6BNotificationWrites(title, body, appId, 20);
          for (const chunk of writes) {
            await writeChar.writeValueWithoutResponse(new Uint8Array(chunk));
            await new Promise((r) => window.setTimeout(r, 8));
          }
        }

        appendLog({
          direction: 'TX',
          characteristic: 'B002',
          hex: bytesToHex(writes[0]),
          byteCount: writes.reduce((sum, w) => sum + w.length, 0),
          note: `0x6B fast text (appId=0x${appId.toString(16).padStart(2, '0')}): "${title}" / "${body}"`,
        });

        const ackFrame = await ackPromise;
        const ms = Math.round(performance.now() - started);
        return { ok: true, acked: Boolean(ackFrame), ms };
      } catch (err) {
        return {
          ok: false,
          acked: false,
          ms: Math.round(performance.now() - started),
          error: err instanceof Error ? err.message : 'Failed to send 0x6B packet.',
        };
      }
    },
    [appendLog, handleNotification, notifyEnabled, waitForRx]
  );

  const handleBuzzPattern = useCallback(
    async (pulses: number) => {
      const writeChar = writeCharRef.current;
      if (!writeChar) return;
      for (let i = 0; i < pulses; i++) {
        await writeChar.writeValueWithoutResponse(new Uint8Array(WATCH_FACE_COMMANDS.findWatch));
        if (i < pulses - 1) {
          await new Promise((r) => window.setTimeout(r, 900));
        }
      }
      appendLog({
        direction: 'TX',
        characteristic: 'B002',
        hex: bytesToHex(WATCH_FACE_COMMANDS.findWatch),
        byteCount: 20,
        note: `0x0B buzz pattern (${pulses}×)`,
      });
    },
    [appendLog]
  );

  const handlePushHudToWatch = useCallback(async () => {
    const writeChar = writeCharRef.current;
    if (!writeChar) {
      setUploadState({
        active: false,
        currentBlock: 0,
        totalBlocks: 0,
        status: '',
        error: 'Watch is not connected. Connect VERVE NEO first.',
        done: false,
      });
      return;
    }

    cancelUploadRef.current = false;
    const startedAt = performance.now();

    try {
      const canvas = renderHudToCanvas(hud);
      const payload = encodeCanvasToRgb565Payload(canvas);
      const blocks = splitPayloadIntoBlocks(payload);
      const totalBlocks = blocks.length;

      setUploadState({
        active: true,
        currentBlock: 0,
        totalBlocks,
        status: 'Querying dial slot (0x86)...',
        error: null,
        done: false,
      });

      appendLog({
        direction: 'SYS',
        characteristic: 'B002',
        hex: '—',
        byteCount: payload.length,
        note: `Starting 0x83 HUD upload (${payload.length.toLocaleString()} bytes, ${totalBlocks} blocks)`,
      });

      // Ensure B001 notifications are active so we receive ACKs
      if (notifyCharRef.current && !notifyEnabled) {
        notifyCharRef.current.addEventListener('characteristicvaluechanged', handleNotification);
        await notifyCharRef.current.startNotifications();
        setNotifyEnabled(true);
      }

      // Step 1: Query dial slot capacity (0x86) and ACK if the watch replies
      const reply86Promise = waitForRx(
        (b) => b.length >= 6 && b[0] === 0x00 && b[1] === 0xfc && b[4] === 0x01 && b[5] === 0x86,
        1800,
        'dial slot info (0x86)'
      ).catch(() => null);

      await writeChar.writeValueWithoutResponse(new Uint8Array(WATCH_FACE_COMMANDS.slotInfoQuery));
      const reply86 = await reply86Promise;
      if (cancelUploadRef.current) {
        throw new Error('Upload cancelled by user.');
      }
      if (reply86) {
        await writeChar.writeValueWithoutResponse(new Uint8Array(WATCH_FACE_COMMANDS.ack86(reply86[3])));
        await new Promise((r) => window.setTimeout(r, 40));
      }

      // Step 2: Send 0x83 blocks sequentially, waiting for RX ACK 00 FC 00 00 04 83
      let maxWriteBytes = 240;
      const isAck83 = (b: Uint8Array) =>
        b.length >= 6 && b[0] === 0x00 && b[1] === 0xfc && b[4] === 0x04 && b[5] === 0x83;

      for (let i = 0; i < totalBlocks; i++) {
        if (cancelUploadRef.current) {
          throw new Error('Upload cancelled by user.');
        }

        const block = blocks[i];
        setUploadState({
          active: true,
          currentBlock: i + 1,
          totalBlocks,
          status: `Sending block ${i + 1} / ${totalBlocks} (${maxWriteBytes}B writes)...`,
          error: null,
          done: false,
        });

        let blockAcked = false;
        for (let attempt = 0; attempt < 2 && !blockAcked; attempt++) {
          if (cancelUploadRef.current) {
            throw new Error('Upload cancelled by user.');
          }

          let writes = build0x83BlockWrites(block.data, block.offset, maxWriteBytes);
          const ackPromise = waitForRx(isAck83, 4500, `block ${i + 1} ACK (0x83)`);
          let caughtWriteErr: unknown = null;

          try {
            for (let j = 0; j < writes.length; j++) {
              if (cancelUploadRef.current) {
                throw new Error('Upload cancelled by user.');
              }
              try {
                await writeChar.writeValueWithoutResponse(new Uint8Array(writes[j]));
              } catch (writeErr) {
                // Automatic fallback to 20-byte writes if adapter rejects 240-byte ATT writes
                if (j === 0 && maxWriteBytes > 20) {
                  maxWriteBytes = 20;
                  writes = build0x83BlockWrites(block.data, block.offset, 20);
                  appendLog({
                    direction: 'SYS',
                    characteristic: 'B002',
                    hex: '—',
                    byteCount: 20,
                    note: 'Adapter rejected 240B write; switched to 20B chunks',
                  });
                  await writeChar.writeValueWithoutResponse(new Uint8Array(writes[0]));
                } else {
                  throw writeErr;
                }
              }
              if (maxWriteBytes < 240) {
                await new Promise((r) => window.setTimeout(r, 4));
              }
            }
          } catch (err) {
            caughtWriteErr = err;
          }

          if (caughtWriteErr) {
            rejectPendingWaiters('Write aborted.');
            await ackPromise.catch(() => {});
            throw caughtWriteErr;
          }

          try {
            await ackPromise;
            blockAcked = true;
          } catch (ackErr) {
            if (cancelUploadRef.current || attempt === 1) {
              throw ackErr;
            }
            appendLog({
              direction: 'SYS',
              characteristic: 'B002',
              hex: '—',
              byteCount: block.data.length,
              note: `No ACK for block ${i + 1} (offset ${block.offset}); retrying once`,
            });
          }
        }
      }

      // Step 3: Post-upload slot query (0x84) matching CoolWear Pro; incoming reply is auto-ACKed in handleNotification
      if (!cancelUploadRef.current) {
        const reply84Promise = waitForRx(
          (b) => b.length >= 17 && b[0] === 0x00 && b[1] === 0xfc && b[4] === 0x01 && b[5] === 0x84,
          1500,
          'watch-face status (0x84)'
        ).catch(() => null);
        await writeChar.writeValueWithoutResponse(new Uint8Array(WATCH_FACE_COMMANDS.faceSlotQuery));
        const reply84 = await reply84Promise;
        if (reply84) {
          const slot = reply84[10];
          const faceId = `${reply84[14].toString(16).padStart(2, '0')} ${reply84[15].toString(16).padStart(2, '0')} ${reply84[16].toString(16).padStart(2, '0')}`.toUpperCase();
          appendLog({
            direction: 'SYS',
            characteristic: 'B001',
            hex: faceId,
            byteCount: reply84.length,
            note: `0x84 slot status=0x${slot.toString(16).padStart(2, '0').toUpperCase()}, id=${faceId} (ACKed)`,
          });
        }
      }

      const elapsedSec = ((performance.now() - startedAt) / 1000).toFixed(1);
      setUploadState({
        active: false,
        currentBlock: totalBlocks,
        totalBlocks,
        status: `Uploaded ${totalBlocks}/${totalBlocks} blocks in ${elapsedSec}s`,
        error: null,
        done: true,
      });
      appendLog({
        direction: 'SYS',
        characteristic: 'B002',
        hex: '—',
        byteCount: payload.length,
        note: `0x83 HUD upload complete (${totalBlocks}/${totalBlocks} blocks, ${elapsedSec}s)`,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upload failed.';
      setUploadState((prev) => ({
        ...prev,
        active: false,
        status: '',
        error: message,
        done: false,
      }));
      appendLog({
        direction: 'SYS',
        characteristic: 'B002',
        hex: '—',
        byteCount: 0,
        note: `0x83 upload stopped: ${message}`,
      });
    }
  }, [appendLog, handleNotification, hud, notifyEnabled, rejectPendingWaiters, waitForRx]);

  const handleToggleChecklistItem = useCallback((id: string) => {
    setCompletedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }, []);

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 flex flex-col">
      {/* Strict 3-Zone Single-Row Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('hud')}
            className="font-display font-bold text-lg tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Verve Neo Lab
          </button>

          {/* Zone 2: Clean single-line text nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activeTab === item.id
                    ? 'border-[#1D4ED8] text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={connected ? handleDisconnect : handleConnect}
              className={`px-4 py-2 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                connected
                  ? 'bg-slate-100 text-slate-900 border border-slate-300 hover:bg-slate-200'
                  : 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
              }`}
            >
              {connected ? 'Disconnect' : 'Connect Watch'}
            </button>
          </div>
        </div>

        {/* Compact Mobile Tab Strip */}
        <nav className="md:hidden border-t border-slate-100 px-3 flex items-center gap-1 overflow-x-auto bg-white">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`px-3 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                activeTab === item.id
                  ? 'border-[#1D4ED8] text-slate-900'
                  : 'border-transparent text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1240px] w-full mx-auto px-4 sm:px-6 py-8">
        <div className="mb-8">
          <h1 className="font-display font-bold text-2xl sm:text-3xl tracking-tight text-slate-900 text-balance">
            TAGG Verve Neo Motorcycle Navigation Workbench
          </h1>
          <p className="text-sm text-slate-600 mt-1.5 max-w-3xl">
            {DEVICE_SPEC.firmware} · {DEVICE_SPEC.chipset} · {DEVICE_SPEC.displayResolution} · Custom service 0xF618 (B001/B002)
          </p>
        </div>

        {activeTab === 'hud' && (
          <HudSimulator
            hud={hud}
            onChange={setHud}
            onGoToBle={() => setActiveTab('ble')}
            connected={connected}
            uploadState={uploadState}
            onConnect={handleConnect}
            onPushHud={handlePushHudToWatch}
            onCancelUpload={handleCancelUpload}
            onSendFastText={handleSendFastText}
            onBuzzPattern={handleBuzzPattern}
          />
        )}

        {activeTab === 'ble' && (
          <BleWorkbench
            supported={bleSupported}
            connected={connected}
            deviceName={deviceName}
            statusMessage={statusMessage}
            errorMessage={errorMessage}
            notifyEnabled={notifyEnabled}
            services={services}
            packetLog={packetLog}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            onToggleNotify={handleToggleNotify}
            onSendRawHex={handleSendRawHex}
            onClearLog={() => setPacketLog([])}
            onImportPacketLines={handleImportPacketLines}
          />
        )}

        {activeTab === 'bridge' && (
          <AndroidBridge
            hud={hud}
            onApplyTurnToHud={(next) => {
              setHud(next);
              setActiveTab('hud');
            }}
          />
        )}

        {activeTab === 'dossier' && <ProtocolDossier />}

        {activeTab === 'roadmap' && (
          <BuildRoadmap
            completedIds={completedIds}
            onToggleItem={handleToggleChecklistItem}
            hud={hud}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1240px] mx-auto px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>Verve Neo Lab · Verified evidence only; no unconfirmed BLE commands or firmware images included.</span>
          <span className="font-mono">{DEVICE_SPEC.bluetoothName} · {DEVICE_SPEC.macAddress}</span>
        </div>
      </footer>
    </div>
  );
}
