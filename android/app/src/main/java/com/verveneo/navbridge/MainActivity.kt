package com.verveneo.navbridge

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.Gravity
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var statusView: TextView
    private lateinit var rawMapsView: TextView
    private lateinit var previewImage: ImageView
    private var pendingConnect = false

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val btOk = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            results[Manifest.permission.BLUETOOTH_CONNECT] == true
        if (btOk && pendingConnect) {
            pendingConnect = false
            sendAction("CONNECT")
        } else if (!btOk) {
            statusView.text = "Allow Bluetooth / Nearby devices permission first"
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        VerveBleService.prefs = HudPrefs.load(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(40, 56, 40, 64)
            setBackgroundColor(Color.parseColor("#0F172A"))
        }

        val title = TextView(this).apply {
            text = "Verve Neo Nav v2"
            textSize = 22f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 8)
        }
        statusView = TextView(this).apply {
            text = VerveBleService.statusText
            textSize = 14f
            setTextColor(Color.parseColor("#FBBF24"))
            setPadding(0, 0, 0, 24)
        }

        val previewWrap = LinearLayout(this).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, 0, 0, 24)
        }
        previewImage = ImageView(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = LinearLayout.LayoutParams(420, 490)
            refreshPreview()
        }
        previewWrap.addView(previewImage)

        val connectBtn = Button(this).apply {
            text = "Connect VERVE NEO"
            setOnClickListener {
                if (hasBlePermission()) sendAction("CONNECT")
                else {
                    pendingConnect = true
                    requestBlePermissions()
                }
            }
        }
        val notifBtn = Button(this).apply {
            text = "Enable Google Maps Notification Access"
            setOnClickListener {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
        }
        val pushBtn = Button(this).apply {
            text = "Push HUD Now (0x83)"
            setOnClickListener { sendAction("TEST_HUD") }
        }

        // Distinct haptic test buttons
        val buzzHeader = sectionLabel("Instant turn buzz patterns (0x0B — zero flash wear)")
        val buzzRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            weightSum = 3f
        }
        val b1 = Button(this).apply {
            text = "Left 1×"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { sendAction("TEST_BUZZ_1") }
        }
        val b2 = Button(this).apply {
            text = "Right 2×"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { sendAction("TEST_BUZZ_2") }
        }
        val b3 = Button(this).apply {
            text = "U-turn 3×"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { sendAction("TEST_BUZZ_3") }
        }
        buzzRow.addView(b1); buzzRow.addView(b2); buzzRow.addView(b3)

        // Ride settings persisted in SharedPreferences
        val settingsHeader = sectionLabel("Ride settings (saved automatically)")

        val glanceSwitch = makeSwitch("Glance layout (larger arrow & distance)", VerveBleService.prefs.glanceMode) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(glanceMode = checked))
            refreshPreview()
        }
        val nightSwitch = makeSwitch("Night OLED theme (black background)", VerveBleService.prefs.nightTheme) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(nightTheme = checked))
            refreshPreview()
        }
        val vibSwitch = makeSwitch("Buzz on upcoming turn (0x0B)", VerveBleService.prefs.vibrateOnTurn) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(vibrateOnTurn = checked))
        }
        val autoReconnectSwitch = makeSwitch("Auto-reconnect if watch drops", VerveBleService.prefs.autoReconnect) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(autoReconnect = checked))
        }

        val clockBtn = Button(this).apply {
            fun label() = "Clock Safe Area: ${VerveBleService.prefs.clockZone.uppercase()}"
            text = label()
            setOnClickListener {
                val next = when (VerveBleService.prefs.clockZone) {
                    "top" -> "bottom"
                    "bottom" -> "none"
                    else -> "top"
                }
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(clockZone = next))
                text = label()
                refreshPreview()
            }
        }

        val distBtn = Button(this).apply {
            fun label() = "Buzz Distance: ${VerveBleService.prefs.vibrateDistanceMeters} m"
            text = label()
            setOnClickListener {
                val next = when (VerveBleService.prefs.vibrateDistanceMeters) {
                    100 -> 150
                    150 -> 200
                    200 -> 250
                    else -> 100
                }
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(vibrateDistanceMeters = next))
                text = label()
            }
        }

        val cooldownBtn = Button(this).apply {
            fun label() = "Upload Cooldown: ${VerveBleService.prefs.minCooldownMs / 1000}s"
            text = label()
            setOnClickListener {
                val next = when (VerveBleService.prefs.minCooldownMs) {
                    8000L -> 12000L
                    12000L -> 20000L
                    20000L -> 30000L
                    else -> 8000L
                }
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(minCooldownMs = next))
                text = label()
            }
        }

        val discBtn = Button(this).apply {
            text = "Disconnect"
            setOnClickListener { sendAction("DISCONNECT") }
        }

        val rawLabel = sectionLabel("Last Google Maps notification")
        rawMapsView = TextView(this).apply {
            text = VerveBleService.lastRawMapsText
            textSize = 11f
            setTextColor(Color.parseColor("#CBD5E1"))
            setBackgroundColor(Color.parseColor("#1E293B"))
            setPadding(24, 20, 24, 20)
        }

        val tip = TextView(this).apply {
            text = "Tip: Set Battery -> Unrestricted for Verve Neo Nav so Android 15 keeps it running while your phone is locked."
            textSize = 12f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 24, 0, 0)
        }

        root.addView(title)
        root.addView(statusView)
        root.addView(previewWrap)
        root.addView(connectBtn)
        root.addView(notifBtn)
        root.addView(pushBtn)
        root.addView(buzzHeader)
        root.addView(buzzRow)
        root.addView(settingsHeader)
        root.addView(glanceSwitch)
        root.addView(nightSwitch)
        root.addView(vibSwitch)
        root.addView(autoReconnectSwitch)
        root.addView(clockBtn)
        root.addView(distBtn)
        root.addView(cooldownBtn)
        root.addView(discBtn)
        root.addView(rawLabel)
        root.addView(rawMapsView)
        root.addView(tip)

        setContentView(ScrollView(this).apply { addView(root) })

        VerveBleService.onStatusChanged = {
            statusView.text = VerveBleService.statusText
            rawMapsView.text = VerveBleService.lastRawMapsText
            refreshPreview()
        }
        if (!hasBlePermission()) requestBlePermissions()
    }

    override fun onDestroy() {
        VerveBleService.onStatusChanged = null
        super.onDestroy()
    }

    private fun refreshPreview() {
        val showGuide = VerveBleService.prefs.clockZone == "top"
        previewImage.setImageBitmap(HudRenderer.render(VerveBleService.lastTurn, VerveBleService.prefs, showGuide))
    }

    private fun sectionLabel(label: String) = TextView(this).apply {
        text = label
        textSize = 12f
        setTextColor(Color.parseColor("#94A3B8"))
        setPadding(0, 28, 0, 10)
    }

    private fun makeSwitch(label: String, initial: Boolean, onToggle: (Boolean) -> Unit) = Switch(this).apply {
        text = label
        isChecked = initial
        setTextColor(Color.WHITE)
        setPadding(0, 14, 0, 14)
        setOnCheckedChangeListener { _, checked -> onToggle(checked) }
    }

    private fun hasBlePermission(): Boolean {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
    }

    private fun requestBlePermissions() {
        val perms = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            perms.add(Manifest.permission.BLUETOOTH_SCAN)
            perms.add(Manifest.permission.BLUETOOTH_CONNECT)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (perms.isNotEmpty()) permLauncher.launch(perms.toTypedArray())
    }

    private fun sendAction(action: String) {
        if (!hasBlePermission()) {
            pendingConnect = action == "CONNECT"
            requestBlePermissions()
            return
        }
        val intent = Intent(this, VerveBleService::class.java).apply { this.action = action }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent)
        else startService(intent)
    }
}
