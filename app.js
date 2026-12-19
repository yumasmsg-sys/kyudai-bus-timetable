const STORAGE_KEY = "kyudai_bus_settings_v2";

export const CLASS_PERIODS = [
  { id: "p1", label: "1限", time: "8:40", min: 520 },
  { id: "p2", label: "2限", time: "10:30", min: 630 },
  { id: "p3", label: "3限", time: "13:00", min: 780 },
  { id: "p4", label: "4限", time: "14:50", min: 890 },
];

const FREQUENT_STOPS = [
  "九大学研都市駅",
  "九大ビッグオレンジ",
  "九大中央図書館",
  "九大イーストゾーン",
  "九大工学部",
  "九大農学部",
  "周船寺",
];

const SHORT_STOP_MAP = {
  "九大学研都市駅": "学研都市駅",
  "九大ビッグオレンジ": "ビッグオレンジ",
  "九大中央図書館": "中央図書館",
  "九大センターゾーン入口": "センター入口",
  "九大イーストゾーン": "イースト",
  "九大東ゲート": "東ゲート",
  "九大理学部": "理学部",
  "九大工学部": "工学部",
  "九大農学部": "農学部",
};

const SHORT_VIA_MAP = {
  "1": "周船寺経由",
  "1A": "周船寺・イースト経由",
  "1H": "周船寺・学内通過",
  "1C": "周船寺・入口止",
  "2": "横浜西経由",
  "2A": "横浜西・イースト経由",
  "2M": "横浜西・元岡経由",
  "3": "学園通（理系）",
  "3快速": "学園通・快速",
  "3C": "学園通・入口止",
  "4": "学園通（文系）",
};

const ROUTE_CHIP_LABEL_MAP = {
  "1": "周船寺",
  "2": "横浜西",
  "3": "理系",
  "4": "文系",
};

const DEFAULT_MODE_SETTINGS = {
  to_kyudai: {
    location: "",
    destination: "九大ビッグオレンジ",
    enabledRoutes: null,
  },
  to_station: {
    location: "",
    destination: "九大学研都市駅",
    enabledRoutes: null,
  },
};

function createDefaultModeSettings() {
  return {
    to_kyudai: { ...DEFAULT_MODE_SETTINGS.to_kyudai },
    to_station: { ...DEFAULT_MODE_SETTINGS.to_station },
  };
}

const DEFAULT_SETTINGS = {
  defaultStop: "九大学研都市駅",
  lastStop: "",
  targetStop: "九大ビッグオレンジ",
  returnTargetStop: "九大学研都市駅",
  nextCount: 3,
  enabledRoutes: null,
  modeSettings: createDefaultModeSettings(),
};

function createDefaultSettings() {
  return {
    ...DEFAULT_SETTINGS,
    modeSettings: createDefaultModeSettings(),
  };
}

const FREQUENT_CAMPUS_DESTS = [
  "九大ビッグオレンジ",
  "九大中央図書館",
  "九大イーストゾーン",
  "九大理学部",
  "九大工学部",
  "九大農学部",
];

const FREQUENT_RETURN_DESTS = [
  "九大学研都市駅",
  "周船寺",
  "学園通",
  "ゲートウェイ",
  "横浜西",
  "元岡郵便局前",
];

const state = {
  timetable: null,
  stops: [],
  stopsMap: new Map(),
  tripIndexCache: new Map(),
  settings: createDefaultSettings(),
  gps: null,
  gpsError: "",
  gpsLoading: false,
  userSelectedDuringLoad: false,
  anchor: "gps",
  travelMode: "to_kyudai",
  travelModeManual: false,
  selectedPeriod: null,
  periodManual: false,
  simEnabled: false,
  simDayType: "weekday",
  simTime: "",
  expandedStops: new Set(),
};

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function nthMonday(year, month, nth) {
  const firstDow = new Date(year, month - 1, 1).getDay();
  const offset = (1 - firstDow + 7) % 7;
  return 1 + offset + (nth - 1) * 7;
}

function vernalEquinoxDay(year) {
  return Math.floor(20.8431 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function autumnEquinoxDay(year) {
  return Math.floor(23.2488 + 0.242194 * (year - 1980) - Math.floor((year - 1980) / 4));
}

function isFixedOrRuleHoliday(date) {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();

  const fixed = new Set([
    "1-1",
    "2-11",
    "2-23",
    "4-29",
    "5-3",
    "5-4",
    "5-5",
    "8-11",
    "11-3",
    "11-23",
  ]);
  if (fixed.has(`${m}-${d}`)) return true;
  if (m === 1 && d === nthMonday(y, 1, 2)) return true;
  if (m === 7 && d === nthMonday(y, 7, 3)) return true;
  if (m === 9 && d === nthMonday(y, 9, 3)) return true;
  if (m === 10 && d === nthMonday(y, 10, 2)) return true;
  if (m === 3 && d === vernalEquinoxDay(y)) return true;
  if (m === 9 && d === autumnEquinoxDay(y)) return true;
  return false;
}

export function isJapaneseHoliday(date) {
  const dow = date.getDay();
  if (dow === 0 || dow === 6) return true;

  const m = date.getMonth() + 1;
  const d = date.getDate();
  if (m === 8 && d >= 13 && d <= 15) return true;
  if ((m === 12 && d >= 30) || (m === 1 && d <= 3)) return true;
  if (isFixedOrRuleHoliday(date)) return true;

  const prev = new Date(date);
  for (let i = 1; i <= 4; i++) {
    prev.setDate(prev.getDate() - 1);
    if (!isFixedOrRuleHoliday(prev)) break;
    if (prev.getDay() === 0) return true;
  }
  return false;
}

function formatCurrentHHMM(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function getEffectiveNow(simTimeStr = null, baseNow = new Date()) {
  if (typeof simTimeStr !== "string" || !/^\d{1,2}:\d{2}$/.test(simTimeStr)) {
    return baseNow;
  }
  const [hStr, mStr] = simTimeStr.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return baseNow;
  }
  const d = new Date(baseNow);
  d.setHours(h, m, 0, 0);
  return d;
}

export function getEffectiveContext(
  { simEnabled = false, simDayType = "weekday", simTime = "" } = {},
  baseNow = new Date()
) {
  if (!simEnabled) {
    return getServiceContext(baseNow, "auto");
  }
  return getServiceContext(getEffectiveNow(simTime, baseNow), simDayType || "weekday");
}

export function getServiceContext(now = new Date(), dayOverride = "auto") {
  const hour = now.getHours();
  const minute = now.getMinutes();
  const isAfterMidnightService = hour < 4;
  const serviceDate = new Date(now);
  if (isAfterMidnightService) {
    serviceDate.setDate(serviceDate.getDate() - 1);
  }
  const effectiveMinutes = hour * 60 + minute + (isAfterMidnightService ? 1440 : 0);
  const autoDayType = isJapaneseHoliday(serviceDate) ? "holiday" : "weekday";
  const dayType = dayOverride === "auto" ? autoDayType : dayOverride;
  return { dayType, effectiveMinutes, serviceDate };
}

/**
 * Determine which class period pill to auto-select from current time & day type.
 */
export function selectDefaultPeriod(effectiveMinutes, dayType) {
  if (dayType !== "weekday") return "none";
  for (const p of CLASS_PERIODS) {
    if (effectiveMinutes <= p.min) {
      return p.id;
    }
  }
  return "none";
}

/**
 * Infer default travel mode from the nearest bus stop's area.
 */
export function inferTravelMode(nearestStop) {
  return nearestStop?.area === "campus" ? "to_station" : "to_kyudai";
}

/**
 * Build a Map<tripId, Map<stopName, { min, time }>> for one direction of a day schedule.
 */
export function buildTripArrivalIndex(dirSchedule) {
  const index = new Map();
  const byStop = dirSchedule?.byStop || {};
  for (const [stopName, deps] of Object.entries(byStop)) {
    for (const dep of deps) {
      let stopsMap = index.get(dep.tripId);
      if (!stopsMap) {
        stopsMap = new Map();
        index.set(dep.tripId, stopsMap);
      }
      const prev = stopsMap.get(stopName);
      if (!prev || dep.min < prev.min) {
        stopsMap.set(stopName, { min: dep.min, time: dep.time });
      }
    }
  }
  return index;
}

function getTripIndex(dayType, dirKey) {
  const cacheKey = `${dayType}:${dirKey}`;
  if (state.tripIndexCache.has(cacheKey)) {
    return state.tripIndexCache.get(cacheKey);
  }
  const dirSchedule = state.timetable?.schedules?.[dayType]?.[dirKey];
  const idx = buildTripArrivalIndex(dirSchedule);
  state.tripIndexCache.set(cacheKey, idx);
  return idx;
}

/**
 * Resolve the target arrival stop & time for a single trip.
 */
export function resolveTargetArrival(tripStopsMap, targetStopSetting = "九大ビッグオレンジ") {
  if (!tripStopsMap) return null;

  const hit = tripStopsMap.get(targetStopSetting);
  if (!hit) return null;
  return {
    min: hit.min,
    time: hit.time,
    stopName: targetStopSetting,
    shortStop: SHORT_STOP_MAP[targetStopSetting] || targetStopSetting,
  };
}

export function hasBoardableTripToDestination(departures, tripIndex, targetStop) {
  if (!Array.isArray(departures) || departures.length === 0) return false;
  if (!targetStop || !tripIndex) return departures.some((d) => !d.isLast);
  return departures.some((dep) => {
    if (dep.isLast) return false;
    const arrival = resolveTargetArrival(tripIndex.get(dep.tripId), targetStop);
    return Boolean(arrival && arrival.min > dep.min);
  });
}

/**
 * Collect boardable departures for a stop that arrive by periodMin at the target stop.
 */
export function getPeriodDeparturesForStop(
  departures,
  tripIndex,
  effectiveMinutes,
  periodMin,
  targetStopSetting = "九大ビッグオレンジ"
) {
  if (!Array.isArray(departures)) return { inTime: [], nextAfter: null };

  const boardable = departures.filter((dep) => !dep.isLast);
  const futureWithArrival = [];

  for (const dep of boardable) {
    if (dep.min < effectiveMinutes) continue;
    const tripStops = tripIndex.get(dep.tripId);
    const arrival = resolveTargetArrival(tripStops, targetStopSetting);
    if (!arrival) continue;
    if (arrival.min <= dep.min) continue;
    futureWithArrival.push({ dep, arrival, isDeadline: false });
  }

  const inTime = futureWithArrival.filter((item) => item.arrival.min <= periodMin);
  if (inTime.length > 0) {
    inTime[inTime.length - 1].isDeadline = true;
  }
  const nextAfter = futureWithArrival.find((item) => item.arrival.min > periodMin) || null;

  return { inTime, nextAfter };
}

export function findUpcomingDepartures(departures, effectiveMinutes, limit = 3) {
  if (!Array.isArray(departures)) return { upcoming: [] };
  const boardable = departures.filter((dep) => !dep.isLast);
  const upcoming = boardable.filter((dep) => dep.min >= effectiveMinutes).slice(0, limit);
  return { upcoming };
}

function getRouteBadgeClass(route) {
  if (route === "3快速") return "route-3fast";
  if (route.startsWith("1")) return "route-1";
  if (route.startsWith("2")) return "route-2";
  if (route.startsWith("3")) return "route-3";
  if (route.startsWith("4")) return "route-4";
  return "";
}

function getViaLabel(dep) {
  if (SHORT_VIA_MAP[dep.route]) return SHORT_VIA_MAP[dep.route];
  return dep.via || "";
}

export function orderStopsForDirection(stops, stopsOrder, dirKey) {
  if (!Array.isArray(stops)) return [];
  const orderList = Array.isArray(stopsOrder) ? stopsOrder : [];
  const orderIndex = new Map(orderList.map((name, idx) => [name, idx]));
  const fallbackRank = dirKey === "to_station" ? -1 : Infinity;
  return [...stops].sort((a, b) => {
    const ia = orderIndex.has(a.name) ? orderIndex.get(a.name) : fallbackRank;
    const ib = orderIndex.has(b.name) ? orderIndex.get(b.name) : fallbackRank;
    return dirKey === "to_station" ? ib - ia : ia - ib;
  });
}

export function resolveFocusStopName(renderedStops, anchor) {
  if (!Array.isArray(renderedStops) || renderedStops.length === 0) return null;
  if (typeof anchor === "string" && anchor.startsWith("stop:")) {
    const targetName = anchor.slice(5);
    if (renderedStops.some((s) => s.name === targetName)) {
      return targetName;
    }
  }
  let bestStop = renderedStops[0];
  let bestDist = bestStop.distance ?? Infinity;
  for (const stop of renderedStops) {
    const d = stop.distance ?? Infinity;
    if (d < bestDist) {
      bestDist = d;
      bestStop = stop;
    }
  }
  return bestStop?.name || null;
}

export function getRouteGroup(route) {
  const str = String(route ?? "").trim();
  const m = str.match(/^(\d+)/);
  return m ? m[1] : str;
}

export function normalizeEnabledRoutes(rawRoutes) {
  if (!Array.isArray(rawRoutes)) return null;
  const unique = [];
  const seen = new Set();
  for (const r of rawRoutes) {
    if (typeof r !== "string") continue;
    const group = getRouteGroup(r);
    if (!group || seen.has(group)) continue;
    seen.add(group);
    unique.push(group);
  }
  return unique.length > 0 ? unique : null;
}

export function getAvailableRoutes(timetable) {
  const routesMap = new Map();
  const schedules = timetable?.schedules || {};
  for (const dirs of Object.values(schedules)) {
    if (!dirs || typeof dirs !== "object") continue;
    for (const dirData of Object.values(dirs)) {
      const byStop = dirData?.byStop || {};
      for (const deps of Object.values(byStop)) {
        if (!Array.isArray(deps)) continue;
        for (const dep of deps) {
          const group = getRouteGroup(dep?.route);
          if (!group || routesMap.has(group)) continue;
          routesMap.set(group, SHORT_VIA_MAP[group] || dep.via || "");
        }
      }
    }
  }

  return [...routesMap.entries()]
    .map(([route, via]) => ({ route, via }))
    .sort((a, b) => {
      const na = /^\d+$/.test(a.route) ? Number(a.route) : Infinity;
      const nb = /^\d+$/.test(b.route) ? Number(b.route) : Infinity;
      if (na !== nb) return na - nb;
      return a.route.localeCompare(b.route, "ja");
    });
}

export function filterDeparturesByRoutes(departures, enabledRoutes) {
  if (!Array.isArray(departures)) return [];
  if (!Array.isArray(enabledRoutes) || enabledRoutes.length === 0) return departures;
  const allowed = new Set(enabledRoutes.map((r) => getRouteGroup(r)).filter(Boolean));
  return departures.filter((dep) => allowed.has(getRouteGroup(dep.route)));
}

export function resolveFallbackStop(settings, stopsMap, stops) {
  if (settings?.lastStop && stopsMap?.has(settings.lastStop)) {
    return settings.lastStop;
  }
  if (settings?.defaultStop && stopsMap?.has(settings.defaultStop)) {
    return settings.defaultStop;
  }
  return stops?.[0]?.name || "九大学研都市駅";
}

export function normalizeSavedLocation(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (trimmed === "gps") return "gps";
  if (trimmed.startsWith("stop:") && trimmed.length > 5) {
    return trimmed;
  }
  return "";
}

export function normalizeModeSettings(rawSettings = {}) {
  const rawModes =
    rawSettings?.modeSettings && typeof rawSettings.modeSettings === "object"
      ? rawSettings.modeSettings
      : {};
  const legacyTarget =
    rawSettings?.targetStop === "center_zone"
      ? "九大ビッグオレンジ"
      : rawSettings?.targetStop;
  const legacyReturnTarget = rawSettings?.returnTargetStop;
  const legacyRoutes = normalizeEnabledRoutes(rawSettings?.enabledRoutes);

  const normalizeOne = (mode, fallbackDest) => {
    const rawMode =
      rawModes[mode] && typeof rawModes[mode] === "object" ? rawModes[mode] : {};
    const dest =
      typeof rawMode.destination === "string" && rawMode.destination
        ? rawMode.destination
        : fallbackDest;
    const hasModeRoutes = Object.prototype.hasOwnProperty.call(rawMode, "enabledRoutes");
    const enabledRoutes = hasModeRoutes
      ? normalizeEnabledRoutes(rawMode.enabledRoutes)
      : legacyRoutes
        ? [...legacyRoutes]
        : null;
    return {
      location: normalizeSavedLocation(rawMode.location),
      destination: dest,
      enabledRoutes,
    };
  };

  return {
    to_kyudai: normalizeOne(
      "to_kyudai",
      typeof legacyTarget === "string" && legacyTarget
        ? legacyTarget
        : DEFAULT_MODE_SETTINGS.to_kyudai.destination
    ),
    to_station: normalizeOne(
      "to_station",
      typeof legacyReturnTarget === "string" && legacyReturnTarget
        ? legacyReturnTarget
        : DEFAULT_MODE_SETTINGS.to_station.destination
    ),
  };
}

export function getModeSettings(settings, mode = "to_kyudai") {
  const modeKey = mode === "to_station" ? "to_station" : "to_kyudai";
  if (settings && (!settings.modeSettings || typeof settings.modeSettings !== "object")) {
    settings.modeSettings = normalizeModeSettings(settings);
  }
  if (settings?.modeSettings?.[modeKey]) {
    return settings.modeSettings[modeKey];
  }
  return { ...DEFAULT_MODE_SETTINGS[modeKey] };
}

export function resolveFallbackStopForMode(mode, settings, stopsMap, stops) {
  if (mode === "to_station") {
    if (settings?.lastStop) {
      const lastStopObj = stopsMap?.get(settings.lastStop);
      if (lastStopObj?.area === "campus") {
        return settings.lastStop;
      }
    }
    if (settings?.defaultStop) {
      const defaultStopObj = stopsMap?.get(settings.defaultStop);
      if (defaultStopObj?.area === "campus") {
        return settings.defaultStop;
      }
    }
    if (stopsMap?.has("九大ビッグオレンジ")) {
      return "九大ビッグオレンジ";
    }
  }
  return resolveFallbackStop(settings, stopsMap, stops);
}

export function resolveAnchorForMode(mode, settings, stopsMap, stops, hasGps) {
  const modeCfg = getModeSettings(settings, mode);
  const savedLoc = normalizeSavedLocation(modeCfg?.location);
  if (savedLoc === "gps") {
    return "gps";
  }
  if (savedLoc.startsWith("stop:")) {
    const stopName = savedLoc.slice(5);
    if (!stopsMap || stopsMap.size === 0 || stopsMap.has(stopName)) {
      return savedLoc;
    }
  }
  if (hasGps) {
    return "gps";
  }
  return `stop:${resolveFallbackStopForMode(mode, settings, stopsMap, stops)}`;
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("kyudai_bus_settings_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.targetStop === "center_zone") {
        parsed.targetStop = "九大ビッグオレンジ";
      }
      delete parsed.theme;
      delete parsed.startupMode;
      delete parsed.dayOverride;
      const modeSettings = normalizeModeSettings(parsed);
      state.settings = {
        ...createDefaultSettings(),
        ...parsed,
        modeSettings,
      };
      state.settings.targetStop = modeSettings.to_kyudai.destination;
      state.settings.returnTargetStop = modeSettings.to_station.destination;
      state.settings.enabledRoutes = normalizeEnabledRoutes(state.settings.enabledRoutes);
    }
  } catch {
    state.settings = createDefaultSettings();
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
}

function getAnchorCoordinates() {
  if (state.anchor === "gps") {
    if (state.gps) {
      return {
        lat: state.gps.lat,
        lng: state.gps.lng,
        isGps: true,
      };
    }
    const fallbackName = resolveFallbackStopForMode(
      state.travelMode,
      state.settings,
      state.stopsMap,
      state.stops
    );
    const fallback = state.stopsMap.get(fallbackName);
    return fallback
      ? {
          lat: fallback.lat,
          lng: fallback.lng,
          fallbackName: fallback.name,
          isGps: false,
        }
      : null;
  }

  if (state.anchor.startsWith("stop:")) {
    const stopName = state.anchor.slice(5);
    const stop = state.stopsMap.get(stopName);
    if (stop) {
      return {
        lat: stop.lat,
        lng: stop.lng,
        isGps: false,
      };
    }
  }

  return null;
}

function getNearestStopToCoords(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || state.stops.length === 0) return null;
  let best = null;
  let bestDist = Infinity;
  for (const stop of state.stops) {
    const d = haversineMeters(lat, lng, stop.lat, stop.lng);
    if (d < bestDist) {
      bestDist = d;
      best = stop;
    }
  }
  return best;
}

function getNearestStopToAnchor() {
  const anchor = getAnchorCoordinates();
  if (!anchor) return null;
  return getNearestStopToCoords(anchor.lat, anchor.lng);
}

function syncAutoContext() {
  if (!state.travelModeManual) {
    const nearest = getNearestStopToAnchor();
    state.travelMode = inferTravelMode(nearest);
  }
  if (!state.periodManual) {
    const { dayType, effectiveMinutes } = getEffectiveContext(state);
    state.selectedPeriod = selectDefaultPeriod(effectiveMinutes, dayType);
  }
}

function getActivePeriodObj() {
  if (!state.selectedPeriod || state.selectedPeriod === "none") return null;
  return CLASS_PERIODS.find((p) => p.id === state.selectedPeriod) || null;
}

function getGpsOptionLabel() {
  if (state.gpsLoading) return "現在地を取得中…";
  return "現在地（GPS）";
}

function populateLocationSelect() {
  const select = document.getElementById("location-select");
  if (!select || state.stops.length === 0) return;

  select.textContent = "";

  const gpsOpt = document.createElement("option");
  gpsOpt.value = "gps";
  gpsOpt.textContent = getGpsOptionLabel();
  select.appendChild(gpsOpt);

  const freqGroup = document.createElement("optgroup");
  freqGroup.label = "よく使うバス停";
  const freqSet = new Set();
  for (const name of FREQUENT_STOPS) {
    const stop = state.stopsMap.get(name);
    if (!stop) continue;
    freqSet.add(stop.name);
    const opt = document.createElement("option");
    opt.value = `stop:${stop.name}`;
    opt.textContent = stop.name;
    freqGroup.appendChild(opt);
  }
  select.appendChild(freqGroup);

  const allGroup = document.createElement("optgroup");
  allGroup.label = "その他のバス停";
  for (const stop of state.stops) {
    if (freqSet.has(stop.name)) continue;
    const opt = document.createElement("option");
    opt.value = `stop:${stop.name}`;
    opt.textContent = stop.name;
    allGroup.appendChild(opt);
  }
  select.appendChild(allGroup);

  select.value = state.anchor;
}

function populateDestinationSelect(forceRebuild = false) {
  const select = document.getElementById("destination-select");
  if (!select || state.stops.length === 0) return;

  const dirKey = state.travelMode;
  const targetVal = getModeSettings(state.settings, dirKey).destination;

  if (forceRebuild || select.dataset.mode !== dirKey || select.options.length === 0) {
    select.textContent = "";
    select.dataset.mode = dirKey;

    if (dirKey === "to_kyudai") {
      const campusGroup = document.createElement("optgroup");
      campusGroup.label = "九大キャンパス内";
      const used = new Set();

      for (const name of FREQUENT_CAMPUS_DESTS) {
        const stop = state.stopsMap.get(name);
        if (!stop) continue;
        used.add(stop.name);
        const opt = document.createElement("option");
        opt.value = stop.name;
        opt.textContent = stop.name;
        campusGroup.appendChild(opt);
      }

      for (const stop of state.stops) {
        if (used.has(stop.name) || stop.area !== "campus") continue;
        used.add(stop.name);
        const opt = document.createElement("option");
        opt.value = stop.name;
        opt.textContent = stop.name;
        campusGroup.appendChild(opt);
      }
      select.appendChild(campusGroup);

      const otherGroup = document.createElement("optgroup");
      otherGroup.label = "その他のバス停";
      for (const stop of state.stops) {
        if (used.has(stop.name)) continue;
        const opt = document.createElement("option");
        opt.value = stop.name;
        opt.textContent = stop.name;
        otherGroup.appendChild(opt);
      }
      select.appendChild(otherGroup);
    } else {
      const freqGroup = document.createElement("optgroup");
      freqGroup.label = "よく使う目的地";
      const used = new Set();

      for (const name of FREQUENT_RETURN_DESTS) {
        const stop = state.stopsMap.get(name);
        if (!stop) continue;
        used.add(stop.name);
        const opt = document.createElement("option");
        opt.value = stop.name;
        opt.textContent = stop.name;
        freqGroup.appendChild(opt);
      }
      select.appendChild(freqGroup);

      const otherGroup = document.createElement("optgroup");
      otherGroup.label = "その他のバス停";
      for (const stop of state.stops) {
        if (used.has(stop.name)) continue;
        const opt = document.createElement("option");
        opt.value = stop.name;
        opt.textContent = stop.name;
        otherGroup.appendChild(opt);
      }
      select.appendChild(otherGroup);
    }
  }

  if (state.stopsMap.has(targetVal)) {
    select.value = targetVal;
  }
}

function renderControls() {
  const now = new Date();
  const { dayType } = getEffectiveContext(state, now);
  const dayLabel = dayType === "weekday" ? "平日" : "土日祝";

  const dtBar = document.getElementById("header-datetime-bar");
  if (dtBar) {
    dtBar.classList.toggle("is-sim", state.simEnabled);
  }

  const modeBtn = document.getElementById("datetime-mode-btn");
  if (modeBtn) {
    modeBtn.textContent = state.simEnabled ? "仮 ↺" : "現在";
    modeBtn.setAttribute("aria-pressed", String(state.simEnabled));
    modeBtn.title = state.simEnabled
      ? "現在時刻・今日のダイヤに戻す"
      : "仮モードに切り替え";
    modeBtn.setAttribute(
      "aria-label",
      state.simEnabled
        ? "仮モード中（クリックで現在に戻す）"
        : "現在時刻モード（クリックで仮モードに切り替え）"
    );
  }

  const dayBtn = document.getElementById("header-day-btn");
  if (dayBtn) {
    dayBtn.textContent = dayLabel;
    dayBtn.setAttribute("aria-label", `ダイヤ種別：${dayLabel}（クリックで切り替え）`);
  }

  const timeInput = document.getElementById("header-time-input");
  if (timeInput) {
    const displayTime = state.simEnabled
      ? state.simTime || formatCurrentHHMM(now)
      : formatCurrentHHMM(now);
    if (document.activeElement !== timeInput && timeInput.value !== displayTime) {
      timeInput.value = displayTime;
    }
  }

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.mode === state.travelMode));
  });

  const periodBar = document.getElementById("period-bar");
  if (periodBar) periodBar.hidden = state.travelMode !== "to_kyudai";

  document.querySelectorAll("[data-period]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.period === state.selectedPeriod));
  });

  const locSelect = document.getElementById("location-select");
  if (locSelect && locSelect.options.length > 0) {
    const gpsOpt = locSelect.options[0];
    if (gpsOpt && gpsOpt.value === "gps") {
      gpsOpt.textContent = getGpsOptionLabel();
    }
    locSelect.value = state.anchor;
  }

  populateDestinationSelect();

  const routeFilterBar = document.getElementById("route-filter-bar");
  const routeToggleList = document.getElementById("route-toggle-list");
  if (routeFilterBar && routeToggleList) {
    const availableRoutes = getAvailableRoutes(state.timetable);
    if (availableRoutes.length === 0) {
      routeFilterBar.hidden = true;
      routeToggleList.textContent = "";
    } else {
      routeFilterBar.hidden = false;
      const enabled = getModeSettings(state.settings, state.travelMode).enabledRoutes;
      const enabledSet = Array.isArray(enabled) && enabled.length > 0 ? new Set(enabled) : null;

      routeToggleList.textContent = "";
      for (const { route, via } of availableRoutes) {
        const isEnabled = enabledSet === null || enabledSet.has(route);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "route-toggle-btn";
        btn.dataset.route = route;
        btn.setAttribute("aria-pressed", String(isEnabled));
        btn.title = `${route}番 ${getViaLabel({ route, via })}`;

        const badge = document.createElement("span");
        badge.className = `route-badge ${getRouteBadgeClass(route)}`;
        badge.textContent = route;

        const viaSpan = document.createElement("span");
        viaSpan.className = "route-toggle-via";
        viaSpan.textContent = ROUTE_CHIP_LABEL_MAP[route] || getViaLabel({ route, via });

        btn.append(badge, viaSpan);
        routeToggleList.appendChild(btn);
      }
    }
  }
}

function createHourTable(departures, effectiveMinutes) {
  const boardable = (departures || []).filter((d) => !d.isLast);
  if (boardable.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-msg";
    p.textContent = "発車便はありません。";
    return p;
  }

  const byHour = new Map();
  for (const dep of boardable) {
    const h = dep.time.split(":")[0];
    if (!byHour.has(h)) byHour.set(h, []);
    byHour.get(h).push(dep);
  }

  const table = document.createElement("table");
  table.className = "hour-table";
  const tbody = document.createElement("tbody");

  for (const [hour, list] of byHour.entries()) {
    const tr = document.createElement("tr");
    const th = document.createElement("th");
    th.scope = "row";
    th.textContent = `${hour}時`;
    const td = document.createElement("td");

    for (const dep of list) {
      const span = document.createElement("span");
      span.className = `mini-dep${dep.min < effectiveMinutes ? " is-past" : ""}`;
      const minPart = dep.time.split(":")[1];
      span.textContent = `${minPart} [${dep.route}]`;
      span.title = `${dep.time} ${dep.route}系統 ${getViaLabel(dep)} ${dep.destination}行`;
      td.appendChild(span);
    }

    tr.append(th, td);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  return table;
}

/**
 * Render one departure row (compact layout without countdown or destination name).
 */
function createBusRow({
  dep,
  arrival,
  isDeadline = false,
  isPrimary = false,
  isLatePreview = false,
}) {
  const li = document.createElement("li");
  li.className = "bus-row";
  if (isDeadline) li.classList.add("is-deadline");
  if (isPrimary) li.classList.add("is-primary");
  if (isLatePreview) li.classList.add("is-late-preview");

  const leftCol = document.createElement("div");
  leftCol.className = "bus-left";

  const timeLine = document.createElement("div");
  timeLine.className = "bus-time-line";

  const depTime = document.createElement("span");
  depTime.className = "bus-dep-time";
  depTime.textContent = dep.time;
  timeLine.appendChild(depTime);

  if (arrival) {
    const arrTime = document.createElement("span");
    arrTime.className = "bus-arr-time";
    arrTime.textContent = `→ ${arrival.time}着`;
    timeLine.appendChild(arrTime);
  } else {
    const destOnly = document.createElement("span");
    destOnly.className = "bus-arr-stop";
    destOnly.textContent = `${dep.destination} 行`;
    timeLine.appendChild(destOnly);
  }

  const viaLine = document.createElement("div");
  viaLine.className = "bus-via-line";

  const badge = document.createElement("span");
  badge.className = `route-badge ${getRouteBadgeClass(dep.route)}`;
  badge.textContent = dep.route;
  viaLine.appendChild(badge);

  const viaText = document.createElement("span");
  viaText.className = "via-text";
  const platPrefix = dep.platform ? `${dep.platform}番・` : "";
  viaText.textContent = `${platPrefix}${getViaLabel(dep)}`;
  viaLine.appendChild(viaText);

  leftCol.append(timeLine, viaLine);
  li.appendChild(leftCol);

  if (isDeadline || isLatePreview) {
    const rightCol = document.createElement("div");
    rightCol.className = "bus-right";
    const tag = document.createElement("span");
    tag.className = isDeadline ? "deadline-badge" : "late-badge";
    tag.textContent = isDeadline ? "最終" : "開始後着";
    rightCol.appendChild(tag);
    li.appendChild(rightCol);
  }

  return li;
}

function renderGoingCardBody(card, stop, dirData, dayType, effectiveMinutes) {
  const tripIndex = getTripIndex(dayType, "to_kyudai");
  const period = getActivePeriodObj();
  const targetStop = getModeSettings(state.settings, "to_kyudai").destination;

  if (period) {
    const { inTime, nextAfter } = getPeriodDeparturesForStop(
      dirData,
      tripIndex,
      effectiveMinutes,
      period.min,
      targetStop
    );

    if (inTime.length === 0) {
      const msg = document.createElement("p");
      msg.className = "no-bus-msg";
      msg.textContent = `${period.label}（${period.time}）までに到着できる便はありません`;
      card.appendChild(msg);

      if (nextAfter) {
        const ul = document.createElement("ul");
        ul.className = "bus-rows";
        ul.appendChild(
          createBusRow({
            dep: nextAfter.dep,
            arrival: nextAfter.arrival,
            effectiveMinutes,
            isLatePreview: true,
          })
        );
        card.appendChild(ul);
      }
      return;
    }

    const ul = document.createElement("ul");
    ul.className = "bus-rows";

    const isExpanded = state.expandedStops.has(stop.name);
    const shouldCollapse = inTime.length > 6 && !isExpanded;

    if (!shouldCollapse) {
      for (const item of inTime) {
        ul.appendChild(
          createBusRow({
            dep: item.dep,
            arrival: item.arrival,
            effectiveMinutes,
            isDeadline: item.isDeadline,
          })
        );
      }
      card.appendChild(ul);

      if (inTime.length > 6 && isExpanded) {
        const foldBtn = document.createElement("button");
        foldBtn.type = "button";
        foldBtn.className = "expand-mid-btn";
        foldBtn.textContent = "中間の便を折りたたむ";
        foldBtn.addEventListener("click", () => {
          state.expandedStops.delete(stop.name);
          renderStops();
        });
        card.appendChild(foldBtn);
      }
    } else {
      const headItems = inTime.slice(0, 3);
      const hiddenCount = inTime.length - 4;
      const deadlineItem = inTime[inTime.length - 1];

      for (const item of headItems) {
        ul.appendChild(
          createBusRow({
            dep: item.dep,
            arrival: item.arrival,
            effectiveMinutes,
            isDeadline: false,
          })
        );
      }

      const midLi = document.createElement("li");
      midLi.className = "mid-expand-row";
      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "expand-mid-btn";
      expandBtn.textContent = `⋮ 他 ${hiddenCount} 本の便を表示`;
      expandBtn.addEventListener("click", () => {
        state.expandedStops.add(stop.name);
        renderStops();
      });
      midLi.appendChild(expandBtn);
      ul.appendChild(midLi);

      ul.appendChild(
        createBusRow({
          dep: deadlineItem.dep,
          arrival: deadlineItem.arrival,
          effectiveMinutes,
          isDeadline: true,
        })
      );

      card.appendChild(ul);
    }
    return;
  }

  const { upcoming } = findUpcomingDepartures(
    dirData,
    effectiveMinutes,
    state.settings.nextCount
  );

  if (upcoming.length === 0) {
    const msg = document.createElement("p");
    msg.className = "no-bus-msg";
    msg.textContent = "本日の運行は終了しました";
    card.appendChild(msg);
    return;
  }

  const ul = document.createElement("ul");
  ul.className = "bus-rows";
  upcoming.forEach((dep, idx) => {
    const rawArr = resolveTargetArrival(tripIndex.get(dep.tripId), targetStop);
    const arrival = rawArr && rawArr.min > dep.min ? rawArr : null;
    ul.appendChild(
      createBusRow({
        dep,
        arrival,
        isPrimary: idx === 0,
      })
    );
  });
  card.appendChild(ul);
}

function renderReturnCardBody(card, stop, dirData, dayType, effectiveMinutes) {
  const tripIndex = getTripIndex(dayType, "to_station");
  const targetStop = getModeSettings(state.settings, "to_station").destination;
  const { upcoming } = findUpcomingDepartures(
    dirData,
    effectiveMinutes,
    state.settings.nextCount
  );

  if (upcoming.length === 0) {
    const msg = document.createElement("p");
    msg.className = "no-bus-msg";
    msg.textContent = "本日の運行は終了しました";
    card.appendChild(msg);
    return;
  }

  const ul = document.createElement("ul");
  ul.className = "bus-rows";
  upcoming.forEach((dep, idx) => {
    const rawArr = resolveTargetArrival(tripIndex.get(dep.tripId), targetStop);
    const arrival = rawArr && rawArr.min > dep.min ? rawArr : null;

    ul.appendChild(
      createBusRow({
        dep,
        arrival,
        isPrimary: idx === 0,
      })
    );
  });
  card.appendChild(ul);
}

function scrollToStopCard(stopName) {
  if (!stopName) return;
  requestAnimationFrame(() => {
    const container = document.getElementById("stops-container");
    if (container) {
      container.style.paddingBottom = "";
    }
    const cards = [...document.querySelectorAll("#stops-container .stop-card")];
    const targetCard = cards.find((c) => !c.dataset.destinationCard && c.dataset.stopName === stopName);
    if (!targetCard) return;
    if (targetCard === cards[0]) {
      window.scrollTo({ top: 0, behavior: "auto" });
      return;
    }
    const headerH = document.querySelector(".app-header")?.getBoundingClientRect().height || 0;
    const controlsH = document.querySelector(".top-controls")?.getBoundingClientRect().height || 0;
    const stickyOffset = headerH + 8 + controlsH + 10;
    const desiredScrollY = Math.max(0, targetCard.getBoundingClientRect().top + window.scrollY - stickyOffset);
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (container && desiredScrollY > maxScrollY) {
      container.style.paddingBottom = `${Math.ceil(desiredScrollY - maxScrollY)}px`;
    }
    window.scrollTo({ top: desiredScrollY, behavior: "auto" });
  });
}

function renderStops({ scrollToFocus = false } = {}) {
  const container = document.getElementById("stops-container");
  if (!container || !state.timetable) return;

  const { dayType, effectiveMinutes } = getEffectiveContext(state);
  const dirKey = state.travelMode;
  const dirSchedule = state.timetable.schedules[dayType]?.[dirKey];
  const byStop = dirSchedule?.byStop || {};
  const anchor = getAnchorCoordinates();

  const activeEnabledRoutes = getModeSettings(state.settings, dirKey).enabledRoutes;
  const tripIndex = getTripIndex(dayType, dirKey);
  const targetStop = getModeSettings(state.settings, dirKey).destination;

  const filtered = state.stops
    .map((stop) => {
      const rawDeps = byStop[stop.name] || [];
      const deps = filterDeparturesByRoutes(rawDeps, activeEnabledRoutes);
      const boardable = deps.filter((d) => !d.isLast);
      const distance = anchor ? haversineMeters(anchor.lat, anchor.lng, stop.lat, stop.lng) : null;
      return { ...stop, deps, boardableCount: boardable.length, distance };
    })
    .filter(
      (s) =>
        s.boardableCount > 0 &&
        hasBoardableTripToDestination(s.deps, tripIndex, targetStop)
    );

  const list = orderStopsForDirection(filtered, state.timetable.stopsOrder, dirKey);
  const focusStopName = resolveFocusStopName(list, state.anchor);

  container.textContent = "";

  if (list.length === 0) {
    container.style.paddingBottom = "";
    const empty = document.createElement("p");
    empty.className = "loading-msg";
    empty.textContent = Array.isArray(activeEnabledRoutes)
      ? "選択中の路線・目的地に該当するバス停がありません。"
      : "該当するバス停がありません。";
    container.appendChild(empty);
    return;
  }

  list.forEach((stop) => {
    const card = document.createElement("article");
    card.className = "stop-card";
    card.dataset.stopName = stop.name;
    if (stop.name === focusStopName) {
      card.classList.add("is-focus-stop");
    }

    const header = document.createElement("div");
    header.className = "stop-header";

    const h3 = document.createElement("h3");
    h3.textContent = stop.name;
    header.appendChild(h3);

    card.appendChild(header);

    if (dirKey === "to_kyudai") {
      renderGoingCardBody(card, stop, stop.deps, dayType, effectiveMinutes);
    } else {
      renderReturnCardBody(card, stop, stop.deps, dayType, effectiveMinutes);
    }

    const details = document.createElement("details");
    details.className = "all-times-details";
    const summary = document.createElement("summary");
    summary.textContent = `全時刻表（${stop.boardableCount}本）`;
    details.appendChild(summary);

    details.addEventListener("toggle", () => {
      if (!details.open || details.dataset.rendered === "1") return;
      details.appendChild(createHourTable(stop.deps, effectiveMinutes));
      details.dataset.rendered = "1";
    });

    card.appendChild(details);
    container.appendChild(card);
  });

  if (targetStop) {
    const destCard = document.createElement("article");
    destCard.className = "stop-card is-destination-stop";
    destCard.dataset.stopName = targetStop;
    destCard.dataset.destinationCard = "1";

    const destHeader = document.createElement("div");
    destHeader.className = "stop-header";

    const destTitle = document.createElement("h3");
    destTitle.textContent = targetStop;

    const destBadge = document.createElement("span");
    destBadge.className = "dest-stop-badge";
    destBadge.textContent = "目的地";

    destHeader.append(destTitle, destBadge);
    destCard.appendChild(destHeader);
    container.appendChild(destCard);
  }

  if (scrollToFocus && focusStopName) {
    scrollToStopCard(focusStopName);
  }
}

function renderMeta() {
  if (!state.timetable?.meta) return;
  const { revision, sourceUrl } = state.timetable.meta;
  const metaEl = document.getElementById("meta-info");
  const pdfLink = document.getElementById("source-pdf-link");
  if (metaEl) {
    metaEl.textContent = revision;
  }
  if (pdfLink && sourceUrl) {
    pdfLink.href = sourceUrl;
  }
}

function requestGps({ isStartup = false } = {}) {
  const applyFallback = () => {
    state.gps = null;
    if (!(isStartup && state.userSelectedDuringLoad)) {
      state.anchor = resolveAnchorForMode(
        state.travelMode,
        state.settings,
        state.stopsMap,
        state.stops,
        false
      );
      state.travelModeManual = true;
    }
    syncAutoContext();
    renderControls();
    renderStops({ scrollToFocus: true });
  };

  if (!("geolocation" in navigator)) {
    state.gpsError = "GPS非対応";
    applyFallback();
    return;
  }
  state.gpsLoading = true;
  state.gpsError = "";
  renderControls();

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      state.gpsLoading = false;
      state.gps = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        updatedAt: Date.now(),
      };
      if (isStartup && !state.userSelectedDuringLoad && !state.travelModeManual) {
        const nearest = getNearestStopToCoords(state.gps.lat, state.gps.lng);
        state.travelMode = inferTravelMode(nearest);
        state.travelModeManual = true;
        state.anchor = resolveAnchorForMode(
          state.travelMode,
          state.settings,
          state.stopsMap,
          state.stops,
          true
        );
      } else if (!isStartup) {
        state.anchor = "gps";
      }
      syncAutoContext();
      renderControls();
      renderStops({ scrollToFocus: true });
    },
    (err) => {
      state.gpsLoading = false;
      state.gpsError = err.code === 1 ? "位置情報の利用が未許可" : "現在地を取得不可";
      applyFallback();
    },
    { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
  );
}

async function loadData(bustCache = false) {
  const suffix = bustCache ? `?t=${Date.now()}` : "";
  const [ttRes, stopsRes] = await Promise.all([
    fetch(`./data/timetable.json${suffix}`, { cache: bustCache ? "reload" : "default" }),
    fetch(`./data/stops.json${suffix}`, { cache: bustCache ? "reload" : "default" }),
  ]);
  if (!ttRes.ok || !stopsRes.ok) {
    throw new Error("時刻表データの読み込みに失敗しました");
  }
  state.timetable = await ttRes.json();
  state.stops = await stopsRes.json();
  state.stopsMap = new Map(state.stops.map((s) => [s.name, s]));
  state.tripIndexCache.clear();
}

async function checkForTimetableUpdate() {
  try {
    const res = await fetch(`./data/meta.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return;
    const remoteMeta = await res.json();
    const currentSha = state.timetable?.meta?.pdfSha256;
    if (currentSha && remoteMeta.pdf_sha256 && remoteMeta.pdf_sha256 !== currentSha) {
      const banner = document.getElementById("update-banner");
      if (banner) banner.hidden = false;
    }
  } catch {
    // Offline or network error: ignore silently
  }
}

function populateSettingsDialog() {
  const defaultStopSelect = document.getElementById("setting-default-stop");
  if (defaultStopSelect && defaultStopSelect.options.length === 0) {
    for (const stop of state.stops) {
      const opt = document.createElement("option");
      opt.value = stop.name;
      opt.textContent = stop.name;
      defaultStopSelect.appendChild(opt);
    }
  }
  document.getElementById("setting-default-stop").value = state.settings.defaultStop;

  const targetSelect = document.getElementById("setting-target-stop");
  const goingDest = getModeSettings(state.settings, "to_kyudai").destination;
  if (targetSelect) {
    if (goingDest && ![...targetSelect.options].some((opt) => opt.value === goingDest)) {
      const tempOpt = document.createElement("option");
      tempOpt.value = goingDest;
      tempOpt.textContent = goingDest;
      targetSelect.appendChild(tempOpt);
    }
    targetSelect.value = goingDest;
  }

  document.getElementById("setting-next-count").value = String(state.settings.nextCount);
}

function setupDialogLightDismissFallback(dialog) {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const isOutside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (e) => {
    pressedOutside = isOutside(e);
  });
  dialog.addEventListener("pointerup", (e) => {
    if (pressedOutside && isOutside(e)) dialog.close();
  });
}

function bindEvents() {
  document.getElementById("location-select")?.addEventListener("change", (e) => {
    state.userSelectedDuringLoad = true;
    state.travelModeManual = true;
    const val = e.target.value;
    state.anchor = val;
    getModeSettings(state.settings, state.travelMode).location = normalizeSavedLocation(val);
    if (val.startsWith("stop:")) {
      state.settings.lastStop = val.slice(5);
    }
    saveSettings();
    if (val === "gps") {
      requestGps({ isStartup: false });
      return;
    }
    syncAutoContext();
    renderControls();
    renderStops({ scrollToFocus: true });
  });

  document.getElementById("destination-select")?.addEventListener("change", (e) => {
    const val = e.target.value;
    if (!val) return;
    getModeSettings(state.settings, state.travelMode).destination = val;
    if (state.travelMode === "to_kyudai") {
      state.settings.targetStop = val;
    } else {
      state.settings.returnTargetStop = val;
    }
    saveSettings();
    renderStops({ scrollToFocus: true });
  });

  document.getElementById("datetime-mode-btn")?.addEventListener("click", () => {
    if (!state.simEnabled) {
      const now = new Date();
      const realCtx = getServiceContext(now, "auto");
      state.simDayType = realCtx.dayType;
      state.simTime = formatCurrentHHMM(now);
      state.simEnabled = true;
    } else {
      state.simEnabled = false;
    }
    state.periodManual = false;
    syncAutoContext();
    renderControls();
    renderStops({ scrollToFocus: true });
  });

  document.getElementById("header-day-btn")?.addEventListener("click", () => {
    const now = new Date();
    if (!state.simEnabled) {
      state.simTime = formatCurrentHHMM(now);
      const realDay = getServiceContext(now, "auto").dayType;
      state.simDayType = realDay === "weekday" ? "holiday" : "weekday";
      state.simEnabled = true;
    } else {
      state.simDayType = state.simDayType === "weekday" ? "holiday" : "weekday";
    }
    state.periodManual = false;
    syncAutoContext();
    renderControls();
    renderStops({ scrollToFocus: true });
  });

  const handleHeaderTimeChange = (e) => {
    if (!e.target.value) return;
    if (!state.simEnabled) {
      state.simDayType = getServiceContext(new Date(), "auto").dayType;
      state.simEnabled = true;
    }
    state.simTime = e.target.value;
    state.periodManual = false;
    syncAutoContext();
    renderControls();
    renderStops({ scrollToFocus: true });
  };
  document.getElementById("header-time-input")?.addEventListener("input", handleHeaderTimeChange);
  document.getElementById("header-time-input")?.addEventListener("change", handleHeaderTimeChange);

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.userSelectedDuringLoad = true;
      state.travelMode = btn.dataset.mode;
      state.travelModeManual = true;
      state.anchor = resolveAnchorForMode(
        state.travelMode,
        state.settings,
        state.stopsMap,
        state.stops,
        Boolean(state.gps)
      );
      if (state.anchor === "gps" && !state.gps && !state.gpsLoading && !state.gpsError) {
        requestGps({ isStartup: false });
        return;
      }
      renderControls();
      renderStops({ scrollToFocus: true });
    });
  });

  document.querySelectorAll("[data-period]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedPeriod = btn.dataset.period;
      state.periodManual = true;
      renderControls();
      renderStops({ scrollToFocus: true });
    });
  });

  document.getElementById("reload-data-btn")?.addEventListener("click", async () => {
    await loadData(true);
    document.getElementById("update-banner").hidden = true;
    renderMeta();
    populateLocationSelect();
    populateDestinationSelect(true);
    syncAutoContext();
    renderControls();
    renderStops({ scrollToFocus: true });
  });

  const dialog = document.getElementById("settings-dialog");
  if (dialog) {
    setupDialogLightDismissFallback(dialog);

    document.getElementById("open-settings-btn")?.addEventListener("click", () => {
      populateSettingsDialog();
      dialog.showModal();
    });

    document.getElementById("route-toggle-list")?.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-route]");
      if (!btn) return;
      const route = btn.dataset.route;
      const available = getAvailableRoutes(state.timetable).map((r) => r.route);
      const modeSettings = getModeSettings(state.settings, state.travelMode);
      const currentSet = new Set(
        Array.isArray(modeSettings.enabledRoutes) && modeSettings.enabledRoutes.length > 0
          ? modeSettings.enabledRoutes
          : available
      );

      if (currentSet.has(route)) {
        if (currentSet.size <= 1) return;
        currentSet.delete(route);
      } else {
        currentSet.add(route);
      }

      const nextRoutes = available.filter((r) => currentSet.has(r));
      modeSettings.enabledRoutes = nextRoutes.length === available.length ? null : nextRoutes;
      saveSettings();
      renderControls();
      renderStops({ scrollToFocus: true });
    });

    document.getElementById("close-settings-x")?.addEventListener("click", () => {
      dialog.close("cancel");
    });

    document.getElementById("refresh-data-btn")?.addEventListener("click", async () => {
      const btn = document.getElementById("refresh-data-btn");
      btn.disabled = true;
      btn.textContent = "取得中…";
      try {
        await loadData(true);
        renderMeta();
        populateLocationSelect();
        populateDestinationSelect(true);
        syncAutoContext();
        renderControls();
        renderStops({ scrollToFocus: true });
        btn.textContent = "更新完了";
      } catch {
        btn.textContent = "取得失敗";
      } finally {
        setTimeout(() => {
          btn.disabled = false;
          btn.textContent = "再読み込み";
        }, 1500);
      }
    });

    dialog.addEventListener("close", () => {
      const rv = dialog.returnValue;
      dialog.returnValue = "";
      if (rv !== "save") return;

      const prevDefault = state.settings.defaultStop;
      state.settings.defaultStop = document.getElementById("setting-default-stop").value;
      const targetStopVal = document.getElementById("setting-target-stop").value;
      if (targetStopVal) {
        getModeSettings(state.settings, "to_kyudai").destination = targetStopVal;
        state.settings.targetStop = targetStopVal;
      }
      state.settings.nextCount = Number(document.getElementById("setting-next-count").value);
      saveSettings();

      const currentSavedLoc = normalizeSavedLocation(
        getModeSettings(state.settings, state.travelMode).location
      );
      if (!currentSavedLoc && !state.gps && state.anchor === `stop:${prevDefault}`) {
        state.anchor = resolveAnchorForMode(
          state.travelMode,
          state.settings,
          state.stopsMap,
          state.stops,
          false
        );
      }

      state.periodManual = false;
      syncAutoContext();
      renderControls();
      renderStops({ scrollToFocus: true });
    });
  }
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    await navigator.serviceWorker.register("./sw.js");
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "TIMETABLE_UPDATED") {
        const banner = document.getElementById("update-banner");
        if (banner) banner.hidden = false;
      }
    });
  } catch {
    // Ignore SW registration failure on unsupported origins
  }
}

async function init() {
  loadSettings();
  bindEvents();
  registerServiceWorker();

  try {
    await loadData(false);
    state.anchor = resolveAnchorForMode(
      state.travelMode,
      state.settings,
      state.stopsMap,
      state.stops,
      false
    );
    renderMeta();
    populateLocationSelect();
    populateDestinationSelect(true);
    const { dayType, effectiveMinutes } = getEffectiveContext(state);
    state.selectedPeriod = selectDefaultPeriod(effectiveMinutes, dayType);
    renderControls();
    renderStops({ scrollToFocus: true });

    requestGps({ isStartup: true });
    checkForTimetableUpdate();
  } catch (err) {
    const container = document.getElementById("stops-container");
    if (container) {
      container.innerHTML = `<p class="error-msg">${err.message}</p>`;
    }
  }

  setInterval(() => {
    syncAutoContext();
    renderControls();
    renderStops();
  }, 30000);
}

if (typeof document !== "undefined") {
  init();
}
