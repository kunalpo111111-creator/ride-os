package com.verveneo.navbridge

import java.util.Locale
import kotlin.math.roundToInt

data class PlaceResult(
    val name: String,
    val subtitle: String,
    val lat: Double,
    val lon: Double,
    val source: String // "Offline", "Photon", "OSM", "Pin"
)

/**
 * Offline Pune Atlas centered on the user's exact Google Maps Home pin:
 * https://maps.app.goo.gl/RjzjYCo5PkV5Xhnk9 -> 18.5918643, 73.7838215
 * (Krish Villa, Jagtap Dairy, Pimpri-Chinchwad / Pune 411027).
 *
 * Provides:
 * - Instant offline search across 50+ major Pune landmarks & neighborhoods
 * - Pre-built multi-step Home corridor routes from every major Pune zone
 *   so riders can navigate home without internet
 * - Parser for coordinates and Google Maps URLs
 */
object PuneOfflineAtlas {
    const val HOME_NAME = "Krish Villa, Jagtap Dairy"
    const val HOME_LAT = 18.5918643
    const val HOME_LON = 73.7838215

    // Full Pune Metro bounding box (Hinjewadi <-> Kharadi, Nigdi <-> Katraj)
    const val PUNE_NORTH = 18.685
    const val PUNE_SOUTH = 18.415
    const val PUNE_EAST = 74.015
    const val PUNE_WEST = 73.705

    val landmarks: List<PlaceResult> = listOf(
        PlaceResult(HOME_NAME, "Home · Jagtap Dairy, Pimple Nilakh", HOME_LAT, HOME_LON, "Offline"),
        PlaceResult("Jagtap Dairy Chowk", "Pimple Nilakh · 411027", 18.59186, 73.78382, "Offline"),
        PlaceResult("Pimple Nilakh", "Pune / PCMC", 18.5844, 73.7850, "Offline"),
        PlaceResult("Pimple Saudagar", "PCMC · 411027", 18.5987, 73.7979, "Offline"),
        PlaceResult("Wakad", "West Pune · 411057", 18.5987, 73.7617, "Offline"),
        PlaceResult("Rahatani", "PCMC · 411017", 18.6020, 73.7915, "Offline"),
        PlaceResult("Kalewadi Phata", "PCMC", 18.6105, 73.7812, "Offline"),
        PlaceResult("Aundh", "West Pune · 411007", 18.5590, 73.8077, "Offline"),
        PlaceResult("Westend Mall Aundh", "Parihar Chowk, Aundh", 18.5619, 73.8069, "Offline"),
        PlaceResult("Baner", "West Pune · 411045", 18.5590, 73.7868, "Offline"),
        PlaceResult("Balewadi High Street", "Baner / Balewadi", 18.5718, 73.7731, "Offline"),
        PlaceResult("Balewadi Stadium", "Mahalunge / Balewadi", 18.5736, 73.7610, "Offline"),
        PlaceResult("Hinjewadi Phase 1", "Rajiv Gandhi Infotech Park", 18.5913, 73.7389, "Offline"),
        PlaceResult("Hinjewadi Phase 2", "Infotech Park, Pune", 18.5919, 73.7087, "Offline"),
        PlaceResult("Hinjewadi Phase 3", "Infotech Park, Pune", 18.5793, 73.6889, "Offline"),
        PlaceResult("Pashan", "West Pune · 411021", 18.5413, 73.7924, "Offline"),
        PlaceResult("Bavdhan", "West Pune · 411021", 18.5135, 73.7796, "Offline"),
        PlaceResult("University Circle", "Ganeshkhind Rd, Pune", 18.5382, 73.8295, "Offline"),
        PlaceResult("Savitribai Phule Pune University", "Ganeshkhind", 18.5529, 73.8246, "Offline"),
        PlaceResult("Shivajinagar", "Central Pune · 411005", 18.5308, 73.8475, "Offline"),
        PlaceResult("FC Road (Fergusson College Rd)", "Shivajinagar / Deccan", 18.5236, 73.8412, "Offline"),
        PlaceResult("JM Road", "Shivajinagar, Pune", 18.5223, 73.8468, "Offline"),
        PlaceResult("Deccan Gymkhana", "Central Pune · 411004", 18.5177, 73.8417, "Offline"),
        PlaceResult("Pavillion Mall", "SB Road, Pune", 18.5335, 73.8299, "Offline"),
        PlaceResult("SB Road", "Senapati Bapat Rd, Pune", 18.5356, 73.8286, "Offline"),
        PlaceResult("Kothrud", "West Pune · 411038", 18.5074, 73.8077, "Offline"),
        PlaceResult("Karve Nagar", "South-West Pune · 411052", 18.4903, 73.8168, "Offline"),
        PlaceResult("Warje", "Mumbai-Bangalore Hwy", 18.4865, 73.7968, "Offline"),
        PlaceResult("Sinhagad Road", "South-West Pune", 18.4741, 73.8226, "Offline"),
        PlaceResult("Swargate", "Bus Stand, Central Pune", 18.5018, 73.8636, "Offline"),
        PlaceResult("Katraj", "South Pune · 411046", 18.4529, 73.8652, "Offline"),
        PlaceResult("Shaniwar Wada", "Kasba Peth, Pune", 18.5195, 73.8553, "Offline"),
        PlaceResult("Dagdusheth Halwai Ganpati", "Budhwar Peth, Pune", 18.5164, 73.8561, "Offline"),
        PlaceResult("Pune Railway Station", "Agarkar Nagar · 411001", 18.5289, 73.8744, "Offline"),
        PlaceResult("COEP Technological University", "Shivajinagar, Pune", 18.5293, 73.8565, "Offline"),
        PlaceResult("Camp / MG Road", "Pune Cantonment", 18.5150, 73.8797, "Offline"),
        PlaceResult("Koregaon Park", "East Pune · 411001", 18.5362, 73.8939, "Offline"),
        PlaceResult("Kalyani Nagar", "East Pune · 411006", 18.5463, 73.9033, "Offline"),
        PlaceResult("Viman Nagar", "East Pune · 411014", 18.5679, 73.9143, "Offline"),
        PlaceResult("Phoenix Marketcity", "Viman Nagar, Pune", 18.5621, 73.9167, "Offline"),
        PlaceResult("Symbiosis Viman Nagar", "Viman Nagar, Pune", 18.5671, 73.9096, "Offline"),
        PlaceResult("Pune Airport (PNQ)", "Lohegaon, Pune", 18.5821, 73.9197, "Offline"),
        PlaceResult("Kharadi", "EON IT Park, East Pune", 18.5515, 73.9478, "Offline"),
        PlaceResult("Hadapsar", "East Pune · 411028", 18.5089, 73.9260, "Offline"),
        PlaceResult("Magarpatta City", "Hadapsar, Pune", 18.5158, 73.9272, "Offline"),
        PlaceResult("Seasons Mall", "Magarpatta, Hadapsar", 18.5196, 73.9317, "Offline"),
        PlaceResult("Yerwada", "Central-East Pune", 18.5529, 73.8797, "Offline"),
        PlaceResult("Sangvi", "Old / New Sangvi, PCMC", 18.5790, 73.8169, "Offline"),
        PlaceResult("Dapodi", "Old Pune-Mumbai Hwy", 18.5844, 73.8336, "Offline"),
        PlaceResult("Khadki", "Pune-Mumbai Hwy", 18.5687, 73.8427, "Offline"),
        PlaceResult("Pimpri", "PCMC · 411018", 18.6298, 73.7997, "Offline"),
        PlaceResult("Chinchwad", "PCMC · 411019", 18.6298, 73.7810, "Offline"),
        PlaceResult("Akurdi", "PCMC · 411035", 18.6476, 73.7652, "Offline"),
        PlaceResult("Nigdi", "Pradhikaran, PCMC", 18.6517, 73.7684, "Offline"),
        PlaceResult("Bhosari", "MIDC, PCMC", 18.6368, 73.8482, "Offline"),
        PlaceResult("Jupiter Hospital", "Baner, Pune", 18.5649, 73.7795, "Offline"),
        PlaceResult("Sahyadri Hospital", "Deccan, Pune", 18.5152, 73.8339, "Offline"),
        PlaceResult("Jehangir Hospital", "Sassoon Rd, Pune", 18.5297, 73.8768, "Offline")
    )

    private data class CorridorHub(
        val name: String,
        val roadLabel: String,
        val waypoints: List<GeoPt>
    )

    // Real arterial road corridors converging to Krish Villa, Jagtap Dairy (18.5918643, 73.7838215)
    private val homeCorridors: List<CorridorHub> = listOf(
        CorridorHub(
            "Hinjewadi / Wakad",
            "Wakad Rd → Jagtap Dairy",
            listOf(
                GeoPt(18.5913, 73.7389), // Hinjewadi Ph 1
                GeoPt(18.5955, 73.7525), // Wakad bridge
                GeoPt(18.5987, 73.7617), // Wakad Chowk
                GeoPt(18.5965, 73.7730), // Kaspate Wasti
                GeoPt(18.5935, 73.7792), // Jagtap Dairy approach
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Baner / Balewadi",
            "Baner Rd → Aundh-Wakad Link",
            listOf(
                GeoPt(18.5736, 73.7610), // Balewadi Stadium
                GeoPt(18.5649, 73.7795), // Jupiter Hospital
                GeoPt(18.5740, 73.7855), // Vishal Nagar / Pimple Nilakh link
                GeoPt(18.5844, 73.7850), // Pimple Nilakh
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Aundh / University",
            "Aundh-Wakad Rd → Jagtap Dairy",
            listOf(
                GeoPt(18.5382, 73.8295), // University Circle
                GeoPt(18.5529, 73.8246), // SPPU gate
                GeoPt(18.5590, 73.8077), // Aundh / Parihar Chowk
                GeoPt(18.5715, 73.7985), // Aundh Link Rd
                GeoPt(18.5842, 73.7892), // Rakshak Chowk / Pimple Nilakh
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Shivajinagar / FC Road / Deccan",
            "Ganeshkhind Rd → Aundh → Jagtap Dairy",
            listOf(
                GeoPt(18.5177, 73.8417), // Deccan
                GeoPt(18.5260, 73.8425), // FC Rd
                GeoPt(18.5308, 73.8475), // Shivajinagar
                GeoPt(18.5382, 73.8295), // University Circle
                GeoPt(18.5590, 73.8077), // Aundh
                GeoPt(18.5750, 73.7955), // DP Rd
                GeoPt(18.5842, 73.7892), // Rakshak Chowk
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Kothrud / Bavdhan / Warje",
            "Chandani Chowk → Mumbai-Pune Bypass → Wakad",
            listOf(
                GeoPt(18.4865, 73.7968), // Warje
                GeoPt(18.5074, 73.8077), // Kothrud
                GeoPt(18.5135, 73.7796), // Bavdhan
                GeoPt(18.5450, 73.7720), // Pashan-Sus Bypass
                GeoPt(18.5718, 73.7731), // Balewadi / Baner Hwy
                GeoPt(18.5965, 73.7730), // Wakad / Kaspate Wasti
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Swargate / Katraj",
            "Satara Rd / Tilak Rd → Shivajinagar → Aundh",
            listOf(
                GeoPt(18.4529, 73.8652), // Katraj
                GeoPt(18.4800, 73.8620), // Padmavati
                GeoPt(18.5018, 73.8636), // Swargate
                GeoPt(18.5177, 73.8417), // Deccan
                GeoPt(18.5382, 73.8295), // University Circle
                GeoPt(18.5590, 73.8077), // Aundh
                GeoPt(18.5842, 73.7892), // Pimple Nilakh
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Pune Station / KP / Viman Nagar / Airport",
            "Khadki / Dapodi → Sangvi → Pimple Nilakh",
            listOf(
                GeoPt(18.5679, 73.9143), // Viman Nagar
                GeoPt(18.5529, 73.8797), // Yerwada
                GeoPt(18.5289, 73.8744), // Pune Station
                GeoPt(18.5550, 73.8510), // Khadki bypass
                GeoPt(18.5844, 73.8336), // Dapodi
                GeoPt(18.5790, 73.8169), // Sangvi
                GeoPt(18.5842, 73.7892), // Rakshak Chowk
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Hadapsar / Magarpatta / Kharadi",
            "Nagar Rd / Station → Khadki → Sangvi → Home",
            listOf(
                GeoPt(18.5158, 73.9272), // Magarpatta
                GeoPt(18.5515, 73.9478), // Kharadi
                GeoPt(18.5621, 73.9167), // Phoenix / Viman Nagar
                GeoPt(18.5529, 73.8797), // Yerwada
                GeoPt(18.5687, 73.8427), // Khadki
                GeoPt(18.5790, 73.8169), // Sangvi
                GeoPt(18.5842, 73.7892), // Rakshak Chowk
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Pimpri / Chinchwad / Nigdi / Akurdi",
            "Kalewadi Phata → Rahatani → Jagtap Dairy",
            listOf(
                GeoPt(18.6517, 73.7684), // Nigdi
                GeoPt(18.6298, 73.7810), // Chinchwad
                GeoPt(18.6298, 73.7997), // Pimpri
                GeoPt(18.6105, 73.7812), // Kalewadi Phata
                GeoPt(18.6020, 73.7915), // Rahatani
                GeoPt(HOME_LAT, HOME_LON)
            )
        ),
        CorridorHub(
            "Bhosari / Pimple Saudagar",
            "Nashik Phata → Pimple Saudagar → Jagtap Dairy",
            listOf(
                GeoPt(18.6368, 73.8482), // Bhosari
                GeoPt(18.6140, 73.8220), // Nashik Phata
                GeoPt(18.5987, 73.7979), // Pimple Saudagar
                GeoPt(HOME_LAT, HOME_LON)
            )
        )
    )

    fun searchOffline(query: String, biasLat: Double, biasLon: Double): List<PlaceResult> {
        val q = query.trim().lowercase(Locale.US)
        if (q.isEmpty()) return emptyList()
        val tokens = q.split(' ').filter { it.isNotBlank() }
        return landmarks
            .filter { p ->
                val hay = "${p.name} ${p.subtitle}".lowercase(Locale.US)
                tokens.all { hay.contains(it) } || hay.contains(q)
            }
            .sortedBy { GeoMath.distanceMeters(biasLat, biasLon, it.lat, it.lon) }
            .take(5)
    }

    /**
     * Builds a smart offline Pune arterial route home from any location inside Pune
     * by joining the rider's current GPS to the nearest corridor waypoint leading straight
     * to the configured Home pin (Krish Villa, Jagtap Dairy).
     */
    fun buildOfflineHomeCorridor(
        fromLat: Double,
        fromLon: Double,
        homeLat: Double,
        homeLon: Double,
        homeName: String
    ): RoutePlan {
        // Find the closest corridor waypoint that isn't already right at home
        var bestHub: CorridorHub? = null
        var bestIdx = 0
        var bestDist = Double.MAX_VALUE
        for (hub in homeCorridors) {
            for (i in 0 until hub.waypoints.lastIndex) {
                val wp = hub.waypoints[i]
                val d = GeoMath.distanceMeters(fromLat, fromLon, wp.lat, wp.lon)
                if (d < bestDist) {
                    bestDist = d
                    bestHub = hub
                    bestIdx = i
                }
            }
        }

        val distDirect = GeoMath.distanceMeters(fromLat, fromLon, homeLat, homeLon)
        if (bestHub == null || distDirect < 900.0 || bestDist > 12_000.0) {
            return OsrmRouter.buildOfflineDirectRoute(fromLat, fromLon, homeLat, homeLon, homeName)
        }

        val pts = ArrayList<GeoPt>()
        pts.add(GeoPt(fromLat, fromLon))
        for (i in bestIdx until bestHub.waypoints.lastIndex) {
            pts.add(bestHub.waypoints[i])
        }
        pts.add(GeoPt(homeLat, homeLon))

        var totalDist = 0.0
        for (i in 0 until pts.lastIndex) {
            totalDist += GeoMath.distanceMeters(pts[i].lat, pts[i].lon, pts[i + 1].lat, pts[i + 1].lon)
        }

        val steps = ArrayList<RouteStep>()
        for (i in 0 until pts.lastIndex) {
            val a = pts[i]
            val b = pts[i + 1]
            val segDist = GeoMath.distanceMeters(a.lat, a.lon, b.lat, b.lon).roundToInt()
            val brg = GeoMath.bearingDegrees(a.lat, a.lon, b.lat, b.lon)
            val dir = GeoMath.cardinalDirection(brg)
            val isLast = i == pts.lastIndex - 1
            val maneuver = when {
                isLast -> ManeuverType.RIGHT
                i == 0 -> ManeuverType.STRAIGHT
                else -> ManeuverType.SLIGHT_RIGHT
            }
            val label = if (isLast) {
                "Final approach ($dir)"
            } else {
                "Head $dir · ${bestHub.roadLabel}"
            }
            steps.add(
                RouteStep(
                    maneuver = maneuver,
                    instruction = label,
                    roadName = if (isLast) homeName else bestHub.roadLabel,
                    distanceMeters = segDist,
                    durationSec = (segDist / 7.8).roundToInt(),
                    lat = b.lat,
                    lon = b.lon
                )
            )
        }
        steps.add(
            RouteStep(
                maneuver = ManeuverType.ARRIVE,
                instruction = "Arrive",
                roadName = homeName,
                distanceMeters = 0,
                durationSec = 0,
                lat = homeLat,
                lon = homeLon
            )
        )

        val estSec = (totalDist / 7.8).roundToInt().coerceAtLeast(60)
        return RoutePlan(
            destinationName = homeName,
            destLat = homeLat,
            destLon = homeLon,
            totalDistanceMeters = totalDist.roundToInt(),
            totalDurationSec = estSec,
            points = pts,
            steps = steps,
            isOfflineFallback = true
        )
    }

    /**
     * Parses raw "lat, lon" pairs or full Google Maps URLs containing @lat,lon or !3dlat!4dlon.
     * Avoids Regex completely for Android safety; uses plain string scanning.
     */
    fun extractCoordsFromText(raw: String): GeoPt? {
        val s = raw.trim()
        // 1. Check "!3dLAT!4dLON" (exact Google Maps pin coordinate)
        val d3 = s.indexOf("!3d")
        val d4 = s.indexOf("!4d")
        if (d3 >= 0 && d4 > d3) {
            val lat = readSignedNumber(s, d3 + 3)
            val lon = readSignedNumber(s, d4 + 3)
            if (isValidLatLon(lat, lon)) return GeoPt(lat, lon)
        }
        // 2. Check "@LAT,LON"
        val at = s.indexOf('@')
        if (at >= 0) {
            val pair = parseLatLonPair(s.substring(at + 1))
            if (pair != null) return pair
        }
        // 3. Check "geo:LAT,LON" or "q=LAT,LON"
        val geo = s.indexOf("geo:")
        if (geo >= 0) {
            val pair = parseLatLonPair(s.substring(geo + 4))
            if (pair != null) return pair
        }
        val qIdx = s.indexOf("q=")
        if (qIdx >= 0) {
            val pair = parseLatLonPair(s.substring(qIdx + 2))
            if (pair != null) return pair
        }
        // 4. Plain "18.5918, 73.7838"
        if (s.contains(',')) {
            val pair = parseLatLonPair(s)
            if (pair != null) return pair
        }
        return null
    }

    /** Extracts the first https:// URL even if surrounded by stray characters like "ahttps://...". */
    fun extractFirstHttpsUrl(raw: String): String? {
        val idx = raw.indexOf("https://", ignoreCase = true)
        if (idx < 0) return null
        val sb = StringBuilder()
        for (i in idx until raw.length) {
            val ch = raw[i]
            if (ch.isWhitespace() || ch == '"' || ch == '\'' || ch == '<' || ch == '>') break
            sb.append(ch)
        }
        return sb.toString().takeIf { it.length > 10 }
    }

    /** Extracts a readable place title from a Google Maps /maps/place/NAME/ URL. */
    fun extractPlaceNameFromMapsUrl(urlStr: String): String? {
        val marker = "/maps/place/"
        val start = urlStr.indexOf(marker)
        if (start < 0) return null
        val rest = urlStr.substring(start + marker.length)
        val endCandidates = listOf(rest.indexOf('/'), rest.indexOf('@'), rest.indexOf('?')).filter { it >= 0 }
        val end = endCandidates.minOrNull() ?: rest.length
        if (end <= 0) return null
        val rawName = rest.substring(0, end).replace('+', ' ')
        return try {
            java.net.URLDecoder.decode(rawName, "UTF-8").trim().ifBlank { null }
        } catch (_: Exception) {
            rawName.trim().ifBlank { null }
        }
    }

    private fun readSignedNumber(text: String, start: Int): Double {
        var i = start
        val sb = StringBuilder()
        while (i < text.length) {
            val ch = text[i]
            if (ch.isDigit() || ch == '.' || (ch == '-' && sb.isEmpty())) {
                sb.append(ch)
                i++
            } else {
                break
            }
        }
        return sb.toString().toDoubleOrNull() ?: Double.NaN
    }

    private fun parseLatLonPair(text: String): GeoPt? {
        val comma = text.indexOf(',')
        if (comma <= 0) return null
        val lat = readSignedNumber(text.substring(0, comma).trim(), 0)
        val lon = readSignedNumber(text.substring(comma + 1).trim(), 0)
        return if (isValidLatLon(lat, lon)) GeoPt(lat, lon) else null
    }

    private fun isValidLatLon(lat: Double, lon: Double): Boolean =
        !lat.isNaN() && !lon.isNaN() && lat in -90.0..90.0 && lon in -180.0..180.0
}
