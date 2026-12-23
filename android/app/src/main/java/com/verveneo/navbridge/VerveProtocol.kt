package com.verveneo.navbridge

import android.graphics.Bitmap
import java.util.TimeZone
import java.util.UUID
import kotlin.math.ceil

/**
 * Verified TAGG Verve Neo (FW 252.33.1.8.0) BLE protocol constants & framing.
 * Verified via HCI snoop capture, live BLE logs, and real watch photo confirmation.
 */
object VerveProtocol {
    const val TARGET_DEVICE_NAME = "VERVE NEO"
    const val TARGET_MAC = "08:7C:C8:01:2E:A1"

    val SERVICE_UUID: UUID = UUID.fromString("0000f618-0000-1000-8000-00805f9b34fb")
    val NOTIFY_CHAR_UUID: UUID = UUID.fromString("0000b001-0000-1000-8000-00805f9b34fb")
    val WRITE_CHAR_UUID: UUID = UUID.fromString("0000b002-0000-1000-8000-00805f9b34fb")
    val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

    const val WIDTH = 240
    const val HEIGHT = 280
    private const val BLOCK_DATA_SIZE = 10000

    private val IMAGE_HEADER = byteArrayOf(
        0x00, 0x00, 0x00, 0xD0.toByte(), 0x2F, 0x02, 0xF0.toByte(), 0x00, 0x18, 0x01
    )
    private val BLOCK_SUBHEADER_PREFIX = byteArrayOf(0x02, 0x0A, 0x0D, 0x02, 0x00)

    fun findWatch0x0B(): ByteArray = byteArrayOf(
        0x00, 0xFC.toByte(), 0x00, 0x00, 0x01, 0x0B, 0x00, 0x00, 0x01, 0x00,
        0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    )

    fun keepalive0x6D(): ByteArray = byteArrayOf(
        0x00, 0xFC.toByte(), 0x00, 0x00, 0x01, 0x6D, 0x00, 0x00, 0x01, 0x00,
        0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    )

    fun timeSync0x68(nowEpochSec: Long = System.currentTimeMillis() / 1000L): ByteArray {
        val tzOffsetSec = TimeZone.getDefault().getOffset(nowEpochSec * 1000L) / 1000
        return byteArrayOf(
            0x00, 0xFC.toByte(), 0x00, 0x00, 0x01, 0x68, 0x00, 0x00, 0x09, 0x00,
            (nowEpochSec and 0xFF).toByte(),
            ((nowEpochSec shr 8) and 0xFF).toByte(),
            ((nowEpochSec shr 16) and 0xFF).toByte(),
            ((nowEpochSec shr 24) and 0xFF).toByte(),
            (tzOffsetSec and 0xFF).toByte(),
            ((tzOffsetSec shr 8) and 0xFF).toByte(),
            ((tzOffsetSec shr 16) and 0xFF).toByte(),
            ((tzOffsetSec shr 24) and 0xFF).toByte(),
            0x01, 0x00
        )
    }

    fun slotInfoQuery0x86(): ByteArray = byteArrayOf(
        0x00, 0xFC.toByte(), 0x00, 0x00, 0x01, 0x86.toByte(), 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    )

    fun faceSlotQuery0x84(): ByteArray = byteArrayOf(
        0x00, 0xFC.toByte(), 0x00, 0x00, 0x03, 0x84.toByte(), 0x00, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    )

    fun ack(seq: Int, cmd: Int): ByteArray = byteArrayOf(
        0x00, 0xFC.toByte(), 0x00, (seq and 0xFF).toByte(), 0x04, (cmd and 0xFF).toByte(),
        0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
    )

    /**
     * Verified instant text notification push (cmd 0x6B, ~0.5s ACK, zero flash wear).
     * Decoded from real Facebook notification in btsnoop_hci_202612231304.cfa:
     *   [ts u32 LE] [appId u8] [0x02] [0x01 titleLen titleBytes] [0x02 bodyLen bodyBytes]
     */
    fun notification0x6B(
        title: String,
        body: String,
        appId: Int = 0x06,
        nowEpochSec: Long = System.currentTimeMillis() / 1000L,
        maxWriteBytes: Int = 240
    ): List<ByteArray> {
        val titleBytes = truncateUtf8(title.ifBlank { "Nav" }, 40)
        val bodyBytes = truncateUtf8(body.ifBlank { " " }, 120)
        val payloadLen = 4 + 1 + 1 + 2 + titleBytes.size + 2 + bodyBytes.size
        val payload = ByteArray(payloadLen)
        var p = 0
        payload[p++] = (nowEpochSec and 0xFF).toByte()
        payload[p++] = ((nowEpochSec shr 8) and 0xFF).toByte()
        payload[p++] = ((nowEpochSec shr 16) and 0xFF).toByte()
        payload[p++] = ((nowEpochSec shr 24) and 0xFF).toByte()
        payload[p++] = (appId and 0xFF).toByte()
        payload[p++] = 0x02
        payload[p++] = 0x01
        payload[p++] = titleBytes.size.toByte()
        System.arraycopy(titleBytes, 0, payload, p, titleBytes.size); p += titleBytes.size
        payload[p++] = 0x02
        payload[p++] = bodyBytes.size.toByte()
        System.arraycopy(bodyBytes, 0, payload, p, bodyBytes.size)

        val remaining = maxOf(0, payload.size - 10)
        val extraFrames = ceil(remaining / 19.0).toInt()
        val totalFrames = 1 + extraFrames
        val frames = ArrayList<ByteArray>(totalFrames)

        val f0 = ByteArray(20)
        f0[0] = 0x00
        f0[1] = 0xFC.toByte()
        f0[2] = minOf(extraFrames, 0xFF).toByte()
        f0[3] = 0x00
        f0[4] = 0x01
        f0[5] = 0x6B
        f0[6] = 0x00
        f0[7] = 0x00
        f0[8] = (payload.size and 0xFF).toByte()
        f0[9] = ((payload.size shr 8) and 0xFF).toByte()
        System.arraycopy(payload, 0, f0, 10, minOf(10, payload.size))
        frames.add(f0)

        var cursor = 10
        for (i in 1 until totalFrames) {
            val f = ByteArray(20)
            f[0] = minOf(i, 0xFE).toByte()
            val count = minOf(19, payload.size - cursor)
            if (count > 0) {
                System.arraycopy(payload, cursor, f, 1, count)
                cursor += count
            }
            frames.add(f)
        }

        val perWrite = maxOf(1, maxWriteBytes / 20)
        val writes = ArrayList<ByteArray>()
        var idx = 0
        while (idx < frames.size) {
            val chunkCount = minOf(perWrite, frames.size - idx)
            val combined = ByteArray(chunkCount * 20)
            for (j in 0 until chunkCount) {
                System.arraycopy(frames[idx + j], 0, combined, j * 20, 20)
            }
            writes.add(combined)
            idx += chunkCount
        }
        return writes
    }

    private fun truncateUtf8(input: String, maxBytes: Int): ByteArray {
        val raw = input.toByteArray(Charsets.UTF_8)
        if (raw.size <= maxBytes) return raw
        var end = maxBytes
        while (end > 0 && (raw[end].toInt() and 0xC0) == 0x80) {
            end--
        }
        return raw.copyOfRange(0, end)
    }

    fun encodeBitmapToBgr565Payload(bitmap: Bitmap): ByteArray {
        val scaled = if (bitmap.width == WIDTH && bitmap.height == HEIGHT) {
            bitmap
        } else {
            Bitmap.createScaledBitmap(bitmap, WIDTH, HEIGHT, true)
        }
        val pixels = IntArray(WIDTH * HEIGHT)
        scaled.getPixels(pixels, 0, WIDTH, 0, 0, WIDTH, HEIGHT)
        val out = ByteArray(IMAGE_HEADER.size + WIDTH * HEIGHT * 2)
        System.arraycopy(IMAGE_HEADER, 0, out, 0, IMAGE_HEADER.size)
        var p = IMAGE_HEADER.size
        for (color in pixels) {
            val r5 = ((color shr 16) and 0xFF) shr 3
            val g6 = ((color shr 8) and 0xFF) shr 2
            val b5 = (color and 0xFF) shr 3
            // Panel expects big-endian BGR565 (R/B swapped — verified on real watch photo)
            val bgr565 = (b5 shl 11) or (g6 shl 5) or r5
            out[p++] = ((bgr565 shr 8) and 0xFF).toByte()
            out[p++] = (bgr565 and 0xFF).toByte()
        }
        return out
    }

    fun splitPayloadIntoBlocks(payload: ByteArray): List<Pair<Int, ByteArray>> {
        val blocks = ArrayList<Pair<Int, ByteArray>>()
        var offset = 0
        while (offset < payload.size) {
            val end = minOf(offset + BLOCK_DATA_SIZE, payload.size)
            blocks.add(offset to payload.copyOfRange(offset, end))
            offset += BLOCK_DATA_SIZE
        }
        return blocks
    }

    fun build0x83BlockWrites(blockData: ByteArray, offset: Int, maxWriteBytes: Int = 240): List<ByteArray> {
        val payloadLen = BLOCK_SUBHEADER_PREFIX.size + 4 + blockData.size
        val body = ByteArray(payloadLen)
        System.arraycopy(BLOCK_SUBHEADER_PREFIX, 0, body, 0, BLOCK_SUBHEADER_PREFIX.size)
        body[5] = (offset and 0xFF).toByte()
        body[6] = ((offset shr 8) and 0xFF).toByte()
        body[7] = ((offset shr 16) and 0xFF).toByte()
        body[8] = ((offset shr 24) and 0xFF).toByte()
        System.arraycopy(blockData, 0, body, 9, blockData.size)

        val remaining = maxOf(0, body.size - 10)
        val extraFrames = ceil(remaining / 19.0).toInt()
        val headerExtraByte = minOf(extraFrames, 0xFF).toByte()
        val totalSubFrames = 1 + extraFrames

        val frames = ArrayList<ByteArray>(totalSubFrames)
        val f0 = ByteArray(20)
        f0[0] = 0x00
        f0[1] = 0xFC.toByte()
        f0[2] = headerExtraByte
        f0[3] = 0x00
        f0[4] = 0x01
        f0[5] = 0x83.toByte()
        f0[6] = 0x00
        f0[7] = 0x00
        f0[8] = (payloadLen and 0xFF).toByte()
        f0[9] = ((payloadLen shr 8) and 0xFF).toByte()
        System.arraycopy(body, 0, f0, 10, minOf(10, body.size))
        frames.add(f0)

        var cursor = 10
        for (i in 1 until totalSubFrames) {
            val f = ByteArray(20)
            val isLast = i == totalSubFrames - 1
            f[0] = when {
                extraFrames > 0xFF && isLast -> 0xFF.toByte()
                i >= 0xFE -> 0xFE.toByte()
                else -> i.toByte()
            }
            val count = minOf(19, body.size - cursor)
            if (count > 0) {
                System.arraycopy(body, cursor, f, 1, count)
                cursor += count
            }
            frames.add(f)
        }

        val perWrite = maxOf(1, maxWriteBytes / 20)
        val writes = ArrayList<ByteArray>()
        var idx = 0
        while (idx < frames.size) {
            val chunkCount = minOf(perWrite, frames.size - idx)
            val combined = ByteArray(chunkCount * 20)
            for (j in 0 until chunkCount) {
                System.arraycopy(frames[idx + j], 0, combined, j * 20, 20)
            }
            writes.add(combined)
            idx += chunkCount
        }
        return writes
    }
}
