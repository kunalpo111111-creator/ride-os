package com.verveneo.navbridge

import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.Locale
import kotlin.math.roundToInt

/**
 * Free OpenStreetMap geocoding (Nominatim) + turn-by-turn routing (OSRM) client.
 * Requires zero API keys and supports full offline route fallback to cached Home routes.
 */
object OsrmRouter {
    private const val USER_AGENT = "RideOS-MotoNav/6.2 (personal rider navigation)"
    private val ALLOWED_MAPS_HOSTS = setOf(
        "maps.app.goo.gl", "goo.gl", "google.com", "www.google.com", "maps.google.com"
    )

    /**
     * Multi-engine search returning up to 6 deduplicated candidates:
     * 1) Direct coordinates or full Google Maps links
     * 2) Short Google Maps links (even with stray leading chars like "ahttps://...")
     * 3) Photon fuzzy autocomplete (finds typos, Pune societies, cafes, shops, landmarks)
     * 4) Nominatim exact/address search (countrycodes=in, Pune viewbox bias)
     * 5) Built-in Offline Pune landmark index (works with zero internet!)
     */
    fun searchPlaces(
        query: String,
        biasLat: Double = PuneOfflineAtlas.HOME_LAT,
        biasLon: Double = PuneOfflineAtlas.HOME_LON
    ): List<PlaceResult> {
        val raw = query.trim()
        if (raw.isEmpty()) return emptyList()

        // 1. Direct coordinates / full Google Maps URL
        val directPt = PuneOfflineAtlas.extractCoordsFromText(raw)
        if (directPt != null) {
            val label = PuneOfflineAtlas.extractPlaceNameFromMapsUrl(raw) ?: "Pinned Location"
            return listOf(
                PlaceResult(
                    name = label,
                    subtitle = String.format(Locale.US, "%.5f, %.5f", directPt.lat, directPt.lon),
                    lat = directPt.lat,
                    lon = directPt.lon,
                    source = "Pin"
                )
            )
        }

        // 2. Short Google Maps link (safe against accidental "ahttps://..." typos)
        val extractedUrl = PuneOfflineAtlas.extractFirstHttpsUrl(raw)
        if (extractedUrl != null && (extractedUrl.contains("maps.app.goo.gl") || extractedUrl.contains("goo.gl/maps") || extractedUrl.contains("google.com/maps"))) {
            val resolved = resolveShortMapsUrl(extractedUrl)
            if (resolved != null) {
                val pt = PuneOfflineAtlas.extractCoordsFromText(resolved)
                if (pt != null) {
                    val label = PuneOfflineAtlas.extractPlaceNameFromMapsUrl(resolved) ?: "Google Maps Pin"
                    return listOf(
                        PlaceResult(
                            name = label,
                            subtitle = String.format(Locale.US, "%.5f, %.5f", pt.lat, pt.lon),
                            lat = pt.lat,
                            lon = pt.lon,
                            source = "Pin"
                        )
                    )
                }
            }
        }

        val combined = ArrayList<PlaceResult>()

        // 3. Photon (Komoot) fuzzy OSM search biased toward rider's current GPS
        try {
            val encoded = URLEncoder.encode(raw, "UTF-8")
            val url = URL(
                String.format(
                    Locale.US,
                    "https://photon.komoot.io/api/?q=%s&lat=%.4f&lon=%.4f&limit=6&lang=en",
                    encoded, biasLat, biasLon
                )
            )
            val body = httpGet(url)
            if (body != null) {
                val features = JSONObject(body).optJSONArray("features")
                if (features != null) {
                    for (i in 0 until features.length()) {
                        val f = features.getJSONObject(i)
                        val coords = f.getJSONObject("geometry").getJSONArray("coordinates")
                        val lon = coords.getDouble(0)
                        val lat = coords.getDouble(1)
                        val props = f.getJSONObject("properties")
                        val name = props.optString("name").ifBlank { props.optString("street", raw) }
                        val subParts = listOfNotNull(
                            props.optString("district").takeIf { it.isNotBlank() },
                            props.optString("city").takeIf { it.isNotBlank() },
                            props.optString("state").takeIf { it.isNotBlank() }
                        ).distinct()
                        combined.add(PlaceResult(name, subParts.joinToString(" · "), lat, lon, "Live"))
                    }
                }
            }
        } catch (_: Exception) {}

        // 4. Nominatim address & landmark search (Maharashtra / India)
        try {
            val encoded = URLEncoder.encode(raw, "UTF-8")
            val viewbox = String.format(
                Locale.US,
                "%.4f,%.4f,%.4f,%.4f",
                biasLon - 0.35, biasLat + 0.35, biasLon + 0.35, biasLat - 0.35
            )
            val url = URL(
                "https://nominatim.openstreetmap.org/search?q=$encoded&format=jsonv2&countrycodes=in&limit=6&viewbox=$viewbox&bounded=0"
            )
            val body = httpGet(url)
            if (body != null) {
                val arr = JSONArray(body)
                for (i in 0 until arr.length()) {
                    val o = arr.getJSONObject(i)
                    val display = o.optString("display_name")
                    val name = o.optString("name").ifBlank { display.substringBefore(',').trim() }
                    val sub = display.substringAfter(',', "").trim().take(48)
                    val lat = o.getString("lat").toDouble()
                    val lon = o.getString("lon").toDouble()
                    combined.add(PlaceResult(name, sub, lat, lon, "OSM"))
                }
            }
        } catch (_: Exception) {}

        // 5. Instant Offline Pune landmark index (always available!)
        combined.addAll(PuneOfflineAtlas.searchOffline(raw, biasLat, biasLon))

        val deduped = ArrayList<PlaceResult>()
        for (item in combined) {
            val dup = deduped.any { GeoMath.distanceMeters(it.lat, it.lon, item.lat, item.lon) < 110.0 }
            if (!dup) deduped.add(item)
        }
        return deduped
            .sortedBy { GeoMath.distanceMeters(biasLat, biasLon, it.lat, it.lon) }
            .take(6)
    }

    fun searchPlace(
        query: String,
        biasLat: Double = PuneOfflineAtlas.HOME_LAT,
        biasLon: Double = PuneOfflineAtlas.HOME_LON
    ): Pair<String, GeoPt>? {
        val first = searchPlaces(query, biasLat, biasLon).firstOrNull() ?: return null
        return first.name to GeoPt(first.lat, first.lon)
    }

    private fun resolveShortMapsUrl(initialUrl: String): String? {
        var current = initialUrl
        for (hop in 0 until 5) {
            val parsed = try { URL(current) } catch (_: Exception) { return null }
            if (parsed.protocol != "https:" || parsed.host.lowercase(Locale.US) !in ALLOWED_MAPS_HOSTS) {
                return null
            }
            if (PuneOfflineAtlas.extractCoordsFromText(current) != null) return current

            var conn: HttpURLConnection? = null
            val nextLoc = try {
                conn = (parsed.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    instanceFollowRedirects = false
                    connectTimeout = 6000
                    readTimeout = 6000
                    setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; RideOS/6.2)")
                }
                conn.getHeaderField("Location")
            } catch (_: Exception) {
                null
            } finally {
                conn?.disconnect()
            } ?: break
            current = try { URL(parsed, nextLoc).toString() } catch (_: Exception) { break }
        }
        return current
    }

    fun fetchRoute(
        fromLat: Double,
        fromLon: Double,
        toLat: Double,
        toLon: Double,
        destName: String
    ): RoutePlan? {
        return try {
            val coords = String.format(Locale.US, "%.6f,%.6f;%.6f,%.6f", fromLon, fromLat, toLon, toLat)
            val url = URL("https://router.project-osrm.org/route/v1/driving/$coords?overview=full&geometries=geojson&steps=true")
            val body = httpGet(url) ?: return null
            val root = JSONObject(body)
            if (root.optString("code") != "Ok") return null
            val route = root.getJSONArray("routes").getJSONObject(0)
            val totalDist = route.optDouble("distance", 0.0).roundToInt()
            val totalDur = route.optDouble("duration", 0.0).roundToInt()

            val coordsArr = route.getJSONObject("geometry").getJSONArray("coordinates")
            val points = ArrayList<GeoPt>(coordsArr.length())
            for (i in 0 until coordsArr.length()) {
                val c = coordsArr.getJSONArray(i)
                points.add(GeoPt(c.getDouble(1), c.getDouble(0)))
            }

            val legs = route.getJSONArray("legs")
            val steps = ArrayList<RouteStep>()
            for (l in 0 until legs.length()) {
                val legSteps = legs.getJSONObject(l).getJSONArray("steps")
                for (s in 0 until legSteps.length()) {
                    val o = legSteps.getJSONObject(s)
                    val mvObj = o.getJSONObject("maneuver")
                    val type = mvObj.optString("type", "")
                    val modifier = mvObj.optString("modifier", "")
                    val exitNum = mvObj.optInt("exit", 0)
                    val loc = mvObj.getJSONArray("location")
                    val road = o.optString("name").ifBlank { o.optString("ref").ifBlank { "Ahead" } }
                    val destinations = o.optString("destinations")
                    val dist = o.optDouble("distance", 0.0).roundToInt()
                    val dur = o.optDouble("duration", 0.0).roundToInt()
                    val (mv, ins) = mapOsrmManeuver(type, modifier, exitNum)
                    val laneHint = extractLaneHint(o.optJSONArray("intersections"), modifier)
                    val elevationCue = detectElevationCue(type, modifier, "$road $destinations")
                    steps.add(
                        RouteStep(
                            maneuver = mv,
                            instruction = ins,
                            roadName = if (mv == ManeuverType.ARRIVE) destName else road.take(32),
                            distanceMeters = dist,
                            durationSec = dur,
                            lat = loc.getDouble(1),
                            lon = loc.getDouble(0),
                            modifier = modifier,
                            exitNumber = exitNum,
                            laneHint = laneHint,
                            elevationCue = elevationCue
                        )
                    )
                }
            }

            RoutePlan(
                destinationName = destName,
                destLat = toLat,
                destLon = toLon,
                totalDistanceMeters = totalDist,
                totalDurationSec = totalDur,
                points = points,
                steps = steps,
                isOfflineFallback = false
            )
        } catch (_: Exception) {
            null
        }
    }

    /** Direct offline fallback when no internet & no cached route matches yet. */
    fun buildOfflineDirectRoute(
        fromLat: Double,
        fromLon: Double,
        toLat: Double,
        toLon: Double,
        destName: String
    ): RoutePlan {
        val dist = GeoMath.distanceMeters(fromLat, fromLon, toLat, toLon).roundToInt()
        val bearing = GeoMath.bearingDegrees(fromLat, fromLon, toLat, toLon)
        val dir = GeoMath.cardinalDirection(bearing)
        val estSec = (dist / 8.3).roundToInt()
        return RoutePlan(
            destinationName = destName,
            destLat = toLat,
            destLon = toLon,
            totalDistanceMeters = dist,
            totalDurationSec = estSec,
            points = listOf(GeoPt(fromLat, fromLon), GeoPt(toLat, toLon)),
            steps = listOf(
                RouteStep(
                    maneuver = ManeuverType.STRAIGHT,
                    instruction = "Head $dir (offline)",
                    roadName = destName,
                    distanceMeters = dist,
                    durationSec = estSec,
                    lat = fromLat,
                    lon = fromLon
                ),
                RouteStep(
                    maneuver = ManeuverType.ARRIVE,
                    instruction = "Arrive",
                    roadName = destName,
                    distanceMeters = 0,
                    durationSec = 0,
                    lat = toLat,
                    lon = toLon
                )
            ),
            isOfflineFallback = true
        )
    }

    private fun extractLaneHint(intersections: JSONArray?, modifier: String): String {
        val first = intersections?.optJSONObject(0)
        val lanes = first?.optJSONArray("lanes")
        if (lanes != null && lanes.length() >= 2) {
            val total = lanes.length()
            val validIndices = ArrayList<Int>()
            for (i in 0 until total) {
                if (lanes.optJSONObject(i)?.optBoolean("valid", false) == true) {
                    validIndices.add(i)
                }
            }
            if (validIndices.isNotEmpty() && validIndices.size < total) {
                val firstIdx = validIndices.first()
                val lastIdx = validIndices.last()
                return when {
                    lastIdx == 0 -> "Stay in far left lane"
                    firstIdx == total - 1 -> "Stay in far right lane"
                    lastIdx < total / 2 -> "Keep to left lanes"
                    firstIdx >= (total + 1) / 2 -> "Keep to right lanes"
                    else -> "Stay in middle lane"
                }
            }
        }
        return when (modifier.lowercase(Locale.US)) {
            "sharp left", "left" -> "Left lane"
            "slight left" -> "Keep left"
            "sharp right", "right" -> "Right lane"
            "slight right" -> "Keep right"
            else -> ""
        }
    }

    private fun detectElevationCue(type: String, modifier: String, combinedText: String): String {
        val low = combinedText.lowercase(Locale.US)
        val t = type.lowercase(Locale.US)
        val mod = modifier.lowercase(Locale.US)
        return when {
            low.contains("underpass") || low.contains("subway") || low.contains("tunnel") -> "DOWN_UNDERPASS"
            low.contains("service") || (t == "off ramp" && mod.contains("left")) -> "STAY_BELOW"
            low.contains("flyover") || low.contains("overpass") || low.contains("elevated") ||
                low.contains("bridge") || t == "on ramp" -> "UP_FLYOVER"
            t == "off ramp" -> "STAY_BELOW"
            else -> ""
        }
    }

    private fun mapOsrmManeuver(type: String, modifier: String, exit: Int): Pair<ManeuverType, String> {
        return when (type.lowercase(Locale.US)) {
            "arrive" -> ManeuverType.ARRIVE to "Arrive"
            "roundabout", "rotary", "roundabout turn" -> {
                val label = when (exit) {
                    1 -> "1st exit (left)"
                    2 -> "2nd exit (straight)"
                    3 -> "3rd exit (right)"
                    in 4..8 -> "${ordinal(exit)} exit (right)"
                    else -> "Roundabout"
                }
                ManeuverType.ROUNDABOUT to label
            }
            "depart" -> ManeuverType.STRAIGHT to "Start riding"
            "off ramp" -> {
                if (modifier.lowercase(Locale.US).contains("right")) ManeuverType.SLIGHT_RIGHT to "Exit right (below)"
                else ManeuverType.SLIGHT_LEFT to "Exit left (below)"
            }
            "on ramp" -> {
                if (modifier.lowercase(Locale.US).contains("left")) ManeuverType.SLIGHT_LEFT to "Take ramp left (up)"
                else ManeuverType.SLIGHT_RIGHT to "Take ramp right (up)"
            }
            else -> when (modifier.lowercase(Locale.US)) {
                "sharp left" -> ManeuverType.SHARP_LEFT to "Sharp left"
                "left" -> ManeuverType.LEFT to "Turn left"
                "slight left" -> ManeuverType.SLIGHT_LEFT to "Keep left"
                "sharp right" -> ManeuverType.SHARP_RIGHT to "Sharp right"
                "right" -> ManeuverType.RIGHT to "Turn right"
                "slight right" -> ManeuverType.SLIGHT_RIGHT to "Keep right"
                "uturn" -> ManeuverType.U_TURN_LEFT to "Make a U-turn"
                else -> ManeuverType.STRAIGHT to "Continue straight"
            }
        }
    }

    private fun ordinal(n: Int): String = when (n) {
        1 -> "1st"
        2 -> "2nd"
        3 -> "3rd"
        else -> "${n}th"
    }

    private fun httpGet(url: URL): String? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 7000
                readTimeout = 8000
                setRequestProperty("User-Agent", USER_AGENT)
            }
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else null
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}
