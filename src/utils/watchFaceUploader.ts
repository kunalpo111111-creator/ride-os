/**
 * Verified TAGG Verve Neo (FW 252.33.1.8.0) custom watch-face uploader (cmd 0x83).
 *
 * Byte layout verified directly from btsnoop_hci_202612222211.cfa:
 *   - Image payload total: 10-byte image header + 240 * 280 * 2 (134,400) bytes RGB565 BE = 134,410 bytes
 *   - Image header (bytes 0..9): 00 00 00 D0 2F 02 F0 00 18 01 (width=0x00F0=240 LE, height=0x0118=280 LE)
 *   - Transfer chunks: 10,000 image bytes per 0x83 block (14 blocks: offsets 0, 10000, ..., 130000)
 *   - Each 0x83 block sub-header (9 bytes): 02 0A 0D 02 00 [offset u32 LE]
 *   - Block length field (u16 LE): 9 + chunk.length (10,009 = 0x2719 for full blocks, 4,419 = 0x1143 for final block)
 *   - Framed into 20-byte sub-frames:
 *       sub-frame 0: [00 FC] [extraChunks] [00] [01] [83] [00 00] [lenLo lenHi] [9B sub-header] [1st data byte]
 *       sub-frame k: [index byte] [19 data bytes, zero-padded on final frame]
 *         index byte: 01..FD, capped at FE for >=254, FF on final sub-frame of full block (or E9 on 4,419B block)
 *   - Sub-frames packed into up to 240-byte BLE writes (12 x 20B) over B002 (0x0010), waiting for RX ACK 00 FC 00 00 04 83.
 */

const BLOCK_DATA_SIZE = 10000;
const WIDTH = 240;
const HEIGHT = 280;

// Exact 10-byte header observed at offset 0 of CoolWear Pro's 0x83 upload
const IMAGE_HEADER = new Uint8Array([0x00, 0x00, 0x00, 0xd0, 0x2f, 0x02, 0xf0, 0x00, 0x18, 0x01]);

// Exact 5-byte sub-header prefix observed on every 0x83 block
const BLOCK_SUBHEADER_PREFIX = new Uint8Array([0x02, 0x0a, 0x0d, 0x02, 0x00]);

export function encodeCanvasToRgb565Payload(canvas: HTMLCanvasElement): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  const img = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;

  const pixelBytes = WIDTH * HEIGHT * 2;
  const out = new Uint8Array(IMAGE_HEADER.length + pixelBytes);
  out.set(IMAGE_HEADER, 0);

  let p = IMAGE_HEADER.length;
  for (let i = 0; i < img.length; i += 4) {
    const r = img[i];
    const g = img[i + 1];
    const b = img[i + 2];
    const r5 = (r >> 3) & 0x1f;
    const g6 = (g >> 2) & 0x3f;
    const b5 = (b >> 3) & 0x1f;
    // Watch panel expects big-endian BGR565 (R/B swapped — verified on real watch photo: #FBBF24 rendered cyan in RGB565)
    const bgr565 = (b5 << 11) | (g6 << 5) | r5;
    out[p++] = (bgr565 >> 8) & 0xff;
    out[p++] = bgr565 & 0xff;
  }
  return out;
}

export function build0x83BlockWrites(
  blockData: Uint8Array,
  offset: number,
  maxWriteBytes = 240
): Uint8Array[] {
  const payloadLen = BLOCK_SUBHEADER_PREFIX.length + 4 + blockData.length;
  const body = new Uint8Array(payloadLen);
  body.set(BLOCK_SUBHEADER_PREFIX, 0);
  body[5] = offset & 0xff;
  body[6] = (offset >> 8) & 0xff;
  body[7] = (offset >> 16) & 0xff;
  body[8] = (offset >> 24) & 0xff;
  body.set(blockData, 9);

  // First sub-frame carries 10 bytes of body (9B sub-header + 1B data)
  const remaining = Math.max(0, body.length - 10);
  const extraFrames = Math.ceil(remaining / 19);
  const headerExtraByte = extraFrames > 0xff ? 0xff : extraFrames;

  const totalSubFrames = 1 + extraFrames;
  const frames: Uint8Array[] = [];

  // Sub-frame 0
  const f0 = new Uint8Array(20);
  f0[0] = 0x00;
  f0[1] = 0xfc;
  f0[2] = headerExtraByte;
  f0[3] = 0x00;
  f0[4] = 0x01;
  f0[5] = 0x83;
  f0[6] = 0x00;
  f0[7] = 0x00;
  f0[8] = payloadLen & 0xff;
  f0[9] = (payloadLen >> 8) & 0xff;
  f0.set(body.subarray(0, Math.min(10, body.length)), 10);
  frames.push(f0);

  // Continuation sub-frames
  let cursor = 10;
  for (let i = 1; i < totalSubFrames; i++) {
    const f = new Uint8Array(20);
    const isLast = i === totalSubFrames - 1;
    if (extraFrames > 0xff && isLast) {
      f[0] = 0xff;
    } else if (i >= 0xfe) {
      f[0] = 0xfe;
    } else {
      f[0] = i;
    }
    const slice = body.subarray(cursor, Math.min(cursor + 19, body.length));
    f.set(slice, 1);
    cursor += slice.length;
    frames.push(f);
  }

  // Group 20-byte sub-frames into MTU-sized BLE writes (default 12 x 20B = 240B)
  const perWrite = Math.max(1, Math.floor(maxWriteBytes / 20));
  const writes: Uint8Array[] = [];
  for (let i = 0; i < frames.length; i += perWrite) {
    const chunk = frames.slice(i, i + perWrite);
    const combined = new Uint8Array(chunk.length * 20);
    for (let j = 0; j < chunk.length; j++) {
      combined.set(chunk[j], j * 20);
    }
    writes.push(combined);
  }

  return writes;
}

export function splitPayloadIntoBlocks(payload: Uint8Array): { offset: number; data: Uint8Array }[] {
  const blocks: { offset: number; data: Uint8Array }[] = [];
  for (let offset = 0; offset < payload.length; offset += BLOCK_DATA_SIZE) {
    blocks.push({
      offset,
      data: payload.subarray(offset, Math.min(offset + BLOCK_DATA_SIZE, payload.length)),
    });
  }
  return blocks;
}

export const WATCH_FACE_COMMANDS = {
  slotInfoQuery: new Uint8Array([
    0x00, 0xfc, 0x00, 0x00, 0x01, 0x86, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]),
  faceSlotQuery: new Uint8Array([
    0x00, 0xfc, 0x00, 0x00, 0x03, 0x84, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]),
  ack86: (seq: number) =>
    new Uint8Array([
      0x00, 0xfc, 0x00, seq & 0xff, 0x04, 0x86, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]),
  ack84: (seq: number) =>
    new Uint8Array([
      0x00, 0xfc, 0x00, seq & 0xff, 0x04, 0x84, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ]),
  findWatch: new Uint8Array([
    0x00, 0xfc, 0x00, 0x00, 0x01, 0x0b, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  ]),
};

function truncateUtf8(input: string, maxBytes: number): Uint8Array {
  const enc = new TextEncoder();
  const raw = enc.encode(input);
  if (raw.length <= maxBytes) return raw;
  let end = maxBytes;
  while (end > 0 && (raw[end] & 0xc0) === 0x80) end--;
  return raw.subarray(0, end);
}

/**
 * Verified instant text notification push (cmd 0x6B, ~0.5s ACK, zero flash wear).
 * Byte layout verified from Facebook alert in btsnoop_hci_202612231304.cfa:
 *   [ts u32 LE] [appId u8] [0x02] [0x01 titleLen titleUTF8] [0x02 bodyLen bodyUTF8]
 */
export function build0x6BNotificationWrites(
  title: string,
  body: string,
  appId = 0x06,
  maxWriteBytes = 240,
  nowEpochSec = Math.floor(Date.now() / 1000)
): Uint8Array[] {
  const titleBytes = truncateUtf8(title.trim() || 'Nav', 40);
  const bodyBytes = truncateUtf8(body.trim() || ' ', 120);
  const payloadLen = 4 + 1 + 1 + 2 + titleBytes.length + 2 + bodyBytes.length;
  const payload = new Uint8Array(payloadLen);
  let p = 0;
  payload[p++] = nowEpochSec & 0xff;
  payload[p++] = (nowEpochSec >> 8) & 0xff;
  payload[p++] = (nowEpochSec >> 16) & 0xff;
  payload[p++] = (nowEpochSec >> 24) & 0xff;
  payload[p++] = appId & 0xff;
  payload[p++] = 0x02;
  payload[p++] = 0x01;
  payload[p++] = titleBytes.length;
  payload.set(titleBytes, p);
  p += titleBytes.length;
  payload[p++] = 0x02;
  payload[p++] = bodyBytes.length;
  payload.set(bodyBytes, p);

  const remaining = Math.max(0, payload.length - 10);
  const extraFrames = Math.ceil(remaining / 19);
  const totalFrames = 1 + extraFrames;
  const frames: Uint8Array[] = [];

  const f0 = new Uint8Array(20);
  f0[0] = 0x00;
  f0[1] = 0xfc;
  f0[2] = Math.min(extraFrames, 0xff);
  f0[3] = 0x00;
  f0[4] = 0x01;
  f0[5] = 0x6b;
  f0[6] = 0x00;
  f0[7] = 0x00;
  f0[8] = payload.length & 0xff;
  f0[9] = (payload.length >> 8) & 0xff;
  f0.set(payload.subarray(0, Math.min(10, payload.length)), 10);
  frames.push(f0);

  let cursor = 10;
  for (let i = 1; i < totalFrames; i++) {
    const f = new Uint8Array(20);
    f[0] = Math.min(i, 0xfe);
    const slice = payload.subarray(cursor, Math.min(cursor + 19, payload.length));
    f.set(slice, 1);
    cursor += slice.length;
    frames.push(f);
  }

  const perWrite = Math.max(1, Math.floor(maxWriteBytes / 20));
  const writes: Uint8Array[] = [];
  for (let i = 0; i < frames.length; i += perWrite) {
    const chunk = frames.slice(i, i + perWrite);
    const combined = new Uint8Array(chunk.length * 20);
    for (let j = 0; j < chunk.length; j++) {
      combined.set(chunk[j], j * 20);
    }
    writes.push(combined);
  }
  return writes;
}

