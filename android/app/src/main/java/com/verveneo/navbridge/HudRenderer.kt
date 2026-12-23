package com.verveneo.navbridge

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
 * "top" leaves y=0..98px empty for the watch's built-in clock (verified on real watch photo).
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

    fun render(state: NavState, prefs: HudPrefs, drawClockGuide: Boolean = false): Bitmap {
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
                if (drawClockGuide) {
                    val gp = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                        color = muted
                        alpha = 110
                        textAlign = Paint.Align.CENTER
                        textSize = 34f
                        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                    }
                    canvas.drawText("11:03", w / 2f, 82f, gp)
                    canvas.drawRect(14f, 97f, 226f, 98f, divPaint)
                }
                if (prefs.glanceMode) {
                    drawArrow(canvas, state.maneuver, 54f, 152f, 92f, arrowColor)
                    textPaint.textAlign = Paint.Align.LEFT
                    textPaint.color = fg
                    textPaint.textSize = fitTextSize(textPaint, distText, 42f, w - 108f - 10f)
                    canvas.drawText(distText, 108f, 160f, textPaint)
                    textPaint.color = muted
                    textPaint.textSize = fitTextSize(textPaint, state.instruction.take(18), 13f, w - 108f - 10f)
                    canvas.drawText(state.instruction.take(18), 108f, 182f, textPaint)

                    canvas.drawRect(14f, 208f, 226f, 240f, boxPaint)
                    textPaint.textAlign = Paint.Align.CENTER
                    textPaint.color = fg; textPaint.textSize = fitTextSize(textPaint, roadText, 14f, 198f)
                    canvas.drawText(roadText, w / 2f, 229f, textPaint)
                    textPaint.color = muted; textPaint.textSize = 12f
                    canvas.drawText("$remText · ETA ${state.eta}", w / 2f, 261f, textPaint)
                } else {
                    drawArrow(canvas, state.maneuver, 52f, 148f, 84f, arrowColor)
                    textPaint.textAlign = Paint.Align.LEFT
                    textPaint.color = fg
                    textPaint.textSize = fitTextSize(textPaint, distText, 38f, w - 102f - 10f)
                    canvas.drawText(distText, 102f, 156f, textPaint)
                    textPaint.color = muted
                    textPaint.textSize = fitTextSize(textPaint, state.instruction.take(18), 13f, w - 102f - 10f)
                    canvas.drawText(state.instruction.take(18), 102f, 177f, textPaint)

                    canvas.drawRect(14f, 198f, 226f, 228f, boxPaint)
                    textPaint.textAlign = Paint.Align.CENTER
                    textPaint.color = fg; textPaint.textSize = fitTextSize(textPaint, roadText, 13f, 198f)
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
                    canvas.drawText("$remText · ETA ${state.eta}", w / 2f, 212f, textPaint)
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
                    canvas.drawText("$remText · ETA ${state.eta}", w / 2f, 206f, textPaint)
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
                    canvas.drawText("$remText · ETA ${state.eta}", w / 2f, 258f, textPaint)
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

    private fun fitTextSize(paint: Paint, text: String, preferredSize: Float, maxWidth: Float): Float {
        var size = preferredSize
        paint.textSize = size
        while (size > 11f && paint.measureText(text) > maxWidth) {
            size -= 1f
            paint.textSize = size
        }
        return size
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
