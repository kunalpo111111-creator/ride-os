package com.verveneo.navbridge

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

data class GeoPt(val lat: Double, val lon: Double)

data class RouteStep(
    val maneuver: ManeuverType,
    val instruction: String,
    val roadName: String,
    val distanceMeters: Int,
    val durationSec: Int,
    val lat: Double,
    val lon: Double,
    val modifier: String = "",
    val exitNumber: Int = 0,
    val laneHint: String = "",
    val elevationCue: String = "" // "UP_FLYOVER", "DOWN_UNDERPASS", "STAY_BELOW"
)

data class RoutePlan(
    val destinationName: String,
    val destLat: Double,
    val destLon: Double,
    val totalDistanceMeters: Int,
    val totalDurationSec: Int,
    val points: List<GeoPt>,
    val steps: List<RouteStep>,
    val isOfflineFallback: Boolean = false,
    val savedAtMs: Long = System.currentTimeMillis()
)

data class RidePrefs(
    // Exact Google Maps pin: https://maps.app.goo.gl/RjzjYCo5PkV5Xhnk9
    val homeName: String = "Krish Villa, Jagtap Dairy",
    val homeLat: Double = 18.5918643,
    val homeLon: Double = 73.7838215,
    val voiceVerbosity: String = "detailed", // "detailed", "compact", "quiet"
    val voiceSpeed: Float = 1.0f,
    val voiceMuted: Boolean = false,
    val speedAlertKmh: Int = 60, // 0 = off
    val darkMap: Boolean = true,
    val autoTheme: Boolean = false,
    val keepScreenOn: Boolean = true,
    val crashGuard: Boolean = true,
    val autoFollowMap: Boolean = true
) {
    fun save(context: Context) {
        val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        sp.edit()
            .putString("homeName", homeName)
            .putString("homeLat", homeLat.toString())
            .putString("homeLon", homeLon.toString())
            .putString("voiceVerbosity", voiceVerbosity)
            .putFloat("voiceSpeed", voiceSpeed)
            .putBoolean("voiceMuted", voiceMuted)
            .putInt("speedAlertKmh", speedAlertKmh)
            .putBoolean("darkMap", darkMap)
            .putBoolean("autoTheme", autoTheme)
            .putBoolean("keepScreenOn", keepScreenOn)
            .putBoolean("crashGuard", crashGuard)
            .putBoolean("autoFollowMap", autoFollowMap)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "rideos_prefs_v6"
        private const val ROUTE_CACHE_KEY = "cached_home_route_json"

        fun load(context: Context): RidePrefs {
            val sp = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            return RidePrefs(
                homeName = sp.getString("homeName", "Krish Villa, Jagtap Dairy") ?: "Krish Villa, Jagtap Dairy",
                homeLat = sp.getString("homeLat", null)?.toDoubleOrNull() ?: 18.5918643,
                homeLon = sp.getString("homeLon", null)?.toDoubleOrNull() ?: 73.7838215,
                voiceVerbosity = sp.getString("voiceVerbosity", "detailed") ?: "detailed",
                voiceSpeed = sp.getFloat("voiceSpeed", 1.0f),
                voiceMuted = sp.getBoolean("voiceMuted", false),
                speedAlertKmh = sp.getInt("speedAlertKmh", 60),
                darkMap = sp.getBoolean("darkMap", true),
                autoTheme = sp.getBoolean("autoTheme", false),
                keepScreenOn = sp.getBoolean("keepScreenOn", true),
                crashGuard = sp.getBoolean("crashGuard", true),
                autoFollowMap = sp.getBoolean("autoFollowMap", true)
            )
        }

        fun saveCachedHomeRoute(context: Context, plan: RoutePlan) {
            try {
                val root = JSONObject().apply {
                    put("name", plan.destinationName)
                    put("dLat", plan.destLat)
                    put("dLon", plan.destLon)
                    put("dist", plan.totalDistanceMeters)
                    put("dur", plan.totalDurationSec)
                    put("offline", plan.isOfflineFallback)
                    put("savedAt", plan.savedAtMs)
                    val pts = JSONArray()
                    plan.points.forEach { p -> pts.put(JSONArray().put(p.lat).put(p.lon)) }
                    put("points", pts)
                    val steps = JSONArray()
                    plan.steps.forEach { s ->
                        steps.put(
                            JSONObject().apply {
                                put("m", s.maneuver.name)
                                put("ins", s.instruction)
                                put("road", s.roadName)
                                put("dist", s.distanceMeters)
                                put("dur", s.durationSec)
                                put("lat", s.lat)
                                put("lon", s.lon)
                                put("mod", s.modifier)
                                put("exit", s.exitNumber)
                                put("lane", s.laneHint)
                                put("elev", s.elevationCue)
                            }
                        )
                    }
                    put("steps", steps)
                }
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(ROUTE_CACHE_KEY, root.toString())
                    .apply()
            } catch (_: Exception) {
            }
        }

        fun loadCachedHomeRoute(context: Context): RoutePlan? {
            return try {
                val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .getString(ROUTE_CACHE_KEY, null) ?: return null
                val root = JSONObject(raw)
                val ptsArr = root.getJSONArray("points")
                val pts = ArrayList<GeoPt>(ptsArr.length())
                for (i in 0 until ptsArr.length()) {
                    val p = ptsArr.getJSONArray(i)
                    pts.add(GeoPt(p.getDouble(0), p.getDouble(1)))
                }
                val stArr = root.getJSONArray("steps")
                val steps = ArrayList<RouteStep>(stArr.length())
                for (i in 0 until stArr.length()) {
                    val o = stArr.getJSONObject(i)
                    val mv = runCatching { ManeuverType.valueOf(o.getString("m")) }.getOrDefault(ManeuverType.STRAIGHT)
                    steps.add(
                        RouteStep(
                            maneuver = mv,
                            instruction = o.optString("ins", "Continue"),
                            roadName = o.optString("road", "Ahead"),
                            distanceMeters = o.optInt("dist", 0),
                            durationSec = o.optInt("dur", 0),
                            lat = o.getDouble("lat"),
                            lon = o.getDouble("lon"),
                            modifier = o.optString("mod", ""),
                            exitNumber = o.optInt("exit", 0),
                            laneHint = o.optString("lane", ""),
                            elevationCue = o.optString("elev", "")
                        )
                    )
                }
                RoutePlan(
                    destinationName = root.getString("name"),
                    destLat = root.getDouble("dLat"),
                    destLon = root.getDouble("dLon"),
                    totalDistanceMeters = root.getInt("dist"),
                    totalDurationSec = root.getInt("dur"),
                    points = pts,
                    steps = steps,
                    isOfflineFallback = root.optBoolean("offline", false),
                    savedAtMs = root.optLong("savedAt", 0L)
                )
            } catch (_: Exception) {
                null
            }
        }
    }
}

object GeoMath {
    private const val EARTH_RADIUS_M = 6371000.0

    fun distanceMeters(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
        val dLat = Math.toRadians(lat2 - lat1)
        val dLon = Math.toRadians(lon2 - lon1)
        val a = sin(dLat / 2).pow(2.0) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2).pow(2.0)
        return EARTH_RADIUS_M * 2 * atan2(sqrt(a), sqrt(1 - a))
    }

    fun bearingDegrees(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Float {
        val phi1 = Math.toRadians(lat1)
        val phi2 = Math.toRadians(lat2)
        val dLon = Math.toRadians(lon2 - lon1)
        val y = sin(dLon) * cos(phi2)
        val x = cos(phi1) * sin(phi2) - sin(phi1) * cos(phi2) * cos(dLon)
        return ((Math.toDegrees(atan2(y, x)) + 360.0) % 360.0).toFloat()
    }

    fun cardinalDirection(bearingDeg: Float): String {
        val dirs = arrayOf("north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west")
        val idx = (((bearingDeg % 360f) + 360f) % 360f / 45f).roundToInt() % 8
        return dirs[idx]
    }
}

data class FuelStop(
    val id: Long,
    val timestampMs: Long,
    val stationName: String,
    val odometerKm: Double,
    val liters: Double,
    val costTotal: Double,
    val lat: Double,
    val lon: Double
)

data class FuelSummary(
    val stopsCount: Int,
    val totalLiters: Double,
    val totalCost: Double,
    val distanceLoggedKm: Double,
    val avgMileageKmL: Double,
    val costPerKm: Double
)

object FuelLogStore {
    private const val PREFS_NAME = "rideos_fuel_v1"
    private const val KEY_STOPS = "fuel_stops_json"
    private const val KEY_PETROL_PRICE = "petrol_price_rs"
    private const val KEY_TANK_LITERS = "tank_liters"

    fun loadStops(context: Context): List<FuelStop> {
        return try {
            val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_STOPS, "[]") ?: "[]"
            val arr = JSONArray(raw)
            val list = ArrayList<FuelStop>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                list.add(
                    FuelStop(
                        id = o.optLong("id", System.currentTimeMillis() + i),
                        timestampMs = o.optLong("ts", System.currentTimeMillis()),
                        stationName = o.optString("station", "Fuel Stop"),
                        odometerKm = o.optDouble("odo", 0.0),
                        liters = o.optDouble("liters", 0.0),
                        costTotal = o.optDouble("cost", 0.0),
                        lat = o.optDouble("lat", 0.0),
                        lon = o.optDouble("lon", 0.0)
                    )
                )
            }
            list.sortedByDescending { it.timestampMs }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun saveStops(context: Context, stops: List<FuelStop>) {
        try {
            val arr = JSONArray()
            stops.forEach { s ->
                arr.put(
                    JSONObject().apply {
                        put("id", s.id)
                        put("ts", s.timestampMs)
                        put("station", s.stationName)
                        put("odo", s.odometerKm)
                        put("liters", s.liters)
                        put("cost", s.costTotal)
                        put("lat", s.lat)
                        put("lon", s.lon)
                    }
                )
            }
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_STOPS, arr.toString())
                .apply()
        } catch (_: Exception) {
        }
    }

    fun addStop(context: Context, stop: FuelStop): List<FuelStop> {
        val next = (listOf(stop) + loadStops(context)).sortedByDescending { it.timestampMs }
        saveStops(context, next)
        return next
    }

    fun deleteStop(context: Context, id: Long): List<FuelStop> {
        val next = loadStops(context).filterNot { it.id == id }
        saveStops(context, next)
        return next
    }

    fun loadPetrolPrice(context: Context): Double =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_PETROL_PRICE, null)?.toDoubleOrNull() ?: 104.0

    fun savePetrolPrice(context: Context, price: Double) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putString(KEY_PETROL_PRICE, price.toString()).apply()
    }

    fun loadTankLiters(context: Context): Double =
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getString(KEY_TANK_LITERS, null)?.toDoubleOrNull() ?: 12.0

    fun saveTankLiters(context: Context, liters: Double) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit().putString(KEY_TANK_LITERS, liters.toString()).apply()
    }

    fun summarize(stops: List<FuelStop>): FuelSummary {
        if (stops.isEmpty()) return FuelSummary(0, 0.0, 0.0, 0.0, 0.0, 0.0)
        val sorted = stops.sortedBy { it.odometerKm }
        val totalL = sorted.sumOf { it.liters }
        val totalC = sorted.sumOf { it.costTotal }
        val distKm = if (sorted.size >= 2) (sorted.last().odometerKm - sorted.first().odometerKm).coerceAtLeast(0.0) else 0.0
        val litersForMileage = if (sorted.size >= 2) sorted.drop(1).sumOf { it.liters } else 0.0
        val avgKmL = if (distKm > 0.1 && litersForMileage > 0.05) distKm / litersForMileage else 0.0
        val costPerKm = if (distKm > 0.1 && totalC > 0.0) totalC / distKm else 0.0
        return FuelSummary(sorted.size, totalL, totalC, distKm, avgKmL, costPerKm)
    }
}

data class TripRecord(
    val id: Long,
    val title: String,
    val leftFromHome: Boolean,
    val arrivedHome: Boolean,
    val startMs: Long,
    val endMs: Long,
    val movingSec: Long,
    val stoppedSec: Long,
    val stopCount: Int,
    val longestStopSec: Long,
    val distanceKm: Double,
    val avgSpeedKmh: Int,
    val maxSpeedKmh: Int,
    val potholeCount: Int,
    val hardBrakeCount: Int,
    val maxLeanDeg: Int,
    val fuelStopCount: Int,
    val estimatedSec: Long
)

object TripLogStore {
    private const val PREFS_NAME = "rideos_trips_v1"
    private const val KEY_TRIPS = "trips_json"
    private const val MAX_TRIPS = 40

    fun loadTrips(context: Context): List<TripRecord> {
        return try {
            val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_TRIPS, "[]") ?: "[]"
            val arr = JSONArray(raw)
            val list = ArrayList<TripRecord>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                list.add(
                    TripRecord(
                        id = o.optLong("id", System.currentTimeMillis() + i),
                        title = o.optString("title", "Ride"),
                        leftFromHome = o.optBoolean("leftHome", false),
                        arrivedHome = o.optBoolean("arrHome", false),
                        startMs = o.optLong("startMs", 0L),
                        endMs = o.optLong("endMs", 0L),
                        movingSec = o.optLong("movingSec", 0L),
                        stoppedSec = o.optLong("stoppedSec", 0L),
                        stopCount = o.optInt("stopCount", 0),
                        longestStopSec = o.optLong("longestStopSec", 0L),
                        distanceKm = o.optDouble("distKm", 0.0),
                        avgSpeedKmh = o.optInt("avgSpd", 0),
                        maxSpeedKmh = o.optInt("maxSpd", 0),
                        potholeCount = o.optInt("potholes", 0),
                        hardBrakeCount = o.optInt("brakes", 0),
                        maxLeanDeg = o.optInt("maxLean", 0),
                        fuelStopCount = o.optInt("fuelStops", 0),
                        estimatedSec = o.optLong("estSec", 0L)
                    )
                )
            }
            list.sortedByDescending { it.startMs }
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun saveTrips(context: Context, trips: List<TripRecord>) {
        try {
            val arr = JSONArray()
            trips.take(MAX_TRIPS).forEach { t ->
                arr.put(
                    JSONObject().apply {
                        put("id", t.id)
                        put("title", t.title)
                        put("leftHome", t.leftFromHome)
                        put("arrHome", t.arrivedHome)
                        put("startMs", t.startMs)
                        put("endMs", t.endMs)
                        put("movingSec", t.movingSec)
                        put("stoppedSec", t.stoppedSec)
                        put("stopCount", t.stopCount)
                        put("longestStopSec", t.longestStopSec)
                        put("distKm", t.distanceKm)
                        put("avgSpd", t.avgSpeedKmh)
                        put("maxSpd", t.maxSpeedKmh)
                        put("potholes", t.potholeCount)
                        put("brakes", t.hardBrakeCount)
                        put("maxLean", t.maxLeanDeg)
                        put("fuelStops", t.fuelStopCount)
                        put("estSec", t.estimatedSec)
                    }
                )
            }
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_TRIPS, arr.toString())
                .apply()
        } catch (_: Exception) {
        }
    }

    fun addTrip(context: Context, trip: TripRecord): List<TripRecord> {
        val next = (listOf(trip) + loadTrips(context)).sortedByDescending { it.startMs }.take(MAX_TRIPS)
        saveTrips(context, next)
        return next
    }

    fun deleteTrip(context: Context, id: Long): List<TripRecord> {
        val next = loadTrips(context).filterNot { it.id == id }
        saveTrips(context, next)
        return next
    }

    fun clearAll(context: Context) {
        saveTrips(context, emptyList())
    }
}

data class SavedPlace(
    val id: Long,
    val label: String,
    val tag: String, // "Office", "Friend", "Gym", "Other"
    val lat: Double,
    val lon: Double
)

object SavedPlacesStore {
    private const val PREFS_NAME = "rideos_saved_places_v1"
    private const val KEY_PLACES = "places_json"
    private const val MAX_PLACES = 30

    fun loadPlaces(context: Context): List<SavedPlace> {
        return try {
            val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_PLACES, "[]") ?: "[]"
            val arr = JSONArray(raw)
            val list = ArrayList<SavedPlace>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                list.add(
                    SavedPlace(
                        id = o.optLong("id", System.currentTimeMillis() + i),
                        label = o.optString("label", "Saved Place"),
                        tag = o.optString("tag", "Other"),
                        lat = o.optDouble("lat", 0.0),
                        lon = o.optDouble("lon", 0.0)
                    )
                )
            }
            list
        } catch (_: Exception) {
            emptyList()
        }
    }

    fun savePlaces(context: Context, places: List<SavedPlace>) {
        try {
            val arr = JSONArray()
            places.take(MAX_PLACES).forEach { p ->
                arr.put(
                    JSONObject().apply {
                        put("id", p.id)
                        put("label", p.label)
                        put("tag", p.tag)
                        put("lat", p.lat)
                        put("lon", p.lon)
                    }
                )
            }
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putString(KEY_PLACES, arr.toString())
                .apply()
        } catch (_: Exception) {
        }
    }

    fun addPlace(context: Context, place: SavedPlace): List<SavedPlace> {
        val current = loadPlaces(context).filterNot {
            GeoMath.distanceMeters(it.lat, it.lon, place.lat, place.lon) < 35.0 &&
                it.label.equals(place.label, ignoreCase = true)
        }
        val next = (listOf(place) + current).take(MAX_PLACES)
        savePlaces(context, next)
        return next
    }

    fun deletePlace(context: Context, id: Long): List<SavedPlace> {
        val next = loadPlaces(context).filterNot { it.id == id }
        savePlaces(context, next)
        return next
    }
}
