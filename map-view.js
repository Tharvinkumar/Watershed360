// Shared interactive maps for the Field worker and Planner pages.
// MapLibre draws the map; OpenFreeMap supplies the basemap style and map data.
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const DEFAULT_CENTER = [78.96, 20.59]; // Broad India view only; this is not a reported site location.

const fieldContainer = document.querySelector("#field-location-map");
const plannerContainer = document.querySelector("#planner-observation-map");
const fieldMessage = document.querySelector("#field-map-message");
const plannerMessage = document.querySelector("#planner-map-message");
const fieldLocateButton = document.querySelector("#field-find-current-location");
const plannerLocateButton = document.querySelector("#planner-find-current-location");
const fieldGpsMessage = document.querySelector("#field-current-gps-message");
const plannerGpsMessage = document.querySelector("#planner-current-gps-message");
const manualMapButton = document.querySelector("#show-manual-map-point");
const manualLatitudeInput = document.querySelector("#manual-map-latitude");
const manualLongitudeInput = document.querySelector("#manual-map-longitude");
const manualMapMessage = document.querySelector("#manual-map-message");

function setMessage(node, text) {
  if (node) node.textContent = text;
}

const addressButton = document.querySelector("#lookup-nearby-address");
const addressResult = document.querySelector("#address-lookup-result");
const useAddressButton = document.querySelector("#use-address-suggestion");
const siteLocationInput = document.querySelector("#landmark");
const addressCache = new Map();
let lastAddressSuggestion = "";
let activeAddressRequest = 0;

function updateAddressPoint(point) {
  const valid = point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
    && point.latitude >= -90 && point.latitude <= 90 && point.longitude >= -180 && point.longitude <= 180;
  window.watershedAddressLookupPoint = valid ? point : null;
  activeAddressRequest += 1;
  if (useAddressButton) useAddressButton.hidden = true;
  lastAddressSuggestion = "";
}

function summarizeAddress(address, fallback) {
  const road = address.road || address.pedestrian || address.footway || address.path;
  const locality = address.village || address.town || address.city || address.hamlet || address.suburb || address.neighbourhood;
  const district = address.state_district || address.county || address.municipality;
  const pieces = [address.house_number && road ? `${address.house_number} ${road}` : road, locality, district, address.state, address.postcode, address.country]
    .filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index);
  return pieces.join(", ") || fallback || "No nearby street or place name was found.";
}

if (addressButton && addressResult) {
  updateAddressPoint(window.watershedAddressLookupPoint || null);
  window.addEventListener("watershed:address-point", (event) => updateAddressPoint(event.detail));
  addressButton.addEventListener("click", async () => {
    let point = window.watershedAddressLookupPoint;
    const requestId = ++activeAddressRequest;
    if (!point) {
      if (!navigator.geolocation) {
        setMessage(addressResult, "This browser cannot provide your location. Allow location access or select a map point first.");
        return;
      }
      addressButton.disabled = true;
      setMessage(addressResult, "Requesting your current location. Allow location access if your browser asks…");
      try {
        const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 20000,
          maximumAge: 30000,
        }));
        if (requestId !== activeAddressRequest) return;
        if (position.coords.accuracy > 1000) {
          setMessage(addressResult, `Your browser location is too approximate (about ±${Math.round(position.coords.accuracy)} m), so I did not guess a street. Turn on precise location and try again.`);
          return;
        }
        point = {
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          accuracy: position.coords.accuracy,
          source: "device_gps",
        };
        updateAddressPoint(point);
        window.dispatchEvent(new CustomEvent("watershed:field-location-selected", { detail: point }));
      } catch (error) {
        if (requestId !== activeAddressRequest) return;
        const detail = error.code === error.PERMISSION_DENIED
          ? "Location permission is blocked. Allow it for localhost in your browser’s site settings, then press this button again."
          : error.code === error.TIMEOUT
            ? "Could not get your location in time. Check device location services and try again."
            : "Could not get your location. Check browser and device location settings, then try again.";
        setMessage(addressResult, detail);
        return;
      } finally {
        addressButton.disabled = false;
      }
    }
    const requestIdForLookup = ++activeAddressRequest;
    const geoapifyKey = window.WATERSHED360_GEOAPIFY_KEY?.trim();
    if (!geoapifyKey || geoapifyKey === "PASTE_YOUR_GEOAPIFY_KEY_HERE") {
      setMessage(addressResult, "Address lookup needs your Geoapify key. Paste it into the local address-config.js file, save, then refresh this page.");
      return;
    }
    const cacheKey = `${point.latitude.toFixed(6)},${point.longitude.toFixed(6)}`;
    addressButton.disabled = true;
    if (addressCache.has(cacheKey)) {
      lastAddressSuggestion = addressCache.get(cacheKey);
      setMessage(addressResult, `Nearby OpenStreetMap suggestion (${point.source.replaceAll("_", " ")}): ${lastAddressSuggestion}. It may not be the exact postal address; please verify it.`);
      if (useAddressButton) useAddressButton.hidden = false;
      addressButton.disabled = false;
      return;
    }

    setMessage(addressResult, "Looking up a nearby street or place with Geoapify… The selected coordinates are sent for this request.");
    const params = new URLSearchParams({
      format: "json",
      lat: String(point.latitude),
      lon: String(point.longitude),
      apiKey: geoapifyKey,
    });
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(`https://api.geoapify.com/v1/geocode/reverse?${params.toString()}`, {
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!response.ok) {
        const message = response.status === 401 || response.status === 403
          ? "Geoapify rejected the key. Check that the key is active and allows the origin http://localhost:8000."
          : response.status === 429
            ? "Geoapify’s free request limit was reached. Wait and try again later."
            : `Geoapify returned error ${response.status}.`;
        throw new Error(message);
      }
      const result = await response.json();
      if (requestIdForLookup !== activeAddressRequest || window.watershedAddressLookupPoint !== point) return;
      const feature = result.results?.[0];
      if (!feature) throw new Error("Geoapify found no nearby mapped address for these coordinates.");
      const suggestion = feature.formatted || summarizeAddress({
        road: feature.street,
        house_number: feature.housenumber,
        village: feature.village,
        town: feature.town,
        city: feature.city,
        suburb: feature.suburb,
        county: feature.county,
        state: feature.state,
        postcode: feature.postcode,
        country: feature.country,
      }, feature.address_line1);
      addressCache.set(cacheKey, suggestion);
      lastAddressSuggestion = suggestion;
      setMessage(addressResult, `Nearby OpenStreetMap suggestion (${point.source.replaceAll("_", " ")}): ${suggestion}. This is a nearby address suggestion, not a verified postal address.`);
      if (useAddressButton) useAddressButton.hidden = false;
    } catch (error) {
      if (requestIdForLookup !== activeAddressRequest || window.watershedAddressLookupPoint !== point) return;
      const message = error.name === "AbortError" ? "Address lookup timed out. Your coordinates are still available; try again later." : error.message || "Could not look up an address. Your coordinates are still available.";
      setMessage(addressResult, message);
    } finally {
      window.clearTimeout(timeoutId);
      addressButton.disabled = false;
    }
  });
  useAddressButton?.addEventListener("click", () => {
    if (!lastAddressSuggestion || !siteLocationInput) return;
    siteLocationInput.value = lastAddressSuggestion.slice(0, 160);
    setMessage(addressResult, "Address suggestion copied into the Village, street, or landmark field. Check it before submitting.");
  });
}

// Keep coordinate details usable even if the external map tiles cannot load.
const maplibregl = await import("https://unpkg.com/maplibre-gl@6.19.0/dist/maplibre-gl.mjs").catch(() => {
  setMessage(fieldMessage, "Map library could not load. You can still select a location with the current-location button if available.");
  setMessage(plannerMessage, "Map library could not load. Field records remain available in the review list.");
  return null;
});

if (maplibregl) {
  function createMap(container, message, zoom = 4.4) {
    if (!container) return null;
    const map = new maplibregl.Map({
      container,
      style: STYLE_URL,
      center: DEFAULT_CENTER,
      zoom,
      attributionControl: true,
    });
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    let loaded = false;
    map.on("load", () => {
      loaded = true;
      setMessage(message, "Map ready. Map and data credits appear at the lower edge of the map.");
    });
    map.on("error", () => {
      if (!loaded) setMessage(message, "Map data could not load. Check your internet connection; saved coordinates are not affected.");
    });
    return map;
  }

  const fieldMap = createMap(fieldContainer, fieldMessage, 4.4);
  let fieldMarker = null;
  let manualMapMarker = null;
  let plannerMap = createMap(plannerContainer, plannerMessage, 4.4);

  // Draw a geodesic uncertainty circle so a coarse browser fix is never presented as exact.
  function accuracyCircle(longitude, latitude, radiusMeters) {
    const earthRadius = 6378137;
    const angularDistance = radiusMeters / earthRadius;
    const lat1 = latitude * Math.PI / 180;
    const lon1 = longitude * Math.PI / 180;
    const ring = [];
    for (let index = 0; index <= 64; index += 1) {
      const bearing = 2 * Math.PI * index / 64;
      const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angularDistance) + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearing));
      const lon2 = lon1 + Math.atan2(Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(lat1), Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2));
      ring.push([lon2 * 180 / Math.PI, lat2 * 180 / Math.PI]);
    }
    return { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: {} }] };
  }

  function enableCurrentLocation(map, button, message) {
    if (!map || !button || !message) return;
    const sourceId = "device-location-accuracy";
    let deviceMarker = null;
    map.on("load", () => {
      map.addSource(sourceId, { type: "geojson", data: emptyFeatureCollection() });
      map.addLayer({ id: "device-location-accuracy-fill", type: "fill", source: sourceId, paint: { "fill-color": "#2563eb", "fill-opacity": 0.13 } });
      map.addLayer({ id: "device-location-accuracy-outline", type: "line", source: sourceId, paint: { "line-color": "#2563eb", "line-width": 2 } });
      button.disabled = false;
    });
    button.addEventListener("click", () => {
      if (!navigator.geolocation) {
        setMessage(message, "This browser does not provide location services. You can click a point on the map or enter coordinates.");
        return;
      }
      button.disabled = true;
      setMessage(message, "Requesting a fresh location from your browser. Allow location access if it asks; this may take a few seconds.");
      navigator.geolocation.getCurrentPosition((position) => {
        button.disabled = false;
        const { latitude, longitude, accuracy } = position.coords;
        // Reject very broad network/IP estimates instead of zooming the map to a misleading city.
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(accuracy) || accuracy > 1000) {
          const reportedAccuracy = Number.isFinite(accuracy) ? `about ±${Math.round(accuracy)} m` : "unknown";
          setMessage(message, `Windows/browser returned a very rough location (${reportedAccuracy}), so I left the map unchanged. In Windows open Settings > Privacy & security > Location and enable Location services, app access, and desktop-app access. If this computer still reports over ±1 km, it may not have a GPS receiver; use a GPS-enabled phone or set Windows Default location (a manual estimate).`);
          return;
        }
        const coordinates = [longitude, latitude];
        if (map === fieldMap) {
          const point = { latitude, longitude, accuracy, source: "device_gps" };
          updateAddressPoint(point);
          window.dispatchEvent(new CustomEvent("watershed:field-location-selected", { detail: point }));
        }
        map.getSource(sourceId).setData(accuracyCircle(longitude, latitude, Math.max(accuracy, 5)));
        if (deviceMarker) deviceMarker.remove();
        const popup = document.createElement("p");
        popup.className = "map-popup-detail";
        popup.textContent = `Current device location · accuracy ±${Math.round(accuracy)} m. Check before submitting.`;
        deviceMarker = new maplibregl.Marker({ color: "#2563eb" })
          .setLngLat(coordinates)
          .setPopup(new maplibregl.Popup({ offset: 24 }).setDOMContent(popup))
          .addTo(map);
        map.flyTo({ center: coordinates, zoom: Math.max(map.getZoom(), 14), essential: true });
        setMessage(message, `Current device location selected: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} · accuracy about ±${Math.round(accuracy)} m. Blue circle shows uncertainty.`);
      }, (error) => {
        button.disabled = false;
        const detail = error.code === error.PERMISSION_DENIED
          ? "Location permission is blocked. Allow it for localhost in browser site settings, then try again."
          : error.code === error.TIMEOUT
            ? "The location request timed out. Try again with a clearer view of the sky or check Windows Location services."
            : "The browser could not get a location. Check Windows Location services and try again.";
        setMessage(message, detail);
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    });
  }

  enableCurrentLocation(fieldMap, fieldLocateButton, fieldGpsMessage);
  enableCurrentLocation(plannerMap, plannerLocateButton, plannerGpsMessage);

  // A manual view point helps when the computer cannot supply precise device location.
  // The selected manual point can be submitted as an explicitly approximate location.
  if (fieldMap && manualMapButton && manualLatitudeInput && manualLongitudeInput && manualMapMessage) {
    manualMapButton.addEventListener("click", () => {
      const latitudeText = manualLatitudeInput.value.trim();
      const longitudeText = manualLongitudeInput.value.trim();
      const latitude = Number(latitudeText);
      const longitude = Number(longitudeText);
      if (!latitudeText || !longitudeText || !Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
        setMessage(manualMapMessage, "Enter a valid latitude from −90 to 90 and longitude from −180 to 180.");
        return;
      }
      const coordinates = [longitude, latitude];
      const point = { latitude, longitude, accuracy: null, source: "map_pin" };
      updateAddressPoint(point);
      window.dispatchEvent(new CustomEvent("watershed:field-location-selected", { detail: point }));
      if (manualMapMarker) manualMapMarker.remove();
      const popup = document.createElement("p");
      popup.className = "map-popup-detail";
      popup.textContent = `Approximate map point: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}. Not GPS-confirmed.`;
      manualMapMarker = new maplibregl.Marker({ color: "#7c3aed" })
        .setLngLat(coordinates)
        .setPopup(new maplibregl.Popup({ offset: 24 }).setDOMContent(popup))
        .addTo(fieldMap);
      fieldMap.flyTo({ center: coordinates, zoom: Math.max(fieldMap.getZoom(), 14), essential: true });
      setMessage(manualMapMessage, `Approximate point selected: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}. Check it on the map before submitting.`);
    });
  }

  function showFieldPoint(point) {
    if (!fieldMap) return;
    if (fieldMarker) { fieldMarker.remove(); fieldMarker = null; }
    if (!point || !Number.isFinite(point.longitude) || !Number.isFinite(point.latitude)) {
      setMessage(fieldMessage, "Select a location using the current-location button, a map click, or a geotagged photo.");
      return;
    }
    const coordinates = [point.longitude, point.latitude]; // GeoJSON and MapLibre use [longitude, latitude].
    const popupContent = document.createElement("p");
    popupContent.className = "map-popup-detail";
    const sourceLabel = { photo_exif: "GPS from photo", photo_overlay: "Location read from photo label", device_gps: "Current device GPS", map_pin: "Approximate map point" }[point.source] || "Selected location";
    popupContent.textContent = `${sourceLabel}: ${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`;
    fieldMarker = new maplibregl.Marker({ color: "#087967" })
      .setLngLat(coordinates)
      .setPopup(new maplibregl.Popup({ offset: 24 }).setDOMContent(popupContent))
      .addTo(fieldMap);
    fieldMap.flyTo({ center: coordinates, zoom: 16, essential: true });
    setMessage(fieldMessage, `Map centered on the selected location (${sourceLabel}).`);
  }

  if (fieldMap) {
    // Clicking the map selects an explicitly approximate point for the observation.
    fieldMap.on("click", (event) => {
      const latitude = event.lngLat.lat;
      const longitude = event.lngLat.lng;
      const point = { latitude, longitude, accuracy: null, source: "map_pin" };
      updateAddressPoint(point);
      window.dispatchEvent(new CustomEvent("watershed:field-location-selected", { detail: point }));
      if (manualMapMarker) manualMapMarker.remove();
      const popup = document.createElement("p");
      popup.className = "map-popup-detail";
      popup.textContent = `Approximate map point: ${latitude.toFixed(6)}, ${longitude.toFixed(6)}. Check it before submitting.`;
      manualMapMarker = new maplibregl.Marker({ color: "#7c3aed" })
        .setLngLat([longitude, latitude])
        .setPopup(new maplibregl.Popup({ offset: 24 }).setDOMContent(popup))
        .addTo(fieldMap);
      setMessage(addressResult, `Map point selected (${latitude.toFixed(6)}, ${longitude.toFixed(6)}). Click “Find nearby street or address” to look it up.`);
    });
    window.addEventListener("watershed:field-point", (event) => showFieldPoint(event.detail));
    if (window.watershedFieldPoint) showFieldPoint(window.watershedFieldPoint);
  }

  function emptyFeatureCollection() {
    return { type: "FeatureCollection", features: [] };
  }

  function plannerGeoJSON(records) {
    return {
      type: "FeatureCollection",
      features: records.filter((row) => row.longitude != null && row.latitude != null && Number.isFinite(Number(row.longitude)) && Number.isFinite(Number(row.latitude)))
        .map((row) => ({
          type: "Feature",
          geometry: { type: "Point", coordinates: [Number(row.longitude), Number(row.latitude)] },
          properties: {
            id: String(row.id),
            title: String(row.observation_type || "Field observation").replaceAll("_", " "),
            landmark: String(row.landmark || "Site not named"),
            observedAt: row.observed_at ? new Date(row.observed_at).toLocaleString() : "Time unavailable",
            status: String(row.status || "pending").replaceAll("_", " "),
            severity: String(row.severity || "not recorded").replaceAll("_", " "),
          },
        })),
    };
  }

  let selectedPlannerAreaForMap = null;

  function extendBoundsWithCoordinates(bounds, coordinates) {
    if (!Array.isArray(coordinates)) return;
    if (coordinates.length >= 2 && Number.isFinite(Number(coordinates[0])) && Number.isFinite(Number(coordinates[1]))) {
      bounds.extend([Number(coordinates[0]), Number(coordinates[1])]);
      return;
    }
    for (const child of coordinates) extendBoundsWithCoordinates(bounds, child);
  }

  function updatePlannerMap(records) {
    if (!plannerMap) return;
    const pointsSource = plannerMap.getSource("field-observation-points");
    const boundarySource = plannerMap.getSource("planner-selected-area");
    if (!pointsSource || !boundarySource) {
      plannerMap.once("load", () => updatePlannerMap(records));
      return;
    }
    if (!selectedPlannerAreaForMap?.feature?.geometry) {
      pointsSource.setData(emptyFeatureCollection());
      boundarySource.setData(emptyFeatureCollection());
      setMessage(plannerMessage, "Select an area above to see only its field locations.");
      return;
    }
    const boundary = selectedPlannerAreaForMap.feature;
    boundarySource.setData({ type: "FeatureCollection", features: [boundary] });
    const geojson = plannerGeoJSON(records || []);
    pointsSource.setData(geojson);
    const bounds = new maplibregl.LngLatBounds();
    extendBoundsWithCoordinates(bounds, boundary.geometry.coordinates);
    for (const feature of geojson.features) bounds.extend(feature.geometry.coordinates);
    if (!bounds.isEmpty()) plannerMap.fitBounds(bounds, { padding: 64, maxZoom: 15, duration: 600 });
    setMessage(plannerMessage, `${geojson.features.length} field location${geojson.features.length === 1 ? "" : "s"} inside ${selectedPlannerAreaForMap.name}. Points are clustered. Boundary note: ${selectedPlannerAreaForMap.geometryAccuracy || "verify the selected boundary"}.`);
  }
  function addPlannerLayers() {
    if (!plannerMap || plannerMap.getSource("field-observation-points")) return;
    plannerMap.addSource("planner-selected-area", { type: "geojson", data: emptyFeatureCollection() });
    plannerMap.addLayer({ id: "planner-area-fill", type: "fill", source: "planner-selected-area", paint: { "fill-color": "#0b8874", "fill-opacity": 0.10 } });
    plannerMap.addLayer({ id: "planner-area-outline", type: "line", source: "planner-selected-area", paint: { "line-color": "#087967", "line-width": 3, "line-dasharray": [2, 1] } });
    plannerMap.addSource("field-observation-points", {
      type: "geojson",
      data: emptyFeatureCollection(),
      cluster: true,
      clusterMaxZoom: 14,
      clusterRadius: 48,
    });
    plannerMap.addLayer({
      id: "observation-clusters",
      type: "circle",
      source: "field-observation-points",
      filter: ["has", "point_count"],
      paint: { "circle-color": "#087967", "circle-radius": ["step", ["get", "point_count"], 18, 10, 23, 30, 29], "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" },
    });
    plannerMap.addLayer({
      id: "observation-cluster-count",
      type: "symbol",
      source: "field-observation-points",
      filter: ["has", "point_count"],
      layout: { "text-field": "{point_count_abbreviated}", "text-size": 12 },
      paint: { "text-color": "#ffffff" },
    });
    plannerMap.addLayer({
      id: "observation-points",
      type: "circle",
      source: "field-observation-points",
      filter: ["!", ["has", "point_count"]],
      paint: { "circle-color": "#d46d2f", "circle-radius": 8, "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" },
    });
    plannerMap.on("click", "observation-clusters", (event) => {
      const feature = plannerMap.queryRenderedFeatures(event.point, { layers: ["observation-clusters"] })[0];
      if (!feature) return;
      plannerMap.getSource("field-observation-points").getClusterExpansionZoom(feature.properties.cluster_id, (error, zoom) => {
        if (!error) plannerMap.easeTo({ center: feature.geometry.coordinates, zoom });
      });
    });
    plannerMap.on("click", "observation-points", (event) => {
      const feature = plannerMap.queryRenderedFeatures(event.point, { layers: ["observation-points"] })[0];
      if (!feature) return;
      const properties = feature.properties;
      const content = document.createElement("div");
      const title = document.createElement("p");
      title.className = "map-popup-title";
      title.textContent = properties.title;
      content.append(title);
      for (const detail of [properties.landmark, `GPS: ${feature.geometry.coordinates[1].toFixed(6)}, ${feature.geometry.coordinates[0].toFixed(6)}`, properties.observedAt, `Severity: ${properties.severity}`, `Status: ${properties.status}`]) {
        const line = document.createElement("p");
        line.className = "map-popup-detail";
        line.textContent = detail;
        content.append(line);
      }
      new maplibregl.Popup({ offset: 12 }).setLngLat(feature.geometry.coordinates).setDOMContent(content).addTo(plannerMap);
    });
    for (const layerId of ["observation-clusters", "observation-points"]) {
      plannerMap.on("mouseenter", layerId, () => { plannerMap.getCanvas().style.cursor = "pointer"; });
      plannerMap.on("mouseleave", layerId, () => { plannerMap.getCanvas().style.cursor = ""; });
    }
    selectedPlannerAreaForMap = window.watershedSelectedPlannerArea || null;
    updatePlannerMap(window.watershedPlannerAreaRecords || []);
  }

  if (plannerMap) {
    plannerMap.on("load", addPlannerLayers);
    window.addEventListener("watershed:planner-area-selected", (event) => {
      selectedPlannerAreaForMap = event.detail || null;
      updatePlannerMap(window.watershedPlannerAreaRecords || []);
    });
    window.addEventListener("watershed:planner-area-data", (event) => {
      selectedPlannerAreaForMap = event.detail?.area || null;
      updatePlannerMap(event.detail?.records || []);
    });
  }
}
