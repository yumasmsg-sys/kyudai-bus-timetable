const STORAGE_KEY = "kyudai_bus_settings_v1";
const FAVORITES_KEY = "kyudai_bus_favorites_v1";
const LAST_GPS_KEY = "kyudai_bus_last_gps_v1";

const DEFAULT_SETTINGS = {
  startupMode: "gps",
  defaultStop: "九大学研都市駅",
  limit: 5,
  nextCount: 3,
  theme: "system",
};

const state = {
  timetable: null,
  stops: [],
  stopsMap: new Map(),
  settings: { ...DEFAULT_SETTINGS },
  favorites: new Set(),
  gps: null,
  gpsError: "",
  gpsLoading: false,
  anchor: "gps",
  dayOverride: "auto",
  direction: "both",
  searchQuery: "",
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

  // Substitute holiday (振替休日): check preceding consecutive Sunday holidays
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

export function findUpcomingDepartures(departures, effectiveMinutes, limit = 3) {
  if (!Array.isArray(departures)) return { upcoming: [], firstBus: null };
  const boardable = departures.filter((dep) => !dep.isLast);
  const firstBus = boardable.length > 0 ? boardable[0] : null;
  const upcoming = boardable
    .filter((dep) => dep.min >= effectiveMinutes)
    .slice(0, limit);
  return { upcoming, firstBus };
}

function getRouteBadgeClass(route) {
  if (route === "3快速") return "route-3fast";
  if (route.startsWith("1")) return "route-1";
  if (route.startsWith("2")) return "route-2";
  if (route.startsWith("3")) return "route-3";
  if (route.startsWith("4")) return "route-4";
  return "";
}

function formatCountdown(diffMinutes) {
  if (diffMinutes <= 0) return { text: "まもなく", cls: "cd-urgent" };
  if (diffMinutes <= 5) return { text: `あと${diffMinutes}分`, cls: "cd-urgent" };
  if (diffMinutes <= 15) return { text: `あと${diffMinutes}分`, cls: "cd-soon" };
  if (diffMinutes < 60) return { text: `あと${diffMinutes}分`, cls: "cd-ok" };
  const h = Math.floor(diffMinutes / 60);
  const m = diffMinutes % 60;
  return { text: `約${h}時間${m}分後`, cls: "cd-ok" };
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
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
    dateEl.textContent = `${now.getMonth() + 1}/${now.getDate()} (${weekdays[now.getDay()]})`;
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
        label: "現在地（GPS）",
        isGps: true,
      };
    }
    const fallback = state.stopsMap.get(state.settings.defaultStop) || state.stops[0];
    return fallback
      ? {
          lat: fallback.lat,
          lng: fallback.lng,
          label: `保存地点: ${fallback.name}`,
          isGps: false,
        }
      : null;
  }

  if (state.anchor === "favorites") {
    if (state.gps) {
      return {
        lat: state.gps.lat,
        lng: state.gps.lng,
        label: "お気に入り（現在地から近い順）",
        isGps: true,
      };
    }
    const fallback = state.stopsMap.get(state.settings.defaultStop) || state.stops[0];
    return fallback
      ? {
          lat: fallback.lat,
          lng: fallback.lng,
          label: "お気に入り",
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
        label: `指定地点: ${stop.name}`,
        isGps: false,
      };
    }
  }

  return null;
}

function renderControls() {
  document.querySelectorAll("[data-day]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.day === state.dayOverride));
  });
  document.querySelectorAll("[data-dir]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.dir === state.direction));
  });
  document.querySelectorAll("[data-anchor]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.anchor === state.anchor));
  });

  const statusEl = document.getElementById("location-status");
  if (!statusEl) return;

  if (state.gpsLoading) {
    statusEl.textContent = "現在地を取得しています…";
    return;
  }

  const anchorInfo = getAnchorCoordinates();
  if (!anchorInfo) {
    statusEl.textContent = "基準地点なし";
    return;
  }

  if (state.anchor === "gps" && !state.gps && state.gpsError) {
    statusEl.textContent = `${anchorInfo.label}（${state.gpsError}）`;
  } else if (state.anchor === "gps" && !state.gps) {
    statusEl.textContent = `${anchorInfo.label}（「現在地を更新」でGPS取得）`;
  } else {
    statusEl.textContent = `基準: ${anchorInfo.label}`;
  }
}

function createHourTable(departures, effectiveMinutes) {
  const boardable = (departures || []).filter((d) => !d.isLast);
  if (boardable.length === 0) {
    const p = document.createElement("p");
    p.className = "empty-dir";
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
      span.title = `${dep.time} ${dep.route}系統 ${dep.destination}行`;
      td.appendChild(span);
    }

    tr.append(th, td);
    tbody.appendChild(tr);
  }

  table.appendChild(tbody);
  return table;
}

function createDirectionBlock(stopName, dirKey, dirLabel, daySchedule, effectiveMinutes) {
  const dirData = daySchedule?.[dirKey]?.byStop?.[stopName] || [];
  const boardableCount = dirData.filter((d) => !d.isLast).length;

  const block = document.createElement("div");
  block.className = "dir-block";

  const title = document.createElement("h4");
  title.className = "dir-title";
  const titleText = document.createElement("span");
  titleText.textContent = dirLabel;
  const countText = document.createElement("span");
  countText.textContent = `${boardableCount}本`;
  title.append(titleText, countText);
  block.appendChild(title);

  if (boardableCount === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-dir";
    empty.textContent = "この方向への発車はありません（終点・通過のみ）";
    block.appendChild(empty);
    return block;
  }

  const { upcoming, firstBus } = findUpcomingDepartures(
    dirData,
    effectiveMinutes,
    state.settings.nextCount
  );

  if (upcoming.length === 0) {
    const doneMsg = document.createElement("p");
    doneMsg.className = "empty-dir";
    doneMsg.textContent = firstBus
      ? `本日の運行は終了しました（始発 ${firstBus.time} [${firstBus.route}]）`
      : "本日の運行は終了しました";
    block.appendChild(doneMsg);
    return block;
  }

  const ul = document.createElement("ul");
  ul.className = "bus-list";

  for (const dep of upcoming) {
    const li = document.createElement("li");
    li.className = "bus-item";

    const timeEl = document.createElement("span");
    timeEl.className = "bus-time";
    timeEl.textContent = dep.time;

    const badge = document.createElement("span");
    badge.className = `route-badge ${getRouteBadgeClass(dep.route)}`;
    badge.textContent = dep.route;

    const info = document.createElement("div");
    info.className = "bus-info";

    const dest = document.createElement("span");
    dest.className = "bus-dest";
    dest.textContent = `${dep.destination} 行`;

    const via = document.createElement("span");
    via.className = "bus-via";
    const platformPart = dep.platform ? `のりば${dep.platform}・` : "";
    via.textContent = `${platformPart}${dep.via || ""}`;

    info.append(dest, via);

    const cd = formatCountdown(dep.min - effectiveMinutes);
    const cdEl = document.createElement("span");
    cdEl.className = `countdown-pill ${cd.cls}`;
    cdEl.textContent = cd.text;

    li.append(timeEl, badge, info, cdEl);
    ul.appendChild(li);
  }

  block.appendChild(ul);
  return block;
}

function renderStops() {
  const container = document.getElementById("stops-container");
  const dayBadge = document.getElementById("day-badge");
  const listHeading = document.getElementById("list-heading");
  if (!container || !state.timetable) return;

  const { dayType, effectiveMinutes } = getServiceContext(new Date(), state.dayOverride);
  const daySchedule = state.timetable.schedules[dayType];

  if (dayBadge) {
    const label = dayType === "weekday" ? "平日ダイヤ" : "土日祝ダイヤ";
    dayBadge.textContent = state.dayOverride === "auto" ? `${label}（自動判定）` : `${label}（手動）`;
  }

  const anchor = getAnchorCoordinates();
  const query = state.searchQuery.trim().toLowerCase();

  let list = state.stops.map((stop) => {
    const distance = anchor ? haversineMeters(anchor.lat, anchor.lng, stop.lat, stop.lng) : null;
    return { ...stop, distance };
  });

  if (state.anchor === "favorites") {
    list = list.filter((s) => state.favorites.has(s.name));
    if (listHeading) listHeading.textContent = "お気に入りのバス停";
  } else if (query) {
    if (listHeading) listHeading.textContent = "検索結果";
  } else {
    if (listHeading) listHeading.textContent = "近い順のバス停";
  }

  if (query) {
    list = list.filter(
      (s) =>
        s.name.toLowerCase().includes(query) ||
        s.shortName.toLowerCase().includes(query)
    );
  }

  list.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));

  if (!query && state.anchor !== "favorites") {
    list = list.slice(0, state.settings.limit);
  }

  container.textContent = "";

  if (list.length === 0) {
    const empty = document.createElement("p");
    empty.className = "loading-msg";
    empty.textContent =
      state.anchor === "favorites"
        ? "お気に入り登録されたバス停がありません。各バス停の ☆ ボタンで追加できます。"
        : "条件に一致するバス停が見つかりませんでした。";
    container.appendChild(empty);
    return;
  }

  const dirs =
    state.direction === "both"
      ? [
          { key: "to_kyudai", label: "九大・伊都営業所方面" },
          { key: "to_station", label: "九大学研都市駅方面" },
        ]
      : state.direction === "to_kyudai"
        ? [{ key: "to_kyudai", label: "九大・伊都営業所方面" }]
        : [{ key: "to_station", label: "九大学研都市駅方面" }];

  for (const stop of list) {
    const card = document.createElement("article");
    card.className = "stop-card";

    const header = document.createElement("div");
    header.className = "stop-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "stop-title-wrap";

    const h3 = document.createElement("h3");
    h3.textContent = stop.name;

    const sub = document.createElement("p");
    sub.className = "stop-sub";

    if (stop.distance !== null) {
      const distPill = document.createElement("span");
      distPill.className = "distance-pill";
      distPill.textContent = formatDistance(stop.distance);
      sub.appendChild(distPill);
    }

    const areaText = document.createElement("span");
    areaText.textContent =
      stop.area === "station" ? "駅前ターミナル" : stop.area === "campus" ? "伊都キャンパス内" : "沿線バス停";
    sub.appendChild(areaText);
    titleWrap.append(h3, sub);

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

    const dirsWrap = document.createElement("div");
    dirsWrap.className = "directions-wrap";
    for (const d of dirs) {
      dirsWrap.appendChild(createDirectionBlock(stop.name, d.key, d.label, daySchedule, effectiveMinutes));
    }
    card.appendChild(dirsWrap);

    const details = document.createElement("details");
    details.className = "all-times-details";
    const summary = document.createElement("summary");
    summary.textContent = "このバス停の時刻表をすべて見る";
    details.appendChild(summary);

    details.addEventListener("toggle", () => {
      if (!details.open || details.dataset.rendered === "1") return;
      const grid = document.createElement("div");
      grid.className = "all-times-grid";
      for (const d of dirs) {
        const sec = document.createElement("div");
        const h5 = document.createElement("h4");
        h5.className = "dir-title";
        h5.textContent = d.label;
        sec.append(h5, createHourTable(daySchedule?.[d.key]?.byStop?.[stop.name], effectiveMinutes));
        grid.appendChild(sec);
      }
      details.appendChild(grid);
      details.dataset.rendered = "1";
    });

    card.appendChild(details);
    container.appendChild(card);
  }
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
    state.gpsError = "このブラウザはGPSに非対応です";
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
      renderControls();
      renderStops();
    },
    (err) => {
      state.gpsLoading = false;
      state.gpsError =
        err.code === 1 ? "位置情報の利用が拒否されました" : "現在地を取得できませんでした";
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
  document.getElementById("setting-limit").value = String(state.settings.limit);
  document.getElementById("setting-next-count").value = String(state.settings.nextCount);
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
  document.getElementById("gps-btn")?.addEventListener("click", () => {
    state.anchor = "gps";
    requestGps();
  });

  document.querySelectorAll("[data-day]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.dayOverride = btn.dataset.day;
      renderControls();
      renderStops();
    });
  });

  document.querySelectorAll("[data-dir]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.direction = btn.dataset.dir;
      renderControls();
      renderStops();
    });
  });

  document.querySelectorAll("[data-anchor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.anchor = btn.dataset.anchor;
      if (state.anchor === "gps" && !state.gps) {
        requestGps();
        return;
      }
      renderControls();
      renderStops();
    });
  });

  document.getElementById("stop-search")?.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderStops();
  });

  document.getElementById("reload-data-btn")?.addEventListener("click", async () => {
    await loadData(true);
    document.getElementById("update-banner").hidden = true;
    renderMeta();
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
      state.settings.limit = Number(document.getElementById("setting-limit").value);
      state.settings.nextCount = Number(document.getElementById("setting-next-count").value);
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
    renderStops();
  }, 30000);
}

if (typeof document !== "undefined") {
  init();
}
