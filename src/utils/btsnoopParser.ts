import { bytesToAscii, bytesToHex } from './formatters';

export interface ParsedSnoopEvent {
  index: number;
  timeLocal: string;
  timeIso: string;
  direction: 'TX' | 'RX' | 'EVT';
  kind: 'write_req' | 'write_cmd' | 'notify' | 'indicate' | 'disconnect';
  handle: string;
  uuidHint?: string;
  byteCount: number;
  hex: string;
  ascii: string;
  note?: string;
}

export interface BtsnoopParseResult {
  sourceFileName: string;
  totalRecords: number;
  attEvents: ParsedSnoopEvent[];
  disconnectEvents: ParsedSnoopEvent[];
  handleMap: Record<string, string>;
  has00FC: boolean;
  warnings: string[];
}

const DISCONNECT_REASONS: Record<number, string> = {
  0x05: 'Authentication Failure',
  0x08: 'Connection Timeout (supervision timeout)',
  0x13: 'Remote User Terminated Connection (watch hung up)',
  0x14: 'Remote Terminated — Low Resources',
  0x15: 'Remote Terminated — Power Off',
  0x16: 'Connection Terminated by Local Host (phone hung up)',
  0x22: 'LL/LMP Response Timeout',
  0x28: 'Instant Passed',
  0x3d: 'MIC Failure',
  0x3e: 'Connection Failed to be Established',
};

// Microseconds between 0000-01-01T00:00:00Z and 1970-01-01T00:00:00Z
const BTSNOOP_EPOCH_DIFF_US = 0x00dcddb30f2f8000n;

function formatLocalTime(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const mss = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${mss}`;
}

function formatUuid128LittleEndian(bytes: Uint8Array): string {
  const hex = (b: number) => b.toString(16).padStart(2, '0');
  const rev = Array.from(bytes).reverse().map(hex).join('');
  return `${rev.slice(0, 8)}-${rev.slice(8, 12)}-${rev.slice(12, 16)}-${rev.slice(16, 20)}-${rev.slice(20)}`;
}

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress ZIP files. Extract btsnoop_hci.log manually and upload the .log file.');
  }
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export async function extractBtsnoopFromZip(fileBuffer: ArrayBuffer): Promise<{
  entryName: string;
  data: Uint8Array;
  availableLogs: string[];
}> {
  const view = new DataView(fileBuffer);
  const bytes = new Uint8Array(fileBuffer);
  const len = bytes.length;

  // Locate End of Central Directory (0x06054b50)
  const minOffset = Math.max(0, len - 65557);
  let eocdOffset = -1;
  for (let i = len - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Could not find ZIP directory header. Make sure the file is a valid verve_neo_capture.zip.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');

  interface ZipEntry {
    name: string;
    method: number;
    compSize: number;
    localHeaderOffset: number;
  }

  const candidates: ZipEntry[] = [];
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (ptr + 46 > len) break;
    if (view.getUint32(ptr, true) !== 0x02014b50) break;

    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    const lower = name.toLowerCase();
    if (
      lower.includes('btsnoop') ||
      lower.includes('bt_hci') ||
      lower.includes('bluetooth/logs/')
    ) {
      candidates.push({ name, method, compSize, localHeaderOffset });
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      'No Bluetooth HCI snoop log (btsnoop_hci.log or BT_HCI_*.cfa.curf) was found inside this bugreport ZIP. On Android 15, verify Developer options → Enable Bluetooth HCI snoop log is set to "Enabled", toggle Bluetooth off/on, perform an action in CoolWear Pro, and pull a fresh bugreport.'
    );
  }

  // Prefer active btsnoop_hci.log or MediaTek BT_HCI_*.cfa.curf
  candidates.sort((a, b) => {
    const score = (n: string) => {
      const l = n.toLowerCase();
      if (l.endsWith('btsnoop_hci.log')) return 0;
      if (l.includes('bt_hci') && (l.endsWith('.cfa.curf') || l.endsWith('.cfa'))) return 1;
      if (l.includes('btsnoop_hci.log')) return 2;
      if (l.includes('btsnoop')) return 3;
      if (l.includes('bt_hci')) return 4;
      return 5;
    };
    return score(a.name) - score(b.name);
  });

  const target = candidates[0];
  const lh = target.localHeaderOffset;
  if (lh + 30 > len || view.getUint32(lh, true) !== 0x04034b50) {
    throw new Error(`Invalid local file header for ${target.name}.`);
  }
  const lhNameLen = view.getUint16(lh + 26, true);
  const lhExtraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + lhNameLen + lhExtraLen;
  const compressed = bytes.subarray(dataStart, dataStart + target.compSize);

  let data: Uint8Array;
  if (target.method === 0) {
    data = compressed;
  } else if (target.method === 8) {
    data = await decompressDeflateRaw(compressed);
  } else {
    throw new Error(`Unsupported ZIP compression method (${target.method}) for ${target.name}.`);
  }

  return {
    entryName: target.name,
    data,
    availableLogs: candidates.map((c) => c.name),
  };
}

export function parseBtsnoopBuffer(data: Uint8Array, sourceFileName: string): BtsnoopParseResult {
  const warnings: string[] = [];
  const handleMap: Record<string, string> = {};
  const attEvents: ParsedSnoopEvent[] = [];
  const disconnectEvents: ParsedSnoopEvent[] = [];

  if (data.length < 16) {
    throw new Error('File is too small to be a valid btsnoop log.');
  }

  const magic = String.fromCharCode(...data.subarray(0, 7));
  if (magic !== 'btsnoop' || data[7] !== 0) {
    throw new Error('Selected file does not have a valid btsnoop header.');
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const datalink = view.getUint32(12, false);
  if (datalink !== 1002 && datalink !== 1001) {
    warnings.push(`Unexpected btsnoop datalink type ${datalink} (expected 1002 H4 UART).`);
  }

  let ptr = 16;
  let totalRecords = 0;
  let has00FC = false;

  // Map ATT value handle -> UUID string when discovered via Read By Type Response
  const handleUuid = new Map<number, string>();

  const formatHandle = (h: number) => `0x${h.toString(16).padStart(4, '0').toUpperCase()}`;

  // Simple L2CAP reassembly buffer per direction + connHandle
  const aclReasm = new Map<string, { expectedLen: number; chunks: number[]; direction: 'TX' | 'RX'; tsMs: number }>();

  const processAttPayload = (att: Uint8Array, direction: 'TX' | 'RX', tsMs: number) => {
    if (att.length === 0) return;
    const opcode = att[0];

    // Characteristic Declaration Read By Type Response (0x09)
    if (opcode === 0x09 && att.length >= 2) {
      const pairLen = att[1];
      if (pairLen === 7 || pairLen === 21) {
        for (let i = 2; i + pairLen <= att.length; i += pairLen) {
          const valHandle = att[i + 3] | (att[i + 4] << 8);
          let uuid = '';
          if (pairLen === 7) {
            const u16 = att[i + 5] | (att[i + 6] << 8);
            uuid = u16.toString(16).padStart(4, '0').toUpperCase();
          } else {
            uuid = formatUuid128LittleEndian(att.subarray(i + 5, i + 21)).toUpperCase();
          }
          handleUuid.set(valHandle, uuid);
          handleMap[formatHandle(valHandle)] = uuid;
        }
      }
      return;
    }

    let kind: ParsedSnoopEvent['kind'] | null = null;
    if (opcode === 0x12) kind = 'write_req';
    else if (opcode === 0x52) kind = 'write_cmd';
    else if (opcode === 0x1b) kind = 'notify';
    else if (opcode === 0x1d) kind = 'indicate';

    if (!kind || att.length < 3) return;

    const handleNum = att[1] | (att[2] << 8);
    const handleStr = formatHandle(handleNum);
    const payload = att.subarray(3);
    const hex = bytesToHex(payload);
    if (hex.startsWith('00 FC')) has00FC = true;

    const uuidHint = handleUuid.get(handleNum);
    const noteParts: string[] = [];
    if (uuidHint) {
      if (uuidHint.includes('B001')) noteParts.push('B001');
      else if (uuidHint.includes('B002')) noteParts.push('B002');
      else noteParts.push(uuidHint.slice(0, 8));
    }
    if (hex.startsWith('00 FC')) noteParts.push('00 FC prefix');

    attEvents.push({
      index: attEvents.length + 1,
      timeLocal: formatLocalTime(tsMs),
      timeIso: new Date(tsMs).toISOString(),
      direction,
      kind,
      handle: handleStr,
      uuidHint,
      byteCount: payload.length,
      hex,
      ascii: bytesToAscii(payload),
      note: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
    });
  };

  while (ptr + 24 <= data.length) {
    const origLen = view.getUint32(ptr, false);
    const inclLen = view.getUint32(ptr + 4, false);
    const flags = view.getUint32(ptr + 8, false);
    const tsUs = view.getBigUint64(ptr + 16, false);
    ptr += 24;

    if (ptr + inclLen > data.length) break;
    const pkt = data.subarray(ptr, ptr + inclLen);
    ptr += inclLen;
    totalRecords++;

    if (origLen === 0 || pkt.length < 1) continue;

    const isReceived = (flags & 1) === 1;
    const direction: 'TX' | 'RX' = isReceived ? 'RX' : 'TX';
    const tsMs = Number((tsUs - BTSNOOP_EPOCH_DIFF_US) / 1000n);

    const h4Type = pkt[0];

    // HCI Event Packet (0x04)
    if (h4Type === 0x04 && pkt.length >= 3) {
      const evtCode = pkt[1];
      const paramLen = pkt[2];
      // Disconnection Complete (0x05)
      if (evtCode === 0x05 && paramLen >= 4 && pkt.length >= 7) {
        const status = pkt[3];
        const connHandle = pkt[4] | (pkt[5] << 8);
        const reason = pkt[6];
        const reasonText =
          DISCONNECT_REASONS[reason] || `Bluetooth reason 0x${reason.toString(16).padStart(2, '0').toUpperCase()}`;
        disconnectEvents.push({
          index: disconnectEvents.length + 1,
          timeLocal: formatLocalTime(tsMs),
          timeIso: new Date(tsMs).toISOString(),
          direction: 'EVT',
          kind: 'disconnect',
          handle: formatHandle(connHandle),
          byteCount: 1,
          hex: `0x${reason.toString(16).padStart(2, '0').toUpperCase()}`,
          ascii: '',
          note: `Status 0x${status.toString(16).padStart(2, '0')} · ${reasonText}`,
        });
      }
      continue;
    }

    // HCI ACL Data Packet (0x02)
    if (h4Type === 0x02 && pkt.length >= 5) {
      const handleAndFlags = pkt[1] | (pkt[2] << 8);
      const connHandle = handleAndFlags & 0x0fff;
      const pbFlag = (handleAndFlags >> 12) & 0x03;
      const aclData = pkt.subarray(5);
      const key = `${direction}-${connHandle}`;

      if (pbFlag === 0x00 || pbFlag === 0x02) {
        if (aclData.length < 4) continue;
        const l2capLen = aclData[0] | (aclData[1] << 8);
        const cid = aclData[2] | (aclData[3] << 8);
        if (cid !== 0x0004) {
          aclReasm.delete(key);
          continue;
        }
        const payload = aclData.subarray(4);
        if (payload.length >= l2capLen) {
          aclReasm.delete(key);
          processAttPayload(payload.subarray(0, l2capLen), direction, tsMs);
        } else {
          aclReasm.set(key, {
            expectedLen: l2capLen,
            chunks: Array.from(payload),
            direction,
            tsMs,
          });
        }
      } else if (pbFlag === 0x01) {
        const pending = aclReasm.get(key);
        if (!pending) continue;
        for (const b of aclData) pending.chunks.push(b);
        if (pending.chunks.length >= pending.expectedLen) {
          const assembled = new Uint8Array(pending.chunks.slice(0, pending.expectedLen));
          aclReasm.delete(key);
          processAttPayload(assembled, pending.direction, pending.tsMs);
        }
      }
    }
  }

  return {
    sourceFileName,
    totalRecords,
    attEvents,
    disconnectEvents,
    handleMap,
    has00FC,
    warnings,
  };
}

export async function parseCaptureFile(file: File): Promise<BtsnoopParseResult> {
  const buf = await file.arrayBuffer();
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.zip')) {
    const extracted = await extractBtsnoopFromZip(buf);
    const result = parseBtsnoopBuffer(extracted.data, extracted.entryName);
    if (extracted.availableLogs.length > 1) {
      result.warnings.push(
        `ZIP contained ${extracted.availableLogs.length} log file(s); parsed ${extracted.entryName}.`
      );
    }
    return result;
  }

  return parseBtsnoopBuffer(new Uint8Array(buf), file.name);
}
