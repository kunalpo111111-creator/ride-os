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
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private lateinit var statusView: TextView
    private lateinit var linkStatsView: TextView
    private lateinit var watchEventView: TextView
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
            setPadding(40, 56, 40, 72)
            setBackgroundColor(Color.parseColor("#0F172A"))
        }

        val title = TextView(this).apply {
            text = "Verve Neo Nav v4.3 (Final)"
            textSize = 23f
            setTextColor(Color.WHITE)
            setPadding(0, 0, 0, 6)
        }
        statusView = TextView(this).apply {
            text = VerveBleService.statusText
            textSize = 14f
            setTextColor(Color.parseColor("#FBBF24"))
            setPadding(0, 0, 0, 8)
        }
        linkStatsView = TextView(this).apply {
            textSize = 12f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 0, 0, 18)
        }

        val previewWrap = LinearLayout(this).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(0, 0, 0, 20)
        }
        previewImage = ImageView(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = LinearLayout.LayoutParams(420, 490)
        }
        refreshPreview()
        previewWrap.addView(previewImage)

        // Section 1: Connect & Instant Controls
        val quickHeader = sectionLabel("Connect & test")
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
            text = "Enable Nav App Access (Maps / Waze / OsmAnd)"
            setOnClickListener {
                startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
            }
        }
        val fastTextBtn = Button(this).apply {
            text = "Send Instant Turn (0x6B — <0.3s)"
            setOnClickListener { sendAction("TEST_0X6B") }
        }
        val pushBtn = Button(this).apply {
            text = "Push Big Arrow Watch Face (0x83 — ~5–13s)"
            setOnClickListener { sendAction("TEST_HUD") }
        }
        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            weightSum = 2f
        }
        val demoBtn = Button(this).apply {
            text = "Next Demo Turn"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { sendAction("DEMO_NEXT") }
        }
        val syncBtn = Button(this).apply {
            text = "Sync Clock"
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnClickListener { sendAction("SYNC_TIME") }
        }
        actionRow.addView(demoBtn)
        actionRow.addView(syncBtn)
        val demoTripBtn = Button(this).apply {
            text = demoTripLabel()
            setOnClickListener {
                sendAction(if (VerveBleService.isDemoTripRunning) "STOP_DEMO_TRIP" else "START_DEMO_TRIP")
            }
        }

        // Section 2: Navigation Engine
        val navHeader = sectionLabel("Navigation engine (saved automatically)")
        val modeBtn = Button(this).apply {
            fun label() = when (VerveBleService.prefs.updateMode) {
                "fast" -> "Mode: FAST TEXT (0x6B card — covers screen)"
                "hybrid" -> "Mode: HYBRID (0x83 + 0x6B watch popup)"
                else -> "Mode: BIG ARROW CLEAN (0x83 — no overlap)"
            }
            text = label()
            setOnClickListener {
                val next = when (VerveBleService.prefs.updateMode) {
                    "hud" -> "hybrid"
                    "hybrid" -> "fast"
                    else -> "hud"
                }
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(updateMode = next))
                text = label()
            }
        }
        val appIdBtn = Button(this).apply {
            fun label() = when (VerveBleService.prefs.notifyAppId) {
                0x01 -> "0x6B Style: Call Alert (0x01 — title only)"
                0x06 -> "0x6B Style: Message Card (0x06 — full text)"
                else -> String.format(Locale.US, "0x6B Icon ID: 0x%02X", VerveBleService.prefs.notifyAppId)
            }
            text = label()
            setOnClickListener {
                val cycle = listOf(0x06, 0x01, 0x02, 0x03, 0x04, 0x05, 0x07, 0x08)
                val idx = cycle.indexOf(VerveBleService.prefs.notifyAppId)
                val next = cycle[(idx + 1) % cycle.size]
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(notifyAppId = next))
                text = label()
            }
        }
        val phoneBuzzSwitch = makeSwitch(
            "Phone escalating buzz (1× → 2× at 100m → 3× at 50m, no watch overlap)",
            VerveBleService.prefs.phoneEscalatingBuzz
        ) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(phoneEscalatingBuzz = checked))
        }
        val escalatingSwitch = makeSwitch(
            "Watch 0x6B escalating buzz (covers big arrow screen)",
            VerveBleService.prefs.escalatingBuzz
        ) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(escalatingBuzz = checked))
        }
        val preloadDistBtn = Button(this).apply {
            fun label() = "Auto-update Big Arrow at: ≤ ${VerveBleService.prefs.autoUpdateAtMeters} m"
            text = label()
            setOnClickListener {
                val next = when (VerveBleService.prefs.autoUpdateAtMeters) {
                    150 -> 250
                    250 -> 400
                    else -> 150
                }
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(autoUpdateAtMeters = next))
                text = label()
            }
        }
        val milestoneSwitch = makeSwitch(
            "Smart milestones (1km / 500 / 300 / 200 / 100 / 50m)",
            VerveBleService.prefs.smartMilestones
        ) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(smartMilestones = checked))
        }
        val fastRateBtn = Button(this).apply {
            fun label() = "Min 0x6B Gap: ${VerveBleService.prefs.fastTextCooldownMs / 1000.0}s"
            text = label()
            setOnClickListener {
                val next = when (VerveBleService.prefs.fastTextCooldownMs) {
                    1500L -> 2000L
                    2000L -> 3000L
                    3000L -> 5000L
                    else -> 1500L
                }
                VerveBleService.updatePrefs(this@MainActivity, VerveBleService.prefs.copy(fastTextCooldownMs = next))
                text = label()
            }
        }

        // Section 3: Display & Two-Way Link
        val displayHeader = sectionLabel("Display & two-way watch link")
        val glanceSwitch = makeSwitch("Glance layout (larger arrow & distance)", VerveBleService.prefs.glanceMode) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(glanceMode = checked))
            refreshPreview()
        }
        val nightSwitch = makeSwitch("Night OLED theme (black background)", VerveBleService.prefs.nightTheme) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(nightTheme = checked))
            refreshPreview()
        }
        val unitSwitch = makeSwitch("Use miles / feet instead of km / m", VerveBleService.prefs.useMph) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(useMph = checked))
            refreshPreview()
        }
        val autoReconnectSwitch = makeSwitch("Auto-reconnect if watch drops", VerveBleService.prefs.autoReconnect) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(autoReconnect = checked))
        }
        val twoWaySwitch = makeSwitch("Two-way: re-push turn on watch 0x74 event", VerveBleService.prefs.twoWayRefreshOn0x74) { checked ->
            VerveBleService.updatePrefs(this, VerveBleService.prefs.copy(twoWayRefreshOn0x74 = checked))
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
        val cooldownBtn = Button(this).apply {
            fun label() = "Big Arrow Cooldown: ${VerveBleService.prefs.minCooldownMs / 1000}s"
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

        // Section 4: Safety & Live Diagnostics
        val safetyHeader = sectionLabel("Safety & link monitor")
        val findWatchBtn = Button(this).apply {
            text = "Find Watch Alarm (0x0B — rings until button press)"
            setOnClickListener { sendAction("FIND_WATCH") }
        }
        val discBtn = Button(this).apply {
            text = "Disconnect"
            setOnClickListener { sendAction("DISCONNECT") }
        }

        val watchEvtLabel = sectionLabel("Last Watch → Phone event (two-way B001)")
        watchEventView = TextView(this).apply {
            text = VerveBleService.lastWatchEvent
            textSize = 11f
            setTextColor(Color.parseColor("#34D399"))
            setBackgroundColor(Color.parseColor("#1E293B"))
            setPadding(24, 18, 24, 18)
        }

        val rawLabel = sectionLabel("Last navigation alert (Maps / Waze / OsmAnd)")
        rawMapsView = TextView(this).apply {
            text = VerveBleService.lastRawMapsText
            textSize = 11f
            setTextColor(Color.parseColor("#CBD5E1"))
            setBackgroundColor(Color.parseColor("#1E293B"))
            setPadding(24, 18, 24, 18)
        }

        val tip = TextView(this).apply {
            text = "Android 15 tip: set App info → Battery → Unrestricted so navigation stays live with your screen locked."
            textSize = 12f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 22, 0, 0)
        }

        root.addView(title)
        root.addView(statusView)
        root.addView(linkStatsView)
        root.addView(previewWrap)
        root.addView(quickHeader)
        root.addView(connectBtn)
        root.addView(notifBtn)
        root.addView(fastTextBtn)
        root.addView(pushBtn)
        root.addView(actionRow)
        root.addView(demoTripBtn)
        root.addView(navHeader)
        root.addView(modeBtn)
        root.addView(appIdBtn)
        root.addView(phoneBuzzSwitch)
        root.addView(escalatingSwitch)
        root.addView(preloadDistBtn)
        root.addView(milestoneSwitch)
        root.addView(fastRateBtn)
        root.addView(displayHeader)
        root.addView(glanceSwitch)
        root.addView(nightSwitch)
        root.addView(unitSwitch)
        root.addView(autoReconnectSwitch)
        root.addView(twoWaySwitch)
        root.addView(clockBtn)
        root.addView(cooldownBtn)
        root.addView(safetyHeader)
        root.addView(findWatchBtn)
        root.addView(discBtn)
        root.addView(watchEvtLabel)
        root.addView(watchEventView)
        root.addView(rawLabel)
        root.addView(rawMapsView)
        root.addView(tip)

        setContentView(ScrollView(this).apply { addView(root) })

        refreshStats()
        VerveBleService.onStatusChanged = {
            statusView.text = VerveBleService.statusText
            demoTripBtn.text = demoTripLabel()
            watchEventView.text = VerveBleService.lastWatchEvent
            rawMapsView.text = VerveBleService.lastRawMapsText
            refreshStats()
            refreshPreview()
        }
        if (!hasBlePermission()) requestBlePermissions()
    }

    override fun onDestroy() {
        VerveBleService.onStatusChanged = null
        super.onDestroy()
    }

    private fun demoTripLabel(): String =
        if (VerveBleService.isDemoTripRunning) "Stop Demo Trip (${VerveBleService.demoTripProgress})"
        else "Start Demo Trip (all 11 turns + buzzes)"

    private fun refreshStats() {
        val link = if (VerveBleService.isConnected) "Connected" else "Offline"
        val rtt = if (VerveBleService.lastRttMs >= 0) "${VerveBleService.lastRttMs} ms" else "—"
        linkStatsView.text = "$link · ${VerveBleService.maxWriteBytesInfo}B MTU · RTT $rtt · Turns sent: ${VerveBleService.turnsSentCount}"
    }

    private fun refreshPreview() {
        if (!::previewImage.isInitialized) return
        val showGuide = VerveBleService.prefs.clockZone == "top"
        previewImage.setImageBitmap(HudRenderer.render(VerveBleService.lastTurn, VerveBleService.prefs, showGuide))
    }

    private fun sectionLabel(label: String) = TextView(this).apply {
        text = label
        textSize = 12f
        setTextColor(Color.parseColor("#94A3B8"))
        setPadding(0, 26, 0, 10)
    }

    private fun makeSwitch(label: String, initial: Boolean, onToggle: (Boolean) -> Unit) = Switch(this).apply {
        text = label
        isChecked = initial
        setTextColor(Color.WHITE)
        setPadding(0, 12, 0, 12)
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
