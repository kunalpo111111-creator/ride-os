package com.verveneo.navbridge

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
        val looksLikeNav = Regex("\\b\\d+(?:\\.\\d+)?\\s*(?:km|m|mi|ft|min)\\b").containsMatchIn(lower) ||
            lower.contains("eta") || lower.contains("arrive") || lower.contains("u-turn") ||
            lower.contains("turn left") || lower.contains("turn right") || lower.contains("roundabout")
        if (!looksLikeNav) return

        VerveBleService.lastRawMapsText = combined
        val parsed = parseMapsText(combined)
        VerveBleService.onNewNavTurn(parsed)
    }

    private fun parseMapsText(raw: String): NavState {
        val text = raw.replace(Regex("\\s+"), " ").trim()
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
        val distMatcher = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*(km|m|mi|ft)\\b", Pattern.CASE_INSENSITIVE).matcher(text)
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
            "\\b(?:onto|toward|towards|on|via)\\s+([^·|\\-,\\n]+?)(?=\\s*(?:·|\\||\\(|\\d+(?:\\.\\d+)?\\s*(?:km|m|mi|ft|min)|$))",
            Pattern.CASE_INSENSITIVE
        ).matcher(text)
        val roadName = if (roadMatcher.find()) roadMatcher.group(1)?.trim()?.take(28) ?: "Ahead" else "Ahead"

        val etaMatcher = Pattern.compile("\\b(\\d{1,2}:\\d{2})\\b").matcher(text)
        val eta = if (etaMatcher.find()) etaMatcher.group(1) ?: "--:--" else "--:--"

        var remainingKm = 0.0
        val remMatcher = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*(km|mi)\\b", Pattern.CASE_INSENSITIVE).matcher(text)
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
