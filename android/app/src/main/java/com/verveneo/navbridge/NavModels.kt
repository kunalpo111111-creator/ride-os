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
    val eta: String = "--:--",
    val etaMinutes: String = "",
    val sourceApp: String = "Demo"
)

data class HudPrefs(
    val nightTheme: Boolean = true,
    val glanceMode: Boolean = true,
    val useMph: Boolean = false,
    val clockZone: String = "top",
    val minCooldownMs: Long = 15000L,
    val fastTextCooldownMs: Long = 1500L,
    val notifyAppId: Int = 0x06, // 0x06 = message card (self-stopping buzz, full text), 0x01 = call alert (title only)
    val updateMode: String = "hud", // "hud" (Big Arrow Clean — zero popup overlap), "hybrid", "fast"
    val autoUpdateAtMeters: Int = 250, // Auto-push big 0x83 arrow before reaching 100m
    val escalatingBuzz: Boolean = false, // Watch 0x6B buzz repeats (OFF by default — 0x6B covers the watch face!)
    val phoneEscalatingBuzz: Boolean = true, // Escalating phone vibration (1x -> 2x at 100m -> 3x at 50m, zero watch overlap)
    val smartMilestones: Boolean = true, // Alert at 1000/500/300/200/100/50m instead of spamming
    val twoWayRefreshOn0x74: Boolean = true, // Re-push current turn instantly when watch sends 0x74
    val autoReconnect: Boolean = true
) {
    fun save(context: Context) {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        sp.edit()
            .putBoolean("nightTheme", nightTheme)
            .putBoolean("glanceMode", glanceMode)
            .putBoolean("useMph", useMph)
            .putString("clockZone", clockZone)
            .putLong("minCooldownMs", minCooldownMs)
            .putLong("fastTextCooldownMs", fastTextCooldownMs)
            .putInt("notifyAppId", notifyAppId)
            .putString("updateMode", updateMode)
            .putInt("autoUpdateAtMeters", autoUpdateAtMeters)
            .putBoolean("escalatingBuzz", escalatingBuzz)
            .putBoolean("phoneEscalatingBuzz", phoneEscalatingBuzz)
            .putBoolean("smartMilestones", smartMilestones)
            .putBoolean("twoWayRefreshOn0x74", twoWayRefreshOn0x74)
            .putBoolean("autoReconnect", autoReconnect)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "verve_neo_nav_prefs_v42"

        fun load(context: Context): HudPrefs {
            val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return HudPrefs(
                nightTheme = sp.getBoolean("nightTheme", true),
                glanceMode = sp.getBoolean("glanceMode", true),
                useMph = sp.getBoolean("useMph", false),
                clockZone = sp.getString("clockZone", "top") ?: "top",
                minCooldownMs = sp.getLong("minCooldownMs", 15000L),
                fastTextCooldownMs = sp.getLong("fastTextCooldownMs", 1500L),
                notifyAppId = sp.getInt("notifyAppId", 0x06),
                updateMode = sp.getString("updateMode", "hud") ?: "hud",
                autoUpdateAtMeters = sp.getInt("autoUpdateAtMeters", 250),
                escalatingBuzz = sp.getBoolean("escalatingBuzz", false),
                phoneEscalatingBuzz = sp.getBoolean("phoneEscalatingBuzz", true),
                smartMilestones = sp.getBoolean("smartMilestones", true),
                twoWayRefreshOn0x74 = sp.getBoolean("twoWayRefreshOn0x74", true),
                autoReconnect = sp.getBoolean("autoReconnect", true)
            )
        }
    }
}
