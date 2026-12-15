const STORAGE_KEY = "kyudai_bus_settings_v2";
const FAVORITES_KEY = "kyudai_bus_favorites_v1";
const LAST_GPS_KEY = "kyudai_bus_last_gps_v1";

export const CLASS_PERIODS = [
  { id: "p1", label: "1限", time: "8:40", min: 520 },
  { id: "p2", label: "2限", time: "10:30", min: 630 },
  { id: "p3", label: "3限", time: "13:00", min: 780 },
  { id: "p4", label: "4限", time: "14:50", min: 890 },
];

export const CENTER_ZONE_STOPS = [
  "九大ビッグオレンジ",
  "九大中央図書館",
  "九大センターゾーン入口",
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

const DEFAULT_SETTINGS = {
  startupMode: "gps",
  defaultStop: "九大学研都市駅",
  targetStop: "center_zone",
  limit: 4,
  nextCount: 3,
  dayOverride: "auto",
  theme: "system",
};

const state = {
  timetable: null,
  stops: [],
  stopsMap: new Map(),
  tripIndexCache: new Map(),
  settings: { ...DEFAULT_SETTINGS },
  favorites: new Set(),
  gps: null,
  gpsError: "",
  gpsLoading: false,
  anchor: "gps",
  travelMode: "to_kyudai",
  travelModeManual: false,
  selectedPeriod: null,
  periodManual: false,
  searchQuery: "",
  searchOpen: false,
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

export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return "";
  if (meters < 1000) return `約${Math.round(meters)}m`;
  return `約${(meters / 1000).toFixed(1)}km`;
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
 * Returns "p1".."p4" on weekdays up to 14:50, or "none" after 14:50 / on holidays.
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
 * Campus stops default to returning to the station; station/route stops default to going to campus.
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
export function resolveTargetArrival(tripStopsMap, targetStopSetting = "center_zone") {
  if (!tripStopsMap) return null;

  if (targetStopSetting === "center_zone") {
    let best = null;
    for (const candidate of CENTER_ZONE_STOPS) {
      const hit = tripStopsMap.get(candidate);
      if (hit && (!best || hit.min < best.min)) {
        best = {
          min: hit.min,
          time: hit.time,
          stopName: candidate,
          shortStop: SHORT_STOP_MAP[candidate] || candidate,
        };
      }
    }
    return best;
  }

  const hit = tripStopsMap.get(targetStopSetting);
  if (!hit) return null;
  return {
    min: hit.min,
    time: hit.time,
    stopName: targetStopSetting,
    shortStop: SHORT_STOP_MAP[targetStopSetting] || targetStopSetting,
  };
}

/**
 * Collect boardable departures for a stop that arrive by periodMin at the target stop.
 * Marks the last qualifying bus as isDeadline so the UI can highlight the cut-off line.
 */
export function getPeriodDeparturesForStop(
  departures,
  tripIndex,
  effectiveMinutes,
  periodMin,
  targetStopSetting = "center_zone"
) {
  if (!Array.isArray(departures)) return { inTime: [], nextAfter: null };

  const boardable = departures.filter((dep) => !dep.isLast);

  const futureWithArrival = [];
  for (const dep of boardable) {
    if (dep.min < effectiveMinutes) continue;
    const tripStops = tripIndex.get(dep.tripId);
    const arrival = resolveTargetArrival(tripStops, targetStopSetting);
    if (!arrival) continue;
    // Ignore trips that arrive at or before departure (only relevant if user is already past target)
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

function formatCountdown(diffMinutes) {
  if (diffMinutes <= 0) return { text: "まもなく", cls: "cd-urgent" };
  if (diffMinutes <= 5) return { text: `あと${diffMinutes}分`, cls: "cd-urgent" };
  if (diffMinutes <= 15) return { text: `あと${diffMinutes}分`, cls: "cd-soon" };
  if (diffMinutes < 60) return { text: `あと${diffMinutes}分`, cls: "cd-ok" };
  const h = Math.floor(diffMinutes / 60);
  const m = diffMinutes % 60;
  return { text: `${h}時間${m}分後`, cls: "cd-ok" };
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem("kyudai_bus_settings_v1");
    if (raw) {
      state.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    }
  } catch {
    state.settings = { ...DEFAULT_SETTINGS };
  }

  try {
    const favRaw = localStorage.getItem(FAVORITES_KEY);
    if (favRaw) {
      state.favorites = new Set(JSON.parse(favRaw));
    }
  } catch {
    state.favorites = new Set();
  }

  try {
    const gpsRaw = localStorage.getItem(LAST_GPS_KEY);
    if (gpsRaw) {
      const parsed = JSON.parse(gpsRaw);
      if (Number.isFinite(parsed.lat) && Number.isFinite(parsed.lng)) {
        state.gps = parsed;
      }
    }
  } catch {
    state.gps = null;
  }

  if (state.settings.startupMode === "saved_stop") {
    state.anchor = `stop:${state.settings.defaultStop}`;
  } else if (state.settings.startupMode === "favorites") {
    state.anchor = "favorites";
  } else {
    state.anchor = "gps";
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
}

function saveFavorites() {
  localStorage.setItem(FAVORITES_KEY, JSON.stringify([...state.favorites]));
}

function applyTheme() {
  const root = document.documentElement;
  if (state.settings.theme === "light" || state.settings.theme === "dark") {
    root.setAttribute("data-theme", state.settings.theme);
  } else {
    root.removeAttribute("data-theme");
  }
}

function updateClock() {
  const now = new Date();
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  const dateEl = document.getElementById("current-date");
  const timeEl = document.getElementById("current-time");
  if (dateEl) {
    dateEl.textContent = `${now.getMonth() + 1}/${now.getDate()}(${weekdays[now.getDay()]})`;
  }
  if (timeEl) {
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    timeEl.textContent = `${hh}:${mm}`;
    timeEl.setAttribute("datetime", now.toISOString());
  }
}

function getAnchorCoordinates() {
  if (state.anchor === "gps") {
    if (state.gps) {
      return {
        lat: state.gps.lat,
        lng: state.gps.lng,
        label: "現在地",
        isGps: true,
      };
    }
    const fallback = state.stopsMap.get(state.settings.defaultStop) || state.stops[0];
    return fallback
      ? {
          lat: fallback.lat,
          lng: fallback.lng,
          label: fallback.shortName || fallback.name,
          isGps: false,
          isFallback: true,
        }
      : null;
  }

  if (state.anchor === "favorites") {
    if (state.gps) {
      return {
        lat: state.gps.lat,
        lng: state.gps.lng,
        label: "★お気に入り",
        isGps: true,
      };
    }
    const fallback = state.stopsMap.get(state.settings.defaultStop) || state.stops[0];
    return fallback
      ? {
          lat: fallback.lat,
          lng: fallback.lng,
          label: "★お気に入り",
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
        label: stop.shortName || stop.name,
        isGps: false,
      };
    }
  }

  return null;
}

function getNearestStopToAnchor() {
  const anchor = getAnchorCoordinates();
  if (!anchor || state.stops.length === 0) return null;
  let best = null;
  let bestDist = Infinity;
  for (const stop of state.stops) {
    const d = haversineMeters(anchor.lat, anchor.lng, stop.lat, stop.lng);
    if (d < bestDist) {
      bestDist = d;
      best = stop;
    }
  }
  return best;
}

function syncAutoContext() {
  if (!state.travelModeManual) {
    const nearest = getNearestStopToAnchor();
    state.travelMode = inferTravelMode(nearest);
  }
  if (!state.periodManual) {
    const { dayType, effectiveMinutes } = getServiceContext(new Date(), state.settings.dayOverride);
    state.selectedPeriod = selectDefaultPeriod(effectiveMinutes, dayType);
  }
}

function getActivePeriodObj() {
  if (!state.selectedPeriod || state.selectedPeriod === "none") return null;
  return CLASS_PERIODS.find((p) => p.id === state.selectedPeriod) || null;
}

function renderControls() {
  const { dayType } = getServiceContext(new Date(), state.settings.dayOverride);
  const dayShortEl = document.getElementById("day-badge-short");
  if (dayShortEl) {
    const base = dayType === "weekday" ? "平日" : "土日祝";
    dayShortEl.textContent = state.settings.dayOverride === "auto" ? base : `${base}・固定`;
  }

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.mode === state.travelMode));
  });

  const autoTag = document.getElementById("mode-auto-tag");
  if (autoTag) {
    autoTag.textContent = state.travelModeManual ? "手動選択" : "位置で自動判定";
    autoTag.classList.toggle("is-manual", state.travelModeManual);
  }

  const periodBar = document.getElementById("period-bar");
  const isGoing = state.travelMode === "to_kyudai";
  if (periodBar) periodBar.hidden = !isGoing;

  document.querySelectorAll("[data-period]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.period === state.selectedPeriod));
  });

  document.querySelectorAll("[data-anchor]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.anchor === state.anchor));
  });

  const targetStopLabel = document.getElementById("target-stop-label");
  if (targetStopLabel) {
    const t = state.settings.targetStop;
    const shortName = t === "center_zone" ? "センターゾーン" : SHORT_STOP_MAP[t] || t;
    targetStopLabel.textContent = `目標: ${shortName}着`;
  }

  const statusEl = document.getElementById("location-status");
  if (statusEl) {
    if (state.gpsLoading) {
      statusEl.textContent = "GPS測位中…";
    } else {
      const anchorInfo = getAnchorCoordinates();
      if (!anchorInfo) {
        statusEl.textContent = "地点未設定";
      } else if (state.anchor === "gps" && !state.gps && state.gpsError) {
        statusEl.textContent = `${anchorInfo.label}（GPS不可）`;
      } else if (state.anchor === "gps" && !state.gps) {
        statusEl.textContent = `${anchorInfo.label}（タップでGPS）`;
      } else {
        statusEl.textContent = anchorInfo.label;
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
 * Render one departure row (no duration displayed per user preference).
 */
function createBusRow({
  dep,
  arrival,
  effectiveMinutes,
  isDeadline = false,
  isPrimary = false,
  isLatePreview = false,
  showStopAsStation = false,
}) {
  const li = document.createElement("li");
  li.className = "bus-row";
  if (isDeadline) li.classList.add("is-deadline");
  if (isPrimary) li.classList.add("is-next-primary");
  if (isLatePreview) li.classList.add("is-late-preview");

  // Left: Departure time + Countdown
  const depCol = document.createElement("div");
  depCol.className = "bus-dep-col";

  const depTime = document.createElement("span");
  depTime.className = "bus-dep-time";
  depTime.textContent = dep.time;

  const cd = formatCountdown(dep.min - effectiveMinutes);
  const cdEl = document.createElement("span");
  cdEl.className = `countdown-pill ${cd.cls}`;
  cdEl.textContent = cd.text;

  depCol.append(depTime, cdEl);

  // Center: Arrival time + Route & Via
  const mainCol = document.createElement("div");
  mainCol.className = "bus-main-col";

  const arrLine = document.createElement("div");
  arrLine.className = "bus-arr-line";
  if (arrival) {
    const arrTime = document.createElement("span");
    arrTime.className = "bus-arr-time";
    arrTime.textContent = `→ ${arrival.time}着`;

    const arrPlace = document.createElement("span");
    arrPlace.className = "bus-arr-stop";
    arrPlace.textContent = showStopAsStation ? "学研都市駅" : arrival.shortStop;

    arrLine.append(arrTime, arrPlace);
  } else {
    const destOnly = document.createElement("span");
    destOnly.className = "bus-arr-stop";
    destOnly.textContent = `${dep.destination} 行`;
    arrLine.appendChild(destOnly);
  }

  const viaLine = document.createElement("div");
  viaLine.className = "bus-via-line";

  const badge = document.createElement("span");
  badge.className = `route-badge ${getRouteBadgeClass(dep.route)}`;
  badge.textContent = dep.route;
  viaLine.appendChild(badge);

  if (dep.platform) {
    const plat = document.createElement("span");
    plat.className = "platform-tag";
    plat.textContent = `${dep.platform}番のりば`;
    viaLine.appendChild(plat);
  }

  const viaText = document.createElement("span");
  viaText.className = "via-text";
  viaText.textContent = getViaLabel(dep);
  viaLine.appendChild(viaText);

  mainCol.append(arrLine, viaLine);
  li.append(depCol, mainCol);

  // Right status tag (Deadline / Late preview)
  if (isDeadline) {
    const tag = document.createElement("span");
    tag.className = "deadline-badge";
    tag.textContent = "最終ライン";
    li.appendChild(tag);
  } else if (isLatePreview) {
    const tag = document.createElement("span");
    tag.className = "late-badge";
    tag.textContent = "開始後着";
    li.appendChild(tag);
  }

  return li;
}

function renderGoingCardBody(card, stop, dirData, dayType, effectiveMinutes) {
  const tripIndex = getTripIndex(dayType, "to_kyudai");
  const period = getActivePeriodObj();
  const targetStop = state.settings.targetStop;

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
      expandBtn.textContent = `他 ${hiddenCount} 本の便を表示`;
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

  // "none" (Next buses without period filter)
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
    const arrival = resolveTargetArrival(tripIndex.get(dep.tripId), targetStop);
    ul.appendChild(
      createBusRow({
        dep,
        arrival,
        effectiveMinutes,
        isPrimary: idx === 0,
      })
    );
  });
  card.appendChild(ul);
}

function renderReturnCardBody(card, stop, dirData, dayType, effectiveMinutes) {
  const tripIndex = getTripIndex(dayType, "to_station");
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
    const tripStops = tripIndex.get(dep.tripId);
    const stationHit = tripStops?.get("九大学研都市駅");
    const arrival = stationHit
      ? { min: stationHit.min, time: stationHit.time, stopName: "九大学研都市駅", shortStop: "学研都市駅" }
      : null;

    ul.appendChild(
      createBusRow({
        dep,
        arrival,
        effectiveMinutes,
        isPrimary: idx === 0,
        showStopAsStation: true,
      })
    );
  });
  card.appendChild(ul);
}

function renderStops() {
  const container = document.getElementById("stops-container");
  const listHeading = document.getElementById("list-heading");
  const modeHint = document.getElementById("mode-hint");
  if (!container || !state.timetable) return;

  const { dayType, effectiveMinutes } = getServiceContext(new Date(), state.settings.dayOverride);
  const dirKey = state.travelMode;
  const dirSchedule = state.timetable.schedules[dayType]?.[dirKey];
  const byStop = dirSchedule?.byStop || {};
  const anchor = getAnchorCoordinates();
  const query = state.searchQuery.trim().toLowerCase();

  let list = state.stops
    .map((stop) => {
      const deps = byStop[stop.name] || [];
      const boardable = deps.filter((d) => !d.isLast);
      const distance = anchor ? haversineMeters(anchor.lat, anchor.lng, stop.lat, stop.lng) : null;
      return { ...stop, deps, boardableCount: boardable.length, distance };
    })
    .filter((s) => s.boardableCount > 0);

  if (state.anchor === "favorites") {
    list = list.filter((s) => state.favorites.has(s.name));
  }

  if (query) {
    list = list.filter(
      (s) => s.name.toLowerCase().includes(query) || s.shortName.toLowerCase().includes(query)
    );
  }

  list.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));

  if (!query && state.anchor !== "favorites") {
    list = list.slice(0, state.settings.limit);
  }

  if (listHeading) {
    if (state.anchor === "favorites") {
      listHeading.textContent = "お気に入りのバス停";
    } else if (query) {
      listHeading.textContent = "検索結果";
    } else {
      listHeading.textContent = "近い順のバス停";
    }
  }

  if (modeHint) {
    if (dirKey === "to_kyudai") {
      const period = getActivePeriodObj();
      modeHint.textContent = period ? `${period.label}（${period.time}）までに到着` : "次の発車順";
    } else {
      modeHint.textContent = "学研都市駅方面・直近便";
    }
  }

  container.textContent = "";

  if (list.length === 0) {
    const empty = document.createElement("p");
    empty.className = "loading-msg";
    empty.textContent =
      state.anchor === "favorites"
        ? "お気に入り登録されたバス停がありません（各カードの ☆ で登録）。"
        : "条件に一致するバス停が見つかりませんでした。";
    container.appendChild(empty);
    return;
  }

  list.forEach((stop, index) => {
    const card = document.createElement("article");
    card.className = "stop-card";
    if (index === 0) card.classList.add("is-nearest");

    const header = document.createElement("div");
    header.className = "stop-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "stop-title-wrap";

    const titleRow = document.createElement("div");
    titleRow.className = "stop-title-row";

    const h3 = document.createElement("h3");
    h3.textContent = stop.name;
    titleRow.appendChild(h3);

    if (stop.distance !== null) {
      const distPill = document.createElement("span");
      distPill.className = "distance-pill";
      distPill.textContent = formatDistance(stop.distance);
      titleRow.appendChild(distPill);
    }

    titleWrap.appendChild(titleRow);

    const favBtn = document.createElement("button");
    favBtn.type = "button";
    favBtn.className = "fav-btn";
    const isFav = state.favorites.has(stop.name);
    favBtn.setAttribute("aria-pressed", String(isFav));
    favBtn.setAttribute("aria-label", `${stop.name}をお気に入りに${isFav ? "解除" : "登録"}`);
    favBtn.textContent = isFav ? "★" : "☆";
    favBtn.addEventListener("click", () => {
      if (state.favorites.has(stop.name)) {
        state.favorites.delete(stop.name);
      } else {
        state.favorites.add(stop.name);
      }
      saveFavorites();
      renderStops();
    });

    header.append(titleWrap, favBtn);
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
}

function renderMeta() {
  if (!state.timetable?.meta) return;
  const { revision, updatedAt, sourceUrl } = state.timetable.meta;
  const metaEl = document.getElementById("meta-info");
  const pdfLink = document.getElementById("source-pdf-link");
  if (metaEl) {
    const updatedStr = updatedAt ? updatedAt.slice(0, 16).replace("T", " ") : "";
    metaEl.textContent = `収録データ: ${revision}｜データ更新: ${updatedStr}`;
  }
  if (pdfLink && sourceUrl) {
    pdfLink.href = sourceUrl;
  }
}

function requestGps() {
  if (!("geolocation" in navigator)) {
    state.gpsError = "GPS非対応";
    renderControls();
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
      localStorage.setItem(LAST_GPS_KEY, JSON.stringify(state.gps));
      state.anchor = "gps";
      state.travelModeManual = false;
      syncAutoContext();
      renderControls();
      renderStops();
    },
    (err) => {
      state.gpsLoading = false;
      state.gpsError = err.code === 1 ? "許可なし" : "取得失敗";
      syncAutoContext();
      renderControls();
      renderStops();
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
  document.getElementById("setting-startup-mode").value = state.settings.startupMode;
  document.getElementById("setting-default-stop").value = state.settings.defaultStop;
  document.getElementById("setting-target-stop").value = state.settings.targetStop;
  document.getElementById("setting-limit").value = String(state.settings.limit);
  document.getElementById("setting-next-count").value = String(state.settings.nextCount);
  document.getElementById("setting-day-override").value = state.settings.dayOverride;
  document.getElementById("setting-theme").value = state.settings.theme;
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
  document.getElementById("gps-status-btn")?.addEventListener("click", () => {
    state.anchor = "gps";
    state.travelModeManual = false;
    requestGps();
  });

  document.getElementById("day-toggle-btn")?.addEventListener("click", () => {
    const order = ["auto", "weekday", "holiday"];
    const next = order[(order.indexOf(state.settings.dayOverride) + 1) % order.length];
    state.settings.dayOverride = next;
    state.periodManual = false;
    saveSettings();
    syncAutoContext();
    renderControls();
    renderStops();
  });

  document.querySelectorAll("[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.travelMode = btn.dataset.mode;
      state.travelModeManual = true;
      renderControls();
      renderStops();
    });
  });

  document.querySelectorAll("[data-period]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.selectedPeriod = btn.dataset.period;
      state.periodManual = true;
      renderControls();
      renderStops();
    });
  });

  document.querySelectorAll("[data-anchor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.anchor = btn.dataset.anchor;
      state.travelModeManual = false;
      if (state.anchor === "gps" && !state.gps) {
        requestGps();
        return;
      }
      syncAutoContext();
      renderControls();
      renderStops();
    });
  });

  const searchToggleBtn = document.getElementById("toggle-search-btn");
  const searchBoxWrap = document.getElementById("search-box-wrap");
  const searchInput = document.getElementById("stop-search");

  searchToggleBtn?.addEventListener("click", () => {
    state.searchOpen = !state.searchOpen;
    if (searchBoxWrap) searchBoxWrap.hidden = !state.searchOpen;
    searchToggleBtn.setAttribute("aria-expanded", String(state.searchOpen));
    if (state.searchOpen) {
      searchInput?.focus();
    } else if (state.searchQuery) {
      state.searchQuery = "";
      if (searchInput) searchInput.value = "";
      renderStops();
    }
  });

  searchInput?.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderStops();
  });

  document.getElementById("reload-data-btn")?.addEventListener("click", async () => {
    await loadData(true);
    document.getElementById("update-banner").hidden = true;
    renderMeta();
    syncAutoContext();
    renderControls();
    renderStops();
  });

  const dialog = document.getElementById("settings-dialog");
  if (dialog) {
    setupDialogLightDismissFallback(dialog);

    document.getElementById("open-settings-btn")?.addEventListener("click", () => {
      populateSettingsDialog();
      dialog.showModal();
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
        syncAutoContext();
        renderControls();
        renderStops();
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

      state.settings.startupMode = document.getElementById("setting-startup-mode").value;
      state.settings.defaultStop = document.getElementById("setting-default-stop").value;
      state.settings.targetStop = document.getElementById("setting-target-stop").value;
      state.settings.limit = Number(document.getElementById("setting-limit").value);
      state.settings.nextCount = Number(document.getElementById("setting-next-count").value);
      state.settings.dayOverride = document.getElementById("setting-day-override").value;
      state.settings.theme = document.getElementById("setting-theme").value;
      saveSettings();
      applyTheme();

      if (state.settings.startupMode === "saved_stop") {
        state.anchor = `stop:${state.settings.defaultStop}`;
      } else if (state.settings.startupMode === "favorites") {
        state.anchor = "favorites";
      } else if (!state.anchor.startsWith("stop:")) {
        state.anchor = "gps";
      }

      state.travelModeManual = false;
      state.periodManual = false;
      syncAutoContext();
      renderControls();
      renderStops();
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
  applyTheme();
  updateClock();
  bindEvents();
  registerServiceWorker();

  try {
    await loadData(false);
    renderMeta();
    syncAutoContext();
    renderControls();
    renderStops();

    if (state.settings.startupMode === "gps") {
      requestGps();
    }
    checkForTimetableUpdate();
  } catch (err) {
    const container = document.getElementById("stops-container");
    if (container) {
      container.innerHTML = `<p class="error-msg">${err.message}</p>`;
    }
  }

  setInterval(() => {
    updateClock();
    syncAutoContext();
    renderControls();
    renderStops();
  }, 30000);
}

if (typeof document !== "undefined") {
  init();
}
