package com.verveneo.navbridge

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.media.AudioManager
import android.view.Surface
import android.view.WindowManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.view.KeyEvent
import androidx.core.app.NotificationCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.concurrent.thread
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * RideOS v5.0 foreground service for Samsung M31s:
 * - Real GPS tracking (speed, heading, altitude, odometer, max speed, ride timer)
 * - Detailed Bluetooth earphone Voice Co-Pilot (music ducking, screen-off guidance)
 * - Free OSRM routing + cached offline Home route to Krish Villa, Jagtap Dairy
 * - Accelerometer Crash/Tip-over Guard
 * - Realistic Pune Demo Ride straight to Krish Villa, Jagtap Dairy
 * - Mirrors turns to VerveBleService if Verve Neo watch is connected
 */
@SuppressLint("MissingPermission")
class RideService : Service(), LocationListener, SensorEventListener {

    companion object {
        private const val CHANNEL_ID = "rideos_nav"
        private const val NOTIF_ID = 5001

        @Volatile var prefs: RidePrefs = RidePrefs()
        @Volatile var statusText: String = "Ready"
        @Volatile var activeRoute: RoutePlan? = null
        @Volatile var currentStepIndex: Int = 0
        @Volatile var distToNextTurnMeters: Int = 0
        @Volatile var remainingTripMeters: Int = 0
        @Volatile var totalRouteMeters: Int = 0
        @Volatile var etaClock: String = "--:--"
        @Volatile var remainingMinutes: Int = 0

        @Volatile var currentLat: Double = PuneOfflineAtlas.HOME_LAT
        @Volatile var currentLon: Double = PuneOfflineAtlas.HOME_LON
        @Volatile var hasGpsFix: Boolean = false
        @Volatile var gpsAccuracyM: Int = 0
        @Volatile var speedKmh: Int = 0
        @Volatile var maxSpeedKmh: Int = 0
        @Volatile var bearingDeg: Float = 0f
        @Volatile var sensorHeadingDeg: Float = 0f
        @Volatile var effectiveHeadingDeg: Float = 0f
        @Volatile var leanAngleDeg: Float = 0f
        @Volatile var maxLeanAngleDeg: Float = 0f
        @Volatile var pitchDeg: Float = 0f
        @Volatile var ambientLux: Float = -1f
        @Volatile var gyroRateDegSec: Float = 0f
        @Volatile var altitudeM: Int = 0
        @Volatile var tripDistanceMeters: Double = 0.0
        @Volatile var rideStartMs: Long = 0L
        @Volatile var tripLeftFromHome: Boolean = false
        @Volatile var tripMovingSec: Long = 0L
        @Volatile var tripStoppedSec: Long = 0L
        @Volatile var tripStopCount: Int = 0
        @Volatile var tripLongestStopSec: Long = 0L
        @Volatile var tripPotholeCount: Int = 0
        @Volatile var tripHardBrakeCount: Int = 0
        @Volatile var tripEstimatedSec: Long = 0L
        @Volatile var tripDestLabel: String = ""

        @Volatile var isNavigating: Boolean = false
        @Volatile var isDemoRide: Boolean = false
        @Volatile var crashAlertActive: Boolean = false
        @Volatile var crashCountdownSec: Int = 15
        @Volatile var lastSpokenLine: String = "Voice co-pilot ready"

        var onStateChanged: (() -> Unit)? = null

        fun updatePrefs(context: Context, next: RidePrefs) {
            prefs = next
            next.save(context)
            onStateChanged?.let { Handler(Looper.getMainLooper()).post(it) }
        }
    }

    private lateinit var voice: VoiceCoPilot
    private var locManager: LocationManager? = null
    private var sensorManager: SensorManager? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val mainHandler = Handler(Looper.getMainLooper())
    private var lastLocation: Location? = null
    private var lastVoiceKey: String = ""
    private var lastSpeedAlertMs: Long = 0L
    private var lastOffRouteMs: Long = 0L
    private var lastSensorUiMs: Long = 0L
    private var lastPotholeMs: Long = 0L
    private var lastHardBrakeMs: Long = 0L
    private var lastSpeedSampleKmh: Int = 0
    private var lastSpeedSampleMs: Long = 0L
    private var currentStopStreakSec: Long = 0L
    private var currentStopCounted: Boolean = false
    private var prevAccelMag: Float = 9.81f
    private var hasAccelSample: Boolean = false
    private val rotMatrix = FloatArray(9)
    private val remappedRotMatrix = FloatArray(9)
    private val orientationAngles = FloatArray(3)
    private var hasRotationSample: Boolean = false
    private var demoStepCursor: Int = 0
    private var demoPointCursor: Int = 0
    private var demoRoute: RoutePlan? = null
    private val clockFmt = SimpleDateFormat("h:mm a", Locale.US)

    private val tripTickerRunnable = object : Runnable {
        override fun run() {
            val active = (isNavigating || tripDistanceMeters > 25.0) && !isDemoRide
            if (active && rideStartMs > 0L) {
                if (speedKmh >= 3) {
                    tripMovingSec++
                    currentStopStreakSec = 0L
                    currentStopCounted = false
                } else {
                    tripStoppedSec++
                    currentStopStreakSec++
                    if (currentStopStreakSec > tripLongestStopSec) {
                        tripLongestStopSec = currentStopStreakSec
                    }
                    if (!currentStopCounted && currentStopStreakSec >= 10L) {
                        tripStopCount++
                        currentStopCounted = true
                    }
                }
            }
            mainHandler.postDelayed(this, 1000L)
        }
    }

    private val crashTickRunnable = object : Runnable {
        override fun run() {
            if (!crashAlertActive) return
            if (crashCountdownSec <= 0) {
                voice.speak("Crash timer ended. Please check your phone.", prefs, urgent = true)
                crashAlertActive = false
                notifyUi()
                return
            }
            if (crashCountdownSec == 15 || crashCountdownSec == 10 || crashCountdownSec == 5) {
                voice.speak("Impact detected. Tap I am okay within $crashCountdownSec seconds.", prefs, urgent = true)
            }
            crashCountdownSec--
            notifyUi()
            mainHandler.postDelayed(this, 1000L)
        }
    }

    private val demoRunnable = object : Runnable {
        override fun run() {
            if (!isDemoRide) return
            val route = demoRoute ?: return
            if (demoPointCursor >= route.points.size) {
                voice.speak("You have arrived at Krish Villa, Jagtap Dairy. Demo ride finished.", prefs, urgent = true)
                lastSpokenLine = voice.lastSpokenText
                stopDemo("Arrived at Krish Villa (Demo complete)")
                return
            }

            val pt = route.points[demoPointCursor]
            val prevLat = currentLat
            val prevLon = currentLon
            currentLat = pt.lat
            currentLon = pt.lon
            hasGpsFix = true
            bearingDeg = GeoMath.bearingDegrees(prevLat, prevLon, pt.lat, pt.lon)
            speedKmh = when {
                demoPointCursor == route.points.lastIndex -> 0
                demoPointCursor % 5 == 2 -> 64 // triggers overspeed warning once if limit is 60
                else -> 36 + (demoPointCursor % 12)
            }
            if (speedKmh > maxSpeedKmh) maxSpeedKmh = speedKmh
            tripDistanceMeters += GeoMath.distanceMeters(prevLat, prevLon, pt.lat, pt.lon)

            // Match closest upcoming step
            val step = route.steps.getOrNull(demoStepCursor)
            if (step != null) {
                val d = GeoMath.distanceMeters(currentLat, currentLon, step.lat, step.lon).roundToInt()
                distToNextTurnMeters = d
                if (d <= 65 && demoStepCursor < route.steps.lastIndex) {
                    val nextS = route.steps.getOrNull(demoStepCursor + 1)
                    val phrase = voice.buildTurnPhrase(step, 0, nextS, remainingMinutes, prefs, isNow = true)
                    speakAndSync(phrase, step, 0, true)
                    demoStepCursor++
                    currentStepIndex = demoStepCursor
                } else {
                    announceProximity(route, demoStepCursor, d)
                }
            }

            // Compute remaining distance & ETA from current cursor
            var rem = 0.0
            for (i in demoPointCursor until route.points.lastIndex) {
                val a = route.points[i]
                val b = route.points[i + 1]
                rem += GeoMath.distanceMeters(a.lat, a.lon, b.lat, b.lon)
            }
            remainingTripMeters = rem.roundToInt()
            remainingMinutes = (rem / 520.0).roundToInt().coerceAtLeast(if (rem > 50) 1 else 0)
            etaClock = clockFmt.format(Date(System.currentTimeMillis() + remainingMinutes * 60_000L))
            checkOverspeed()
            notifyUi()

            demoPointCursor++
            mainHandler.postDelayed(this, 2400L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        prefs = RidePrefs.load(this)
        currentLat = prefs.homeLat
        currentLon = prefs.homeLon
        voice = VoiceCoPilot(this)
        locManager = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        sensorManager = getSystemService(Context.SENSOR_SERVICE) as SensorManager
        ensureChannel()
        startForegroundSafe("RideOS ready")
        startGps()
        registerCrashSensor()
        mainHandler.postDelayed(tripTickerRunnable, 1000L)

        // Preload cached Home route on boot so offline maps work immediately
        if (activeRoute == null) {
            activeRoute = RidePrefs.loadCachedHomeRoute(this)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            "INIT" -> {
                startForegroundSafe(statusText)
                startGps()
            }
            "ROUTE_HOME" -> startRouteTo(prefs.homeLat, prefs.homeLon, prefs.homeName, isHome = true)
            "ROUTE_COORDS" -> {
                val destName = intent.getStringExtra("name").orEmpty().ifBlank { "Destination" }
                val lat = intent.getDoubleExtra("lat", prefs.homeLat)
                val lon = intent.getDoubleExtra("lon", prefs.homeLon)
                startRouteTo(lat, lon, destName, isHome = false)
            }
            "ROUTE_SEARCH" -> {
                val query = intent.getStringExtra("query").orEmpty().trim()
                if (query.isNotEmpty()) searchAndRoute(query)
            }
            "PIN_HOME" -> {
                if (hasGpsFix) {
                    val updated = prefs.copy(homeLat = currentLat, homeLon = currentLon)
                    updatePrefs(this, updated)
                    voice.speak("Home pin saved for Krish Villa at your current location.", prefs, urgent = true)
                    updateStatus("Saved exact Home pin (${String.format(Locale.US, "%.4f, %.4f", currentLat, currentLon)})")
                } else {
                    voice.speak("Waiting for GPS lock before saving Home pin.", prefs, urgent = true)
                    updateStatus("Wait for GPS fix first to pin Home")
                }
            }
            "STOP_VOICE" -> {
                voice.stopNow()
                updatePrefs(this, prefs.copy(voiceMuted = true))
                lastSpokenLine = "Voice muted"
                notifyUi()
            }
            "UNMUTE_VOICE" -> {
                updatePrefs(this, prefs.copy(voiceMuted = false))
                lastSpokenLine = "Voice unmuted"
                notifyUi()
            }
            "MEDIA_PREV" -> dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_PREVIOUS)
            "MEDIA_PLAY_PAUSE" -> dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE)
            "MEDIA_NEXT" -> dispatchMediaKey(KeyEvent.KEYCODE_MEDIA_NEXT)
            "REPEAT_VOICE" -> {
                if (!prefs.voiceMuted) {
                    voice.repeatLast(prefs)
                    lastSpokenLine = voice.lastSpokenText
                } else {
                    voice.stopNow()
                }
                notifyUi()
            }
            "TEST_VOICE" -> {
                voice.speak(
                    "Bluetooth earphone voice test successful. Detailed guidance is ready for your ride to Krish Villa, Jagtap Dairy.",
                    prefs,
                    urgent = true
                )
                lastSpokenLine = voice.lastSpokenText
                notifyUi()
            }
            "START_DEMO" -> startDemoRide()
            "STOP_DEMO" -> stopDemo("Demo ride stopped")
            "STOP_NAV" -> {
                archiveCurrentTrip(arrivedHome = false)
                isNavigating = false
                isDemoRide = false
                mainHandler.removeCallbacks(demoRunnable)
                releaseWakeLock()
                voice.speak("Navigation ended.", prefs, urgent = true)
                updateStatus("Navigation stopped")
            }
            "CANCEL_CRASH" -> {
                crashAlertActive = false
                mainHandler.removeCallbacks(crashTickRunnable)
                voice.speak("Alert cancelled. Ride safe.", prefs, urgent = true)
                updateStatus("Crash alert cancelled")
            }
            "TEST_CRASH" -> triggerCrashGuard()
            "RESET_TRIP" -> {
                archiveCurrentTrip(arrivedHome = false)
                resetTripMetrics()
                updateStatus("Trip saved & reset")
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(tripTickerRunnable)
        mainHandler.removeCallbacks(demoRunnable)
        mainHandler.removeCallbacks(crashTickRunnable)
        try { locManager?.removeUpdates(this) } catch (_: Exception) {}
        try { sensorManager?.unregisterListener(this) } catch (_: Exception) {}
        releaseWakeLock()
        voice.shutdown()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startForegroundSafe(text: String) {
        try {
            val notif = buildNotif(text)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIF_ID,
                    notif,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                )
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: Exception) {
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "RideOS Navigation", NotificationManager.IMPORTANCE_LOW)
            )
        }
    }

    private fun buildNotif(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("RideOS Moto Cockpit")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true)
            .build()
    }

    private fun updateStatus(msg: String) {
        statusText = msg
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotif(msg))
        notifyUi()
    }

    private fun notifyUi() {
        mainHandler.post { onStateChanged?.invoke() }
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "RideOS:NavWakeLock").apply {
                acquire(4 * 60 * 60 * 1000L) // up to 4 hours
            }
        } catch (_: Exception) {}
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {}
    }

    private fun startGps() {
        try {
            locManager?.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 2f, this)
            locManager?.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 4000L, 10f, this)
            val last = locManager?.getLastKnownLocation(LocationManager.GPS_PROVIDER)
                ?: locManager?.getLastKnownLocation(LocationManager.NETWORK_PROVIDER)
            if (last != null) {
                currentLat = last.latitude
                currentLon = last.longitude
                hasGpsFix = true
            }
        } catch (_: SecurityException) {
            updateStatus("Grant Location permission for live GPS")
        }
    }

    private fun registerCrashSensor() {
        val sm = sensorManager ?: return
        sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
        sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_UI)
        }
        sm.getDefaultSensor(Sensor.TYPE_GYROSCOPE)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
        sm.getDefaultSensor(Sensor.TYPE_LIGHT)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null || isDemoRide) return
        when (event.sensor.type) {
            Sensor.TYPE_ACCELEROMETER -> {
                val x = event.values[0]
                val y = event.values[1]
                val z = event.values[2]
                val mag = sqrt(x * x + y * y + z * z)
                val delta = if (hasAccelSample) kotlin.math.abs(mag - prevAccelMag) else 0f
                prevAccelMag = mag
                hasAccelSample = true
                // High-G impact threshold (~3.4g) or sharp impact + rapid roll
                val confirmedImpact = mag > 33.5f || (mag > 26.0f && gyroRateDegSec > 180f)
                if (prefs.crashGuard && !crashAlertActive && confirmedImpact && speedKmh >= 15) {
                    triggerCrashGuard()
                } else if (!crashAlertActive && speedKmh >= 12 && delta > 11.5f && mag > 16.5f) {
                    // Real pothole / sharp road jolt detection with 3-second cooldown
                    val now = System.currentTimeMillis()
                    if (now - lastPotholeMs > 3000L) {
                        lastPotholeMs = now
                        tripPotholeCount++
                        notifyUi()
                    }
                }
            }
            Sensor.TYPE_GYROSCOPE -> {
                val gx = event.values[0]
                val gy = event.values[1]
                val gz = event.values[2]
                gyroRateDegSec = Math.toDegrees(sqrt((gx * gx + gy * gy + gz * gz).toDouble())).toFloat()
            }
            Sensor.TYPE_LIGHT -> {
                val lux = event.values[0]
                ambientLux = lux
                if (prefs.autoTheme) {
                    // Hysteresis prevents flickering under streetlights/shadows
                    val shouldBeDark = if (prefs.darkMap) lux < 180f else lux < 14f
                    if (shouldBeDark != prefs.darkMap) {
                        updatePrefs(this, prefs.copy(darkMap = shouldBeDark))
                    }
                }
            }
            Sensor.TYPE_ROTATION_VECTOR -> {
                SensorManager.getRotationMatrixFromVector(rotMatrix, event.values)
                val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
                @Suppress("DEPRECATION")
                val rot = wm?.defaultDisplay?.rotation ?: Surface.ROTATION_0
                val axisX = when (rot) {
                    Surface.ROTATION_90 -> SensorManager.AXIS_Y
                    Surface.ROTATION_180 -> SensorManager.AXIS_MINUS_X
                    Surface.ROTATION_270 -> SensorManager.AXIS_MINUS_Y
                    else -> SensorManager.AXIS_X
                }
                val axisY = when (rot) {
                    Surface.ROTATION_90 -> SensorManager.AXIS_MINUS_X
                    Surface.ROTATION_180 -> SensorManager.AXIS_MINUS_Y
                    Surface.ROTATION_270 -> SensorManager.AXIS_X
                    else -> SensorManager.AXIS_Y
                }
                SensorManager.remapCoordinateSystem(rotMatrix, axisX, axisY, remappedRotMatrix)
                SensorManager.getOrientation(remappedRotMatrix, orientationAngles)

                val rawAzimuth = ((Math.toDegrees(orientationAngles[0].toDouble()) + 360.0) % 360.0).toFloat()
                if (!hasRotationSample) {
                    sensorHeadingDeg = rawAzimuth
                    hasRotationSample = true
                } else {
                    // Angle-wrap-safe low-pass filter so heading never snaps across 359° -> 0°
                    var diff = rawAzimuth - sensorHeadingDeg
                    while (diff > 180f) diff -= 360f
                    while (diff < -180f) diff += 360f
                    sensorHeadingDeg = (sensorHeadingDeg + diff * 0.16f + 360f) % 360f
                }

                // Use GPS bearing at riding speed (>= 8 km/h) and fused gyro+compass when stopped/crawling
                effectiveHeadingDeg = if (speedKmh >= 8) bearingDeg else sensorHeadingDeg

                pitchDeg = Math.toDegrees(orientationAngles[1].toDouble()).toFloat().coerceIn(-60f, 60f)
                val rawRoll = Math.toDegrees(orientationAngles[2].toDouble()).toFloat().coerceIn(-60f, 60f)
                leanAngleDeg = leanAngleDeg + (rawRoll - leanAngleDeg) * 0.2f
                val absLean = kotlin.math.abs(leanAngleDeg)
                if (speedKmh >= 10 && absLean <= 55f && absLean > maxLeanAngleDeg) {
                    maxLeanAngleDeg = absLean
                }

                // Throttle UI heading push to ~8 Hz for buttery smooth rotation without battery drain
                val now = System.currentTimeMillis()
                if (now - lastSensorUiMs > 125L) {
                    lastSensorUiMs = now
                    notifyUi()
                }
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun triggerCrashGuard() {
        crashAlertActive = true
        crashCountdownSec = 15
        mainHandler.removeCallbacks(crashTickRunnable)
        mainHandler.post(crashTickRunnable)
    }

    private fun searchAndRoute(query: String) {
        updateStatus("Searching \"$query\"...")
        thread {
            val found = OsrmRouter.searchPlace(query, currentLat, currentLon)
            if (found == null) {
                voice.speak("Could not find $query. Check internet connection.", prefs, urgent = true)
                updateStatus("Place not found: $query")
                return@thread
            }
            val (name, pt) = found
            startRouteTo(pt.lat, pt.lon, name, isHome = false)
        }
    }

    private fun startRouteTo(toLat: Double, toLon: Double, destName: String, isHome: Boolean) {
        isDemoRide = false
        mainHandler.removeCallbacks(demoRunnable)
        acquireWakeLock()
        updateStatus("Routing to $destName...")
        thread {
            val online = OsrmRouter.fetchRoute(currentLat, currentLon, toLat, toLon, destName)
            val route = when {
                online != null -> {
                    if (isHome) RidePrefs.saveCachedHomeRoute(this, online)
                    online
                }
                isHome -> {
                    val cached = RidePrefs.loadCachedHomeRoute(this)
                    val cachedCloseEnough = cached != null && cached.points.any {
                        GeoMath.distanceMeters(currentLat, currentLon, it.lat, it.lon) < 1200.0
                    }
                    if (cachedCloseEnough && cached != null) cached
                    else PuneOfflineAtlas.buildOfflineHomeCorridor(
                        currentLat, currentLon, toLat, toLon, destName
                    )
                }
                else -> OsrmRouter.buildOfflineDirectRoute(currentLat, currentLon, toLat, toLon, destName)
            }
            applyRoute(route, isHome)
        }
    }

    private fun applyRoute(route: RoutePlan, isHome: Boolean) {
        activeRoute = route
        currentStepIndex = 0
        lastVoiceKey = ""
        isNavigating = true
        if (rideStartMs == 0L) {
            rideStartMs = System.currentTimeMillis()
            val distFromHome = GeoMath.distanceMeters(currentLat, currentLon, prefs.homeLat, prefs.homeLon)
            tripLeftFromHome = distFromHome <= 250.0
        }
        tripDestLabel = route.destinationName
        tripEstimatedSec = route.totalDurationSec.toLong()
        remainingTripMeters = route.totalDistanceMeters
        totalRouteMeters = route.totalDistanceMeters.coerceAtLeast(1)
        remainingMinutes = (route.totalDurationSec / 60.0).roundToInt().coerceAtLeast(1)
        etaClock = clockFmt.format(Date(System.currentTimeMillis() + route.totalDurationSec * 1000L))
        val firstStep = route.steps.firstOrNull()
        distToNextTurnMeters = firstStep?.distanceMeters ?: route.totalDistanceMeters

        val modeLabel = if (route.isOfflineFallback) "offline compass mode" else "turn-by-turn guidance"
        val kmStr = String.format(Locale.US, "%.1f", route.totalDistanceMeters / 1000.0)
        val greeting = "Starting $modeLabel to ${route.destinationName}. $kmStr kilometers, about $remainingMinutes minutes."
        if (!prefs.voiceMuted) {
            voice.speak(greeting, prefs, urgent = true)
            lastSpokenLine = voice.lastSpokenText
        }
        updateStatus(if (isHome && route.isOfflineFallback) "Offline Home route to ${route.destinationName}" else "Navigating to ${route.destinationName} ($kmStr km)")
    }

    private fun startDemoRide() {
        mainHandler.removeCallbacks(demoRunnable)
        acquireWakeLock()
        isDemoRide = true
        isNavigating = true
        tripDistanceMeters = 0.0
        maxSpeedKmh = 0
        rideStartMs = System.currentTimeMillis()
        lastVoiceKey = ""
        lastSpeedAlertMs = 0L
        demoStepCursor = 0
        demoPointCursor = 0

        // Realistic Pune corridor approaching Jagtap Dairy Chowk / Krish Villa
        val pts = listOf(
            GeoPt(18.5620, 73.8060), // Aundh-University start
            GeoPt(18.5660, 73.8025),
            GeoPt(18.5705, 73.7990),
            GeoPt(18.5750, 73.7955), // Aundh Link Rd
            GeoPt(18.5795, 73.7920),
            GeoPt(18.5835, 73.7900), // DP Rd corner
            GeoPt(18.5868, 73.7885),
            GeoPt(18.5895, 73.7868), // Jagtap Dairy approach
            GeoPt(18.5910, 73.7848),
            GeoPt(PuneOfflineAtlas.HOME_LAT, PuneOfflineAtlas.HOME_LON)  // Krish Villa, Jagtap Dairy
        )
        val steps = listOf(
            RouteStep(ManeuverType.STRAIGHT, "Continue straight", "University Road", 600, 60, 18.5705, 73.7990),
            RouteStep(ManeuverType.SLIGHT_LEFT, "Keep left", "Aundh Link Rd", 450, 48, 18.5750, 73.7955),
            RouteStep(ManeuverType.ROUNDABOUT, "2nd exit", "DP Road Circle", 380, 42, 18.5835, 73.7900, exitNumber = 2),
            RouteStep(ManeuverType.RIGHT, "Turn right", "Jagtap Dairy Rd", 260, 30, 18.5895, 73.7868),
            RouteStep(ManeuverType.ARRIVE, "Arrive", "Krish Villa, Jagtap Dairy", 120, 15, PuneOfflineAtlas.HOME_LAT, PuneOfflineAtlas.HOME_LON)
        )
        val plan = RoutePlan(
            destinationName = "Krish Villa, Jagtap Dairy",
            destLat = PuneOfflineAtlas.HOME_LAT,
            destLon = PuneOfflineAtlas.HOME_LON,
            totalDistanceMeters = 4200,
            totalDurationSec = 420,
            points = pts,
            steps = steps,
            isOfflineFallback = false
        )
        demoRoute = plan
        activeRoute = plan
        currentStepIndex = 0
        currentLat = pts[0].lat
        currentLon = pts[0].lon
        bearingDeg = GeoMath.bearingDegrees(pts[0].lat, pts[0].lon, pts[1].lat, pts[1].lon)
        voice.speak("Starting demo ride to Krish Villa, Jagtap Dairy. Put in your Bluetooth earphones to hear every detailed turn cue.", prefs, urgent = true)
        lastSpokenLine = voice.lastSpokenText
        updateStatus("Demo Ride → Krish Villa, Jagtap Dairy")
        mainHandler.postDelayed(demoRunnable, 2000L)
    }

    private fun stopDemo(msg: String) {
        isDemoRide = false
        isNavigating = false
        mainHandler.removeCallbacks(demoRunnable)
        releaseWakeLock()
        updateStatus(msg)
    }

    override fun onLocationChanged(loc: Location) {
        if (isDemoRide) return
        if (loc.hasAccuracy() && loc.accuracy > 55f && hasGpsFix) return

        val prev = lastLocation
        if (prev != null && loc.distanceTo(prev) > 3f && loc.distanceTo(prev) < 500f) {
            tripDistanceMeters += loc.distanceTo(prev)
        }
        lastLocation = loc
        currentLat = loc.latitude
        currentLon = loc.longitude
        hasGpsFix = true
        gpsAccuracyM = if (loc.hasAccuracy()) loc.accuracy.roundToInt() else 0
        speedKmh = if (loc.hasSpeed()) (loc.speed * 3.6f).roundToInt().coerceAtLeast(0) else 0
        val nowMs = System.currentTimeMillis()
        if (lastSpeedSampleMs > 0L) {
            val dtMs = nowMs - lastSpeedSampleMs
            val drop = lastSpeedSampleKmh - speedKmh
            if (dtMs in 400L..2800L && drop >= 14 && lastSpeedSampleKmh >= 20 && nowMs - lastHardBrakeMs > 4000L) {
                lastHardBrakeMs = nowMs
                tripHardBrakeCount++
            }
        }
        lastSpeedSampleKmh = speedKmh
        lastSpeedSampleMs = nowMs
        if (rideStartMs == 0L && (speedKmh >= 5 || tripDistanceMeters > 25.0)) {
            rideStartMs = nowMs
            tripLeftFromHome = GeoMath.distanceMeters(currentLat, currentLon, prefs.homeLat, prefs.homeLon) <= 250.0
        }
        if (speedKmh > maxSpeedKmh) maxSpeedKmh = speedKmh
        if (loc.hasBearing() && loc.speed > 1.5f) {
            bearingDeg = loc.bearing
            if (speedKmh >= 8) effectiveHeadingDeg = bearingDeg
        }
        if (loc.hasAltitude()) altitudeM = loc.altitude.roundToInt()

        if (isNavigating) {
            updateActiveNavigation()
            checkOverspeed()
        }
        notifyUi()
    }

    private fun updateActiveNavigation() {
        val route = activeRoute ?: return
        val distToDest = GeoMath.distanceMeters(currentLat, currentLon, route.destLat, route.destLon).roundToInt()
        remainingTripMeters = distToDest
        val avgMs = if (speedKmh >= 10) speedKmh / 3.6 else 8.3
        val estSec = (distToDest / avgMs).roundToInt()
        remainingMinutes = (estSec / 60.0).roundToInt().coerceAtLeast(if (distToDest > 50) 1 else 0)
        etaClock = clockFmt.format(Date(System.currentTimeMillis() + estSec * 1000L))

        if (distToDest <= 35) {
            val arrivedHome = GeoMath.distanceMeters(route.destLat, route.destLon, prefs.homeLat, prefs.homeLon) <= 250.0
            val arrive = RouteStep(ManeuverType.ARRIVE, "Arrive", route.destinationName, 0, 0, route.destLat, route.destLon)
            speakAndSync("You have arrived at ${route.destinationName}. Ride safe!", arrive, 0, true)
            archiveCurrentTrip(arrivedHome = arrivedHome)
            isNavigating = false
            releaseWakeLock()
            updateStatus("Arrived at ${route.destinationName}")
            return
        }

        val step = route.steps.getOrNull(currentStepIndex) ?: return
        val distToStep = GeoMath.distanceMeters(currentLat, currentLon, step.lat, step.lon).roundToInt()
        distToNextTurnMeters = distToStep

        if (distToStep <= 35 && currentStepIndex < route.steps.lastIndex) {
            currentStepIndex++
            val nextS = route.steps.getOrNull(currentStepIndex)
            val afterS = route.steps.getOrNull(currentStepIndex + 1)
            if (nextS != null) {
                val phrase = voice.buildTurnPhrase(nextS, 0, afterS, remainingMinutes, prefs, isNow = true)
                speakAndSync(phrase, nextS, 0, true)
            }
        } else {
            announceProximity(route, currentStepIndex, distToStep)
        }

        // Off-route check (> 120m from route polyline & not offline direct mode)
        if (!route.isOfflineFallback && System.currentTimeMillis() - lastOffRouteMs > 25_000L) {
            var nearest = Double.MAX_VALUE
            for (p in route.points) {
                val d = GeoMath.distanceMeters(currentLat, currentLon, p.lat, p.lon)
                if (d < nearest) nearest = d
            }
            if (nearest > 120.0) {
                lastOffRouteMs = System.currentTimeMillis()
                voice.speak("You are off route. Recalculating.", prefs, urgent = true)
                startRouteTo(route.destLat, route.destLon, route.destinationName, route.destinationName == prefs.homeName)
            }
        }
    }

    private fun announceProximity(route: RoutePlan, idx: Int, distMeters: Int) {
        val bucket = when {
            distMeters <= 55 -> 50
            distMeters <= 115 -> 100
            distMeters <= 215 -> 200
            distMeters <= 320 -> 300
            distMeters <= 530 -> 500
            distMeters <= 1050 -> 1000
            else -> return
        }
        val key = "$idx|$bucket"
        if (key == lastVoiceKey) return
        if (prefs.voiceVerbosity == "quiet" && bucket > 100) return
        lastVoiceKey = key

        val step = route.steps.getOrNull(idx) ?: return
        val nextS = route.steps.getOrNull(idx + 1)
        val phrase = voice.buildTurnPhrase(step, distMeters, nextS, remainingMinutes, prefs, isNow = bucket <= 50)
        speakAndSync(phrase, step, distMeters, false)
    }

    private fun checkOverspeed() {
        if (prefs.speedAlertKmh <= 0) return
        val now = System.currentTimeMillis()
        if (speedKmh > prefs.speedAlertKmh && now - lastSpeedAlertMs > 25_000L) {
            lastSpeedAlertMs = now
            voice.speak("Speed alert. You are doing $speedKmh kilometers per hour.", prefs, urgent = false)
            lastSpokenLine = voice.lastSpokenText
        }
    }

    private fun dispatchMediaKey(keyCode: Int) {
        try {
            val am = getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, keyCode))
            am.dispatchMediaKeyEvent(KeyEvent(KeyEvent.ACTION_UP, keyCode))
        } catch (_: Exception) {
        }
    }

    private fun speakAndSync(phrase: String, step: RouteStep, distMeters: Int, urgent: Boolean) {
        if (!prefs.voiceMuted) {
            voice.speak(phrase, prefs, urgent = urgent)
        } else {
            voice.stopNow()
        }
        lastSpokenLine = phrase
        // Mirror straight to Verve Neo watch bridge if connected
        VerveBleService.onNewNavTurn(
            NavState(
                maneuver = step.maneuver,
                instruction = step.instruction,
                distanceMeters = distMeters,
                roadName = step.roadName,
                remainingKm = remainingTripMeters / 1000.0,
                eta = etaClock,
                etaMinutes = "$remainingMinutes min",
                sourceApp = "RideOS"
            )
        )
        notifyUi()
    }

    private fun archiveCurrentTrip(arrivedHome: Boolean) {
        val start = rideStartMs
        if (start <= 0L) return
        val end = System.currentTimeMillis()
        val distKm = tripDistanceMeters / 1000.0
        val totalSec = ((end - start) / 1000L).coerceAtLeast(0L)
        if (distKm < 0.1 && totalSec < 60L) return

        val fuelCount = FuelLogStore.loadStops(this).count { it.timestampMs in start..end }
        val avgSpd = if (tripMovingSec > 5L) ((distKm / (tripMovingSec / 3600.0))).roundToInt() else 0
        val originLabel = if (tripLeftFromHome) "Home" else "Ride"
        val destLabel = when {
            arrivedHome -> "Home"
            tripDestLabel.isNotBlank() -> tripDestLabel
            else -> "Local Trip"
        }
        val title = if (originLabel == "Ride" && destLabel == "Local Trip") "Local Ride" else "$originLabel -> $destLabel"

        TripLogStore.addTrip(
            this,
            TripRecord(
                id = end,
                title = title,
                leftFromHome = tripLeftFromHome,
                arrivedHome = arrivedHome,
                startMs = start,
                endMs = end,
                movingSec = tripMovingSec,
                stoppedSec = tripStoppedSec,
                stopCount = tripStopCount,
                longestStopSec = tripLongestStopSec,
                distanceKm = Math.round(distKm * 100.0) / 100.0,
                avgSpeedKmh = avgSpd.coerceIn(0, 220),
                maxSpeedKmh = maxSpeedKmh,
                potholeCount = tripPotholeCount,
                hardBrakeCount = tripHardBrakeCount,
                maxLeanDeg = maxLeanAngleDeg.roundToInt(),
                fuelStopCount = fuelCount,
                estimatedSec = tripEstimatedSec
            )
        )
        resetTripMetrics()
    }

    private fun resetTripMetrics() {
        tripDistanceMeters = 0.0
        maxSpeedKmh = 0
        maxLeanAngleDeg = 0f
        rideStartMs = 0L
        tripLeftFromHome = false
        tripMovingSec = 0L
        tripStoppedSec = 0L
        tripStopCount = 0
        tripLongestStopSec = 0L
        tripPotholeCount = 0
        tripHardBrakeCount = 0
        tripEstimatedSec = 0L
        tripDestLabel = ""
        currentStopStreakSec = 0L
        currentStopCounted = false
    }

    @Deprecated("Deprecated in Java")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
}
