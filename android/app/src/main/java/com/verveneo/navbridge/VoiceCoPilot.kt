package com.verveneo.navbridge

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import java.util.Locale

/**
 * Detailed Bluetooth earphone Voice Co-Pilot using Android TTS + audio ducking.
 * Works with the screen locked so music dips smoothly while every turn cue plays clearly.
 */
class VoiceCoPilot(private val context: Context) {

    private var tts: TextToSpeech? = null
    private var ready = false
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var focusRequest: AudioFocusRequest? = null
    @Volatile var lastSpokenText: String = "Voice co-pilot ready"
        private set

    init {
        tts = TextToSpeech(context.applicationContext) { status ->
            if (status == TextToSpeech.SUCCESS) {
                val res = tts?.setLanguage(Locale("en", "IN"))
                if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                    tts?.setLanguage(Locale.UK)
                }
                tts?.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { abandonFocus() }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { abandonFocus() }
                })
                ready = true
            }
        }
    }

    fun speak(text: String, prefs: RidePrefs, urgent: Boolean = false) {
        lastSpokenText = text
        if (prefs.voiceMuted || !ready) return
        tts?.setSpeechRate(prefs.voiceSpeed.coerceIn(0.75f, 1.35f))
        requestDuckFocus()
        val mode = if (urgent) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD
        tts?.speak(text, mode, null, "rideos-${System.currentTimeMillis()}")
    }

    /** Immediately cuts off active voice playback and restores music volume. */
    fun stopNow() {
        try {
            tts?.stop()
        } catch (_: Exception) {}
        abandonFocus()
    }

    fun repeatLast(prefs: RidePrefs) {
        val prev = prefs.copy(voiceMuted = false)
        speak(lastSpokenText, prev, urgent = true)
    }

    fun buildTurnPhrase(
        step: RouteStep,
        distanceMeters: Int,
        nextStep: RouteStep?,
        remainingMinutes: Int,
        prefs: RidePrefs,
        isNow: Boolean = false
    ): String {
        val roadPart = if (step.roadName.isNotBlank() && step.roadName != "Ahead" && step.maneuver != ManeuverType.ARRIVE) {
            " onto ${step.roadName}"
        } else ""

        // Explicit flyover / underpass / service road instruction so rider never guesses up vs down
        val elevPrefix = when (step.elevationCue) {
            "UP_FLYOVER" -> "go UP onto the flyover, "
            "DOWN_UNDERPASS" -> "go DOWN into the underpass, "
            "STAY_BELOW" -> "stay BELOW on the service road, "
            else -> ""
        }

        val action = when (step.maneuver) {
            ManeuverType.ARRIVE -> "you have arrived at ${step.roadName}"
            ManeuverType.ROUNDABOUT -> when (step.exitNumber) {
                1 -> "at the circle, keep left and take the first left exit$roadPart"
                2 -> "at the circle, go straight through via the second exit$roadPart"
                3 -> "at the circle, go right around and take the third exit$roadPart"
                in 4..8 -> "at the circle, keep right and take exit ${step.exitNumber}$roadPart"
                else -> "at the circle, follow the exit$roadPart"
            }
            ManeuverType.U_TURN_LEFT, ManeuverType.U_TURN_RIGHT -> "make a U-turn$roadPart"
            ManeuverType.SLIGHT_LEFT -> "${elevPrefix}keep left$roadPart"
            ManeuverType.SLIGHT_RIGHT -> "${elevPrefix}keep right$roadPart"
            ManeuverType.SHARP_LEFT -> "${elevPrefix}take a sharp left$roadPart"
            ManeuverType.SHARP_RIGHT -> "${elevPrefix}take a sharp right$roadPart"
            ManeuverType.LEFT -> "${elevPrefix}take the left turn$roadPart"
            ManeuverType.RIGHT -> "${elevPrefix}take the right turn$roadPart"
            ManeuverType.STRAIGHT -> when {
                step.elevationCue == "UP_FLYOVER" -> "go UP onto the flyover$roadPart"
                step.elevationCue == "DOWN_UNDERPASS" -> "go DOWN into the underpass$roadPart"
                step.elevationCue == "STAY_BELOW" -> "stay below on the service road$roadPart"
                step.instruction.contains("offline") -> step.instruction
                else -> "continue straight$roadPart"
            }
        }

        if (step.maneuver == ManeuverType.ARRIVE && (isNow || distanceMeters <= 40)) {
            return "You have arrived at ${step.roadName}."
        }

        val roundedDist = when {
            distanceMeters >= 1000 -> {
                val km = distanceMeters / 1000.0
                if (km >= 2.0) "${km.toInt()} kilometers" else String.format(Locale.US, "%.1f kilometers", km)
            }
            distanceMeters >= 100 -> "${((distanceMeters + 25) / 50) * 50} meters"
            else -> "$distanceMeters meters"
        }

        val lanePart = if (step.laneHint.isNotBlank() && prefs.voiceVerbosity != "quiet") {
            " ${step.laneHint}."
        } else ""

        return when (prefs.voiceVerbosity) {
            "quiet" -> {
                if (isNow) "${step.instruction} now."
                else "In $roundedDist, ${step.instruction}."
            }
            "compact" -> {
                if (isNow) "Now, $action.$lanePart"
                else "In $roundedDist, $action.$lanePart"
            }
            else -> {
                val sb = StringBuilder()
                if (isNow) {
                    sb.append("Now, ").append(action).append(".").append(lanePart)
                } else {
                    sb.append("In ").append(roundedDist).append(", ").append(action).append(".").append(lanePart)
                }
                if (nextStep != null && distanceMeters <= 320 && nextStep.maneuver != ManeuverType.STRAIGHT) {
                    val thenAct = when {
                        nextStep.elevationCue == "UP_FLYOVER" -> "go UP onto the flyover"
                        nextStep.elevationCue == "DOWN_UNDERPASS" -> "go DOWN into the underpass"
                        nextStep.elevationCue == "STAY_BELOW" -> "stay below on the service road"
                        nextStep.maneuver == ManeuverType.ARRIVE -> "you will arrive"
                        nextStep.maneuver == ManeuverType.ROUNDABOUT -> "use the circle ahead"
                        nextStep.maneuver == ManeuverType.LEFT || nextStep.maneuver == ManeuverType.SHARP_LEFT -> "take the left turn"
                        nextStep.maneuver == ManeuverType.RIGHT || nextStep.maneuver == ManeuverType.SHARP_RIGHT -> "take the right turn"
                        nextStep.maneuver == ManeuverType.SLIGHT_LEFT -> "keep left"
                        nextStep.maneuver == ManeuverType.SLIGHT_RIGHT -> "keep right"
                        nextStep.maneuver == ManeuverType.U_TURN_LEFT || nextStep.maneuver == ManeuverType.U_TURN_RIGHT -> "take a U-turn"
                        else -> ""
                    }
                    if (thenAct.isNotEmpty()) sb.append(" Then ").append(thenAct).append(".")
                }
                if (remainingMinutes > 0 && distanceMeters >= 500) {
                    sb.append(" $remainingMinutes minutes left.")
                }
                sb.toString()
            }
        }
    }

    private fun requestDuckFocus() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .build()
                focusRequest = req
                audioManager.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                audioManager.requestAudioFocus(
                    null,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                )
            }
        } catch (_: Exception) {
        }
    }

    private fun abandonFocus() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { audioManager.abandonAudioFocusRequest(it) }
            }
        } catch (_: Exception) {
        }
    }

    fun shutdown() {
        abandonFocus()
        tts?.stop()
        tts?.shutdown()
        tts = null
        ready = false
    }
}
