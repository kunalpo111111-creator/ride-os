package com.verveneo.navbridge

import android.content.Context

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
    val distanceMeters: Int = 220,
    val roadName: String = "FC Road",
    val remainingKm: Double = 4.2,
    val eta: String = "--:--"
)

data class HudPrefs(
    val nightTheme: Boolean = true,
    val glanceMode: Boolean = true,
    val useMph: Boolean = false,
    val clockZone: String = "top",
    val vibrateOnTurn: Boolean = true,
    val vibrateDistanceMeters: Int = 150,
    val minCooldownMs: Long = 12000L,
    val autoReconnect: Boolean = true
) {
    fun save(context: Context) {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        sp.edit()
            .putBoolean("nightTheme", nightTheme)
            .putBoolean("glanceMode", glanceMode)
            .putBoolean("useMph", useMph)
            .putString("clockZone", clockZone)
            .putBoolean("vibrateOnTurn", vibrateOnTurn)
            .putInt("vibrateDistanceMeters", vibrateDistanceMeters)
            .putLong("minCooldownMs", minCooldownMs)
            .putBoolean("autoReconnect", autoReconnect)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "verve_neo_nav_prefs"

        fun load(context: Context): HudPrefs {
            val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return HudPrefs(
                nightTheme = sp.getBoolean("nightTheme", true),
                glanceMode = sp.getBoolean("glanceMode", true),
                useMph = sp.getBoolean("useMph", false),
                clockZone = sp.getString("clockZone", "top") ?: "top",
                vibrateOnTurn = sp.getBoolean("vibrateOnTurn", true),
                vibrateDistanceMeters = sp.getInt("vibrateDistanceMeters", 150),
                minCooldownMs = sp.getLong("minCooldownMs", 12000L),
                autoReconnect = sp.getBoolean("autoReconnect", true)
            )
        }
    }
}
