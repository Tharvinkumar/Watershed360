// Field submission page: read optional photo tags and keep the chosen site point explicit.
const fieldClient = window.watershedSupabase;
const observationForm = document.querySelector("#observation-form");
const captureLocationButton = document.querySelector("#capture-location");
const chooseMapLocationButton = document.querySelector("#choose-map-location");
const photoInput = document.querySelector("#field-photo");
const observedAtInput = document.querySelector("#observed-at");
const submitObservationButton = document.querySelector("#submit-observation");
const locationMessage = document.querySelector("#location-message");
const addressResult = document.querySelector("#address-result");
const lookupNearbyPlaceButton = document.querySelector("#lookup-nearby-place");
const nearbyPlaceResult = document.querySelector("#nearby-place-result");
const useNearbyPlaceButton = document.querySelector("#use-nearby-place");
const landmarkInput = document.querySelector("#landmark");
const fieldMessage = document.querySelector("#field-message");
const gpsSummary = document.querySelector("#gps-summary");
const myObservations = document.querySelector("#my-observations");
const locationMapElement = document.querySelector("#location-map");
const openMapLink = document.querySelector("#open-map-link");
let selectedLocation = null;
let locationMap = null;
let locationMarker = null;
let accuracyCircle = null;
let placingMapPin = false;
let suggestedPlaceAddress = "";
let addressLookupRequestId = 0;

function showFieldMessage(message, state = "info") {
  fieldMessage.textContent = message;
  fieldMessage.dataset.state = state;
}

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Convert a Date into the browser-local format required by a datetime-local input.
function toLocalDateTimeValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function getObservationTimestamp() {
  const value = observedAtInput.value;
  return value ? new Date(value).toISOString() : new Date().toISOString();
}

function initializeMap(center = [0, 0], zoom = 2) {
  if (!window.L) {
    locationMessage.textContent = "Leaflet did not load. Check your internet connection, then refresh the page.";
    return false;
  }
  if (locationMap) return true;

  const cartoKey = window.WATERSHED_CARTO_KEY?.trim();
  if (!cartoKey || cartoKey === "PASTE_YOUR_CARTO_KEY_HERE") {
    locationMessage.textContent = "GPS works, but the in-page map needs your CARTO key in the local map-config.js file.";
    return false;
  }

  // Start with a neutral world view; no sample site or guessed location is marked.
  locationMap = L.map(locationMapElement).setView(center, zoom);
  const cartoTiles = `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${encodeURIComponent(cartoKey)}`;
  const tileLayer = L.tileLayer(cartoTiles, {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, &copy; <a href="https://carto.com/attribution/">CARTO</a>',
  });
  // Explain provider authorization failures in the page instead of leaving a blank map.
  tileLayer.on("tileerror", () => {
    locationMessage.textContent = "GPS is ready, but CARTO blocked the map tiles (403). In your CARTO key settings, allow the exact host in this page address (for local work, localhost or 127.0.0.1; do not include :8000), then hard-refresh. If it still fails, check the tile request Referer in DevTools → Network → Headers.";
  });
  tileLayer.on("tileload", () => {
    locationMessage.textContent = "Map loaded. Confirm the pin is at the photo or observation site.";
  });
  tileLayer.addTo(locationMap);
  locationMap.on("click", (event) => {
    if (!placingMapPin) return;
    placingMapPin = false;
    chooseMapLocationButton.textContent = "Choose photo location on map";
    selectLocation({
      latitude: event.latlng.lat,
      longitude: event.latlng.lng,
      accuracy: null,
      source: "map_pin",
    });
    locationMessage.textContent = "Map point selected. Check that this is where the photo or observation was taken.";
  });
  return true;
}

function resetAddressSuggestion() {
  // Invalidate an older network response whenever the selected location changes.
  addressLookupRequestId += 1;
  suggestedPlaceAddress = "";
  nearbyPlaceResult.textContent = "";
  useNearbyPlaceButton.hidden = true;
  lookupNearbyPlaceButton.disabled = !selectedLocation;
  lookupNearbyPlaceButton.textContent = "Find nearby street or place";
}

// Send coordinates only after the worker explicitly asks for an address suggestion.
async function lookupNearbyPlace() {
  if (!selectedLocation) return;
  const requestId = ++addressLookupRequestId;
  const locationAtRequest = { ...selectedLocation };
  const apiKey = window.WATERSHED_GEOAPIFY_KEY?.trim();
  if (!apiKey || apiKey === "PASTE_YOUR_GEOAPIFY_KEY_HERE") {
    nearbyPlaceResult.textContent = "Address lookup is not configured yet. Add your Geoapify key to the local map-config.js file.";
    return;
  }

  lookupNearbyPlaceButton.disabled = true;
  lookupNearbyPlaceButton.textContent = "Looking up…";
  nearbyPlaceResult.textContent = "Sending the selected coordinates to Geoapify for an address suggestion…";
  useNearbyPlaceButton.hidden = true;
  suggestedPlaceAddress = "";

  try {
    const { latitude, longitude } = locationAtRequest;
    const query = new URLSearchParams({ lat: String(latitude), lon: String(longitude), lang: "en", apiKey });
    const response = await fetch(`https://api.geoapify.com/v1/geocode/reverse?${query}`);
    const data = await response.json();
    // Ignore an old result if a newer GPS/photo/map location was selected while waiting.
    if (requestId !== addressLookupRequestId) return;
    if (!response.ok) throw new Error(data.message || data.error || `Request failed (${response.status})`);

    // Geoapify returns reverse-geocoding results as GeoJSON features.
    suggestedPlaceAddress = data.features?.[0]?.properties?.formatted || "";
    if (!suggestedPlaceAddress) {
      nearbyPlaceResult.textContent = "No nearby address was found. Enter the village or landmark yourself.";
      return;
    }

    nearbyPlaceResult.textContent = `Address suggestion (check before use): ${suggestedPlaceAddress}`;
    // Put the suggested address on the map pin using text content, not raw HTML.
    if (locationMarker) locationMarker.bindPopup(element("span", suggestedPlaceAddress)).openPopup();
    useNearbyPlaceButton.hidden = false;
  } catch (error) {
    if (requestId !== addressLookupRequestId) return;
    nearbyPlaceResult.textContent = error.message?.includes("Failed to fetch")
      ? "Address lookup could not reach Geoapify. Check your internet connection and API key website restrictions, then try again."
      : `Address lookup failed: ${error.message || "please check the API key and try again."}`;
  } finally {
    if (requestId === addressLookupRequestId) {
      lookupNearbyPlaceButton.disabled = !selectedLocation;
      lookupNearbyPlaceButton.textContent = "Find nearby street or place";
    }
  }
}

function useNearbyPlace() {
  if (!suggestedPlaceAddress) return;
  landmarkInput.value = suggestedPlaceAddress;
  landmarkInput.dispatchEvent(new Event("input", { bubbles: true }));
  nearbyPlaceResult.textContent = `Added to the village or landmark field: ${suggestedPlaceAddress}`;
  useNearbyPlaceButton.hidden = true;
}

function selectLocation(location) {
  selectedLocation = location;
  resetAddressSuggestion();
  locationMarker?.closePopup();
  selectedLocation.observedAt = getObservationTimestamp();
  const { latitude, longitude, accuracy, source } = selectedLocation;
  const sourceLabel = source === "photo_exif" ? "GPS from photo" : source === "map_pin" ? "Manually selected map pin" : "Device GPS";
  const accuracyText = accuracy == null ? "accuracy not provided" : `accuracy about ±${Math.round(accuracy)} m`;
  addressResult.textContent = `${sourceLabel}: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} (${accuracyText}).`;
  gpsSummary.textContent = accuracy == null ? sourceLabel : `Captured · ±${Math.round(accuracy)} m`;
  locationMapElement.hidden = false;
  openMapLink.hidden = false;
  openMapLink.href = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(latitude)}&mlon=${encodeURIComponent(longitude)}#map=16/${encodeURIComponent(latitude)}/${encodeURIComponent(longitude)}`;

  if (!initializeMap([latitude, longitude], 16)) return;
  if (!locationMarker) locationMarker = L.marker([latitude, longitude]).addTo(locationMap);
  else locationMarker.setLatLng([latitude, longitude]);

  // A circle is shown only when the location source supplies an accuracy estimate.
  if (accuracy != null) {
    if (!accuracyCircle) {
      accuracyCircle = L.circle([latitude, longitude], {
        radius: Math.max(accuracy, 5), color: "#126d60", fillColor: "#2a9b7f", fillOpacity: 0.16, weight: 2,
      }).addTo(locationMap);
    } else {
      accuracyCircle.setLatLng([latitude, longitude]).setRadius(Math.max(accuracy, 5));
    }
  } else if (accuracyCircle) {
    locationMap.removeLayer(accuracyCircle);
    accuracyCircle = null;
  }
  locationMap.setView([latitude, longitude], 16);
  // Leaflet needs this after the hidden map container becomes visible.
  window.setTimeout(() => locationMap.invalidateSize(), 0);
  submitObservationButton.disabled = false;
  submitObservationButton.textContent = "Submit observation for Planner review";
}

function clearSelectedLocation(message) {
  selectedLocation = null;
  resetAddressSuggestion();
  addressResult.textContent = "No location selected. Capture GPS, read it from a photo, or choose a map point first.";
  placingMapPin = false;
  gpsSummary.textContent = "Not captured";
  locationMapElement.hidden = true;
  openMapLink.hidden = true;
  submitObservationButton.disabled = true;
  submitObservationButton.textContent = "Choose or capture the photo location first";
  if (message) locationMessage.textContent = message;
}

function parseExifDate(value, timezoneOffset) {
  let parts;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // exifr revives EXIF dates using the browser's local time zone; keep the camera's displayed date parts.
    parts = [value.getFullYear(), value.getMonth() + 1, value.getDate(), value.getHours(), value.getMinutes(), value.getSeconds()];
  } else if (typeof value === "string") {
    // EXIF commonly stores YYYY:MM:DD HH:mm:ss; this timestamp may have no timezone tag.
    const match = value.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
    if (match) parts = match.slice(1).map(Number);
  }
  if (!parts) return null;

  const [year, month, day, hour, minute, second] = parts;
  // OffsetTimeOriginal lets us convert camera-local time to an exact instant when available.
  const offsetMatch = typeof timezoneOffset === "string" && timezoneOffset.match(/^([+-])(\d{2}):(\d{2})$/);
  if (offsetMatch) {
    const sign = offsetMatch[1] === "+" ? 1 : -1;
    const offsetMinutes = sign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000);
  }

  // If the photo has no offset tag, retain its local camera time and let the user verify it.
  return new Date(year, month - 1, day, hour, minute, second);
}

async function readPhotoMetadata() {
  const photo = photoInput.files[0];
  clearSelectedLocation("Checking the photo for embedded GPS and capture time…");
  if (!photo) return;

  if (!window.exifr) {
    locationMessage.textContent = "Photo metadata reader did not load. You can still use current GPS or choose a map pin.";
    return;
  }

  try {
    // EXIF is read locally in this browser; it is not sent to a metadata service.
    const [gps, tags] = await Promise.all([
      window.exifr.gps(photo),
      window.exifr.parse(photo, ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal"]),
    ]);
    const photoDate = parseExifDate(tags?.DateTimeOriginal || tags?.CreateDate, tags?.OffsetTimeOriginal);
    if (photoDate) observedAtInput.value = toLocalDateTimeValue(photoDate);

    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
      selectLocation({ latitude: gps.latitude, longitude: gps.longitude, accuracy: null, source: "photo_exif" });
      locationMessage.textContent = photoDate
        ? "Found GPS and photo time inside this image. Check the pin and time before submitting."
        : "Found GPS inside this image. No photo time tag was found; check or enter the time before submitting.";
    } else {
      locationMessage.textContent = photoDate
        ? "Found the photo time, but no GPS tag. Capture GPS at the site or choose the known site on the map."
        : "This photo has no GPS/time tags. Capture GPS at the site or choose its known location and time on the map.";
    }
  } catch (error) {
    locationMessage.textContent = "Could not read photo tags. Use the device GPS at the site or choose the known point on the map.";
  }
}

function captureLocation() {
  if (!navigator.geolocation) {
    locationMessage.textContent = "This browser does not provide GPS. Choose the known photo location on the map instead.";
    return;
  }

  captureLocationButton.disabled = true;
  chooseMapLocationButton.disabled = true;
  captureLocationButton.textContent = "Checking GPS accuracy…";
  locationMessage.textContent = "Stay in place while the browser checks a few GPS readings (up to 15 seconds). It will keep the most accurate reading.";

  let bestPosition = null;
  let watchId = null;
  let finishTimer = null;
  let finished = false;

  const restoreButtons = () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    if (finishTimer !== null) window.clearTimeout(finishTimer);
    captureLocationButton.disabled = false;
    chooseMapLocationButton.disabled = false;
  };

  const usePosition = (position) => {
    if (finished) return;
    finished = true;
    restoreButtons();
    const accuracy = position.coords.accuracy;
    observedAtInput.value = toLocalDateTimeValue(new Date(position.timestamp));
    selectLocation({
      longitude: position.coords.longitude,
      latitude: position.coords.latitude,
      accuracy,
      source: "device_gps",
    });
    locationMessage.textContent = `Best available device GPS reading: about ±${Math.round(accuracy)} m accuracy. Check the circle and pin; the nearby street address can still be approximate.`;
    captureLocationButton.textContent = "⌖ Capture current location again";
  };

  const showLocationError = (error) => {
    if (finished) return;
    if (bestPosition) {
      usePosition(bestPosition);
      return;
    }
    finished = true;
    restoreButtons();
    locationMessage.textContent = error && error.code === error.PERMISSION_DENIED
      ? "Location permission was denied. Allow it in browser site settings, then try again."
      : "Could not get GPS. Check device location settings or choose the photo location on the map.";
    captureLocationButton.textContent = "⌖ Try current location again";
  };

  // A short user-triggered watch keeps the best fresh reading instead of trusting the first fix.
  watchId = navigator.geolocation.watchPosition(
    (position) => {
      if (!bestPosition || position.coords.accuracy < bestPosition.coords.accuracy) {
        bestPosition = position;
      }
      // Stop early once GPS is reasonably precise; otherwise use the best reading after 15 seconds.
      if (position.coords.accuracy <= 25) usePosition(position);
    },
    showLocationError,
    { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 },
  );
  finishTimer = window.setTimeout(() => {
    if (bestPosition) usePosition(bestPosition);
    else showLocationError(null);
  }, 15000);
}

function chooseMapLocation() {
  locationMapElement.hidden = false;
  if (!initializeMap()) return;
  placingMapPin = true;
  chooseMapLocationButton.textContent = "Click the map to place the pin…";
  locationMessage.textContent = "Zoom and move the map to the photo’s real site, then click the exact point. Do not guess if you do not know it.";
  window.setTimeout(() => locationMap.invalidateSize(), 0);
}

function renderMyObservations(rows) {
  myObservations.replaceChildren();
  document.querySelector("#field-count").textContent = String(rows.length);
  if (!rows.length) {
    myObservations.append(element("div", "No field submissions yet. Submit your first real site observation.", "empty-state"));
    return;
  }
  for (const row of rows) {
    const card = document.createElement("article");
    card.className = "field-observation-card";
    const title = row.observation_type.replaceAll("_", " ");
    card.append(element("h3", title.charAt(0).toUpperCase() + title.slice(1)));
    if (row.landmark) card.append(element("p", `Site: ${row.landmark}`, "field-observation-meta"));
    const severityLabel = { not_assessed: "Not assessed", low: "Low", medium: "Medium", high: "High" }[row.severity] || "Not recorded";
    const changeLabel = { first_visit: "First visit", improving: "Improving", unchanged: "No clear change", worsening: "Worsening", unknown: "Not sure" }[row.change_since_previous_visit] || "Not recorded";
    card.append(element("p", `Severity: ${severityLabel} · Change: ${changeLabel}`, "field-observation-meta"));
    card.append(element("p", row.notes));
    const accuracy = row.location_accuracy_m == null ? "accuracy not provided" : `accuracy ±${Math.round(row.location_accuracy_m)} m`;
    card.append(element("p", `${new Date(row.observed_at).toLocaleString()} · ${row.location_source.replaceAll("_", " ")} · ${accuracy} · ${row.status.replaceAll("_", " ")}`, "field-observation-meta"));
    myObservations.append(card);
  }
}

async function loadMyObservations() {
  if (!fieldClient) return;
  const { data: { session } } = await fieldClient.auth.getSession();
  if (!session) return;
  const { data: profile, error: profileError } = await fieldClient.from("profiles").select("role").eq("user_id", session.user.id).maybeSingle();
  if (profileError || profile?.role !== "field_worker") return;
  const { data, error } = await fieldClient.from("field_observations")
    .select("id, observation_type, notes, landmark, severity, change_since_previous_visit, status, observed_at, location_accuracy_m, location_source")
    .order("observed_at", { ascending: false });
  if (error) {
    myObservations.replaceChildren(element("p", `Could not load your submissions: ${error.message}`, "field-error"));
    return;
  }
  renderMyObservations(data || []);
}

async function submitObservation(event) {
  event.preventDefault();
  if (!observationForm.reportValidity()) return;
  if (!selectedLocation) {
    showFieldMessage("Read GPS from the photo, capture it at the site, or place a known pin on the map.", "error");
    return;
  }

  const photo = photoInput.files[0];
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!photo || !allowedTypes.includes(photo.type) || photo.size > 10 * 1024 * 1024) {
    showFieldMessage("Choose a JPG, PNG, or WebP photo smaller than 10 MB.", "error");
    return;
  }

  submitObservationButton.disabled = true;
  captureLocationButton.disabled = true;
  chooseMapLocationButton.disabled = true;
  submitObservationButton.textContent = "Uploading private photo…";
  showFieldMessage("Saving your photo and selected location securely…");

  const { data: { session } } = await fieldClient.auth.getSession();
  if (!session) {
    showFieldMessage("Your sign-in session ended. Sign in again and retry.", "error");
    return;
  }
  const extension = photo.type === "image/jpeg" ? "jpg" : photo.type === "image/png" ? "png" : "webp";
  const photoPath = `${session.user.id}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await fieldClient.storage.from("field-photos").upload(photoPath, photo, { contentType: photo.type, upsert: false });
  if (uploadError) {
    showFieldMessage(`Photo upload failed: ${uploadError.message}. Check that the field storage SQL was run.`, "error");
    submitObservationButton.disabled = false;
    captureLocationButton.disabled = false;
    chooseMapLocationButton.disabled = false;
    return;
  }

  const formData = new FormData(observationForm);
  const { error: insertError } = await fieldClient.rpc("submit_field_observation_v2", {
    p_observation_type: formData.get("observation_type"),
    p_notes: formData.get("notes").trim(),
    p_landmark: formData.get("landmark").trim(),
    p_location_geojson: { type: "Point", coordinates: [selectedLocation.longitude, selectedLocation.latitude] },
    p_photo_path: photoPath,
    p_location_accuracy_m: selectedLocation.accuracy,
    p_observed_at: getObservationTimestamp(),
    p_location_source: selectedLocation.source,
    p_severity: formData.get("severity"),
    p_change_since_previous_visit: formData.get("change_since_previous_visit"),
  });

  if (insertError) {
    // Avoid leaving an orphaned image when the database rejects its observation row.
    await fieldClient.storage.from("field-photos").remove([photoPath]);
    showFieldMessage(`Observation was not saved: ${insertError.message}. Check that upgrade_photo_location_sources.sql was run.`, "error");
    submitObservationButton.disabled = false;
    captureLocationButton.disabled = false;
    chooseMapLocationButton.disabled = false;
    submitObservationButton.textContent = "Submit observation for Planner review";
    return;
  }

  observationForm.reset();
  observedAtInput.value = toLocalDateTimeValue(new Date());
  clearSelectedLocation("Choose a photo to read its GPS tags, capture GPS at the site, or place a known map pin.");
  showFieldMessage("Observation submitted privately. A Planner can now review the photo, location source, and time.", "success");
  captureLocationButton.disabled = false;
  captureLocationButton.textContent = "⌖ Use my current location";
  chooseMapLocationButton.disabled = false;
  chooseMapLocationButton.textContent = "Choose photo location on map";
  await loadMyObservations();
}

observedAtInput.value = toLocalDateTimeValue(new Date());
photoInput.addEventListener("change", readPhotoMetadata);
captureLocationButton.addEventListener("click", captureLocation);
chooseMapLocationButton.addEventListener("click", chooseMapLocation);
lookupNearbyPlaceButton.addEventListener("click", lookupNearbyPlace);
useNearbyPlaceButton.addEventListener("click", useNearbyPlace);
observedAtInput.addEventListener("change", () => {
  if (selectedLocation) selectedLocation.observedAt = getObservationTimestamp();
});
observationForm.addEventListener("submit", submitObservation);
document.querySelector("#refresh-observations").addEventListener("click", loadMyObservations);
loadMyObservations();
