package com.verveneo.navbridge

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import java.util.Locale
import java.util.regex.Pattern
import kotlin.math.roundToInt

/**
 * High-accuracy navigation notification parser for Google Maps, Waze, and OsmAnd.
 * Reads title, text, bigText, subText, and textLines separately so turn distance,
 * current maneuver (before "then ..."), road name, trip duration, remaining km, and ETA
 * are extracted accurately instead of misreading secondary instructions.
 */
class NavNotificationListener : NotificationListenerService() {

    private val supportedApps = mapOf(
        "com.google.android.apps.maps" to "Maps",
        "com.waze" to "Waze",
        "net.osmand" to "OsmAnd",
        "net.osmand.plus" to "OsmAnd+"
    )

    private val distPattern = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*(km|m|mi|ft|yd)\\b", Pattern.CASE_INSENSITIVE)
    private val minPattern = Pattern.compile("\\b(\\d+\\s*(?:hr|h)\\s*\\d*\\s*(?:min|m)?|\\d+\\s*(?:min|mins))\\b", Pattern.CASE_INSENSITIVE)
    private val etaClockPattern = Pattern.compile("\\b(\\d{1,2}:\\d{2}(?:\\s*[ap]m)?)\\b", Pattern.CASE_INSENSITIVE)
    private val exitNumPattern = Pattern.compile("\\b(\\d+(?:st|nd|rd|th))\\s+exit\\b", Pattern.CASE_INSENSITIVE)
    private val roadPrepositionPattern = Pattern.compile(
        "\\b(?:onto|toward|towards|via|on|take)\\s+([^·|\\-;\\n(]+)",
        Pattern.CASE_INSENSITIVE
    )

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val appLabel = supportedApps[sbn.packageName] ?: return
        val extras = sbn.notification?.extras ?: return

        val title = clean(extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty())
        val text = clean(extras.getCharSequence(Notification.EXTRA_TEXT)?.toString().orEmpty())
        val bigText = clean(extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString().orEmpty())
        val subText = clean(extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString().orEmpty())
        val lines = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.map { clean(it?.toString().orEmpty()) }
            ?.filter { it.isNotBlank() }
            .orEmpty()

        val body = when {
            bigText.isNotBlank() && bigText != title -> bigText
            text.isNotBlank() && text != title -> text
            lines.isNotEmpty() -> lines.joinToString(" · ")
            else -> ""
        }

        val all = listOf(title, body, subText).filter { it.isNotBlank() }.joinToString(" · ")
        if (all.isBlank()) return

        val lowerAll = all.lowercase(Locale.US)
        // Skip status/promo alerts that aren't live turn guidance
        val isNoise = lowerAll.contains("rerouting") ||
            lowerAll.contains("searching for gps") ||
            lowerAll.contains("gps signal lost") ||
            lowerAll.contains("exit navigation") ||
            lowerAll.contains("review your") ||
            lowerAll.contains("rate your")
        if (isNoise) return

        val looksLikeNav = distPattern.matcher(all).find() ||
            lowerAll.contains("eta") || lowerAll.contains("arrive") || lowerAll.contains("u-turn") ||
            lowerAll.contains("turn left") || lowerAll.contains("turn right") || lowerAll.contains("roundabout") ||
            lowerAll.contains("exit") || lowerAll.contains("keep left") || lowerAll.contains("keep right")
        if (!looksLikeNav) return

        val parsed = parseNavFields(title, body, subText, appLabel)
        val distLabel = HudRenderer.formatDistance(parsed.distanceMeters, VerveBleService.prefs.useMph)
        val remLabel = if (parsed.remainingKm > 0.0) String.format(Locale.US, " · %.1fkm", parsed.remainingKm) else ""
        val minLabel = if (parsed.etaMinutes.isNotBlank()) " · ${parsed.etaMinutes}" else ""
        val etaLabel = if (parsed.eta != "--:--") " · ETA ${parsed.eta}" else ""
        VerveBleService.lastRawMapsText = "[$appLabel] ${parsed.instruction} $distLabel · ${parsed.roadName}$minLabel$remLabel$etaLabel\nRaw: $all"

        VerveBleService.onNewNavTurn(parsed)
    }

    private fun clean(raw: String): String {
        return raw
            .replace('\u00A0', ' ')
            .replace('\u202F', ' ')
            .replace('•', '·')
            .replace('–', '-')
            .replace('—', '-')
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun parseNavFields(title: String, body: String, subText: String, sourceApp: String): NavState {
        // Focus on the primary upcoming instruction ONLY (ignore "... then turn left" secondary steps)
        val primarySource = listOf(title, body)
            .filter { it.isNotBlank() }
            .joinToString(" · ")
        val beforeThen = primarySource
            .split(Regex("\\b(?:then|after that)\\b", RegexOption.IGNORE_CASE), limit = 2)
            .firstOrNull()
            .orEmpty()
        val lowerPrimary = beforeThen.lowercase(Locale.US)

        val exitMatcher = exitNumPattern.matcher(beforeThen)
        val exitStr = if (exitMatcher.find()) exitMatcher.group(1) else null

        val (maneuver, instruction) = when {
            lowerPrimary.contains("arrive") || lowerPrimary.contains("destination") ->
                ManeuverType.ARRIVE to "Arrive"
            lowerPrimary.contains("u-turn") && lowerPrimary.contains("right") ->
                ManeuverType.U_TURN_RIGHT to "U-turn right"
            lowerPrimary.contains("u-turn") || lowerPrimary.contains("make a u") ->
                ManeuverType.U_TURN_LEFT to "U-turn"
            lowerPrimary.contains("roundabout") || lowerPrimary.contains("traffic circle") ->
                ManeuverType.ROUNDABOUT to (if (exitStr != null) "$exitStr exit" else "Roundabout")
            lowerPrimary.contains("sharp left") ->
                ManeuverType.SHARP_LEFT to "Sharp left"
            lowerPrimary.contains("sharp right") ->
                ManeuverType.SHARP_RIGHT to "Sharp right"
            lowerPrimary.contains("slight left") || lowerPrimary.contains("keep left") || lowerPrimary.contains("bear left") ->
                ManeuverType.SLIGHT_LEFT to "Keep left"
            lowerPrimary.contains("slight right") || lowerPrimary.contains("keep right") || lowerPrimary.contains("bear right") ->
                ManeuverType.SLIGHT_RIGHT to "Keep right"
            lowerPrimary.contains("turn left") || lowerPrimary.contains("left") ->
                ManeuverType.LEFT to "Turn left"
            lowerPrimary.contains("turn right") || lowerPrimary.contains("right") ->
                ManeuverType.RIGHT to "Turn right"
            exitStr != null ->
                ManeuverType.SLIGHT_RIGHT to "$exitStr exit"
            lowerPrimary.contains("merge") || lowerPrimary.contains("continue") || lowerPrimary.contains("straight") || lowerPrimary.contains("head ") ->
                ManeuverType.STRAIGHT to "Straight"
            else ->
                ManeuverType.STRAIGHT to "Straight"
        }

        // Turn distance: prefer title first (where Google Maps always puts the next-turn distance)
        val distMeters = extractDistanceMeters(title)
            ?: extractDistanceMeters(beforeThen)
            ?: 250

        // Remaining trip distance & duration & ETA clock: prefer subText first (Google Maps trip bar)
        val tripSource = listOf(subText, body, title).filter { it.isNotBlank() }.joinToString(" · ")
        val remainingKm = extractRemainingKm(subText)
            ?: extractLastTripKm(tripSource)
            ?: 0.0

        val etaMinutes = extractDuration(subText)
            ?: extractDuration(body)
            ?: ""

        val eta = extractEtaClock(subText)
            ?: extractEtaClock(tripSource)
            ?: "--:--"

        // Road name: parse preposition phrase in beforeThen first, then fallback cleanly
        val roadName = extractRoadName(beforeThen, body)

        return NavState(
            maneuver = maneuver,
            instruction = instruction,
            distanceMeters = distMeters,
            roadName = roadName,
            remainingKm = remainingKm,
            eta = eta,
            etaMinutes = etaMinutes,
            sourceApp = sourceApp
        )
    }

    private fun extractDistanceMeters(input: String): Int? {
        if (input.isBlank()) return null
        val m = distPattern.matcher(input)
        if (!m.find()) return null
        val v = m.group(1)?.toDoubleOrNull() ?: return null
        val unit = m.group(2)?.lowercase(Locale.US) ?: return null
        return when (unit) {
            "km" -> (v * 1000.0).roundToInt()
            "mi" -> (v * 1609.34).roundToInt()
            "ft" -> (v * 0.3048).roundToInt()
            "yd" -> (v * 0.9144).roundToInt()
            else -> v.roundToInt()
        }.coerceIn(0, 50000)
    }

    private fun extractRemainingKm(input: String): Double? {
        if (input.isBlank()) return null
        val m = distPattern.matcher(input)
        while (m.find()) {
            val v = m.group(1)?.toDoubleOrNull() ?: continue
            val unit = m.group(2)?.lowercase(Locale.US) ?: continue
            if (unit == "km") return v
            if (unit == "mi") return v * 1.60934
            if (unit == "m") return v / 1000.0
        }
        return null
    }

    private fun extractLastTripKm(input: String): Double? {
        if (input.isBlank()) return null
        var lastKm: Double? = null
        val m = distPattern.matcher(input)
        var count = 0
        while (m.find()) {
            val v = m.group(1)?.toDoubleOrNull() ?: continue
            val unit = m.group(2)?.lowercase(Locale.US) ?: continue
            if (unit == "km" || unit == "mi") {
                lastKm = if (unit == "mi") v * 1.60934 else v
                count++
            }
        }
        return if (count >= 1) lastKm else null
    }

    private fun extractDuration(input: String): String? {
        if (input.isBlank()) return null
        val m = minPattern.matcher(input)
        return if (m.find()) m.group(1)?.replace(Regex("\\s+"), " ")?.trim() else null
    }

    private fun extractEtaClock(input: String): String? {
        if (input.isBlank()) return null
        val m = etaClockPattern.matcher(input)
        return if (m.find()) m.group(1)?.trim() else null
    }

    private fun extractRoadName(beforeThen: String, body: String): String {
        val m = roadPrepositionPattern.matcher(beforeThen)
        if (m.find()) {
            val candidate = m.group(1)
                ?.replace(Regex("\\d+(?:\\.\\d+)?\\s*(?:km|m|mi|ft|yd)\\b", RegexOption.IGNORE_CASE), "")
                ?.replace(Regex("\\bETA\\b.*$", RegexOption.IGNORE_CASE), "")
                ?.trim(' ', '·', '-', ',', '.', ':')
                .orEmpty()
            if (candidate.length >= 2 && !candidate.equals("the", ignoreCase = true)) {
                return candidate.take(28)
            }
        }
        // Fallback: use body segment stripped of leading action & distance words
        if (body.isNotBlank()) {
            val cleaned = body
                .split('·')
                .map { it.trim() }
                .firstOrNull { seg ->
                    val l = seg.lowercase(Locale.US)
                    seg.length >= 3 &&
                        !distPattern.matcher(seg).matches() &&
                        !l.contains("eta") &&
                        !minPattern.matcher(seg).matches()
                }
                ?.replace(
                    Regex("^(?:turn (?:left|right)|keep (?:left|right)|slight (?:left|right)|sharp (?:left|right)|head \\w+|make a u-turn)\\s*(?:onto|on|toward|towards)?\\s*", RegexOption.IGNORE_CASE),
                    ""
                )
                ?.trim(' ', '·', '-', ',', '.')
                .orEmpty()
            if (cleaned.length >= 2) return cleaned.take(28)
        }
        return "Ahead"
    }
}
