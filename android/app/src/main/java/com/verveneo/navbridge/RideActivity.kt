package com.verveneo.navbridge

import android.Manifest
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration as AndroidConfig
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import android.graphics.drawable.BitmapDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.osmdroid.config.Configuration
import org.osmdroid.tileprovider.cachemanager.CacheManager
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.BoundingBox
import org.osmdroid.util.GeoPoint
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Polyline
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * RideOS v8.0 — Production driving cockpit for Samsung M31s.
 * - Zero-key OpenStreetMap tiles with clean neutral charcoal dark filter
 * - Ultra-clean map: only GPS + Settings on the right edge; Day/Night, 3D/2D & Layout live in Settings
 * - Instant voice mute (stops mid-sentence via STOP_VOICE) + compact hardware media controls
 * - Explicit flyover / underpass / service-road elevation badges & lane guidance inside turn banner
 * - Route progress bar, remaining distance, and 12-hour AM/PM arrival clock
 * - Zero demo or testing buttons
 */
class RideActivity : AppCompatActivity() {

    private lateinit var rootFrame: FrameLayout
    private lateinit var mapView: MapView

    // Top bar (turn banner while navigating, live search bar when idle or expanded)
    private lateinit var bannerWrap: LinearLayout
    private lateinit var turnIcon: ImageView
    private lateinit var turnDistView: TextView
    private lateinit var turnRoadView: TextView
    private lateinit var turnElevationBadge: TextView
    private lateinit var turnLaneView: TextView
    private lateinit var nextStrip: LinearLayout
    private lateinit var nextTurnView: TextView

    private lateinit var searchWrap: LinearLayout
    private lateinit var searchInput: EditText
    private lateinit var searchClearBtn: TextView
    private lateinit var searchDropdown: LinearLayout

    // Minimal right-edge rail (ONLY 2 buttons: GPS & Settings)
    private lateinit var railContainer: LinearLayout
    private lateinit var followBtn: TextView

    // Bottom zone (compact media strip + unified instrument deck with progress bar)
    private lateinit var bottomDock: LinearLayout
    private lateinit var progressTrack: FrameLayout
    private lateinit var progressFill: View
    private lateinit var speedCol: LinearLayout
    private lateinit var speedView: TextView
    private lateinit var speedLimitBadge: TextView
    private lateinit var deckDivider: View
    private lateinit var etaHeroRow: LinearLayout
    private lateinit var etaClockView: TextView
    private lateinit var etaDistView: TextView
    private lateinit var etaMetaView: TextView
    private lateinit var muteBtn: TextView
    private lateinit var endNavBtn: Button

    // Settings drawer
    private lateinit var menuScrim: FrameLayout
    private lateinit var offlineStatusView: TextView
    private lateinit var sensorInfoView: TextView
    private lateinit var muteSwitch: Switch
    private var refreshSettingsVisuals: (() -> Unit)? = null
    private var lastAppliedDarkMap: Boolean = true

    // Real Crash Guard overlay (triggers strictly on real impact sensor)
    private lateinit var crashOverlay: FrameLayout
    private lateinit var crashTextView: TextView

    private var routeGlowLine: Polyline? = null
    private var routeCoreLine: Polyline? = null
    private var riderMarker: Marker? = null
    private var homeMarker: Marker? = null
    private var destMarker: Marker? = null
    private var lastRouteRef: RoutePlan? = null
    private var cacheManager: CacheManager? = null
    private var headingUpMode: Boolean = true
    private var searchExpandedWhileNav: Boolean = false
    private var lastFollowLat: Double = Double.NaN
    private var lastFollowLon: Double = Double.NaN
    private var lastMapOrientationDeg: Float = Float.NaN
    private var fuelSectionExpanded: Boolean = false
    private var insightsSectionExpanded: Boolean = false
    private var savedPlacesExpanded: Boolean = false
    private var renderInsightsLive: (() -> Unit)? = null
    private var safeTopPx: Int = 0
    private var safeBottomPx: Int = 0
    private var safeLeftPx: Int = 0
    private var safeRightPx: Int = 0

    private val searchHandler = Handler(Looper.getMainLooper())
    private val searchSeq = AtomicInteger(0)
    private var pendingSearchRunnable: Runnable? = null

    private val permLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        startRideService("INIT")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        hideSystemBars()

        val osmCfg = Configuration.getInstance()
        osmCfg.userAgentValue = "$packageName/8.0"
        val tileDir = File(filesDir, "osmdroid/tiles").apply { mkdirs() }
        osmCfg.osmdroidBasePath = File(filesDir, "osmdroid")
        osmCfg.osmdroidTileCache = tileDir

        RideService.prefs = RidePrefs.load(this)
        applyKeepScreenOn()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    ::menuScrim.isInitialized && menuScrim.visibility == View.VISIBLE -> {
                        menuScrim.visibility = View.GONE
                    }
                    ::searchDropdown.isInitialized && searchDropdown.visibility == View.VISIBLE -> {
                        searchDropdown.visibility = View.GONE
                        searchExpandedWhileNav = false
                        updateTopLeftMode()
                    }
                    else -> {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        })

        rootFrame = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#080C14"))
        }

        // === 1. FULL-BLEED MAP CANVAS (Google Maps-smooth pan/fling/zoom) ===
        mapView = MapView(this).apply {
            setTileSource(TileSourceFactory.MAPNIK)
            setMultiTouchControls(true)
            setFlingEnabled(true)
            isHorizontalMapRepetitionEnabled = false
            isVerticalMapRepetitionEnabled = false
            setScrollableAreaLimitLatitude(85.0, -85.0, 0)
            minZoomLevel = 3.0
            maxZoomLevel = 19.5
            zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
            controller.setZoom(15.2)
            controller.setCenter(GeoPoint(RideService.prefs.homeLat, RideService.prefs.homeLon))
        }
        // Release auto-follow instantly when user drags or pinches so the GPS loop never fights your finger
        val touchSlop = ViewConfiguration.get(this).scaledTouchSlop
        var downX = 0f
        var downY = 0f
        mapView.setOnTouchListener { _, ev ->
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    downX = ev.x
                    downY = ev.y
                }
                MotionEvent.ACTION_POINTER_DOWN -> pauseAutoFollowForExplore()
                MotionEvent.ACTION_MOVE -> {
                    val dx = kotlin.math.abs(ev.x - downX)
                    val dy = kotlin.math.abs(ev.y - downY)
                    if (ev.pointerCount >= 2 || dx > touchSlop || dy > touchSlop) {
                        pauseAutoFollowForExplore()
                    }
                }
            }
            false
        }
        applyMapTheme()

        homeMarker = Marker(mapView).apply {
            position = GeoPoint(RideService.prefs.homeLat, RideService.prefs.homeLon)
            title = RideService.prefs.homeName
            icon = BitmapDrawable(resources, buildBeaconBitmap("#10B981", "#5510B981"))
            setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
        }
        mapView.overlays.add(homeMarker)

        riderMarker = Marker(mapView).apply {
            position = GeoPoint(RideService.currentLat, RideService.currentLon)
            title = "You"
            icon = BitmapDrawable(resources, buildChevronBitmap())
            setAnchor(Marker.ANCHOR_CENTER, 0.56f)
            isFlat = true
        }
        mapView.overlays.add(riderMarker)

        rootFrame.addView(
            mapView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        val bottomFade = View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(Color.parseColor("#B805080F"), Color.parseColor("#0005080F"))
            )
        }
        rootFrame.addView(
            bottomFade,
            FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, dp(140), Gravity.BOTTOM)
        )

        // === 2A. TURN BANNER WITH FLYOVER / UNDERPASS & LANE GUIDANCE ===
        bannerWrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val mainBanner = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = gradCardBg("#F50A6850", "#F7064436", "#556EE7B7", dp(18).toFloat(), dp(1))
            setPadding(dp(12), dp(10), dp(12), dp(10))
            elevation = dp(10).toFloat()
        }
        turnIcon = ImageView(this).apply {
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(44)).apply { rightMargin = dp(10) }
        }
        val turnCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val turnTopRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        turnDistView = TextView(this).apply {
            text = "0 m"
            textSize = 23f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            includeFontPadding = false
        }
        turnElevationBadge = TextView(this).apply {
            textSize = 9.5f
            letterSpacing = 0.04f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setPadding(dp(7), dp(2), dp(7), dp(2))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { leftMargin = dp(8) }
        }
        turnTopRow.addView(turnDistView)
        turnTopRow.addView(turnElevationBadge)

        turnRoadView = TextView(this).apply {
            text = ""
            textSize = 13f
            maxLines = 1
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.parseColor("#ECFDF5"))
            setPadding(0, dp(2), 0, 0)
        }
        turnLaneView = TextView(this).apply {
            text = ""
            textSize = 11f
            maxLines = 1
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
            setTextColor(Color.parseColor("#A7F3D0"))
            visibility = View.GONE
            setPadding(0, dp(1), 0, 0)
        }
        turnCol.addView(turnTopRow)
        turnCol.addView(turnRoadView)
        turnCol.addView(turnLaneView)

        val findBtn = railFab("FIND", "#33000000", "#D1FAE5") {
            searchExpandedWhileNav = true
            updateTopLeftMode()
            searchInput.requestFocus()
            renderQuickOrQuerySuggestions(searchInput.text.toString())
        }.apply {
            layoutParams = LinearLayout.LayoutParams(dp(44), dp(36)).apply { leftMargin = dp(8) }
        }
        mainBanner.addView(turnIcon)
        mainBanner.addView(turnCol)
        mainBanner.addView(findBtn)

        nextStrip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#F2063B2E", "#336EE7B7", dp(10).toFloat(), dp(1))
            setPadding(dp(10), dp(4), dp(10), dp(4))
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply {
                leftMargin = dp(10)
                topMargin = dp(4)
            }
        }
        nextTurnView = TextView(this).apply {
            textSize = 11f
            maxLines = 1
            setTextColor(Color.parseColor("#A7F3D0"))
        }
        nextStrip.addView(nextTurnView)
        bannerWrap.addView(mainBanner)
        bannerWrap.addView(nextStrip)
        rootFrame.addView(bannerWrap)

        // === 2B. LIVE GOOGLE MAPS SEARCH BAR ===
        searchWrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val searchPill = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#F50A101C", "#3394A3B8", dp(16).toFloat(), dp(1))
            setPadding(dp(14), dp(4), dp(10), dp(4))
            elevation = dp(10).toFloat()
        }
        searchInput = EditText(this).apply {
            hint = "Search place or paste Maps link"
            setHintTextColor(Color.parseColor("#94A3B8"))
            setTextColor(Color.WHITE)
            textSize = 13.5f
            isSingleLine = true
            setBackgroundColor(Color.TRANSPARENT)
            setPadding(0, dp(10), dp(8), dp(10))
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
            setOnFocusChangeListener { _, hasFocus ->
                if (hasFocus) renderQuickOrQuerySuggestions(text.toString())
            }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    val q = s?.toString().orEmpty()
                    searchClearBtn.text = if (q.isNotEmpty()) "CLR" else if (RideService.isNavigating) "BACK" else ""
                    searchClearBtn.visibility = if (q.isNotEmpty() || RideService.isNavigating) View.VISIBLE else View.GONE
                    scheduleLiveSearch(q)
                }
            })
        }
        searchClearBtn = TextView(this).apply {
            textSize = 10f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.parseColor("#38BDF8"))
            setPadding(dp(8), dp(6), dp(6), dp(6))
            visibility = View.GONE
            setOnClickListener {
                if (searchInput.text.isNotEmpty()) {
                    searchInput.setText("")
                    renderQuickOrQuerySuggestions("")
                } else {
                    searchExpandedWhileNav = false
                    searchDropdown.visibility = View.GONE
                    updateTopLeftMode()
                }
            }
        }
        searchPill.addView(searchInput)
        searchPill.addView(searchClearBtn)

        searchDropdown = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FA0A101C", "#3394A3B8", dp(16).toFloat(), dp(1))
            elevation = dp(14).toFloat()
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(6) }
        }
        searchWrap.addView(searchPill)
        searchWrap.addView(searchDropdown)
        rootFrame.addView(searchWrap)

        // === 3. MINIMAL RIGHT-EDGE RAIL (ONLY 2 BUTTONS: GPS & SETTINGS) ===
        railContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.END
        }
        followBtn = railFab("GPS", "#F00A101C", if (RideService.prefs.autoFollowMap) "#34D399" else "#38BDF8") {
            RideService.updatePrefs(this, RideService.prefs.copy(autoFollowMap = true))
            updateFollowVisuals(true)
            lastFollowLat = Double.NaN
            lastFollowLon = Double.NaN
            lastMapOrientationDeg = Float.NaN
            val riderPt = GeoPoint(RideService.currentLat, RideService.currentLon)
            val hdg = RideService.effectiveHeadingDeg
            if (headingUpMode) {
                mapView.controller.setZoom(17.2)
                mapView.mapOrientation = -hdg
                lastMapOrientationDeg = -hdg
                val target = offsetForwardPoint(riderPt, hdg, 130.0)
                lastFollowLat = target.latitude
                lastFollowLon = target.longitude
                mapView.controller.animateTo(target, 17.2, 320L)
            } else {
                lastFollowLat = riderPt.latitude
                lastFollowLon = riderPt.longitude
                mapView.controller.animateTo(riderPt)
            }
        }
        val menuBtn = railFab("SET", "#F00A101C", "#E2E8F0") {
            refreshSettingsVisuals?.invoke()
            openMenuDrawer()
        }
        val zoomPill = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#F00A101C", "#3394A3B8", dp(12).toFloat(), dp(1))
            elevation = dp(6).toFloat()
        }
        val zoomInBtn = TextView(this).apply {
            text = "+"
            textSize = 18f
            gravity = Gravity.CENTER
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setOnClickListener { mapView.controller.zoomIn(220L) }
        }
        val zoomLine = View(this).apply { setBackgroundColor(Color.parseColor("#26FFFFFF")) }
        val zoomOutBtn = TextView(this).apply {
            text = "−"
            textSize = 18f
            gravity = Gravity.CENTER
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setOnClickListener { mapView.controller.zoomOut(220L) }
        }
        zoomPill.addView(zoomInBtn, LinearLayout.LayoutParams(dp(46), dp(38)))
        zoomPill.addView(zoomLine, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(1)))
        zoomPill.addView(zoomOutBtn, LinearLayout.LayoutParams(dp(46), dp(38)))

        railContainer.addView(followBtn, LinearLayout.LayoutParams(dp(46), dp(42)).apply { bottomMargin = dp(8) })
        railContainer.addView(menuBtn, LinearLayout.LayoutParams(dp(46), dp(42)).apply { bottomMargin = dp(8) })
        railContainer.addView(zoomPill, LinearLayout.LayoutParams(dp(46), LinearLayout.LayoutParams.WRAP_CONTENT))
        rootFrame.addView(railContainer)

        // === 4. BOTTOM DOCK: COMPACT MEDIA STRIP + PROGRESS BAR + INSTRUMENT DECK ===
        bottomDock = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.START
        }

        // Compact hardware media strip (no fake titles or art — real system media keys)
        val mediaRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = cardBg("#EB090F1B", "#2694A3B8", dp(14).toFloat(), dp(1))
            setPadding(dp(6), dp(4), dp(6), dp(4))
            elevation = dp(8).toFloat()
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { bottomMargin = dp(6) }
        }
        mediaRow.addView(mediaKeyBtn("|<") { startRideService("MEDIA_PREV") })
        mediaRow.addView(
            mediaKeyBtn(">||") { startRideService("MEDIA_PLAY_PAUSE") },
            LinearLayout.LayoutParams(dp(42), dp(30)).apply { leftMargin = dp(4); rightMargin = dp(4) }
        )
        mediaRow.addView(mediaKeyBtn(">|") { startRideService("MEDIA_NEXT") })
        bottomDock.addView(mediaRow)

        val deckCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = gradCardBg("#F50E1524", "#FA070B14", "#3394A3B8", dp(20).toFloat(), dp(1))
            elevation = dp(12).toFloat()
        }

        // Thin emerald route progress bar across top of bottom deck
        progressTrack = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#1AFFFFFF"))
            visibility = View.GONE
        }
        progressFill = View(this).apply {
            setBackgroundColor(Color.parseColor("#10B981"))
        }
        progressTrack.addView(
            progressFill,
            FrameLayout.LayoutParams(0, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.START)
        )
        deckCard.addView(
            progressTrack,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(4))
        )

        val deckRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(16), dp(12), dp(12), dp(12))
        }

        speedCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        speedView = TextView(this).apply {
            text = "0"
            textSize = 30f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.WHITE)
            includeFontPadding = false
        }
        speedCol.addView(speedView)
        speedCol.addView(TextView(this).apply {
            text = "KM/H"
            textSize = 9f
            setTextColor(Color.parseColor("#94A3B8"))
        })

        speedLimitBadge = TextView(this).apply {
            text = limitBadgeText()
            textSize = 12f
            gravity = Gravity.CENTER
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.parseColor("#0F172A"))
            background = circleBg("#FFFFFF", "#DC2626", dp(3))
            layoutParams = LinearLayout.LayoutParams(dp(34), dp(34)).apply { leftMargin = dp(8) }
        }

        deckDivider = View(this).apply {
            setBackgroundColor(Color.parseColor("#26FFFFFF"))
            layoutParams = LinearLayout.LayoutParams(dp(1), dp(36)).apply {
                leftMargin = dp(12)
                rightMargin = dp(12)
            }
        }

        val etaCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                rightMargin = dp(8)
            }
        }
        etaHeroRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
        }
        etaClockView = TextView(this).apply {
            text = "0.0 km"
            textSize = 24f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.WHITE)
            includeFontPadding = false
        }
        etaDistView = TextView(this).apply {
            text = ""
            textSize = 19f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.WHITE)
            includeFontPadding = false
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { leftMargin = dp(10); bottomMargin = dp(2) }
        }
        etaHeroRow.addView(etaClockView)
        etaHeroRow.addView(etaDistView)

        etaMetaView = TextView(this).apply {
            text = "Max 0 km/h"
            textSize = 13f
            maxLines = 1
            setTextColor(Color.parseColor("#E2E8F0"))
            setPadding(0, dp(3), 0, 0)
        }
        etaCol.addView(etaHeroRow)
        etaCol.addView(etaMetaView)

        muteBtn = railFab(
            if (RideService.prefs.voiceMuted) "OFF" else "SND",
            if (RideService.prefs.voiceMuted) "#3D171A" else "#102821",
            if (RideService.prefs.voiceMuted) "#FCA5A5" else "#34D399"
        ) {
            toggleMuteImmediate(!RideService.prefs.voiceMuted)
        }
        val repeatBtn = railFab("RPT", "#1E293B", "#CBD5E1") {
            if (!RideService.prefs.voiceMuted) startRideService("REPEAT_VOICE")
        }
        endNavBtn = compactBtn("End", "#B91C1C", Color.WHITE) {
            startRideService("STOP_NAV")
            searchExpandedWhileNav = false
            updateTopLeftMode()
        }.apply { visibility = View.GONE }

        deckRow.addView(speedCol)
        deckRow.addView(speedLimitBadge)
        deckRow.addView(deckDivider)
        deckRow.addView(etaCol)
        deckRow.addView(muteBtn, LinearLayout.LayoutParams(dp(44), dp(40)).apply { rightMargin = dp(6) })
        deckRow.addView(repeatBtn, LinearLayout.LayoutParams(dp(44), dp(40)).apply { rightMargin = dp(6) })
        deckRow.addView(endNavBtn, LinearLayout.LayoutParams(dp(54), dp(40)))

        deckCard.addView(deckRow)
        bottomDock.addView(deckCard)
        rootFrame.addView(bottomDock)

        // === 5. SETTINGS DRAWER (LOW-USE CONTROLS LIVE HERE) ===
        menuScrim = buildMenuDrawer()
        rootFrame.addView(menuScrim)

        // === 6. REAL CRASH GUARD OVERLAY ===
        crashOverlay = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#EE7F1D1D"))
            visibility = View.GONE
            val box = LinearLayout(this@RideActivity).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER
                setPadding(dp(28), dp(28), dp(28), dp(28))
            }
            crashTextView = TextView(this@RideActivity).apply {
                text = "IMPACT DETECTED\n\n15s"
                textSize = 30f
                gravity = Gravity.CENTER
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
            }
            val okBtn = compactBtn("I'M OK — CANCEL ALERT", "#FFFFFF", Color.parseColor("#7F1D1D")) {
                startRideService("CANCEL_CRASH")
            }.apply {
                textSize = 15f
            }
            box.addView(crashTextView)
            box.addView(okBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(58)).apply { topMargin = dp(28) })
            addView(box, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        }
        rootFrame.addView(crashOverlay)

        ViewCompat.setOnApplyWindowInsetsListener(rootFrame) { _, insets ->
            val cut = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            safeTopPx = cut.top
            safeBottomPx = cut.bottom
            safeLeftPx = cut.left
            safeRightPx = cut.right
            applyOrientationLayout(resources.configuration.orientation == AndroidConfig.ORIENTATION_LANDSCAPE)
            insets
        }

        setContentView(rootFrame)
        applyOrientationLayout(resources.configuration.orientation == AndroidConfig.ORIENTATION_LANDSCAPE)

        RideService.onStateChanged = { refreshUi() }
        refreshUi()
        ensurePermissionsAndStart()
    }

    private fun toggleMuteImmediate(shouldMute: Boolean) {
        if (shouldMute) {
            startRideService("STOP_VOICE")
        } else {
            startRideService("UNMUTE_VOICE")
        }
        RideService.prefs = RideService.prefs.copy(voiceMuted = shouldMute)
        updateMuteVisuals(shouldMute)
    }

    private fun updateMuteVisuals(muted: Boolean) {
        if (::muteBtn.isInitialized) {
            muteBtn.text = if (muted) "OFF" else "SND"
            muteBtn.setTextColor(Color.parseColor(if (muted) "#FCA5A5" else "#34D399"))
            muteBtn.background = cardBg(
                if (muted) "#3D171A" else "#102821",
                if (muted) "#66EF4444" else "#4410B981",
                dp(12).toFloat(),
                dp(1)
            )
        }
        if (::muteSwitch.isInitialized && muteSwitch.isChecked != muted) {
            muteSwitch.isChecked = muted
        }
    }

    private fun pauseAutoFollowForExplore() {
        if (!RideService.prefs.autoFollowMap) return
        RideService.updatePrefs(this, RideService.prefs.copy(autoFollowMap = false))
        updateFollowVisuals(false)
    }

    private fun updateFollowVisuals(following: Boolean) {
        if (!::followBtn.isInitialized) return
        followBtn.setTextColor(Color.parseColor(if (following) "#34D399" else "#FFFFFF"))
        followBtn.background = cardBg(
            if (following) "#F00A101C" else "#E60284C7",
            if (following) "#4434D399" else "#88BAE6FD",
            dp(12).toFloat(),
            dp(1)
        )
    }

    private fun syncSettingsButtons() {
        refreshSettingsVisuals?.invoke()
    }

    override fun onConfigurationChanged(newConfig: AndroidConfig) {
        super.onConfigurationChanged(newConfig)
        hideSystemBars()
        applyOrientationLayout(newConfig.orientation == AndroidConfig.ORIENTATION_LANDSCAPE)
        refreshSettingsVisuals?.invoke()
    }

    private fun updateTopLeftMode() {
        val showSearch = !RideService.isNavigating || searchExpandedWhileNav
        searchWrap.visibility = if (showSearch) View.VISIBLE else View.GONE
        bannerWrap.visibility = if (showSearch) View.GONE else View.VISIBLE
        if (::railContainer.isInitialized) {
            positionRail(resources.configuration.orientation == AndroidConfig.ORIENTATION_LANDSCAPE)
        }
    }

    private fun positionRail(isLandscape: Boolean) {
        val topPad = maxOf(dp(12), safeTopPx + dp(6))
        val rightPad = maxOf(dp(12), safeRightPx + dp(8))
        val railTop = if (isLandscape) {
            topPad
        } else {
            val showingBanner = RideService.isNavigating && !searchExpandedWhileNav
            topPad + if (showingBanner) dp(126) else dp(60)
        }
        railContainer.layoutParams = FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.END
        ).apply { setMargins(0, railTop, rightPad, 0) }
    }

    private fun applyOrientationLayout(isLandscape: Boolean) {
        val topPad = maxOf(dp(12), safeTopPx + dp(6))
        val bottomPad = maxOf(dp(12), safeBottomPx + dp(6))
        val leftPad = maxOf(dp(12), safeLeftPx + dp(8))
        val rightPad = maxOf(dp(12), safeRightPx + dp(8))

        positionRail(isLandscape)

        val topBarWidth = if (isLandscape) {
            dp(380)
        } else {
            (resources.displayMetrics.widthPixels - leftPad - rightPad).coerceAtLeast(dp(220))
        }
        bannerWrap.layoutParams = FrameLayout.LayoutParams(
            topBarWidth,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.START
        ).apply { setMargins(leftPad, topPad, 0, 0) }
        searchWrap.layoutParams = FrameLayout.LayoutParams(
            topBarWidth,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP or Gravity.START
        ).apply { setMargins(leftPad, topPad, 0, 0) }

        val deckWidth = if (isLandscape) dp(520) else FrameLayout.LayoutParams.MATCH_PARENT
        bottomDock.layoutParams = FrameLayout.LayoutParams(
            deckWidth,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM or Gravity.START
        ).apply { setMargins(leftPad, 0, rightPad, bottomPad) }

        updateTopLeftMode()
    }

    private fun scheduleLiveSearch(rawQuery: String) {
        pendingSearchRunnable?.let { searchHandler.removeCallbacks(it) }
        val q = rawQuery.trim()
        if (q.isEmpty()) {
            renderQuickOrQuerySuggestions("")
            return
        }
        val r = Runnable { renderQuickOrQuerySuggestions(q) }
        pendingSearchRunnable = r
        val isLink = PuneOfflineAtlas.extractFirstHttpsUrl(q) != null
        searchHandler.postDelayed(r, if (isLink) 60L else 260L)
    }

    private fun renderQuickOrQuerySuggestions(rawQuery: String) {
        val q = rawQuery.trim()
        val seq = searchSeq.incrementAndGet()
        searchDropdown.removeAllViews()

        if (q.isEmpty()) {
            val homeKm = GeoMath.distanceMeters(
                RideService.currentLat,
                RideService.currentLon,
                RideService.prefs.homeLat,
                RideService.prefs.homeLon
            ) / 1000.0
            searchDropdown.addView(
                buildSuggestionRow(
                    "Home · ${RideService.prefs.homeName}",
                    "Saved Home · Offline ready",
                    String.format(Locale.US, "%.1f km", homeKm)
                ) {
                    searchDropdown.visibility = View.GONE
                    searchExpandedWhileNav = false
                    searchInput.clearFocus()
                    startRideService("ROUTE_HOME")
                }
            )
            val savedPlaces = SavedPlacesStore.loadPlaces(this)
            for (sp in savedPlaces.take(6)) {
                val km = GeoMath.distanceMeters(RideService.currentLat, RideService.currentLon, sp.lat, sp.lon) / 1000.0
                searchDropdown.addView(
                    buildSuggestionRow(
                        sp.label,
                        "${sp.tag} · Saved place",
                        String.format(Locale.US, "%.1f km", km)
                    ) {
                        routeToCoords(sp.label, sp.lat, sp.lon)
                    }
                )
            }
            searchDropdown.visibility = View.VISIBLE
            return
        }

        val qLower = q.lowercase(Locale.US)
        val savedMatches = if (PuneOfflineAtlas.extractFirstHttpsUrl(q) == null) {
            SavedPlacesStore.loadPlaces(this)
                .filter { it.label.lowercase(Locale.US).contains(qLower) || it.tag.lowercase(Locale.US).contains(qLower) }
                .map { PlaceResult(it.label, "${it.tag} · Saved", it.lat, it.lon, "Saved") }
        } else {
            emptyList()
        }
        val offline = PuneOfflineAtlas.searchOffline(q, RideService.currentLat, RideService.currentLon)
        val instant = (savedMatches + offline).take(6)
        if (instant.isNotEmpty() && PuneOfflineAtlas.extractFirstHttpsUrl(q) == null) {
            showSuggestionsList(instant)
        } else {
            searchDropdown.addView(TextView(this).apply {
                text = if (PuneOfflineAtlas.extractFirstHttpsUrl(q) != null) "Resolving Google Maps link..." else "Searching..."
                textSize = 11f
                setTextColor(Color.parseColor("#94A3B8"))
                setPadding(dp(14), dp(12), dp(14), dp(12))
            })
            searchDropdown.visibility = View.VISIBLE
        }

        thread {
            val remote = OsrmRouter.searchPlaces(q, RideService.currentLat, RideService.currentLon)
            val matches = if (savedMatches.isNotEmpty()) {
                val merged = ArrayList<PlaceResult>(savedMatches)
                for (r in remote) {
                    val dup = merged.any { GeoMath.distanceMeters(it.lat, it.lon, r.lat, r.lon) < 100.0 }
                    if (!dup) merged.add(r)
                }
                merged.take(6)
            } else {
                remote
            }
            runOnUiThread {
                if (seq != searchSeq.get()) return@runOnUiThread
                if (matches.isEmpty()) {
                    searchDropdown.removeAllViews()
                    searchDropdown.addView(TextView(this).apply {
                        text = if (PuneOfflineAtlas.extractFirstHttpsUrl(q) != null) {
                            "Could not expand that Google Maps link. Check internet and verify the URL."
                        } else {
                            "No match yet. Try a nearby landmark or paste a Google Maps link."
                        }
                        textSize = 11f
                        setTextColor(Color.parseColor("#FCA5A5"))
                        setPadding(dp(14), dp(12), dp(14), dp(12))
                    })
                    searchDropdown.visibility = View.VISIBLE
                    return@runOnUiThread
                }
                showSuggestionsList(matches)
            }
        }
    }

    private fun routeToCoords(name: String, lat: Double, lon: Double) {
        searchInput.setText(name)
        searchInput.clearFocus()
        searchDropdown.visibility = View.GONE
        searchExpandedWhileNav = false
        val intent = Intent(this@RideActivity, RideService::class.java).apply {
            action = "ROUTE_COORDS"
            putExtra("name", name)
            putExtra("lat", lat)
            putExtra("lon", lon)
        }
        startFg(intent)
    }

    private fun showSuggestionsList(matches: List<PlaceResult>) {
        searchDropdown.removeAllViews()
        val existing = SavedPlacesStore.loadPlaces(this)
        for (place in matches.take(6)) {
            val km = GeoMath.distanceMeters(RideService.currentLat, RideService.currentLon, place.lat, place.lon) / 1000.0
            val alreadySaved = existing.any { GeoMath.distanceMeters(it.lat, it.lon, place.lat, place.lon) < 50.0 }
            val saveAction: (() -> Unit)? = if (alreadySaved) null else {
                {
                    val lower = place.name.lowercase(Locale.US)
                    val guessedTag = when {
                        lower.contains("office") || lower.contains("tech") || lower.contains("infotech") -> "Office"
                        lower.contains("gym") || lower.contains("fitness") -> "Gym"
                        lower.contains("home") || lower.contains("villa") || lower.contains("house") -> "Friend"
                        else -> "Other"
                    }
                    SavedPlacesStore.addPlace(
                        this@RideActivity,
                        SavedPlace(
                            id = System.currentTimeMillis(),
                            label = place.name,
                            tag = guessedTag,
                            lat = place.lat,
                            lon = place.lon
                        )
                    )
                    refreshSettingsVisuals?.invoke()
                }
            }
            searchDropdown.addView(
                buildSuggestionRow(
                    place.name,
                    place.subtitle,
                    "${String.format(Locale.US, "%.1f km", km)} · ${place.source}",
                    onSave = saveAction
                ) {
                    routeToCoords(place.name, place.lat, place.lon)
                }
            )
        }
        searchDropdown.visibility = View.VISIBLE
    }

    private fun buildSuggestionRow(
        title: String,
        subtitle: String,
        meta: String,
        onSave: (() -> Unit)? = null,
        onClick: () -> Unit
    ): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(10), dp(10), dp(10))
            setOnClickListener { onClick() }
            val textCol = LinearLayout(this@RideActivity).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f).apply {
                    rightMargin = dp(8)
                }
            }
            textCol.addView(TextView(this@RideActivity).apply {
                text = title
                textSize = 12.5f
                maxLines = 1
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                setTextColor(Color.WHITE)
            })
            if (subtitle.isNotBlank()) {
                textCol.addView(TextView(this@RideActivity).apply {
                    text = subtitle
                    textSize = 10.5f
                    maxLines = 1
                    setTextColor(Color.parseColor("#94A3B8"))
                })
            }
            addView(textCol)
            addView(TextView(this@RideActivity).apply {
                text = meta
                textSize = 10f
                typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
                setTextColor(Color.parseColor("#38BDF8"))
            })
            if (onSave != null) {
                val saveBtn = TextView(this@RideActivity).apply {
                    text = "+"
                    textSize = 14f
                    gravity = Gravity.CENTER
                    typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                    setTextColor(Color.parseColor("#34D399"))
                    background = cardBg("#1A10B981", "#4410B981", dp(8).toFloat(), dp(1))
                    layoutParams = LinearLayout.LayoutParams(dp(28), dp(28)).apply { leftMargin = dp(8) }
                    setOnClickListener {
                        onSave()
                        text = "✓"
                        setTextColor(Color.WHITE)
                        background = cardBg("#059669", "#446EE7B7", dp(8).toFloat(), dp(1))
                        isEnabled = false
                    }
                }
                addView(saveBtn)
            }
        }
    }

    private fun toggleOrientation() {
        val currentlyLandscape = resources.configuration.orientation == AndroidConfig.ORIENTATION_LANDSCAPE
        requestedOrientation = if (currentlyLandscape) {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
        } else {
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }
    }

    private fun openMenuDrawer() {
        if (!::menuScrim.isInitialized) return
        menuScrim.animate().cancel()
        menuScrim.alpha = 0f
        menuScrim.visibility = View.VISIBLE
        menuScrim.animate().alpha(1f).setDuration(190L).start()
        val drawer = menuScrim.getChildAt(0)
        if (drawer != null) {
            drawer.animate().cancel()
            drawer.translationX = dp(36).toFloat()
            drawer.animate().translationX(0f).setDuration(230L).start()
        }
    }

    private fun closeMenuDrawer() {
        if (!::menuScrim.isInitialized) return
        menuScrim.animate().cancel()
        menuScrim.animate().alpha(0f).setDuration(150L).withEndAction {
            menuScrim.visibility = View.GONE
            menuScrim.alpha = 1f
        }.start()
    }

    private fun buildMenuDrawer(): FrameLayout {
        val scrim = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#B0020617"))
            visibility = View.GONE
            setOnClickListener { closeMenuDrawer() }
        }

        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#FA090E18", "#33475569", dp(18).toFloat(), dp(1))
            setPadding(dp(16), dp(16), dp(16), dp(24))
            isClickable = true
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val title = TextView(this).apply {
            text = "Settings"
            textSize = 18f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
        }
        val closeBtn = compactBtn("Close", "#1E293B", Color.WHITE) {
            scrim.visibility = View.GONE
        }
        headerRow.addView(title)
        headerRow.addView(closeBtn, LinearLayout.LayoutParams(dp(64), dp(36)))
        panel.addView(headerRow)

        // Saved Home
        panel.addView(sectionLabel("Saved Home"))
        val routeHomeBtn = compactBtn("Route Home · ${RideService.prefs.homeName}", "#059669", Color.WHITE) {
            scrim.visibility = View.GONE
            searchExpandedWhileNav = false
            startRideService("ROUTE_HOME")
        }
        val pinBtn = compactBtn("Update Home Pin to Current GPS", "#1E293B", Color.WHITE) {
            startRideService("PIN_HOME")
        }
        panel.addView(routeHomeBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(42)))
        panel.addView(pinBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(38)).apply { topMargin = dp(6) })

        // Saved Places (Office, Friend's Home, Gym, etc. — zero clutter on main screen)
        val savedPlacesHeaderBtn = compactBtn("Saved Places", "#1E293B", Color.WHITE) {}
        val savedPlacesBody = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = if (savedPlacesExpanded) View.VISIBLE else View.GONE
            setPadding(0, dp(8), 0, 0)
        }
        val placeLabelInput = fuelInput("Name (e.g. Office, Rahul's Home)", InputType.TYPE_CLASS_TEXT)
        val placeLinkInput = fuelInput("Paste Google Maps link or lat, lon", InputType.TYPE_CLASS_TEXT)
        val placeTags = listOf("Office", "Friend", "Gym", "Other")
        var selectedPlaceTag = "Friend"
        val placeTagSeg = segmentedRow(placeTags, 1, "#0284C7") { idx ->
            selectedPlaceTag = placeTags[idx]
        }
        val placeStatusView = TextView(this).apply {
            textSize = 10.5f
            setTextColor(Color.parseColor("#94A3B8"))
            visibility = View.GONE
            setPadding(0, dp(4), 0, 0)
        }
        val placeBtnsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(6)
            }
        }
        val addLinkBtn = compactBtn("Save from Link", "#0284C7", Color.WHITE) {}
        val addGpsBtn = compactBtn("Save Current GPS", "#059669", Color.WHITE) {}
        placeBtnsRow.addView(addLinkBtn, LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(4) })
        placeBtnsRow.addView(addGpsBtn, LinearLayout.LayoutParams(0, dp(38), 1f))

        savedPlacesBody.addView(placeLabelInput, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(38)))
        savedPlacesBody.addView(placeLinkInput, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(38)).apply { topMargin = dp(6) })
        savedPlacesBody.addView(placeTagSeg.first, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(6) })
        savedPlacesBody.addView(placeBtnsRow)
        savedPlacesBody.addView(placeStatusView)

        val savedPlacesListWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(8), 0, 0)
        }
        savedPlacesBody.addView(savedPlacesListWrap)

        var renderSavedPlaces: () -> Unit = {}
        renderSavedPlaces = {
            val places = SavedPlacesStore.loadPlaces(this)
            val tail = if (savedPlacesExpanded) "Hide" else if (places.isNotEmpty()) "${places.size} saved" else "Add"
            savedPlacesHeaderBtn.text = "Saved Places  ($tail)"
            savedPlacesListWrap.removeAllViews()
            if (places.isEmpty()) {
                savedPlacesListWrap.addView(TextView(this).apply {
                    text = "Add your office, friend's home, or regular spots here for one-tap routing."
                    textSize = 10.5f
                    setTextColor(Color.parseColor("#94A3B8"))
                    background = cardBg("#0AFFFFFF", "#1FFFFFFF", dp(10).toFloat(), dp(1))
                    setPadding(dp(10), dp(8), dp(10), dp(8))
                })
            } else {
                for (p in places) {
                    val km = GeoMath.distanceMeters(RideService.currentLat, RideService.currentLon, p.lat, p.lon) / 1000.0
                    val row = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = cardBg("#0DFFFFFF", "#1FFFFFFF", dp(10).toFloat(), dp(1))
                        setPadding(dp(10), dp(8), dp(6), dp(8))
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { bottomMargin = dp(5) }
                    }
                    val col = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    }
                    col.addView(TextView(this).apply {
                        text = p.label
                        textSize = 12f
                        maxLines = 1
                        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                        setTextColor(Color.WHITE)
                    })
                    col.addView(TextView(this).apply {
                        text = String.format(Locale.US, "%s · %.1f km", p.tag, km)
                        textSize = 10f
                        setTextColor(Color.parseColor("#94A3B8"))
                    })
                    val goBtn = compactBtn("Go", "#059669", Color.WHITE) {
                        scrim.visibility = View.GONE
                        routeToCoords(p.label, p.lat, p.lon)
                    }
                    val delBtn = TextView(this).apply {
                        text = "X"
                        textSize = 11f
                        gravity = Gravity.CENTER
                        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                        setTextColor(Color.parseColor("#FCA5A5"))
                        setPadding(dp(10), dp(6), dp(8), dp(6))
                        setOnClickListener {
                            SavedPlacesStore.deletePlace(this@RideActivity, p.id)
                            renderSavedPlaces()
                        }
                    }
                    row.addView(col)
                    row.addView(goBtn, LinearLayout.LayoutParams(dp(44), dp(32)).apply { leftMargin = dp(6) })
                    row.addView(delBtn)
                    savedPlacesListWrap.addView(row)
                }
            }
        }

        addGpsBtn.setOnClickListener {
            val label = placeLabelInput.text.toString().trim().ifEmpty { selectedPlaceTag }
            SavedPlacesStore.addPlace(
                this,
                SavedPlace(System.currentTimeMillis(), label, selectedPlaceTag, RideService.currentLat, RideService.currentLon)
            )
            placeLabelInput.setText("")
            placeLinkInput.setText("")
            placeStatusView.text = "Saved \"$label\" at current GPS."
            placeStatusView.setTextColor(Color.parseColor("#34D399"))
            placeStatusView.visibility = View.VISIBLE
            renderSavedPlaces()
        }

        addLinkBtn.setOnClickListener {
            val rawLink = placeLinkInput.text.toString().trim()
            if (rawLink.isEmpty()) {
                placeStatusView.text = "Paste a Google Maps link or coordinates, or tap Save Current GPS."
                placeStatusView.setTextColor(Color.parseColor("#FCA5A5"))
                placeStatusView.visibility = View.VISIBLE
                return@setOnClickListener
            }
            val customLabel = placeLabelInput.text.toString().trim()
            placeStatusView.text = "Finding location..."
            placeStatusView.setTextColor(Color.parseColor("#94A3B8"))
            placeStatusView.visibility = View.VISIBLE
            thread {
                val found = OsrmRouter.searchPlaces(rawLink, RideService.currentLat, RideService.currentLon).firstOrNull()
                runOnUiThread {
                    if (found == null) {
                        placeStatusView.text = "Could not resolve that link. Check internet and try again."
                        placeStatusView.setTextColor(Color.parseColor("#FCA5A5"))
                        return@runOnUiThread
                    }
                    val finalLabel = if (customLabel.isNotEmpty()) customLabel else found.name
                    SavedPlacesStore.addPlace(
                        this@RideActivity,
                        SavedPlace(System.currentTimeMillis(), finalLabel, selectedPlaceTag, found.lat, found.lon)
                    )
                    placeLabelInput.setText("")
                    placeLinkInput.setText("")
                    placeStatusView.text = "Saved \"$finalLabel\"."
                    placeStatusView.setTextColor(Color.parseColor("#34D399"))
                    renderSavedPlaces()
                }
            }
        }

        savedPlacesHeaderBtn.setOnClickListener {
            savedPlacesExpanded = !savedPlacesExpanded
            savedPlacesBody.visibility = if (savedPlacesExpanded) View.VISIBLE else View.GONE
            placeStatusView.visibility = View.GONE
            renderSavedPlaces()
        }

        panel.addView(savedPlacesHeaderBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(40)).apply { topMargin = dp(8) })
        panel.addView(savedPlacesBody)

        // Map & Display — instant one-tap segmented controls (all choices visible at once)
        panel.addView(sectionLabel("Map & display"))
        panel.addView(subLabel("Theme"))
        val themeSeg = segmentedRow(
            listOf("Auto", "Dark", "Day"),
            when {
                RideService.prefs.autoTheme -> 0
                RideService.prefs.darkMap -> 1
                else -> 2
            },
            "#334155"
        ) { idx ->
            when (idx) {
                0 -> RideService.updatePrefs(this, RideService.prefs.copy(autoTheme = true))
                1 -> RideService.updatePrefs(this, RideService.prefs.copy(autoTheme = false, darkMap = true))
                else -> RideService.updatePrefs(this, RideService.prefs.copy(autoTheme = false, darkMap = false))
            }
            applyMapTheme()
        }
        panel.addView(themeSeg.first)

        panel.addView(subLabel("Camera"))
        val camSeg = segmentedRow(
            listOf("3D Chase", "2D North"),
            if (headingUpMode) 0 else 1,
            "#0284C7"
        ) { idx ->
            headingUpMode = idx == 0
            val riderPt = GeoPoint(RideService.currentLat, RideService.currentLon)
            val hdg = RideService.effectiveHeadingDeg
            if (headingUpMode) {
                RideService.updatePrefs(this, RideService.prefs.copy(autoFollowMap = true))
                updateFollowVisuals(true)
                mapView.controller.setZoom(17.2)
                mapView.mapOrientation = -hdg
                lastMapOrientationDeg = -hdg
                val target = offsetForwardPoint(riderPt, hdg, 130.0)
                lastFollowLat = target.latitude
                lastFollowLon = target.longitude
                mapView.controller.animateTo(target)
            } else {
                mapView.mapOrientation = 0f
                lastMapOrientationDeg = 0f
                lastFollowLat = riderPt.latitude
                lastFollowLon = riderPt.longitude
                mapView.controller.animateTo(riderPt)
            }
            mapView.invalidate()
        }
        panel.addView(camSeg.first)

        panel.addView(subLabel("Screen layout"))
        val layoutSeg = segmentedRow(
            listOf("Auto", "Portrait", "Landscape"),
            0,
            "#334155"
        ) { idx ->
            requestedOrientation = when (idx) {
                1 -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                2 -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                else -> ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR
            }
        }
        panel.addView(layoutSeg.first)

        // Voice & Speed — instant one-tap segmented controls
        panel.addView(sectionLabel("Voice & speed"))
        muteSwitch = makeSwitch("Mute voice announcements", RideService.prefs.voiceMuted) {
            toggleMuteImmediate(it)
        }
        panel.addView(muteSwitch)

        panel.addView(subLabel("Detail level"))
        val detailValues = listOf("detailed", "compact", "quiet")
        val detailSeg = segmentedRow(
            listOf("Full", "Short", "Alerts"),
            detailValues.indexOf(RideService.prefs.voiceVerbosity).coerceAtLeast(0),
            "#059669"
        ) { idx ->
            RideService.updatePrefs(this, RideService.prefs.copy(voiceVerbosity = detailValues[idx]))
        }
        panel.addView(detailSeg.first)

        panel.addView(subLabel("Voice speed"))
        val speedRates = listOf(0.85f, 1.0f, 1.15f)
        val rateInit = speedRates.indexOfFirst { kotlin.math.abs(it - RideService.prefs.voiceSpeed) < 0.05f }.coerceAtLeast(1)
        val rateSeg = segmentedRow(
            listOf("0.85×", "1.0×", "1.15×"),
            rateInit,
            "#334155"
        ) { idx ->
            RideService.updatePrefs(this, RideService.prefs.copy(voiceSpeed = speedRates[idx]))
        }
        panel.addView(rateSeg.first)

        panel.addView(subLabel("Speed limit warning (km/h)"))
        val limits = listOf(40, 50, 60, 80, 0)
        val limSeg = segmentedRow(
            listOf("40", "50", "60", "80", "Off"),
            limits.indexOf(RideService.prefs.speedAlertKmh).coerceAtLeast(2),
            "#DC2626"
        ) { idx ->
            RideService.updatePrefs(this, RideService.prefs.copy(speedAlertKmh = limits[idx]))
            speedLimitBadge.text = limitBadgeText()
        }
        panel.addView(limSeg.first)

        // Offline Pune maps
        panel.addView(sectionLabel("Offline Pune maps"))
        offlineStatusView = TextView(this).apply {
            text = "Home pin: ${String.format(Locale.US, "%.5f, %.5f", RideService.prefs.homeLat, RideService.prefs.homeLon)}\nDownload All of Pune (z10–z14) for zero-internet riding."
            textSize = 11f
            setTextColor(Color.parseColor("#94A3B8"))
            setPadding(0, 0, 0, dp(8))
        }
        val dlPuneBtn = compactBtn("Download All of Pune (z10–z14)", "#0F766E", Color.WHITE) {
            downloadFullPuneOffline()
        }
        val dlHomeBtn = compactBtn("Download High-Detail Home (z14–z16)", "#1E293B", Color.WHITE) {
            downloadOfflineHomeArea()
        }
        panel.addView(offlineStatusView)
        panel.addView(dlPuneBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(42)))
        panel.addView(dlHomeBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(38)).apply { topMargin = dp(6) })

        // Safety & Trip
        panel.addView(sectionLabel("Safety & trip"))
        val crashSwitch = makeSwitch("Crash / Tip-over Guard", RideService.prefs.crashGuard) {
            RideService.updatePrefs(this, RideService.prefs.copy(crashGuard = it))
        }
        val keepOnSwitch = makeSwitch("Keep screen awake", RideService.prefs.keepScreenOn) {
            RideService.updatePrefs(this, RideService.prefs.copy(keepScreenOn = it))
            applyKeepScreenOn()
        }
        val resetBtn = compactBtn("Reset Trip Counter", "#1E293B", Color.WHITE) {
            startRideService("RESET_TRIP")
        }
        panel.addView(crashSwitch)
        panel.addView(keepOnSwitch)
        panel.addView(resetBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(40)).apply { topMargin = dp(8) })

        // Live Phone Sensors (kept cleanly inside Settings — zero clutter on the driving map)
        panel.addView(sectionLabel("Phone sensors"))
        sensorInfoView = TextView(this).apply {
            text = formatSensorReadout()
            textSize = 11.5f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.parseColor("#CBD5E1"))
            background = cardBg("#0DFFFFFF", "#1FFFFFFF", dp(12).toFloat(), dp(1))
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        panel.addView(sensorInfoView)

        // Collapsible Trip, Fuel & Mileage Calculator (deep inside Settings — zero main-screen clutter)
        val fuelHeaderBtn = compactBtn("Trip, Fuel & Mileage", "#1E293B", Color.WHITE) {}
        val fuelBody = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = if (fuelSectionExpanded) View.VISIBLE else View.GONE
            setPadding(0, dp(8), 0, 0)
        }
        val fuelSummaryView = TextView(this).apply {
            textSize = 11.5f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.parseColor("#E2E8F0"))
            background = cardBg("#0DFFFFFF", "#1FFFFFFF", dp(12).toFloat(), dp(1))
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        fuelBody.addView(fuelSummaryView)

        // Add Fuel Stop inputs
        fuelBody.addView(subLabel("Add fuel stop (GPS tagged)"))
        val stationInput = fuelInput("Station name (optional)", InputType.TYPE_CLASS_TEXT)
        fuelBody.addView(stationInput, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(40)))

        val stopRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(6)
            }
        }
        val odoInput = fuelInput("Odo km", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val litersInput = fuelInput("Liters", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        val costInput = fuelInput("Rs paid", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        stopRow.addView(odoInput, LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(4) })
        stopRow.addView(litersInput, LinearLayout.LayoutParams(0, dp(40), 1f).apply { rightMargin = dp(4) })
        stopRow.addView(costInput, LinearLayout.LayoutParams(0, dp(40), 1f))
        fuelBody.addView(stopRow)

        val saveStopBtn = compactBtn("Save Fuel Stop", "#D97706", Color.WHITE) {}
        fuelBody.addView(saveStopBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(40)).apply { topMargin = dp(6) })

        // Quick Trip Cost Calculator
        fuelBody.addView(subLabel("Trip cost calculator"))
        val calcRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val calcDistInput = fuelInput("Trip km", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply { setText("50") }
        val calcKmLInput = fuelInput("km/L", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply { setText("42") }
        val calcPriceInput = fuelInput("Rs/L", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply {
            setText(String.format(Locale.US, "%.0f", FuelLogStore.loadPetrolPrice(this@RideActivity)))
        }
        val calcTankInput = fuelInput("Tank L", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL).apply {
            setText(String.format(Locale.US, "%.0f", FuelLogStore.loadTankLiters(this@RideActivity)))
        }
        calcRow.addView(calcDistInput, LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(4) })
        calcRow.addView(calcKmLInput, LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(4) })
        calcRow.addView(calcPriceInput, LinearLayout.LayoutParams(0, dp(38), 1f).apply { rightMargin = dp(4) })
        calcRow.addView(calcTankInput, LinearLayout.LayoutParams(0, dp(38), 1f))
        fuelBody.addView(calcRow)

        val calcOutView = TextView(this).apply {
            textSize = 11.5f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.parseColor("#34D399"))
            setPadding(0, dp(6), 0, dp(4))
        }
        fuelBody.addView(calcOutView)

        val stopsListWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(6), 0, 0)
        }
        fuelBody.addView(stopsListWrap)

        val dateFmt = SimpleDateFormat("d MMM, h:mm a", Locale.US)
        var renderFuelPanel: () -> Unit = {}
        renderFuelPanel = {
            val stops = FuelLogStore.loadStops(this)
            val summary = FuelLogStore.summarize(stops)
            val price = calcPriceInput.text.toString().toDoubleOrNull()?.takeIf { it > 0.0 }
                ?: FuelLogStore.loadPetrolPrice(this)
            val tankL = calcTankInput.text.toString().toDoubleOrNull()?.takeIf { it > 0.0 }
                ?: FuelLogStore.loadTankLiters(this)
            val tripLiveKm = RideService.tripDistanceMeters / 1000.0
            val shownDist = if (summary.distanceLoggedKm > 0.0) summary.distanceLoggedKm else tripLiveKm
            val mileageStr = if (summary.avgMileageKmL > 0.0) String.format(Locale.US, "%.1f km/L", summary.avgMileageKmL) else "--"
            val costKmStr = if (summary.costPerKm > 0.0) String.format(Locale.US, "Rs %.2f/km", summary.costPerKm) else "--"
            val effMileage = if (summary.avgMileageKmL > 0.0) summary.avgMileageKmL else (calcKmLInput.text.toString().toDoubleOrNull() ?: 0.0)
            val rangeKm = if (effMileage > 0.0) Math.round(tankL * effMileage).toInt() else 0
            fuelSummaryView.text = String.format(
                Locale.US,
                "Travelled: %.1f km  ·  Stops: %d\nAvg mileage: %s  ·  %s\nTotal spent: Rs %.0f  ·  Range: %d km",
                shownDist, summary.stopsCount, mileageStr, costKmStr, summary.totalCost, rangeKm
            )
            val arrowLabel = if (fuelSectionExpanded) "Hide" else if (stops.isNotEmpty()) "${stops.size} stops" else "Open"
            fuelHeaderBtn.text = "Trip, Fuel & Mileage  ($arrowLabel)"

            val calcDist = (calcDistInput.text.toString().toDoubleOrNull() ?: 0.0).coerceAtLeast(0.0)
            val calcFuelL = if (effMileage > 0.0) calcDist / effMileage else 0.0
            val calcCostRs = calcFuelL * price
            calcOutView.text = String.format(Locale.US, "Est. fuel: %.2f L  ·  Est. cost: Rs %.0f", calcFuelL, calcCostRs)

            stopsListWrap.removeAllViews()
            if (stops.isNotEmpty()) {
                stopsListWrap.addView(subLabel("Fuel stop summary"))
                val byOdo = stops.sortedBy { it.odometerKm }
                val segMap = HashMap<Long, Double>()
                for (i in 1 until byOdo.size) {
                    val d = byOdo[i].odometerKm - byOdo[i - 1].odometerKm
                    if (d > 0.1 && byOdo[i].liters > 0.05) {
                        segMap[byOdo[i].id] = d / byOdo[i].liters
                    }
                }
                for (st in stops.take(15)) {
                    val row = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        background = cardBg("#0DFFFFFF", "#1FFFFFFF", dp(10).toFloat(), dp(1))
                        setPadding(dp(10), dp(8), dp(8), dp(8))
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { bottomMargin = dp(5) }
                    }
                    val infoCol = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    }
                    val segVal = segMap[st.id]
                    val segTxt = if (segVal != null) String.format(Locale.US, " · %.1f km/L", segVal) else ""
                    infoCol.addView(TextView(this).apply {
                        text = st.stationName
                        textSize = 11.5f
                        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                        setTextColor(Color.WHITE)
                        maxLines = 1
                    })
                    infoCol.addView(TextView(this).apply {
                        text = String.format(Locale.US, "%.1f km · %.2f L · Rs %.0f%s", st.odometerKm, st.liters, st.costTotal, segTxt)
                        textSize = 10.5f
                        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
                        setTextColor(Color.parseColor("#CBD5E1"))
                        maxLines = 1
                    })
                    infoCol.addView(TextView(this).apply {
                        text = dateFmt.format(Date(st.timestampMs))
                        textSize = 9.5f
                        setTextColor(Color.parseColor("#64748B"))
                    })
                    val delBtn = TextView(this).apply {
                        text = "X"
                        textSize = 11f
                        gravity = Gravity.CENTER
                        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                        setTextColor(Color.parseColor("#FCA5A5"))
                        setPadding(dp(10), dp(6), dp(10), dp(6))
                        setOnClickListener {
                            FuelLogStore.deleteStop(this@RideActivity, st.id)
                            renderFuelPanel()
                        }
                    }
                    row.addView(infoCol)
                    row.addView(delBtn)
                    stopsListWrap.addView(row)
                }
            }
        }

        val calcWatcher = object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                val p = calcPriceInput.text.toString().toDoubleOrNull()
                if (p != null && p > 0.0) FuelLogStore.savePetrolPrice(this@RideActivity, p)
                val t = calcTankInput.text.toString().toDoubleOrNull()
                if (t != null && t > 0.0) FuelLogStore.saveTankLiters(this@RideActivity, t)
                renderFuelPanel()
            }
        }
        calcDistInput.addTextChangedListener(calcWatcher)
        calcKmLInput.addTextChangedListener(calcWatcher)
        calcPriceInput.addTextChangedListener(calcWatcher)
        calcTankInput.addTextChangedListener(calcWatcher)

        saveStopBtn.setOnClickListener {
            val odo = odoInput.text.toString().toDoubleOrNull() ?: return@setOnClickListener
            val liters = litersInput.text.toString().toDoubleOrNull() ?: return@setOnClickListener
            if (odo <= 0.0 || liters <= 0.0) return@setOnClickListener
            val price = calcPriceInput.text.toString().toDoubleOrNull()?.takeIf { it > 0.0 }
                ?: FuelLogStore.loadPetrolPrice(this)
            val paid = costInput.text.toString().toDoubleOrNull()?.takeIf { it > 0.0 } ?: (liters * price)
            val stName = stationInput.text.toString().trim().ifEmpty { "Fuel Stop" }
            FuelLogStore.addStop(
                this,
                FuelStop(
                    id = System.currentTimeMillis(),
                    timestampMs = System.currentTimeMillis(),
                    stationName = stName,
                    odometerKm = odo,
                    liters = liters,
                    costTotal = paid,
                    lat = RideService.currentLat,
                    lon = RideService.currentLon
                )
            )
            stationInput.setText("")
            litersInput.setText("")
            costInput.setText("")
            odoInput.setText(String.format(Locale.US, "%.1f", odo))
            renderFuelPanel()
        }

        fuelHeaderBtn.setOnClickListener {
            fuelSectionExpanded = !fuelSectionExpanded
            fuelBody.visibility = if (fuelSectionExpanded) View.VISIBLE else View.GONE
            if (fuelSectionExpanded && odoInput.text.isNullOrBlank()) {
                val latest = FuelLogStore.loadStops(this).firstOrNull()?.odometerKm
                if (latest != null) odoInput.setText(String.format(Locale.US, "%.1f", latest))
            }
            renderFuelPanel()
        }

        panel.addView(sectionLabel("Fuel & mileage"))
        panel.addView(fuelHeaderBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(42)))
        panel.addView(fuelBody)

        // Collapsible Trip Insights & History (deep inside Settings — zero main-screen clutter)
        val insightsHeaderBtn = compactBtn("Trip Insights & History", "#1E293B", Color.WHITE) {}
        val insightsBody = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = if (insightsSectionExpanded) View.VISIBLE else View.GONE
            setPadding(0, dp(8), 0, 0)
        }
        val currentTripCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg("#0DFFFFFF", "#2610B981", dp(12).toFloat(), dp(1))
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        val currentTripHeader = TextView(this).apply {
            text = "CURRENT TRIP"
            textSize = 10f
            letterSpacing = 0.08f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.parseColor("#34D399"))
        }
        val currentTripWindow = TextView(this).apply {
            textSize = 11.5f
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setPadding(0, dp(4), 0, dp(2))
        }
        val currentTripMetrics = TextView(this).apply {
            textSize = 11f
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
            setTextColor(Color.parseColor("#E2E8F0"))
            setPadding(0, dp(2), 0, dp(8))
        }
        val saveTripBtn = compactBtn("Save & Start New Trip", "#059669", Color.WHITE) {}
        currentTripCard.addView(currentTripHeader)
        currentTripCard.addView(currentTripWindow)
        currentTripCard.addView(currentTripMetrics)
        currentTripCard.addView(saveTripBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(36)))
        insightsBody.addView(currentTripCard)

        val tripHistoryListWrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(8), 0, 0)
        }
        insightsBody.addView(tripHistoryListWrap)

        var confirmClearTrips = false
        val clearTripsBtn = compactBtn("Clear Trip History", "#334155", Color.parseColor("#FCA5A5")) {}
        clearTripsBtn.visibility = View.GONE
        insightsBody.addView(
            clearTripsBtn,
            LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(36)).apply { topMargin = dp(6) }
        )

        val tripDayFmt = SimpleDateFormat("d MMM", Locale.US)
        val tripTimeFmt = SimpleDateFormat("h:mm a", Locale.US)

        var renderInsightsPanel: () -> Unit = {}
        renderInsightsPanel = {
            val savedTrips = TripLogStore.loadTrips(this)
            val arrowText = if (insightsSectionExpanded) "Hide" else if (savedTrips.isNotEmpty()) "${savedTrips.size} trips" else "Open"
            insightsHeaderBtn.text = "Trip Insights & History  ($arrowText)"

            val nowMs = System.currentTimeMillis()
            val startMs = RideService.rideStartMs
            val liveDistKm = RideService.tripDistanceMeters / 1000.0
            if (startMs > 0L) {
                val totalSec = ((nowMs - startMs) / 1000L).coerceAtLeast(0L)
                val originTag = if (RideService.tripLeftFromHome) "Left Home" else "Started"
                val destPart = if (RideService.tripDestLabel.isNotBlank()) " · to ${RideService.tripDestLabel}" else ""
                currentTripWindow.text = "$originTag · ${tripTimeFmt.format(Date(startMs))}$destPart"
                val avgSpd = if (RideService.tripMovingSec > 5L) {
                    Math.round(liveDistKm / (RideService.tripMovingSec / 3600.0)).toInt().coerceIn(0, 220)
                } else {
                    0
                }
                val fuelDuringTrip = FuelLogStore.loadStops(this).count { it.timestampMs in startMs..nowMs }
                val estSuffix = if (RideService.tripEstimatedSec > 0L) {
                    " (est ${formatDurationCompact(RideService.tripEstimatedSec)})"
                } else {
                    ""
                }
                currentTripMetrics.text = String.format(
                    Locale.US,
                    "Total: %s%s\nMoving: %s  ·  Stopped: %s\nStops: %d  ·  Longest: %s\nDistance: %.2f km  ·  Avg %d / Max %d km/h\nPotholes: %d  ·  Hard brakes: %d\nMax lean: %.0f°  ·  Fuel stops: %d",
                    formatDurationCompact(totalSec),
                    estSuffix,
                    formatDurationCompact(RideService.tripMovingSec),
                    formatDurationCompact(RideService.tripStoppedSec),
                    RideService.tripStopCount,
                    formatDurationCompact(RideService.tripLongestStopSec),
                    liveDistKm,
                    avgSpd,
                    RideService.maxSpeedKmh,
                    RideService.tripPotholeCount,
                    RideService.tripHardBrakeCount,
                    RideService.maxLeanAngleDeg,
                    fuelDuringTrip
                )
            } else {
                currentTripWindow.text = "Waiting to ride"
                currentTripMetrics.text = "Leave Home or start a route to track actual time, stops, potholes, hard brakes, and lean automatically."
            }

            tripHistoryListWrap.removeAllViews()
            tripHistoryListWrap.addView(subLabel("Previous trips"))
            if (savedTrips.isEmpty()) {
                tripHistoryListWrap.addView(TextView(this).apply {
                    text = "No saved trips yet. Completed rides appear here automatically."
                    textSize = 11f
                    setTextColor(Color.parseColor("#94A3B8"))
                    background = cardBg("#0AFFFFFF", "#1FFFFFFF", dp(10).toFloat(), dp(1))
                    setPadding(dp(12), dp(10), dp(12), dp(10))
                })
                clearTripsBtn.visibility = View.GONE
                confirmClearTrips = false
            } else {
                for (trip in savedTrips.take(20)) {
                    val card = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        background = cardBg("#0DFFFFFF", "#1FFFFFFF", dp(12).toFloat(), dp(1))
                        setPadding(dp(11), dp(9), dp(9), dp(9))
                        layoutParams = LinearLayout.LayoutParams(
                            LinearLayout.LayoutParams.MATCH_PARENT,
                            LinearLayout.LayoutParams.WRAP_CONTENT
                        ).apply { bottomMargin = dp(6) }
                    }
                    val topRow = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                    }
                    val titleCol = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                    }
                    val badgeParts = mutableListOf<String>()
                    if (trip.leftFromHome) badgeParts.add("Left Home")
                    if (trip.arrivedHome) badgeParts.add("Arrived Home")
                    val badgeLine = if (badgeParts.isNotEmpty()) "  ·  ${badgeParts.joinToString(" · ")}" else ""
                    titleCol.addView(TextView(this).apply {
                        text = trip.title
                        textSize = 12f
                        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                        setTextColor(Color.WHITE)
                        maxLines = 1
                    })
                    titleCol.addView(TextView(this).apply {
                        text = "${tripDayFmt.format(Date(trip.startMs))} · ${tripTimeFmt.format(Date(trip.startMs))} → ${tripTimeFmt.format(Date(trip.endMs))}$badgeLine"
                        textSize = 10f
                        setTextColor(Color.parseColor("#94A3B8"))
                        maxLines = 1
                    })
                    val delTripBtn = TextView(this).apply {
                        text = "X"
                        textSize = 11f
                        gravity = Gravity.CENTER
                        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
                        setTextColor(Color.parseColor("#FCA5A5"))
                        setPadding(dp(10), dp(4), dp(8), dp(4))
                        setOnClickListener {
                            TripLogStore.deleteTrip(this@RideActivity, trip.id)
                            confirmClearTrips = false
                            renderInsightsPanel()
                        }
                    }
                    topRow.addView(titleCol)
                    topRow.addView(delTripBtn)
                    card.addView(topRow)

                    val actualSec = ((trip.endMs - trip.startMs) / 1000L).coerceAtLeast(0L)
                    val estPart = if (trip.estimatedSec > 0L) " (est ${formatDurationCompact(trip.estimatedSec)})" else ""
                    card.addView(TextView(this).apply {
                        text = String.format(
                            Locale.US,
                            "Actual: %s%s\nMove %s · Stop %s · %d stops (max %s)\n%.2f km · Avg %d / Max %d km/h\nPotholes %d · Brakes %d · Lean %d° · Fuel %d",
                            formatDurationCompact(actualSec),
                            estPart,
                            formatDurationCompact(trip.movingSec),
                            formatDurationCompact(trip.stoppedSec),
                            trip.stopCount,
                            formatDurationCompact(trip.longestStopSec),
                            trip.distanceKm,
                            trip.avgSpeedKmh,
                            trip.maxSpeedKmh,
                            trip.potholeCount,
                            trip.hardBrakeCount,
                            trip.maxLeanDeg,
                            trip.fuelStopCount
                        )
                        textSize = 10.5f
                        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.NORMAL)
                        setTextColor(Color.parseColor("#CBD5E1"))
                        setPadding(0, dp(5), 0, 0)
                    })
                    tripHistoryListWrap.addView(card)
                }
                clearTripsBtn.visibility = View.VISIBLE
                clearTripsBtn.text = if (confirmClearTrips) "Tap again to clear all trips" else "Clear Trip History"
            }
        }
        renderInsightsLive = renderInsightsPanel

        saveTripBtn.setOnClickListener {
            startRideService("RESET_TRIP")
            searchHandler.postDelayed({ renderInsightsPanel() }, 250L)
        }
        clearTripsBtn.setOnClickListener {
            if (!confirmClearTrips) {
                confirmClearTrips = true
                clearTripsBtn.text = "Tap again to clear all trips"
            } else {
                TripLogStore.clearAll(this)
                confirmClearTrips = false
                renderInsightsPanel()
            }
        }
        insightsHeaderBtn.setOnClickListener {
            insightsSectionExpanded = !insightsSectionExpanded
            insightsBody.visibility = if (insightsSectionExpanded) View.VISIBLE else View.GONE
            confirmClearTrips = false
            renderInsightsPanel()
        }

        panel.addView(sectionLabel("Trip insights"))
        panel.addView(insightsHeaderBtn, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(42)))
        panel.addView(insightsBody)

        refreshSettingsVisuals = {
            themeSeg.second(
                when {
                    RideService.prefs.autoTheme -> 0
                    RideService.prefs.darkMap -> 1
                    else -> 2
                }
            )
            camSeg.second(if (headingUpMode) 0 else 1)
            detailSeg.second(detailValues.indexOf(RideService.prefs.voiceVerbosity).coerceAtLeast(0))
            rateSeg.second(speedRates.indexOfFirst { kotlin.math.abs(it - RideService.prefs.voiceSpeed) < 0.05f }.coerceAtLeast(1))
            limSeg.second(limits.indexOf(RideService.prefs.speedAlertKmh).coerceAtLeast(2))
            if (::sensorInfoView.isInitialized) sensorInfoView.text = formatSensorReadout()
            renderFuelPanel()
            renderInsightsPanel()
            renderSavedPlaces()
        }

        val scroll = ScrollView(this).apply { addView(panel) }
        val drawerParams = FrameLayout.LayoutParams(
            dp(336),
            FrameLayout.LayoutParams.MATCH_PARENT,
            Gravity.END
        ).apply { setMargins(dp(10), dp(10), dp(10), dp(10)) }
        scrim.addView(scroll, drawerParams)
        return scrim
    }

    override fun onResume() {
        super.onResume()
        hideSystemBars()
        if (::mapView.isInitialized) mapView.onResume()
        refreshUi()
    }

    override fun onPause() {
        if (::mapView.isInitialized) mapView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        pendingSearchRunnable?.let { searchHandler.removeCallbacks(it) }
        RideService.onStateChanged = null
        super.onDestroy()
    }

    private fun refreshUi() {
        if (!::speedView.isInitialized) return

        updateTopLeftMode()
        updateMuteVisuals(RideService.prefs.voiceMuted)
        updateFollowVisuals(RideService.prefs.autoFollowMap)
        speedView.text = "${RideService.speedKmh}"
        val limit = RideService.prefs.speedAlertKmh
        val overSpeed = limit > 0 && RideService.speedKmh > limit
        speedView.setTextColor(if (overSpeed) Color.parseColor("#F87171") else Color.WHITE)
        speedLimitBadge.text = limitBadgeText()
        speedLimitBadge.background = if (overSpeed) {
            circleBg("#DC2626", "#FFFFFF", dp(2))
        } else {
            circleBg("#FFFFFF", "#DC2626", dp(3))
        }
        speedLimitBadge.setTextColor(if (overSpeed) Color.WHITE else Color.parseColor("#0F172A"))

        val tripKm = String.format(Locale.US, "%.1f", RideService.tripDistanceMeters / 1000.0)
        val remKm = String.format(Locale.US, "%.1f", RideService.remainingTripMeters / 1000.0)
        val navActive = RideService.isNavigating
        speedCol.visibility = if (navActive) View.GONE else View.VISIBLE
        speedLimitBadge.visibility = if (navActive) View.GONE else View.VISIBLE
        deckDivider.visibility = if (navActive) View.GONE else View.VISIBLE
        if (navActive) {
            etaClockView.text = "${RideService.remainingMinutes} min"
            etaClockView.textSize = 29f
            etaClockView.setTextColor(Color.parseColor("#34D399"))
            etaDistView.text = "$remKm km"
            etaDistView.visibility = View.VISIBLE
            etaMetaView.text = "Arrive ${RideService.etaClock} · ${RideService.speedKmh} km/h"
            etaMetaView.textSize = 13.5f
            etaMetaView.setTextColor(Color.parseColor(if (overSpeed) "#FCA5A5" else "#E2E8F0"))
        } else {
            etaClockView.text = "$tripKm km"
            etaClockView.textSize = 22f
            etaClockView.setTextColor(Color.WHITE)
            etaDistView.visibility = View.GONE
            etaMetaView.text = "Max ${RideService.maxSpeedKmh} km/h"
            etaMetaView.textSize = 12f
            etaMetaView.setTextColor(Color.parseColor("#94A3B8"))
        }
        endNavBtn.visibility = if (navActive) View.VISIBLE else View.GONE

        // Update thin emerald route progress bar
        if (RideService.isNavigating && RideService.totalRouteMeters > 0) {
            progressTrack.visibility = View.VISIBLE
            val frac = (1.0 - RideService.remainingTripMeters.toDouble() / RideService.totalRouteMeters.toDouble())
                .coerceIn(0.03, 1.0)
            progressTrack.post {
                val w = (progressTrack.width * frac).toInt().coerceAtLeast(dp(6))
                val lp = progressFill.layoutParams
                if (lp.width != w) {
                    lp.width = w
                    progressFill.layoutParams = lp
                }
            }
        } else {
            progressTrack.visibility = View.GONE
        }

        val route = RideService.activeRoute
        val step = route?.steps?.getOrNull(RideService.currentStepIndex)
        if (step != null && RideService.isNavigating) {
            turnDistView.text = HudRenderer.formatDistance(RideService.distToNextTurnMeters, false)
            turnRoadView.text = if (step.instruction.isNotBlank() && step.instruction != step.roadName) {
                "${step.instruction} · ${step.roadName}"
            } else {
                step.roadName
            }

            // Flyover / Underpass / Service-road explicit cue badge
            when (step.elevationCue) {
                "UP_FLYOVER" -> {
                    turnElevationBadge.text = "FLYOVER · GO UP"
                    turnElevationBadge.setTextColor(Color.parseColor("#FEF3C7"))
                    turnElevationBadge.background = cardBg("#B45309", "#66FDE68A", dp(6).toFloat(), dp(1))
                    turnElevationBadge.visibility = View.VISIBLE
                }
                "DOWN_UNDERPASS" -> {
                    turnElevationBadge.text = "UNDERPASS · DOWN"
                    turnElevationBadge.setTextColor(Color.parseColor("#E0F2FE"))
                    turnElevationBadge.background = cardBg("#0369A1", "#66BAE6FD", dp(6).toFloat(), dp(1))
                    turnElevationBadge.visibility = View.VISIBLE
                }
                "STAY_BELOW" -> {
                    turnElevationBadge.text = "BELOW · SERVICE RD"
                    turnElevationBadge.setTextColor(Color.parseColor("#E2E8F0"))
                    turnElevationBadge.background = cardBg("#334155", "#66CBD5E1", dp(6).toFloat(), dp(1))
                    turnElevationBadge.visibility = View.VISIBLE
                }
                else -> {
                    turnElevationBadge.visibility = View.GONE
                }
            }

            if (step.laneHint.isNotBlank()) {
                turnLaneView.text = step.laneHint
                turnLaneView.visibility = View.VISIBLE
            } else {
                turnLaneView.visibility = View.GONE
            }

            val nextS = route.steps.getOrNull(RideService.currentStepIndex + 1)
            nextTurnView.text = if (nextS != null) "Then ${nextS.instruction}" else "${RideService.remainingMinutes} min left"
            nextStrip.visibility = View.VISIBLE
            val preview = NavState(step.maneuver, step.instruction, RideService.distToNextTurnMeters, step.roadName)
            turnIcon.setImageBitmap(HudRenderer.render(preview, HudPrefs(nightTheme = true, glanceMode = true, clockZone = "none"), false))
        }

        val riderPt = GeoPoint(RideService.currentLat, RideService.currentLon)
        val liveHeading = RideService.effectiveHeadingDeg
        riderMarker?.position = riderPt
        riderMarker?.rotation = if (headingUpMode) 0f else -liveHeading
        homeMarker?.position = GeoPoint(RideService.prefs.homeLat, RideService.prefs.homeLon)
        if (lastAppliedDarkMap != RideService.prefs.darkMap) {
            applyMapTheme()
        }
        if (::menuScrim.isInitialized && menuScrim.visibility == View.VISIBLE) {
            if (::sensorInfoView.isInitialized) sensorInfoView.text = formatSensorReadout()
            if (insightsSectionExpanded) renderInsightsLive?.invoke()
        }

        // When a new route starts, snap immediately behind the arrow facing down the road
        if (route !== lastRouteRef) {
            lastRouteRef = route
            routeGlowLine?.let { mapView.overlays.remove(it) }
            routeCoreLine?.let { mapView.overlays.remove(it) }
            destMarker?.let { mapView.overlays.remove(it) }
            if (route != null && route.points.isNotEmpty()) {
                val geoPts = route.points.map { GeoPoint(it.lat, it.lon) }
                val coreColor = if (route.isOfflineFallback) "#FBBF24" else "#38BDF8"
                val glowColor = if (route.isOfflineFallback) "#55FBBF24" else "#6638BDF8"
                val glow = Polyline(mapView).apply {
                    outlinePaint.color = Color.parseColor(glowColor)
                    outlinePaint.strokeWidth = 26f
                    outlinePaint.strokeCap = Paint.Cap.ROUND
                    outlinePaint.strokeJoin = Paint.Join.ROUND
                    setPoints(geoPts)
                }
                val core = Polyline(mapView).apply {
                    outlinePaint.color = Color.parseColor(coreColor)
                    outlinePaint.strokeWidth = 11f
                    outlinePaint.strokeCap = Paint.Cap.ROUND
                    outlinePaint.strokeJoin = Paint.Join.ROUND
                    setPoints(geoPts)
                }
                mapView.overlays.add(0, core)
                mapView.overlays.add(0, glow)
                routeGlowLine = glow
                routeCoreLine = core

                val dm = Marker(mapView).apply {
                    position = GeoPoint(route.destLat, route.destLon)
                    title = route.destinationName
                    icon = BitmapDrawable(resources, buildBeaconBitmap("#F43F5E", "#66F43F5E"))
                    setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
                }
                mapView.overlays.add(dm)
                destMarker = dm

                if (headingUpMode && route.points.size >= 2) {
                    val startPt = route.points[0]
                    var lookPt = route.points[1]
                    for (i in 1 until route.points.size) {
                        val p = route.points[i]
                        lookPt = p
                        if (GeoMath.distanceMeters(startPt.lat, startPt.lon, p.lat, p.lon) >= 45.0) break
                    }
                    val initBearing = GeoMath.bearingDegrees(startPt.lat, startPt.lon, lookPt.lat, lookPt.lon)
                    RideService.bearingDeg = initBearing
                    mapView.controller.setZoom(17.2)
                    mapView.mapOrientation = -initBearing
                    lastMapOrientationDeg = -initBearing
                    val target = offsetForwardPoint(riderPt, initBearing, 130.0)
                    lastFollowLat = target.latitude
                    lastFollowLon = target.longitude
                    mapView.controller.animateTo(target)
                }
            }
        }

        var mapChanged = false
        if (headingUpMode && RideService.prefs.autoFollowMap) {
            val desiredOrient = -liveHeading
            val angleDiff = if (lastMapOrientationDeg.isNaN()) {
                999f
            } else {
                var d = kotlin.math.abs(desiredOrient - lastMapOrientationDeg) % 360f
                if (d > 180f) d = 360f - d
                d
            }
            if (angleDiff >= 1.0f) {
                mapView.mapOrientation = desiredOrient
                lastMapOrientationDeg = desiredOrient
                mapChanged = true
            }
        }
        if (RideService.prefs.autoFollowMap) {
            val targetCenter = if (headingUpMode) {
                val z = mapView.zoomLevelDouble
                val leadMeters = when {
                    z >= 17.0 -> 130.0
                    z >= 16.0 -> 240.0
                    else -> 420.0
                }
                offsetForwardPoint(riderPt, liveHeading, leadMeters)
            } else {
                riderPt
            }
            val movedMeters = if (lastFollowLat.isNaN() || lastFollowLon.isNaN()) {
                999.0
            } else {
                GeoMath.distanceMeters(lastFollowLat, lastFollowLon, targetCenter.latitude, targetCenter.longitude)
            }
            if (movedMeters >= 1.5) {
                lastFollowLat = targetCenter.latitude
                lastFollowLon = targetCenter.longitude
                mapView.controller.setCenter(targetCenter)
                mapChanged = true
            }
        }
        if (mapChanged) {
            mapView.invalidate()
        }

        crashOverlay.visibility = if (RideService.crashAlertActive) View.VISIBLE else View.GONE
        if (RideService.crashAlertActive) {
            crashTextView.text = "IMPACT DETECTED\n\n${RideService.crashCountdownSec}s"
        }
    }

    private fun downloadFullPuneOffline() {
        val box = BoundingBox(
            PuneOfflineAtlas.PUNE_NORTH,
            PuneOfflineAtlas.PUNE_EAST,
            PuneOfflineAtlas.PUNE_SOUTH,
            PuneOfflineAtlas.PUNE_WEST
        )
        runTileDownload(box, 10, 14, "All of Pune")
    }

    private fun downloadOfflineHomeArea() {
        val lat = RideService.prefs.homeLat
        val lon = RideService.prefs.homeLon
        val box = BoundingBox(lat + 0.032, lon + 0.036, lat - 0.032, lon - 0.036)
        runTileDownload(box, 14, 16, "Home high-detail")
    }

    private fun runTileDownload(box: BoundingBox, minZoom: Int, maxZoom: Int, label: String) {
        offlineStatusView.text = "Preparing offline cache for $label..."
        try {
            val mgr = cacheManager ?: CacheManager(mapView).also { cacheManager = it }
            mgr.downloadAreaAsync(this, box, minZoom, maxZoom, object : CacheManager.CacheManagerCallback {
                override fun onTaskComplete() {
                    runOnUiThread { offlineStatusView.text = "Ready offline: $label saved." }
                }
                override fun updateProgress(progress: Int, currentZoomLevel: Int, zoomMin: Int, zoomMax: Int) {
                    runOnUiThread { offlineStatusView.text = "Saving $label... $progress (z$currentZoomLevel/$zoomMax)" }
                }
                override fun downloadStarted() {
                    runOnUiThread { offlineStatusView.text = "Downloading $label..." }
                }
                override fun setPossibleTilesInArea(total: Int) {
                    runOnUiThread { offlineStatusView.text = "Caching ~$total tiles for $label..." }
                }
                override fun onTaskFailed(errors: Int) {
                    runOnUiThread { offlineStatusView.text = "Saved with $errors skipped tiles." }
                }
            })
        } catch (e: Exception) {
            offlineStatusView.text = "Offline cache error: ${e.message}"
        }
    }

    private fun applyMapTheme() {
        lastAppliedDarkMap = RideService.prefs.darkMap
        if (RideService.prefs.darkMap) {
            val gray = ColorMatrix().apply { setSaturation(0f) }
            val invert = ColorMatrix(
                floatArrayOf(
                    -0.90f, 0f, 0f, 0f, 232f,
                    0f, -0.90f, 0f, 0f, 236f,
                    0f, 0f, -0.88f, 0f, 242f,
                    0f, 0f, 0f, 1f, 0f
                )
            )
            invert.preConcat(gray)
            mapView.overlayManager.tilesOverlay.setColorFilter(ColorMatrixColorFilter(invert))
        } else {
            mapView.overlayManager.tilesOverlay.setColorFilter(null)
        }
        mapView.invalidate()
    }

    private fun formatSensorReadout(): String {
        val hdg = RideService.effectiveHeadingDeg.toInt()
        val lean = String.format(Locale.US, "%.0f° (max %.0f°)", RideService.leanAngleDeg, RideService.maxLeanAngleDeg)
        val alt = "${RideService.altitudeM} m"
        val acc = if (RideService.gpsAccuracyM > 0) "±${RideService.gpsAccuracyM} m" else "waiting"
        val lux = if (RideService.ambientLux >= 0f) "${RideService.ambientLux.toInt()} lx" else "n/a"
        return "Heading: $hdg°  ·  Light: $lux\nLean: $lean\nAltitude: $alt  ·  GPS: $acc"
    }

    private fun formatDurationCompact(sec: Long): String {
        val s = sec.coerceAtLeast(0L)
        val h = s / 3600L
        val m = (s % 3600L) / 60L
        val remS = s % 60L
        return when {
            h > 0L -> String.format(Locale.US, "%dh %02dm", h, m)
            m > 0L -> "${m}m"
            else -> "${remS}s"
        }
    }

    private fun hideSystemBars() {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    private fun applyKeepScreenOn() {
        if (RideService.prefs.keepScreenOn) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun ensurePermissionsAndStart() {
        val needed = mutableListOf<String>()
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_FINE_LOCATION)
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isNotEmpty()) permLauncher.launch(needed.toTypedArray())
        else startRideService("INIT")
    }

    private fun startRideService(action: String) {
        val intent = Intent(this, RideService::class.java).apply { this.action = action }
        startFg(intent)
    }

    private fun startFg(intent: Intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent)
        else startService(intent)
    }

    private fun offsetForwardPoint(origin: GeoPoint, bearingDeg: Float, meters: Double): GeoPoint {
        val R = 6371000.0
        val distRad = meters / R
        val brngRad = Math.toRadians(bearingDeg.toDouble())
        val lat1 = Math.toRadians(origin.latitude)
        val lon1 = Math.toRadians(origin.longitude)
        val lat2 = Math.asin(
            Math.sin(lat1) * Math.cos(distRad) +
                Math.cos(lat1) * Math.sin(distRad) * Math.cos(brngRad)
        )
        val lon2 = lon1 + Math.atan2(
            Math.sin(brngRad) * Math.sin(distRad) * Math.cos(lat1),
            Math.cos(distRad) - Math.sin(lat1) * Math.sin(lat2)
        )
        return GeoPoint(Math.toDegrees(lat2), Math.toDegrees(lon2))
    }

    private fun buildChevronBitmap(): Bitmap {
        val size = dp(72)
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val cx = size / 2f
        val cy = size * 0.56f

        // Forward translucent headlight cone so you immediately read which way you're heading
        val beam = Path().apply {
            moveTo(cx, cy)
            lineTo(cx - size * 0.34f, size * 0.04f)
            lineTo(cx + size * 0.34f, size * 0.04f)
            close()
        }
        val beamPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.parseColor("#3038BDF8")
        }
        c.drawPath(beam, beamPaint)

        val halo = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#5538BDF8") }
        c.drawCircle(cx, cy, size * 0.24f, halo)

        val arrow = Path().apply {
            moveTo(cx, cy - size * 0.20f)
            lineTo(cx + size * 0.16f, cy + size * 0.16f)
            lineTo(cx, cy + size * 0.08f)
            lineTo(cx - size * 0.16f, cy + size * 0.16f)
            close()
        }
        val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor("#0EA5E9") }
        val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = dp(2).toFloat()
            strokeJoin = Paint.Join.ROUND
        }
        c.drawPath(arrow, fill)
        c.drawPath(arrow, stroke)
        return bmp
    }

    private fun buildBeaconBitmap(coreHex: String, haloHex: String): Bitmap {
        val size = dp(28)
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        val cx = size / 2f
        val cy = size / 2f

        val halo = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor(haloHex) }
        c.drawCircle(cx, cy, size * 0.46f, halo)
        val core = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.parseColor(coreHex) }
        c.drawCircle(cx, cy, size * 0.28f, core)
        val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.WHITE
            style = Paint.Style.STROKE
            strokeWidth = dp(2).toFloat()
        }
        c.drawCircle(cx, cy, size * 0.28f, ring)
        return bmp
    }

    private fun limitBadgeText(): String =
        if (RideService.prefs.speedAlertKmh > 0) "${RideService.prefs.speedAlertKmh}" else "–"

    private fun verbosityLabel() = "Voice detail: ${RideService.prefs.voiceVerbosity.uppercase(Locale.US)}"
    private fun speedAlertLabel() =
        if (RideService.prefs.speedAlertKmh > 0) "Speed limit: ${RideService.prefs.speedAlertKmh} km/h"
        else "Speed limit: OFF"
    private fun voiceSpeedLabel() = String.format(Locale.US, "Voice speed: %.2f×", RideService.prefs.voiceSpeed)

    private fun mediaKeyBtn(label: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            textSize = 11f
            gravity = Gravity.CENTER
            typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
            setTextColor(Color.parseColor("#E2E8F0"))
            background = cardBg("#18FFFFFF", "#1FFFFFFF", dp(9).toFloat(), dp(1))
            layoutParams = LinearLayout.LayoutParams(dp(36), dp(30))
            attachPressFeedback(this)
            setOnClickListener { onClick() }
        }
    }

    private fun railFab(label: String, bgHex: String, fgHex: String, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            textSize = 9.5f
            letterSpacing = 0.04f
            gravity = Gravity.CENTER
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(Color.parseColor(fgHex))
            background = cardBg(bgHex, "#3394A3B8", dp(12).toFloat(), dp(1))
            elevation = dp(6).toFloat()
            attachPressFeedback(this)
            setOnClickListener { onClick() }
        }
    }

    private fun compactBtn(text: String, bgHex: String, fgColor: Int, onClick: () -> Unit): Button {
        return Button(this).apply {
            this.text = text
            textSize = 11.5f
            isAllCaps = false
            typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            setTextColor(fgColor)
            background = cardBg(bgHex, "#3394A3B8", dp(12).toFloat(), dp(1))
            setPadding(dp(8), 0, dp(8), 0)
            attachPressFeedback(this)
            setOnClickListener { onClick() }
        }
    }

    private fun attachPressFeedback(view: View) {
        view.setOnTouchListener { v, ev ->
            when (ev.actionMasked) {
                MotionEvent.ACTION_DOWN -> v.animate().scaleX(0.94f).scaleY(0.94f).setDuration(80L).start()
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> v.animate().scaleX(1f).scaleY(1f).setDuration(120L).start()
            }
            false
        }
    }

    private fun subLabel(text: String) = TextView(this).apply {
        this.text = text
        textSize = 11.5f
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        setTextColor(Color.parseColor("#CBD5E1"))
        setPadding(0, dp(10), 0, dp(4))
    }

    private fun segmentedRow(
        labels: List<String>,
        initialIdx: Int,
        activeHex: String,
        onSelect: (Int) -> Unit
    ): Pair<LinearLayout, (Int) -> Unit> {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            background = cardBg("#0DFFFFFF", "#1FFFFFFF", dp(12).toFloat(), dp(1))
            setPadding(dp(4), dp(4), dp(4), dp(4))
        }
        val items = mutableListOf<TextView>()
        val paintSelection: (Int) -> Unit = { selected ->
            items.forEachIndexed { i, tv ->
                val active = i == selected
                tv.setTextColor(Color.parseColor(if (active) "#FFFFFF" else "#94A3B8"))
                tv.background = if (active) cardBg(activeHex, "#33FFFFFF", dp(9).toFloat(), dp(1)) else null
            }
        }
        labels.forEachIndexed { idx, label ->
            val tv = TextView(this).apply {
                text = label
                textSize = 11.5f
                gravity = Gravity.CENTER
                typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                setPadding(dp(4), dp(8), dp(4), dp(8))
                layoutParams = LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f)
                setOnClickListener {
                    paintSelection(idx)
                    onSelect(idx)
                }
            }
            items.add(tv)
            row.addView(tv)
        }
        paintSelection(initialIdx.coerceIn(0, (labels.size - 1).coerceAtLeast(0)))
        return Pair(row, paintSelection)
    }

    private fun sectionLabel(text: String) = TextView(this).apply {
        this.text = text.uppercase(Locale.US)
        textSize = 10f
        letterSpacing = 0.08f
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        setTextColor(Color.parseColor("#64748B"))
        setPadding(0, dp(16), 0, dp(6))
    }

    private fun makeSwitch(label: String, initial: Boolean, onToggle: (Boolean) -> Unit) = Switch(this).apply {
        text = label
        textSize = 12f
        isChecked = initial
        setTextColor(Color.WHITE)
        setPadding(0, dp(6), 0, dp(6))
        setOnCheckedChangeListener { _, checked -> onToggle(checked) }
    }

    private fun cardBg(fillHex: String, strokeHex: String, radiusPx: Float, strokePx: Int = 2) = GradientDrawable().apply {
        setColor(Color.parseColor(fillHex))
        setStroke(strokePx, Color.parseColor(strokeHex))
        cornerRadius = radiusPx
    }

    private fun gradCardBg(topHex: String, bottomHex: String, strokeHex: String, radiusPx: Float, strokePx: Int = 1) = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(Color.parseColor(topHex), Color.parseColor(bottomHex))
    ).apply {
        setStroke(strokePx, Color.parseColor(strokeHex))
        cornerRadius = radiusPx
    }

    private fun circleBg(fillHex: String, strokeHex: String, strokePx: Int) = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.parseColor(fillHex))
        setStroke(strokePx, Color.parseColor(strokeHex))
    }

    private fun fuelInput(hintText: String, type: Int) = EditText(this).apply {
        hint = hintText
        inputType = type
        isSingleLine = true
        textSize = 11.5f
        setTextColor(Color.WHITE)
        setHintTextColor(Color.parseColor("#64748B"))
        background = cardBg("#0D000000", "#2694A3B8", dp(10).toFloat(), dp(1))
        setPadding(dp(9), dp(6), dp(9), dp(6))
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value.toFloat(), resources.displayMetrics).toInt()
}
