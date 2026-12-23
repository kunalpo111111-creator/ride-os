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
import androidx.core.app.NotificationCompat
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Foreground service keeping the BLE link to VERVE NEO alive with:
 * - Pre-lookahead 0x83 HUD updates (starts immediately when turn/road changes, long before reaching it)
 * - Instant (<0.1s) distinct 0x0B haptic buzz patterns (1x Left, 2x Right, 3x U-turn/Sharp)
 * - Automatic reconnect with backoff if BLE drops during a ride
 * - Flash-wear cooldown protection & latest-turn-wins queue
 */
@SuppressLint("MissingPermission")
class VerveBleService : Service() {

    companion object {
        private const val CHANNEL_ID = "verve_neo_nav"
        private const val NOTIF_ID = 4201

        @Volatile var isConnected = false
        @Volatile var statusText = "Idle — tap Connect"
        @Volatile var lastPreview: Bitmap? = null
        @Volatile var lastTurn: NavState = NavState()
        @Volatile var lastRawMapsText: String = "Waiting for Google Maps notification..."
        @Volatile var prefs: HudPrefs = HudPrefs()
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
                mainHandler.removeCallbacks(reconnectRunnable)
                disconnectWatch()
            }
            "TEST_BUZZ_1" -> triggerBuzzPattern(1, "Test Left (1×)")
            "TEST_BUZZ_2" -> triggerBuzzPattern(2, "Test Right (2×)")
            "TEST_BUZZ_3" -> triggerBuzzPattern(3, "Test U-turn (3×)")
            "TEST_HUD" -> enqueueUpload(lastTurn, force = true)
        }
        return START_STICKY
    }

    override fun onDestroy() {
        activeInstance = null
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
                updateStatus("Connected — negotiating speed...")
                g.requestMtu(247)
            } else {
                isConnected = false
                writeChar = null
                if (!userDisconnected && prefs.autoReconnect) {
                    scheduleReconnect()
                } else {
                    updateStatus("Watch disconnected")
                }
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
            updateStatus("Ready (${maxWriteBytes}B writes)")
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
        if (bytes[0] != 0x00.toByte() || bytes[1] != 0xFC.toByte()) return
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

    private fun triggerBuzzPattern(pulses: Int, label: String? = null) {
        if (!isConnected) {
            if (label != null) updateStatus("Connect watch first")
            return
        }
        workerHandler.post {
            if (label != null) updateStatus("Buzz: $label")
            for (i in 0 until pulses) {
                sendRaw(VerveProtocol.findWatch0x0B())
                if (i < pulses - 1) {
                    try { Thread.sleep(900L) } catch (_: InterruptedException) { break }
                }
            }
        }
    }

    private fun pulseCountFor(maneuver: ManeuverType): Int = when (maneuver) {
        ManeuverType.LEFT, ManeuverType.SLIGHT_LEFT, ManeuverType.SHARP_LEFT -> 1
        ManeuverType.RIGHT, ManeuverType.SLIGHT_RIGHT, ManeuverType.SHARP_RIGHT -> 2
        ManeuverType.U_TURN_LEFT, ManeuverType.U_TURN_RIGHT, ManeuverType.ROUNDABOUT -> 3
        ManeuverType.ARRIVE -> 2
        ManeuverType.STRAIGHT -> 1
    }

    private fun handleTurnUpdate(state: NavState) {
        if (!isConnected) return
        val p = prefs
        val turnKey = "${state.maneuver}:${state.roadName}"

        // Instant (<0.1s) haptic direction buzz when approaching turn — zero flash wear
        if (p.vibrateOnTurn && state.distanceMeters <= p.vibrateDistanceMeters && vibratedForRoad != turnKey) {
            vibratedForRoad = turnKey
            if (state.maneuver != ManeuverType.STRAIGHT) {
                triggerBuzzPattern(pulseCountFor(state.maneuver))
            }
        }

        // Pre-lookahead: upload the upcoming turn immediately when maneuver or road changes
        val changed = state.maneuver != lastUploadedManeuver || state.roadName != lastUploadedRoad
        val elapsed = System.currentTimeMillis() - lastUploadTimeMs
        if (changed) {
            if (elapsed >= p.minCooldownMs) {
                enqueueUpload(state, force = false)
            } else {
                pendingUpload = state
                mainHandler.removeCallbacks(delayedUploadRunnable)
                mainHandler.postDelayed(delayedUploadRunnable, maxOf(250L, p.minCooldownMs - elapsed))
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
            val bmp = HudRenderer.render(state, prefs, drawClockGuide = false)
            lastPreview = HudRenderer.render(state, prefs, drawClockGuide = prefs.clockZone == "top")
            val payload = VerveProtocol.encodeBitmapToBgr565Payload(bmp)
            val blocks = VerveProtocol.splitPayloadIntoBlocks(payload)

            updateStatus("Sending ${state.instruction} (${blocks.size} blocks)...")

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
                    Thread.sleep(if (maxWriteBytes >= 240) 4L else 7L)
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
            val secs = String.format(Locale.US, "%.1f", (lastUploadTimeMs - started) / 1000.0)
            updateStatus("${state.instruction} · ${state.roadName} (${secs}s)")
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
