import { HudState } from '../types';
import { ZipFileEntry } from './zipBuilder';

export interface BridgeConfig {
  cooldownSeconds: number;
  vibrateOnTurn: boolean;
  vibrateDistanceMeters: number;
  turnThresholdsMeters: number[];
}

export function generateAndroidProjectEntries(hud: HudState, cfg: BridgeConfig): ZipFileEntry[] {
  const clockZone = hud.clockZone ?? 'none';
  const theme = hud.theme;
  const density = hud.density;
  const unit = hud.unit;
  const minCooldownMs = Math.max(8, cfg.cooldownSeconds) * 1000;
  const root = 'VerveNeoNavBridge';

  return [
    {
      path: `${root}/settings.gradle.kts`,
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "VerveNeoNavBridge"
include(":app")
`,
    },
    {
      path: `${root}/build.gradle.kts`,
      content: `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "1.9.24" apply false
}
`,
    },
    {
      path: `${root}/gradle.properties`,
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
android.suppressUnsupportedCompileSdk=35
kotlin.code.style=official
`,
    },
    {
      path: `${root}/gradle/wrapper/gradle-wrapper.properties`,
      content: `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-8.7-bin.zip
networkTimeout=10000
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`,
    },
    {
      path: `${root}/app/build.gradle.kts`,
      content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.verveneo.navbridge"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.verveneo.navbridge"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
}
`,
    },
    {
      path: `${root}/app/src/main/AndroidManifest.xml`,
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-feature android:name="android.hardware.bluetooth_le" android:required="true" />

    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <application
        android:allowBackup="false"
        android:label="Verve Neo Nav"
        android:supportsRtl="true"
        android:theme="@style/Theme.Material3.DayNight.NoActionBar">

        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <service
            android:name=".VerveBleService"
            android:exported="false"
            android:foregroundServiceType="connectedDevice" />

        <service
            android:name=".NavNotificationListener"
            android:exported="true"
            android:label="Verve Neo Maps Reader"
            android:permission="android.permission.BIND_NOTIFICATION_LISTENER_SERVICE">
            <intent-filter>
                <action android:name="android.service.notification.NotificationListenerService" />
            </intent-filter>
        </service>
    </application>
</manifest>
`,
    },
    {
      path: `${root}/app/src/main/java/com/verveneo/navbridge/NavModels.kt`,
      content: `package com.verveneo.navbridge

enum class ManeuverType {
    STRAIGHT,
    SLIGHT_LEFT,
    LEFT,
    SHARP_LEFT,
    SLIGHT_RIGHT,
    RIGHT,
    SHARP_RIGHT,
    U_TURN_LEFT,
    U_TURN_RIGHT,
    ROUNDABOUT,
    ARRIVE
}

data class NavState(
    val maneuver: ManeuverType = ManeuverType.RIGHT,
    val instruction: String = "Turn right",
    val distanceMeters: Int = 250,
    val roadName: String = "MG Road",
    val remainingKm: Double = 4.2,
    val eta: String = "--:--"
)

data class HudPrefs(
    val nightTheme: Boolean = ${theme === 'night'},
    val glanceMode: Boolean = ${density === 'glance'},
    val useMph: Boolean = ${unit === 'mph'},
    val clockZone: String = "${clockZone}",
    val vibrateOnTurn: Boolean = ${cfg.vibrateOnTurn},
    val vibrateDistanceMeters: Int = ${cfg.vibrateDistanceMeters},
    val minCooldownMs: Long = ${minCooldownMs}L
)
`,
    },
    {
      path: `${root}/app/src/main/java/com/verveneo/navbridge/VerveProtocol.kt`,
      content: `package com.verveneo.navbridge

import android.graphics.Bitmap
import java.util.TimeZone
import java.util.UUID
import kotlin.math.ceil

/**
 * Verified TAGG Verve Neo (FW 252.33.1.8.0) BLE protocol constants & framing.
 * Verified via HCI snoop capture and live hardware testing on VERVE NEO.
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

    fun encodeBitmapToRgb565Payload(bitmap: Bitmap): ByteArray {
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
`,
    },
    {
      path: `${root}/app/src/main/java/com/verveneo/navbridge/HudRenderer.kt`,
      content: `package com.verveneo.navbridge

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Draws the 240x280 motorcycle HUD (no speed — oversized turn arrow & distance).
 * Respects Top / Bottom / None clock safe zones so the watch's built-in time won't overlap.
 */
object HudRenderer {
    fun formatDistance(meters: Int, useMph: Boolean): String {
        if (useMph) {
            val feet = meters * 3.28084
            return if (feet >= 1000) {
                String.format(Locale.US, "%.1f mi", meters / 1609.344)
            } else {
                val rounded = maxOf(10, (feet / 10.0).roundToInt() * 10)
                "$rounded ft"
            }
        }
        return if (meters >= 1000) {
            String.format(Locale.US, "%.1f km", meters / 1000.0)
        } else {
            val rounded = maxOf(10, (meters / 10.0).roundToInt() * 10)
            "$rounded m"
        }
    }

    private fun formatRemaining(km: Double, useMph: Boolean): String {
        return if (useMph) {
            String.format(Locale.US, "%.1f mi", km * 0.621371)
        } else {
            String.format(Locale.US, "%.1f km", km)
        }
    }

    fun render(state: NavState, prefs: HudPrefs): Bitmap {
        val w = VerveProtocol.WIDTH
        val h = VerveProtocol.HEIGHT
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)

        val bg = if (prefs.nightTheme) Color.BLACK else Color.WHITE
        val fg = if (prefs.nightTheme) Color.WHITE else Color.parseColor("#0F172A")
        val muted = if (prefs.nightTheme) Color.parseColor("#94A3B8") else Color.parseColor("#475569")
        val surface = if (prefs.nightTheme) Color.parseColor("#0F172A") else Color.parseColor("#F1F5F9")
        val divider = if (prefs.nightTheme) Color.parseColor("#1E293B") else Color.parseColor("#E2E8F0")
        val arrowColor = if (state.maneuver == ManeuverType.ARRIVE) {
            Color.parseColor(if (prefs.nightTheme) "#34D399" else "#059669")
        } else {
            Color.parseColor(if (prefs.nightTheme) "#FBBF24" else "#D97706")
        }

        canvas.drawColor(bg)

        val distText = formatDistance(state.distanceMeters, prefs.useMph)
        val roadText = state.roadName.ifBlank { "Ahead" }.take(22)
        val remText = formatRemaining(state.remainingKm, prefs.useMph)

        val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            textAlign = Paint.Align.CENTER
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        }
        val boxPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = surface }
        val divPaint = Paint().apply { color = divider }

        when (prefs.clockZone) {
            "top" -> {
                // Built-in watch clock occupies ~y=48..96px — leave y=0..98px empty
                if (prefs.glanceMode) {
                    drawArrow(canvas, state.maneuver, 54f, 152f, 92f, arrowColor)
                    textPaint.textAlign = Paint.Align.LEFT
                    textPaint.color = fg; textPaint.textSize = 42f
                    canvas.drawText(distText, 108f, 160f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 13f
                    canvas.drawText(state.instruction.take(16), 108f, 182f, textPaint)

                    canvas.drawRect(14f, 208f, 226f, 240f, boxPaint)
                    textPaint.textAlign = Paint.Align.CENTER
                    textPaint.color = fg; textPaint.textSize = 14f
                    canvas.drawText(roadText, w / 2f, 229f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 12f
                    canvas.drawText("$remText · ETA \${state.eta}", w / 2f, 261f, textPaint)
                } else {
                    drawArrow(canvas, state.maneuver, 52f, 148f, 84f, arrowColor)
                    textPaint.textAlign = Paint.Align.LEFT
                    textPaint.color = fg; textPaint.textSize = 38f
                    canvas.drawText(distText, 102f, 156f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 13f
                    canvas.drawText(state.instruction.take(17), 102f, 177f, textPaint)

                    canvas.drawRect(14f, 198f, 226f, 228f, boxPaint)
                    textPaint.textAlign = Paint.Align.CENTER
                    textPaint.color = fg; textPaint.textSize = 13f
                    canvas.drawText(roadText, w / 2f, 218f, textPaint)
                    canvas.drawRect(14f, 236f, 226f, 237f, divPaint)
                    drawFooter(canvas, remText, state.eta, fg, muted, 250f, 268f)
                }
            }
            "bottom" -> {
                if (prefs.glanceMode) {
                    drawArrow(canvas, state.maneuver, w / 2f, 56f, 94f, arrowColor)
                    textPaint.color = fg; textPaint.textSize = 46f
                    canvas.drawText(distText, w / 2f, 148f, textPaint)
                    canvas.drawRect(14f, 162f, 226f, 192f, boxPaint)
                    textPaint.textSize = 13f
                    canvas.drawText(roadText, w / 2f, 182f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 12f
                    canvas.drawText("$remText · ETA \${state.eta}", w / 2f, 212f, textPaint)
                } else {
                    drawArrow(canvas, state.maneuver, w / 2f, 48f, 82f, arrowColor)
                    textPaint.color = fg; textPaint.textSize = 40f
                    canvas.drawText(distText, w / 2f, 126f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 12f
                    canvas.drawText(state.instruction.take(24), w / 2f, 146f, textPaint)
                    canvas.drawRect(14f, 155f, 226f, 183f, boxPaint)
                    textPaint.color = fg; textPaint.textSize = 13f
                    canvas.drawText(roadText, w / 2f, 174f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 12f
                    canvas.drawText("$remText · ETA \${state.eta}", w / 2f, 206f, textPaint)
                }
            }
            else -> {
                if (prefs.glanceMode) {
                    drawArrow(canvas, state.maneuver, w / 2f, 68f, 118f, arrowColor)
                    textPaint.color = fg; textPaint.textSize = 50f
                    canvas.drawText(distText, w / 2f, 174f, textPaint)
                    canvas.drawRect(14f, 196f, 226f, 230f, boxPaint)
                    textPaint.textSize = 14f
                    canvas.drawText(roadText, w / 2f, 218f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 13f
                    canvas.drawText("$remText · ETA \${state.eta}", w / 2f, 258f, textPaint)
                } else {
                    drawArrow(canvas, state.maneuver, w / 2f, 58f, 98f, arrowColor)
                    textPaint.color = fg; textPaint.textSize = 44f
                    canvas.drawText(distText, w / 2f, 146f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 13f
                    canvas.drawText(state.instruction.take(24), w / 2f, 168f, textPaint)
                    canvas.drawRect(14f, 180f, 226f, 212f, boxPaint)
                    textPaint.color = fg; textPaint.textSize = 14f
                    canvas.drawText(roadText, w / 2f, 201f, textPaint)
                    canvas.drawRect(14f, 224f, 226f, 225f, divPaint)
                    drawFooter(canvas, remText, state.eta, fg, muted, 242f, 264f)
                }
            }
        }
        return bmp
    }

    private fun drawFooter(
        canvas: Canvas,
        remText: String,
        eta: String,
        fg: Int,
        muted: Int,
        labelY: Float,
        valueY: Float
    ) {
        val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = muted
            textSize = 10f
            typeface = Typeface.MONOSPACE
        }
        val valPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = fg
            textSize = 16f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        }
        canvas.drawText("REM", 16f, labelY, labelPaint)
        canvas.drawText("ETA", 142f, labelY, labelPaint)
        canvas.drawText(remText, 16f, valueY, valPaint)
        canvas.drawText(eta, 142f, valueY, valPaint)
    }

    private fun drawArrow(
        canvas: Canvas,
        type: ManeuverType,
        cx: Float,
        cy: Float,
        size: Float,
        color: Int
    ) {
        canvas.save()
        canvas.translate(cx - size / 2f, cy - size / 2f)
        val scale = size / 96f
        canvas.scale(scale, scale)

        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            style = Paint.Style.STROKE
            strokeWidth = 9.5f
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        }
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            this.color = color
            style = Paint.Style.FILL
        }

        val path = Path()
        when (type) {
            ManeuverType.STRAIGHT -> {
                path.moveTo(48f, 80f); path.lineTo(48f, 20f)
                path.moveTo(27f, 38f); path.lineTo(48f, 16f); path.lineTo(69f, 38f)
            }
            ManeuverType.LEFT -> {
                path.moveTo(64f, 80f); path.lineTo(64f, 44f)
                path.quadTo(64f, 33f, 53f, 33f); path.lineTo(20f, 33f)
                path.moveTo(36f, 16f); path.lineTo(16f, 33f); path.lineTo(36f, 50f)
            }
            ManeuverType.RIGHT -> {
                path.moveTo(32f, 80f); path.lineTo(32f, 44f)
                path.quadTo(32f, 33f, 43f, 33f); path.lineTo(76f, 33f)
                path.moveTo(60f, 16f); path.lineTo(80f, 33f); path.lineTo(60f, 50f)
            }
            ManeuverType.SLIGHT_LEFT -> {
                path.moveTo(60f, 80f); path.lineTo(60f, 50f); path.lineTo(28f, 20f)
                path.moveTo(24f, 41f); path.lineTo(25f, 18f); path.lineTo(47f, 22f)
            }
            ManeuverType.SLIGHT_RIGHT -> {
                path.moveTo(36f, 80f); path.lineTo(36f, 50f); path.lineTo(68f, 20f)
                path.moveTo(72f, 41f); path.lineTo(71f, 18f); path.lineTo(49f, 22f)
            }
            ManeuverType.SHARP_LEFT -> {
                path.moveTo(64f, 80f); path.lineTo(64f, 24f); path.lineTo(22f, 50f)
                path.moveTo(21f, 30f); path.lineTo(19f, 53f); path.lineTo(42f, 52f)
            }
            ManeuverType.SHARP_RIGHT -> {
                path.moveTo(32f, 80f); path.lineTo(32f, 24f); path.lineTo(74f, 50f)
                path.moveTo(75f, 30f); path.lineTo(77f, 53f); path.lineTo(54f, 52f)
            }
            ManeuverType.U_TURN_LEFT -> {
                path.moveTo(66f, 80f); path.lineTo(66f, 38f)
                path.arcTo(RectF(28f, 19f, 66f, 57f), 0f, -180f, false)
                path.lineTo(28f, 66f)
                path.moveTo(13f, 51f); path.lineTo(28f, 70f); path.lineTo(43f, 51f)
            }
            ManeuverType.U_TURN_RIGHT -> {
                path.moveTo(30f, 80f); path.lineTo(30f, 38f)
                path.arcTo(RectF(30f, 19f, 68f, 57f), 180f, 180f, false)
                path.lineTo(68f, 66f)
                path.moveTo(53f, 51f); path.lineTo(68f, 70f); path.lineTo(83f, 51f)
            }
            ManeuverType.ROUNDABOUT -> {
                path.moveTo(48f, 82f); path.lineTo(48f, 64f)
                canvas.drawCircle(48f, 46f, 18f, p)
                path.moveTo(48f, 28f); path.lineTo(48f, 14f)
                path.moveTo(34f, 25f); path.lineTo(48f, 11f); path.lineTo(62f, 25f)
            }
            ManeuverType.ARRIVE -> {
                canvas.drawCircle(48f, 40f, 22f, p)
                canvas.drawCircle(48f, 40f, 7f, fill)
                path.moveTo(48f, 62f); path.lineTo(48f, 82f)
                path.moveTo(30f, 82f); path.lineTo(66f, 82f)
            }
        }
        canvas.drawPath(path, p)
        canvas.restore()
    }
}
`,
    },
    {
      path: `${root}/app/src/main/java/com/verveneo/navbridge/NavNotificationListener.kt`,
      content: `package com.verveneo.navbridge

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.Locale
import java.util.regex.Pattern
import kotlin.math.roundToInt

/**
 * Reads active Google Maps navigation notifications and forwards parsed turns to VerveBleService.
 */
class NavNotificationListener : NotificationListenerService() {

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null || sbn.packageName != "com.google.android.apps.maps") return
        val extras = sbn.notification?.extras ?: return

        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().orEmpty()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty()

        val combined = listOf(title, bigText.ifBlank { text }, subText)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
        if (combined.isBlank()) return

        // Skip non-navigation Maps notifications (e.g. "Review your visit", traffic promos)
        val lower = combined.lowercase(Locale.US)
        val looksLikeNav = Regex("\\\\b\\\\d+(?:\\\\.\\\\d+)?\\\\s*(?:km|m|mi|ft|min)\\\\b").containsMatchIn(lower) ||
            lower.contains("eta") || lower.contains("arrive") || lower.contains("u-turn") ||
            lower.contains("turn left") || lower.contains("turn right") || lower.contains("roundabout")
        if (!looksLikeNav) {
            return
        }

        val parsed = parseMapsText(combined)
        VerveBleService.onNewNavTurn(this, parsed)
    }

    private fun parseMapsText(raw: String): NavState {
        val text = raw.replace(Regex("\\\\s+"), " ").trim()
        val lower = text.lowercase(Locale.US)

        val (maneuver, instruction) = when {
            lower.contains("arrive") || lower.contains("destination") -> ManeuverType.ARRIVE to "Arrive"
            lower.contains("u-turn") && lower.contains("right") -> ManeuverType.U_TURN_RIGHT to "U-turn right"
            lower.contains("u-turn") || lower.contains("make a u") -> ManeuverType.U_TURN_LEFT to "U-turn ahead"
            lower.contains("roundabout") || lower.contains("traffic circle") -> ManeuverType.ROUNDABOUT to "Take roundabout"
            lower.contains("sharp left") -> ManeuverType.SHARP_LEFT to "Sharp left"
            lower.contains("sharp right") -> ManeuverType.SHARP_RIGHT to "Sharp right"
            lower.contains("slight left") || lower.contains("keep left") -> ManeuverType.SLIGHT_LEFT to "Keep left"
            lower.contains("slight right") || lower.contains("keep right") -> ManeuverType.SLIGHT_RIGHT to "Keep right"
            lower.contains("left") -> ManeuverType.LEFT to "Turn left"
            lower.contains("right") -> ManeuverType.RIGHT to "Turn right"
            else -> ManeuverType.STRAIGHT to "Head straight"
        }

        var distMeters = 300
        val distMatcher = Pattern.compile("(\\\\d+(?:\\\\.\\\\d+)?)\\\\s*(km|m|mi|ft)\\\\b", Pattern.CASE_INSENSITIVE).matcher(text)
        if (distMatcher.find()) {
            val v = distMatcher.group(1)?.toDoubleOrNull() ?: 300.0
            distMeters = when (distMatcher.group(2)?.lowercase(Locale.US)) {
                "km" -> (v * 1000).roundToInt()
                "mi" -> (v * 1609.34).roundToInt()
                "ft" -> (v * 0.3048).roundToInt()
                else -> v.roundToInt()
            }.coerceIn(10, 25000)
        }

        val roadMatcher = Pattern.compile(
            "\\\\b(?:onto|toward|towards|on|via)\\\\s+([^·|\\\\-,\\\\n]+?)(?=\\\\s*(?:·|\\\\||\\\\(|\\\\d+(?:\\\\.\\\\d+)?\\\\s*(?:km|m|mi|ft|min)|$))",
            Pattern.CASE_INSENSITIVE
        ).matcher(text)
        val roadName = if (roadMatcher.find()) roadMatcher.group(1)?.trim()?.take(28) ?: "Ahead" else "Ahead"

        val etaMatcher = Pattern.compile("\\\\b(\\\\d{1,2}:\\\\d{2})\\\\b").matcher(text)
        val eta = if (etaMatcher.find()) etaMatcher.group(1) ?: "--:--" else "--:--"

        var remainingKm = 0.0
        val remMatcher = Pattern.compile("(\\\\d+(?:\\\\.\\\\d+)?)\\\\s*(km|mi)\\\\b", Pattern.CASE_INSENSITIVE).matcher(text)
        while (remMatcher.find()) {
            val v = remMatcher.group(1)?.toDoubleOrNull() ?: 0.0
            remainingKm = if (remMatcher.group(2)?.lowercase(Locale.US) == "mi") v * 1.60934 else v
        }

        return NavState(
            maneuver = maneuver,
            instruction = instruction,
            distanceMeters = distMeters,
            roadName = roadName,
            remainingKm = remainingKm,
            eta = eta
        )
    }
}
`,
    },
    {
      path: `${root}/app/src/main/java/com/verveneo/navbridge/VerveBleService.kt`,
      content: `package com.verveneo.navbridge

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Foreground service keeping the BLE link to VERVE NEO alive and safely pushing 0x83 HUD frames
 * only on meaningful turn changes (with cooldown protection to avoid flash wear).
 */
@SuppressLint("MissingPermission")
class VerveBleService : Service() {

    companion object {
        private const val CHANNEL_ID = "verve_neo_nav"
        private const val NOTIF_ID = 4201

        @Volatile var isConnected = false
        @Volatile var statusText = "Idle"
        @Volatile var lastPreview: Bitmap? = null
        @Volatile var lastTurn: NavState = NavState()
        @Volatile var prefs: HudPrefs = HudPrefs()
        @Volatile private var activeInstance: VerveBleService? = null

        var onStatusChanged: (() -> Unit)? = null

        fun onNewNavTurn(context: Context, state: NavState) {
            lastTurn = state
            activeInstance?.handleTurnUpdate(state)
        }
    }

    private var gatt: BluetoothGatt? = null
    private var writeChar: BluetoothGattCharacteristic? = null
    private var maxWriteBytes = 240
    private val mainHandler = Handler(Looper.getMainLooper())
    private val workerThread = HandlerThread("verve-ble-worker").apply { start() }
    private val workerHandler = Handler(workerThread.looper)

    @Volatile private var ack83Latch: CountDownLatch? = null
    @Volatile private var ack86Latch: CountDownLatch? = null
    @Volatile private var lastAck86Seq: Int = 0
    @Volatile private var pendingUpload: NavState? = null
    private val uploading = AtomicBoolean(false)

    private var lastUploadTimeMs = 0L
    private var lastUploadedManeuver: ManeuverType? = null
    private var lastUploadedRoad: String = ""
    private var vibratedForRoad: String = ""

    private val keepaliveRunnable = object : Runnable {
        override fun run() {
            if (isConnected && !uploading.get()) {
                sendRaw(VerveProtocol.keepalive0x6D())
            }
            mainHandler.postDelayed(this, 15000L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        ensureChannel()
        try {
            val notif = buildNotif("Ready to connect VERVE NEO")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (e: SecurityException) {
            statusText = "Allow Bluetooth permission first"
        }
        mainHandler.postDelayed(keepaliveRunnable, 15000L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            "CONNECT" -> connectWatch()
            "DISCONNECT" -> disconnectWatch()
            "TEST_VIBRATE" -> sendRaw(VerveProtocol.findWatch0x0B())
            "TEST_HUD" -> enqueueUpload(lastTurn, force = true)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        activeInstance = null
        mainHandler.removeCallbacks(keepaliveRunnable)
        disconnectWatch()
        workerThread.quitSafely()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun updateStatus(msg: String) {
        statusText = msg
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotif(msg))
        mainHandler.post { onStatusChanged?.invoke() }
    }

    private fun ensureChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "Verve Neo Nav", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun buildNotif(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_map)
            .setContentTitle("Verve Neo Nav")
            .setContentText(text)
            .setOngoing(true)
            .build()
    }

    private fun connectWatch() {
        val bm = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        val adapter: BluetoothAdapter? = bm.adapter
        if (adapter == null || !adapter.isEnabled) {
            updateStatus("Turn on Bluetooth first")
            return
        }
        val device = try {
            adapter.getRemoteDevice(VerveProtocol.TARGET_MAC)
        } catch (_: IllegalArgumentException) {
            adapter.bondedDevices.firstOrNull { it.name == VerveProtocol.TARGET_DEVICE_NAME }
        }
        if (device == null) {
            updateStatus("VERVE NEO not found — pair once in Android Bluetooth")
            return
        }
        updateStatus("Connecting to VERVE NEO...")
        gatt?.close()
        gatt = device.connectGatt(this, false, gattCallback, android.bluetooth.BluetoothDevice.TRANSPORT_LE)
    }

    private fun disconnectWatch() {
        isConnected = false
        writeChar = null
        gatt?.disconnect()
        gatt?.close()
        gatt = null
        updateStatus("Disconnected")
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                updateStatus("Connected — requesting MTU...")
                g.requestMtu(247)
            } else {
                isConnected = false
                writeChar = null
                updateStatus("Watch disconnected")
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            maxWriteBytes = if (status == BluetoothGatt.GATT_SUCCESS && mtu >= 243) 240 else 20
            g.discoverServices()
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val svc = g.getService(VerveProtocol.SERVICE_UUID)
            if (svc == null) {
                updateStatus("Service 0xF618 not found")
                return
            }
            val notify = svc.getCharacteristic(VerveProtocol.NOTIFY_CHAR_UUID)
            writeChar = svc.getCharacteristic(VerveProtocol.WRITE_CHAR_UUID)
            if (notify != null) {
                g.setCharacteristicNotification(notify, true)
                val cccd = notify.getDescriptor(VerveProtocol.CCCD_UUID)
                if (cccd != null) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                    } else {
                        @Suppress("DEPRECATION")
                        cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                        @Suppress("DEPRECATION")
                        g.writeDescriptor(cccd)
                    }
                }
            }
            isConnected = writeChar != null
            updateStatus("Ready (\${maxWriteBytes}B writes)")
            workerHandler.postDelayed({ sendRaw(VerveProtocol.timeSync0x68()) }, 500)
        }

        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(g: BluetoothGatt, ch: BluetoothGattCharacteristic) {
            handleRx(ch.value ?: return)
        }

        override fun onCharacteristicChanged(
            g: BluetoothGatt,
            ch: BluetoothGattCharacteristic,
            value: ByteArray
        ) {
            handleRx(value)
        }
    }

    private fun handleRx(bytes: ByteArray) {
        if (bytes.size < 6) return
        val isFc = bytes[0] == 0x00.toByte() && bytes[1] == 0xFC.toByte()
        if (!isFc) return
        val seq = bytes[3].toInt() and 0xFF
        val type = bytes[4].toInt() and 0xFF
        val cmd = bytes[5].toInt() and 0xFF

        if (type == 0x04 && cmd == 0x83) {
            ack83Latch?.countDown()
        } else if (type == 0x01 && cmd == 0x86) {
            lastAck86Seq = seq
            ack86Latch?.countDown()
        } else if (type == 0x01 && cmd == 0x84) {
            sendRaw(VerveProtocol.ack(seq, 0x84))
        }
    }

    private fun sendRaw(bytes: ByteArray): Boolean {
        val g = gatt ?: return false
        val ch = writeChar ?: return false
        for (attempt in 0 until 8) {
            val ok = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                g.writeCharacteristic(ch, bytes, BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE) == 0
            } else {
                @Suppress("DEPRECATION")
                ch.writeType = BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                @Suppress("DEPRECATION")
                ch.value = bytes
                @Suppress("DEPRECATION")
                g.writeCharacteristic(ch)
            }
            if (ok) return true
            try { Thread.sleep(5L) } catch (_: InterruptedException) { return false }
        }
        return false
    }

    private fun handleTurnUpdate(state: NavState) {
        if (!isConnected) return
        val p = prefs
        val turnKey = "\${state.maneuver}:\${state.roadName}"

        if (p.vibrateOnTurn && state.distanceMeters <= p.vibrateDistanceMeters && vibratedForRoad != turnKey) {
            vibratedForRoad = turnKey
            sendRaw(VerveProtocol.findWatch0x0B())
        }

        val changed = state.maneuver != lastUploadedManeuver || state.roadName != lastUploadedRoad
        val cooledDown = System.currentTimeMillis() - lastUploadTimeMs >= p.minCooldownMs
        if (changed && cooledDown) {
            enqueueUpload(state, force = false)
        }
    }

    private fun enqueueUpload(state: NavState, force: Boolean) {
        if (!isConnected) {
            updateStatus("Not connected to watch")
            return
        }
        if (uploading.get()) {
            pendingUpload = state
            return
        }
        if (!force && System.currentTimeMillis() - lastUploadTimeMs < prefs.minCooldownMs) {
            return
        }
        uploading.set(true)
        workerHandler.post { performUpload(state) }
    }

    private fun performUpload(state: NavState) {
        try {
            val started = System.currentTimeMillis()
            val bmp = HudRenderer.render(state, prefs)
            lastPreview = bmp
            val payload = VerveProtocol.encodeBitmapToRgb565Payload(bmp)
            val blocks = VerveProtocol.splitPayloadIntoBlocks(payload)

            updateStatus("Sending \${state.instruction} (\${blocks.size} blocks)...")

            val latch86 = CountDownLatch(1)
            ack86Latch = latch86
            sendRaw(VerveProtocol.slotInfoQuery0x86())
            if (latch86.await(1500, TimeUnit.MILLISECONDS)) {
                sendRaw(VerveProtocol.ack(lastAck86Seq, 0x86))
                Thread.sleep(40)
            }

            for ((idx, pair) in blocks.withIndex()) {
                val (offset, data) = pair
                val writes = VerveProtocol.build0x83BlockWrites(data, offset, maxWriteBytes)
                val latch = CountDownLatch(1)
                ack83Latch = latch
                for (chunk in writes) {
                    sendRaw(chunk)
                    Thread.sleep(if (maxWriteBytes >= 240) 5L else 8L)
                }
                if (!latch.await(4500, TimeUnit.MILLISECONDS)) {
                    updateStatus("Timeout on block \${idx + 1}/\${blocks.size}")
                    return
                }
            }

            sendRaw(VerveProtocol.faceSlotQuery0x84())
            lastUploadTimeMs = System.currentTimeMillis()
            lastUploadedManeuver = state.maneuver
            lastUploadedRoad = state.roadName
            val secs = String.format("%.1f", (lastUploadTimeMs - started) / 1000.0)
            updateStatus("Updated: \${state.instruction} (\${secs}s)")
        } catch (e: Exception) {
            updateStatus("Upload error: \${e.message}")
        } finally {
            uploading.set(false)
            val next = pendingUpload
            pendingUpload = null
            if (next != null && isConnected) {
                enqueueUpload(next, force = false)
            }
        }
    }
}
`,
    },
    {
      path: `${root}/app/src/main/java/com/verveneo/navbridge/MainActivity.kt`,
      content: `package com.verveneo.navbridge

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var statusView: TextView
    private lateinit var previewImage: ImageView
    private var pendingConnect = false

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val btOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            results[Manifest.permission.BLUETOOTH_CONNECT] == true
        if (btOk && pendingConnect) {
            pendingConnect = false
            sendAction("CONNECT")
        } else if (!btOk) {
            statusView.text = "Please allow Nearby devices / Bluetooth permission"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(48, 64, 48, 64)
        }

        val title = TextView(this).apply {
            text = "Verve Neo Nav Bridge"
            textSize = 22f
            setPadding(0, 0, 0, 12)
        }
        statusView = TextView(this).apply {
            text = VerveBleService.statusText
            textSize = 14f
            setPadding(0, 0, 0, 32)
        }
        previewImage = ImageView(this).apply {
            setBackgroundColor(Color.parseColor("#0F172A"))
            layoutParams = LinearLayout.LayoutParams(480, 560).apply {
                bottomMargin = 32
            }
            setImageBitmap(HudRenderer.render(VerveBleService.lastTurn, VerveBleService.prefs))
        }

        val connectBtn = Button(this).apply {
            text = "Connect VERVE NEO"
            setOnClickListener {
                if (hasBlePermission()) {
                    sendAction("CONNECT")
                } else {
                    pendingConnect = true
                    requestBlePermissions()
                }
            }
        }
        val notifBtn = Button(this).apply {
            text = "Enable Google Maps Notification Access"
            setOnClickListener {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
        }
        val vibBtn = Button(this).apply {
            text = "Test Watch Vibrate (0x0B)"
            setOnClickListener { sendAction("TEST_VIBRATE") }
        }
        val testHudBtn = Button(this).apply {
            text = "Push Test HUD Now (0x83)"
            setOnClickListener { sendAction("TEST_HUD") }
        }
        val discBtn = Button(this).apply {
            text = "Disconnect"
            setOnClickListener { sendAction("DISCONNECT") }
        }

        val vibSwitch = Switch(this).apply {
            text = "Vibrate on upcoming turn (0x0B)"
            isChecked = VerveBleService.prefs.vibrateOnTurn
            setPadding(0, 24, 0, 16)
            setOnCheckedChangeListener { _, checked ->
                VerveBleService.prefs = VerveBleService.prefs.copy(vibrateOnTurn = checked)
            }
        }

        val hint = TextView(this).apply {
            text = "Keep Google Maps navigating in the foreground or background. HUD uploads only on turn changes (with cooldown) to protect watch flash memory."
            textSize = 12f
            setPadding(0, 24, 0, 0)
        }

        root.addView(title)
        root.addView(statusView)
        root.addView(previewImage)
        root.addView(connectBtn)
        root.addView(notifBtn)
        root.addView(vibBtn)
        root.addView(testHudBtn)
        root.addView(vibSwitch)
        root.addView(discBtn)
        root.addView(hint)

        val scroll = ScrollView(this).apply { addView(root) }
        setContentView(scroll)

        VerveBleService.onStatusChanged = {
            statusView.text = VerveBleService.statusText
            VerveBleService.lastPreview?.let { previewImage.setImageBitmap(it) }
        }
        if (!hasBlePermission()) {
            requestBlePermissions()
        }
    }

    private fun hasBlePermission(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
    }

    private fun requestBlePermissions() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            perms.add(Manifest.permission.BLUETOOTH_SCAN)
            perms.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (perms.isNotEmpty()) {
            permLauncher.launch(perms.toTypedArray())
        }
    }

    private fun sendAction(action: String) {
        if (!hasBlePermission()) {
            pendingConnect = action == "CONNECT"
            requestBlePermissions()
            return
        }
        val intent = Intent(this, VerveBleService::class.java).apply { this.action = action }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(intent)
        } else {
            startService(intent)
        }
    }
}
`,
    },
    {
      path: `${root}/.github/workflows/build-apk.yml`,
      content: `name: Build Debug APK
on:
  workflow_dispatch:
  push:
    branches: [ main ]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: 17
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: 8.7
      - name: Build Debug APK
        run: gradle :app:assembleDebug
      - uses: actions/upload-artifact@v4
        with:
          name: verve-neo-nav-debug-apk
          path: app/build/outputs/apk/debug/app-debug.apk
`,
    },
    {
      path: `${root}/README.md`,
      content: `# Verve Neo Nav Bridge (Android)

Pre-configured with your HUD settings from Verve Neo Lab:
- Theme: ${theme}
- Layout: ${density}
- Units: ${unit}
- Clock safe area: ${clockZone}
- Minimum upload cooldown: ${cfg.cooldownSeconds}s
- Vibrate on upcoming turn: ${cfg.vibrateOnTurn ? `ON (<= ${cfg.vibrateDistanceMeters}m)` : 'OFF'}

## Two ways to turn this into an APK

### Option A: Android Studio (simplest)
1. Unzip \`VerveNeoNavBridge.zip\`.
2. Open the \`VerveNeoNavBridge\` folder in **Android Studio**.
3. Wait for Gradle sync to finish, then click **Build -> Build Bundle(s) / APK(s) -> Build APK(s)** (or plug in your Android phone and press **Run**).

### Option B: Build in the cloud with GitHub (no Android Studio needed)
1. Create a new GitHub repo and upload the unzipped files inside \`VerveNeoNavBridge/\`.
2. Open the **Actions** tab -> **Build Debug APK** -> wait ~3 minutes.
3. Download \`verve-neo-nav-debug-apk\` and install \`app-debug.apk\` on your Android phone.

## Using it on your bike
1. Close or disconnect CoolWear Pro so the watch is free for Bluetooth.
2. Open **Verve Neo Nav**, tap **Enable Google Maps Notification Access**, and allow it.
3. Tap **Connect VERVE NEO** (keep the watch nearby).
4. Start navigation in **Google Maps**. The watch updates when turns/roads change (with a ${cfg.cooldownSeconds}s minimum cooldown to protect watch flash memory).
`,
    },
  ];
}
