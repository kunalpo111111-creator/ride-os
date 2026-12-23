package com.verveneo.navbridge

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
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
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Verve Neo Nav v4.0 foreground BLE service:
 * - Smart Hybrid Engine:
 *     * Pre-loads BIG 240x280 BGR565 arrow watch faces (0x83, clock cleared at y=0..98px)
 *     * Streams INSTANT (<0.3s) live Unicode-arrow updates (0x6B) with 1 clean gentle buzz
 * - Smart Countdown Milestones (1000/500/300/200/100/50m) so your wrist isn't spammed
 * - Two-Way Watch <-> Phone Link:
 *     * Live RTT ping via 0x6D keepalive ACK
 *     * Auto-ACKs incoming watch frames (0x04, 0x05, 0x09, 0x74, 0x84, 0x86)
 *     * Logs live watch->phone events and optionally re-pushes current turn when 0x74 arrives
 * - High-priority BLE (CONNECTION_PRIORITY_HIGH) + 1ms 0x83 pacing + auto-reconnect backoff
 */
@SuppressLint("MissingPermission")
class VerveBleService : Service() {

    companion object {
        private const val CHANNEL_ID = "verve_neo_nav"
        private const val NOTIF_ID = 4201

        private val DEMO_TURNS = listOf(
            NavState(ManeuverType.RIGHT, "Turn right", 220, "FC Road", 14.6, "07:42", "24 min", "Demo"),
            NavState(ManeuverType.LEFT, "Turn left", 150, "Baner Rd", 11.2, "07:36", "18 min", "Demo"),
            NavState(ManeuverType.ROUNDABOUT, "2nd exit", 300, "University Cir", 8.5, "07:29", "14 min", "Demo"),
            NavState(ManeuverType.U_TURN_LEFT, "U-turn", 100, "Service Ln", 3.1, "07:18", "6 min", "Demo"),
            NavState(ManeuverType.ARRIVE, "Arrive", 50, "Destination", 0.1, "07:12", "1 min", "Demo")
        )

        // Comprehensive 24-step simulated trip covering all 11 maneuver types + full distance/buzz countdowns
        private val DEMO_TRIP = listOf(
            NavState(ManeuverType.STRAIGHT, "Straight", 1200, "Mumbai-Pune Hwy", 8.4, "14:28", "18 min", "Demo Trip"),
            NavState(ManeuverType.STRAIGHT, "Straight", 500, "Mumbai-Pune Hwy", 7.7, "14:28", "16 min", "Demo Trip"),
            NavState(ManeuverType.SLIGHT_LEFT, "Keep left", 300, "Wakad Flyover", 7.1, "14:27", "15 min", "Demo Trip"),
            NavState(ManeuverType.RIGHT, "Turn right", 400, "Jagtap Dairy Rd", 6.5, "14:27", "14 min", "Demo Trip"),
            NavState(ManeuverType.RIGHT, "Turn right", 220, "Jagtap Dairy Rd", 6.3, "14:27", "13 min", "Demo Trip"),
            NavState(ManeuverType.RIGHT, "Turn right", 100, "Jagtap Dairy Rd", 6.2, "14:27", "13 min", "Demo Trip"),
            NavState(ManeuverType.RIGHT, "Turn right", 50, "Jagtap Dairy Rd", 6.1, "14:27", "13 min", "Demo Trip"),
            NavState(ManeuverType.SLIGHT_RIGHT, "Keep right", 250, "Aundh Link Rd", 5.4, "14:26", "11 min", "Demo Trip"),
            NavState(ManeuverType.SHARP_LEFT, "Sharp left", 200, "DP Road", 4.8, "14:26", "10 min", "Demo Trip"),
            NavState(ManeuverType.SHARP_LEFT, "Sharp left", 100, "DP Road", 4.7, "14:26", "10 min", "Demo Trip"),
            NavState(ManeuverType.SHARP_LEFT, "Sharp left", 50, "DP Road", 4.6, "14:26", "10 min", "Demo Trip"),
            NavState(ManeuverType.ROUNDABOUT, "2nd exit", 300, "University Cir", 3.9, "14:25", "8 min", "Demo Trip"),
            NavState(ManeuverType.ROUNDABOUT, "2nd exit", 150, "University Cir", 3.7, "14:25", "8 min", "Demo Trip"),
            NavState(ManeuverType.ROUNDABOUT, "2nd exit", 50, "University Cir", 3.6, "14:25", "7 min", "Demo Trip"),
            NavState(ManeuverType.LEFT, "Turn left", 220, "FC Road", 2.8, "14:25", "6 min", "Demo Trip"),
            NavState(ManeuverType.LEFT, "Turn left", 100, "FC Road", 2.7, "14:25", "6 min", "Demo Trip"),
            NavState(ManeuverType.LEFT, "Turn left", 50, "FC Road", 2.6, "14:25", "5 min", "Demo Trip"),
            NavState(ManeuverType.SHARP_RIGHT, "Sharp right", 180, "JM Road", 1.9, "14:24", "4 min", "Demo Trip"),
            NavState(ManeuverType.U_TURN_LEFT, "U-turn", 180, "Service Ln", 1.4, "14:24", "3 min", "Demo Trip"),
            NavState(ManeuverType.U_TURN_LEFT, "U-turn", 80, "Service Ln", 1.3, "14:24", "3 min", "Demo Trip"),
            NavState(ManeuverType.U_TURN_RIGHT, "U-turn right", 140, "Side Access Rd", 0.8, "14:23", "2 min", "Demo Trip"),
            NavState(ManeuverType.ARRIVE, "Arrive", 120, "Destination", 0.1, "14:23", "1 min", "Demo Trip"),
            NavState(ManeuverType.ARRIVE, "Arrive", 50, "Destination", 0.0, "14:23", "1 min", "Demo Trip"),
            NavState(ManeuverType.ARRIVE, "Arrive", 0, "You arrived!", 0.0, "14:23", "0 min", "Demo Trip")
        )

        @Volatile var isConnected = false
        @Volatile var isDemoTripRunning = false
        @Volatile var demoTripProgress = ""
        @Volatile var statusText = "Idle — tap Connect"
        @Volatile var lastPreview: Bitmap? = null
        @Volatile var lastTurn: NavState = DEMO_TURNS[0]
        @Volatile var lastRawMapsText: String = "Waiting for Google Maps / Waze / OsmAnd..."
        @Volatile var lastWatchEvent: String = "No watch→phone events yet"
        @Volatile var lastRttMs: Long = -1L
        @Volatile var turnsSentCount: Int = 0
        @Volatile var maxWriteBytesInfo: Int = 240
        @Volatile var prefs: HudPrefs = HudPrefs()
        @Volatile private var demoIdx = 0
        @Volatile private var demoTripIdx = 0
        @Volatile private var activeInstance: VerveBleService? = null

        var onStatusChanged: (() -> Unit)? = null

        fun onNewNavTurn(state: NavState) {
            lastTurn = state
            activeInstance?.handleTurnUpdate(state)
            activeInstance?.notifyUi()
        }

        fun updatePrefs(context: Context, next: HudPrefs) {
            prefs = next
            next.save(context)
            activeInstance?.notifyUi()
        }
    }

    private var gatt: BluetoothGatt? = null
    private var writeChar: BluetoothGattCharacteristic? = null
    private var maxWriteBytes = 240
    private var userDisconnected = false
    private var reconnectAttempt = 0

    private val mainHandler = Handler(Looper.getMainLooper())
    private val workerThread = HandlerThread("verve-ble-worker").apply { start() }
    private val workerHandler = Handler(workerThread.looper)

    @Volatile private var ack83Latch: CountDownLatch? = null
    @Volatile private var ack86Latch: CountDownLatch? = null
    @Volatile private var ack6BLatch: CountDownLatch? = null
    @Volatile private var lastAck86Seq: Int = 0
    @Volatile private var lastPingSentMs: Long = 0L
    @Volatile private var pendingUpload: NavState? = null
    private val uploading = AtomicBoolean(false)

    private var lastUploadTimeMs = 0L
    private var lastFastTextTimeMs = 0L
    private var lastFastTextKey: String = ""
    private var lastMilestoneKey: String = ""
    private var lastPhoneBuzzKey: String = ""
    private var lastUploadedManeuver: ManeuverType? = null
    private var lastUploadedRoad: String = ""

    private val timeFmt = SimpleDateFormat("HH:mm:ss", Locale.US)

    private val keepaliveRunnable = object : Runnable {
        override fun run() {
            if (isConnected && !uploading.get()) {
                lastPingSentMs = System.currentTimeMillis()
                sendRaw(VerveProtocol.keepalive0x6D())
            }
            mainHandler.postDelayed(this, 15000L)
        }
    }

    private val reconnectRunnable = Runnable {
        if (!userDisconnected && !isConnected && prefs.autoReconnect) {
            connectWatch()
        }
    }

    private val delayedUploadRunnable = Runnable {
        val queued = pendingUpload
        if (queued != null && isConnected) {
            pendingUpload = null
            enqueueUpload(queued, force = false)
        }
    }

    private val demoTripRunnable = object : Runnable {
        override fun run() {
            if (!isDemoTripRunning) return
            if (demoTripIdx >= DEMO_TRIP.size) {
                stopDemoTrip("Demo Trip finished (${DEMO_TRIP.size} situations)")
                return
            }
            val step = DEMO_TRIP[demoTripIdx]
            val stepNum = demoTripIdx + 1
            demoTripProgress = "$stepNum/${DEMO_TRIP.size}"
            val distStr = HudRenderer.formatDistance(step.distanceMeters, prefs.useMph)
            val remStr = String.format(Locale.US, "%.1fkm", step.remainingKm)
            lastTurn = step
            lastRawMapsText = "[Demo Trip $demoTripProgress] ${step.instruction} $distStr · ${step.roadName} · ${step.etaMinutes} · $remStr · ETA ${step.eta}"
            handleTurnUpdate(step)
            updateStatus("Demo Trip $demoTripProgress: ${step.instruction} $distStr")
            demoTripIdx++
            mainHandler.postDelayed(this, 3500L)
        }
    }

    private fun startDemoTrip() {
        mainHandler.removeCallbacks(demoTripRunnable)
        demoTripIdx = 0
        lastFastTextKey = ""
        lastMilestoneKey = ""
        lastPhoneBuzzKey = ""
        lastUploadedManeuver = null
        lastUploadedRoad = ""
        isDemoTripRunning = true
        demoTripProgress = "1/${DEMO_TRIP.size}"
        mainHandler.post(demoTripRunnable)
    }

    private fun stopDemoTrip(msg: String = "Demo Trip stopped") {
        isDemoTripRunning = false
        demoTripProgress = ""
        mainHandler.removeCallbacks(demoTripRunnable)
        updateStatus(msg)
    }

    override fun onCreate() {
        super.onCreate()
        activeInstance = this
        prefs = HudPrefs.load(this)
        ensureChannel()
        try {
            val notif = buildNotif("Ready to connect VERVE NEO")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: SecurityException) {
            statusText = "Allow Bluetooth permission first"
        }
        mainHandler.postDelayed(keepaliveRunnable, 15000L)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            "CONNECT" -> {
                userDisconnected = false
                reconnectAttempt = 0
                connectWatch()
            }
            "DISCONNECT" -> {
                userDisconnected = true
                if (isDemoTripRunning) stopDemoTrip("Disconnected — Demo Trip stopped")
                mainHandler.removeCallbacks(reconnectRunnable)
                mainHandler.removeCallbacks(delayedUploadRunnable)
                disconnectWatch()
            }
            "START_DEMO_TRIP" -> startDemoTrip()
            "STOP_DEMO_TRIP" -> stopDemoTrip()
            "SYNC_TIME" -> {
                if (isConnected) {
                    workerHandler.post {
                        sendRaw(VerveProtocol.timeSync0x68())
                        updateStatus("Clock synced (0x68)")
                    }
                } else {
                    updateStatus("Connect watch first")
                }
            }
            "DEMO_NEXT" -> {
                demoIdx = (demoIdx + 1) % DEMO_TURNS.size
                val next = DEMO_TURNS[demoIdx]
                lastTurn = next
                lastRawMapsText = "[Demo] ${next.instruction} · ${HudRenderer.formatDistance(next.distanceMeters, prefs.useMph)} · ${next.roadName}"
                handleTurnUpdate(next)
                notifyUi()
            }
            "TEST_0X6B" -> sendLiveText0x6B(lastTurn, force = true)
            "TEST_HUD" -> enqueueUpload(lastTurn, force = true)
            "FIND_WATCH" -> {
                if (isConnected) {
                    workerHandler.post {
                        sendRaw(VerveProtocol.findWatch0x0B())
                        updateStatus("Find Watch alarm active — press watch button to stop")
                    }
                } else {
                    updateStatus("Connect watch first")
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        activeInstance = null
        isDemoTripRunning = false
        mainHandler.removeCallbacks(demoTripRunnable)
        mainHandler.removeCallbacks(keepaliveRunnable)
        mainHandler.removeCallbacks(reconnectRunnable)
        mainHandler.removeCallbacks(delayedUploadRunnable)
        disconnectWatch()
        workerThread.quitSafely()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun notifyUi() {
        mainHandler.post { onStatusChanged?.invoke() }
    }

    private fun updateStatus(msg: String) {
        statusText = msg
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotif(msg))
        notifyUi()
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
            .setContentTitle("Verve Neo Nav v4")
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
            updateStatus("VERVE NEO not found — pair once in Bluetooth settings")
            return
        }
        updateStatus("Connecting to VERVE NEO...")
        gatt?.close()
        gatt = device.connectGatt(this, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
    }

    private fun disconnectWatch() {
        isConnected = false
        writeChar = null
        lastRttMs = -1L
        gatt?.disconnect()
        gatt?.close()
        gatt = null
        updateStatus("Disconnected")
    }

    private fun scheduleReconnect() {
        if (userDisconnected || !prefs.autoReconnect) return
        val delays = longArrayOf(4000L, 8000L, 15000L)
        val delay = delays[minOf(reconnectAttempt, delays.lastIndex)]
        reconnectAttempt++
        updateStatus("Dropped — reconnecting in ${delay / 1000}s...")
        mainHandler.removeCallbacks(reconnectRunnable)
        mainHandler.postDelayed(reconnectRunnable, delay)
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                reconnectAttempt = 0
                updateStatus("Connected — boosting BLE speed...")
                g.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
                g.requestMtu(247)
            } else {
                isConnected = false
                writeChar = null
                lastRttMs = -1L
                if (!userDisconnected && prefs.autoReconnect) {
                    scheduleReconnect()
                } else {
                    updateStatus("Watch disconnected")
                }
            }
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            maxWriteBytes = if (status == BluetoothGatt.GATT_SUCCESS && mtu >= 243) 240 else 20
            maxWriteBytesInfo = maxWriteBytes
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
            updateStatus("Ready · ${maxWriteBytes}B writes")
            workerHandler.postDelayed({
                sendRaw(VerveProtocol.timeSync0x68())
                lastPingSentMs = System.currentTimeMillis()
                sendRaw(VerveProtocol.keepalive0x6D())
            }, 500)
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
        if (bytes[0] != 0x00.toByte() || bytes[1] != 0xFC.toByte()) return
        val seq = bytes[3].toInt() and 0xFF
        val type = bytes[4].toInt() and 0xFF
        val cmd = bytes[5].toInt() and 0xFF

        when {
            type == 0x04 && cmd == 0x83 -> ack83Latch?.countDown()
            type == 0x04 && cmd == 0x6B -> ack6BLatch?.countDown()
            type == 0x04 && cmd == 0x6D -> {
                if (lastPingSentMs > 0L) {
                    lastRttMs = System.currentTimeMillis() - lastPingSentMs
                    notifyUi()
                }
            }
            type == 0x01 && cmd == 0x86 -> {
                lastAck86Seq = seq
                ack86Latch?.countDown()
            }
            type == 0x01 -> {
                // Two-way watch -> phone event: always ACK so the watch never loops/hangs
                sendRaw(VerveProtocol.ack(seq, cmd))
                val ts = timeFmt.format(Date())
                val payloadPreview = bytes.drop(10).take(6)
                    .joinToString(" ") { String.format(Locale.US, "%02X", it.toInt() and 0xFF) }
                val cmdHex = String.format(Locale.US, "0x%02X", cmd)
                lastWatchEvent = "$ts · Watch→Phone $cmdHex [$payloadPreview]"

                // If watch sends bidirectional event 0x74, optionally refresh the current turn instantly
                if (cmd == 0x74 && prefs.twoWayRefreshOn0x74) {
                    sendLiveText0x6B(lastTurn, force = true)
                }
                notifyUi()
            }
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
            try { Thread.sleep(2L) } catch (_: InterruptedException) { return false }
        }
        return false
    }

    private fun shortArrowFor(maneuver: ManeuverType): String = when (maneuver) {
        ManeuverType.STRAIGHT -> "↑"
        ManeuverType.SLIGHT_LEFT -> "↖"
        ManeuverType.LEFT -> "←"
        ManeuverType.SHARP_LEFT -> "↙"
        ManeuverType.SLIGHT_RIGHT -> "↗"
        ManeuverType.RIGHT -> "→"
        ManeuverType.SHARP_RIGHT -> "↘"
        ManeuverType.U_TURN_LEFT -> "↶"
        ManeuverType.U_TURN_RIGHT -> "↷"
        ManeuverType.ROUNDABOUT -> "↻"
        ManeuverType.ARRIVE -> "◎"
    }

    private fun milestoneBucket(meters: Int): Int = when {
        meters <= 60 -> 50
        meters <= 120 -> 100
        meters <= 220 -> 200
        meters <= 320 -> 300
        meters <= 520 -> 500
        meters <= 1050 -> 1000
        else -> 2000
    }

    private fun pulseCountFor(meters: Int): Int {
        if (!prefs.escalatingBuzz) return 1
        return when {
            meters <= 60 -> 3   // Imminent turn (50m / NOW): 3 crisp self-stopping buzzes
            meters <= 120 -> 2  // Approaching turn (100m): 2 quick self-stopping buzzes
            else -> 1           // Far milestone (1km / 500m / 300m / 200m): 1 gentle buzz
        }
    }

    private fun triggerPhoneBuzz(state: NavState) {
        if (!prefs.phoneEscalatingBuzz) return
        val milestone = milestoneBucket(state.distanceMeters)
        val key = "${state.maneuver}|${state.roadName}|$milestone"
        if (key == lastPhoneBuzzKey) return
        lastPhoneBuzzKey = key

        val timings = when {
            state.distanceMeters <= 60 -> longArrayOf(0, 220, 110, 220, 110, 320) // 3× strong turn-now buzz
            state.distanceMeters <= 120 -> longArrayOf(0, 200, 120, 220)          // 2× approaching 100m buzz
            else -> longArrayOf(0, 160)                                            // 1× gentle heads-up buzz
        }
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            if (vibrator.hasVibrator()) {
                vibrator.vibrate(VibrationEffect.createWaveform(timings, -1))
            }
        } catch (_: Exception) {
        }
    }

    private fun sendLiveText0x6B(state: NavState, force: Boolean) {
        if (!isConnected) {
            if (force) updateStatus("Connect watch first")
            return
        }
        if (uploading.get()) return
        val now = System.currentTimeMillis()
        val distText = HudRenderer.formatDistance(state.distanceMeters, prefs.useMph)
        val road = state.roadName.ifBlank { "Ahead" }
        val key = "${state.maneuver}|$distText|$road"
        val milestone = milestoneBucket(state.distanceMeters)
        val milestoneKey = "${state.maneuver}|$road|$milestone"

        if (!force) {
            if (key == lastFastTextKey || now - lastFastTextTimeMs < prefs.fastTextCooldownMs) return
            if (prefs.smartMilestones && milestoneKey == lastMilestoneKey) return
        }

        val pulses = if (force) 1 else pulseCountFor(state.distanceMeters)
        val urgencySuffix = when {
            !force && state.distanceMeters <= 60 -> " NOW"
            !force && state.distanceMeters <= 120 -> " !"
            else -> ""
        }
        val title = "${shortArrowFor(state.maneuver)} $distText$urgencySuffix"
        val remStr = if (state.remainingKm > 0.0) {
            if (prefs.useMph) String.format(Locale.US, "%.1f mi", state.remainingKm * 0.621371)
            else String.format(Locale.US, "%.1f km", state.remainingKm)
        } else ""
        val bodyParts = mutableListOf(road)
        if (state.etaMinutes.isNotBlank()) bodyParts.add(state.etaMinutes)
        if (remStr.isNotEmpty()) bodyParts.add(remStr)
        if (state.eta.isNotBlank() && state.eta != "--:--") bodyParts.add("ETA ${state.eta}")
        val body = bodyParts.joinToString(" | ")
        val appId = prefs.notifyAppId

        workerHandler.post {
            val started = System.currentTimeMillis()
            var anyAcked = false
            var sentOk = true

            // Escalating safe buzz: repeats 0x6B (each stops cleanly on its own, never gets stuck like 0x0B)
            for (p in 1..pulses) {
                val writes = VerveProtocol.notification0x6B(title, body, appId = appId, maxWriteBytes = maxWriteBytes)
                val latch = CountDownLatch(1)
                ack6BLatch = latch
                for (chunk in writes) {
                    if (!sendRaw(chunk)) sentOk = false
                    if (writes.size > 1) try { Thread.sleep(2L) } catch (_: InterruptedException) {}
                }
                if (!sentOk) {
                    updateStatus("0x6B write failed")
                    return@post
                }
                if (latch.await(1500, TimeUnit.MILLISECONDS)) anyAcked = true
                if (p < pulses) {
                    val gapMs = if (pulses >= 3) 650L else 850L
                    try { Thread.sleep(gapMs) } catch (_: InterruptedException) {}
                }
            }

            lastFastTextTimeMs = System.currentTimeMillis()
            lastFastTextKey = key
            lastMilestoneKey = milestoneKey
            turnsSentCount++
            val ms = lastFastTextTimeMs - started
            val pulseNote = if (pulses > 1) " · ${pulses}× buzz" else ""
            updateStatus(if (anyAcked) "Instant 0x6B: $title (${ms}ms$pulseNote)" else "Instant 0x6B sent: $title$pulseNote")
        }
    }

    private fun handleTurnUpdate(state: NavState) {
        val p = prefs

        // 0) Escalating phone vibration in pocket/mount (1x -> 2x at 100m -> 3x at 50m, ZERO watch popup overlap)
        triggerPhoneBuzz(state)

        if (!isConnected) return

        // 1) Optional watch 0x6B text notification (only in "fast" or "hybrid" — stock firmware always overlays screen)
        if (p.updateMode == "fast" || p.updateMode == "hybrid") {
            sendLiveText0x6B(state, force = false)
        }

        // 2) Auto-update the big amber 0x83 watch face cleanly (no popup covering it in "hud" mode!)
        if (p.updateMode == "hud" || p.updateMode == "hybrid") {
            val turnChanged = state.maneuver != lastUploadedManeuver || state.roadName != lastUploadedRoad
            val enteringPreloadWindow = state.distanceMeters <= p.autoUpdateAtMeters
            val elapsed = System.currentTimeMillis() - lastUploadTimeMs
            if (turnChanged && (enteringPreloadWindow || state.distanceMeters > p.autoUpdateAtMeters + 150)) {
                if (elapsed >= p.minCooldownMs) {
                    enqueueUpload(state, force = false)
                } else {
                    pendingUpload = state
                    mainHandler.removeCallbacks(delayedUploadRunnable)
                    mainHandler.postDelayed(delayedUploadRunnable, maxOf(250L, p.minCooldownMs - elapsed))
                }
            }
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
            gatt?.requestConnectionPriority(BluetoothGatt.CONNECTION_PRIORITY_HIGH)
            val bmp = HudRenderer.render(state, prefs, drawClockGuide = false)
            lastPreview = HudRenderer.render(state, prefs, drawClockGuide = prefs.clockZone == "top")
            val payload = VerveProtocol.encodeBitmapToBgr565Payload(bmp)
            val blocks = VerveProtocol.splitPayloadIntoBlocks(payload)

            updateStatus("Uploading big arrow HUD (${blocks.size} blocks)...")

            val latch86 = CountDownLatch(1)
            ack86Latch = latch86
            sendRaw(VerveProtocol.slotInfoQuery0x86())
            if (latch86.await(1500, TimeUnit.MILLISECONDS)) {
                sendRaw(VerveProtocol.ack(lastAck86Seq, 0x86))
                Thread.sleep(30)
            }

            for ((idx, pair) in blocks.withIndex()) {
                val (offset, data) = pair
                val writes = VerveProtocol.build0x83BlockWrites(data, offset, maxWriteBytes)
                val latch = CountDownLatch(1)
                ack83Latch = latch
                for (chunk in writes) {
                    sendRaw(chunk)
                    Thread.sleep(if (maxWriteBytes >= 240) 1L else 5L)
                }
                if (!latch.await(4500, TimeUnit.MILLISECONDS)) {
                    updateStatus("Timeout on block ${idx + 1}/${blocks.size}")
                    return
                }
            }

            sendRaw(VerveProtocol.faceSlotQuery0x84())
            lastUploadTimeMs = System.currentTimeMillis()
            lastUploadedManeuver = state.maneuver
            lastUploadedRoad = state.roadName
            turnsSentCount++
            val secs = String.format(Locale.US, "%.1f", (lastUploadTimeMs - started) / 1000.0)
            updateStatus("Big HUD updated: ${state.instruction} (${secs}s)")
        } catch (e: Exception) {
            updateStatus("Upload error: ${e.message}")
        } finally {
            uploading.set(false)
            val next = pendingUpload
            pendingUpload = null
            if (next != null && isConnected && (next.maneuver != lastUploadedManeuver || next.roadName != lastUploadedRoad)) {
                val waitMs = maxOf(250L, prefs.minCooldownMs - (System.currentTimeMillis() - lastUploadTimeMs))
                pendingUpload = next
                mainHandler.removeCallbacks(delayedUploadRunnable)
                mainHandler.postDelayed(delayedUploadRunnable, waitMs)
            }
        }
    }
}
