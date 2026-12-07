(() => {
  const STORAGE_KEY = "roadguard_municipal_v1";
  const SEED = window.ROADGUARD_SEED;
  const STAGES = ["Reported", "Verified", "Dispatched", "In Progress", "Repaired"];
  const NEXT_ACTION = {
    Reported: { label: "Verify", next: "Verified" },
    Verified: { label: "Dispatch", next: "Dispatched" },
    Dispatched: { label: "Start Repair", next: "In Progress" },
    "In Progress": { label: "Mark Repaired", next: "Repaired" },
    Repaired: null
  };
  const SEV_COLORS = { Critical: "#ef4444", Moderate: "#f59e0b", Minor: "#38bdf8", Repaired: "#10b981" };

  const CLIENT_ID = (() => {
    let id = sessionStorage.getItem("rg_cmd_client_id");
    if (!id) {
      id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
      sessionStorage.setItem("rg_cmd_client_id", id);
    }
    return id;
  })();

  let state = loadState();
  let activeView = "overview";
  let mapFilter = "ALL";
  let showCrews = true;
  let woTab = "ALL";
  let alertFilter = "ALL";
  let streamTimer = null;
  let activeDrawerId = null;

  // Detection studio state
  let currentScene = null;
  let currentDetections = [];
  let selectedDetIdx = 0;
  let drawnBoxes = [];
  let inspectMediaKind = "image"; // "image" | "video"
  let showBoxes = true;
  let showGrid = false;
  let uploadedMediaUrl = null;
  let pendingBatchRows = [];

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.workOrders) && Array.isArray(parsed.alerts) && Array.isArray(parsed.crews)) {
          return parsed;
        }
      }
    } catch {}
    return {
      workOrders: clone(SEED.WORK_ORDERS),
      alerts: clone(SEED.ALERTS),
      crews: clone(SEED.CREWS)
    };
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (m) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[m]));
  }

  function fmtMoney(n) {
    return "$" + Number(n || 0).toLocaleString("en-US");
  }

  function fmtTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return iso;
    return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function statusClass(st) {
    return "st-" + st.replace(/\s+/g, "");
  }

  function showToast(title, detail, actionLabel, onAction, isCritical = false) {
    const stack = document.getElementById("toast-stack");
    const el = document.createElement("div");
    el.className = "toast";
    if (isCritical) el.style.borderLeftColor = "#ef4444";
    el.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:start;gap:8px;">
        <div>
          <strong>${esc(title)}</strong>
          <div style="color:#94a3b8;font-size:11.5px;margin-top:2px;">${esc(detail)}</div>
        </div>
        ${actionLabel ? `<span style="color:#38bdf8;font-size:11px;font-weight:700;white-space:nowrap;">${esc(actionLabel)}</span>` : ""}
      </div>`;
    if (onAction) el.addEventListener("click", () => { onAction(); el.remove(); });
    stack.appendChild(el);
    setTimeout(() => el.remove(), 5200);
  }

  // ---------- Navigation & View Switching ----------
  const VIEW_META = {
    overview: ["Executive Operations Overview", "Municipal road hazard telemetry, SLA tracking & field crew dispatch"],
    detect: ["AI Detection & Report Filing Studio", "Run server-side YOLOv8 surface analysis on road images, videos & batch logs"],
    orders: ["Work Order Ledger & Inspector", "Filter, sort, progress & export municipal road repair work orders"],
    alerts: ["Real-Time Alert Center & Crew Dispatch", "Triage incoming fleet/citizen hazard triggers & dispatch field units"],
    analytics: ["Budget & Pavement Analytics", "Citywide PCI health, 6-month throughput & district budget utilization"]
  };

  function switchView(view) {
    activeView = view;
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
    document.querySelectorAll(".nav-item").forEach((n) => n.classList.toggle("active", n.dataset.view === view));
    const [t, sub] = VIEW_META[view] || ["RoadGuard AI", ""];
    document.getElementById("view-title").textContent = t;
    document.getElementById("view-subtitle").textContent = sub;
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebar-backdrop").classList.remove("open");
    if (view === "detect") setTimeout(drawInspectCanvas, 40);
    renderAll();
  }

  document.querySelectorAll(".nav-item[data-view]").forEach((btn) => {
    btn.addEventListener("click", () => switchView(btn.dataset.view));
  });

  document.getElementById("menu-toggle-btn").addEventListener("click", () => {
    document.getElementById("sidebar").classList.toggle("open");
    document.getElementById("sidebar-backdrop").classList.toggle("open");
  });
  document.getElementById("sidebar-backdrop").addEventListener("click", () => {
    document.getElementById("sidebar").classList.remove("open");
    document.getElementById("sidebar-backdrop").classList.remove("open");
  });

  document.getElementById("reset-demo-btn").addEventListener("click", () => {
    localStorage.removeItem(STORAGE_KEY);
    state = loadState();
    saveState();
    renderAll();
    showToast("Demo Data Restored", "Initial municipal dataset, crews, and alerts restored.");
  });

  // ---------- Core Domain Mutations ----------
  function getDistrictByName(name) {
    return SEED.DISTRICTS.find((d) => d.name === name) || SEED.DISTRICTS[0];
  }

  function getDistrictCoords(districtName) {
    const d = getDistrictByName(districtName);
    const pts = d.mapPolygon.split(" ").map((p) => p.split(",").map(Number));
    const cx = Math.round(pts.reduce((a, b) => a + b[0], 0) / pts.length);
    const cy = Math.round(pts.reduce((a, b) => a + b[1], 0) / pts.length);
    return {
      mapX: Math.max(55, Math.min(945, cx + Math.round((Math.random() - 0.5) * 140))),
      mapY: Math.max(55, Math.min(425, cy + Math.round((Math.random() - 0.5) * 100)))
    };
  }

  function updateWorkOrderStatus(woId, newStatus) {
    const wo = state.workOrders.find((w) => w.id === woId);
    if (!wo || wo.status === newStatus) return;
    wo.status = newStatus;
    wo.updatedAt = new Date().toISOString();
    if (newStatus === "Repaired") {
      wo.slaHoursRemaining = 0;
      const crew = state.crews.find((c) => c.name === wo.assignedCrew);
      if (crew) {
        crew.weeklyCompleted += 1;
        const stillBusy = state.workOrders.some((o) => o.id !== wo.id && o.assignedCrew === crew.name && o.status !== "Repaired");
        if (!stillBusy) crew.status = "Available";
      }
    } else if (newStatus === "In Progress") {
      const crew = state.crews.find((c) => c.name === wo.assignedCrew);
      if (crew) crew.status = "On Site";
    }
    wo.audit.unshift({ ts: wo.updatedAt, text: `Lifecycle status updated to ${newStatus}.` });
    saveState();
    renderAll();
    if (activeDrawerId === woId) openDrawer(woId);
  }

  function assignCrewToWorkOrder(woId, crewName, viaAlertId = null) {
    const wo = state.workOrders.find((w) => w.id === woId);
    if (!wo) return;
    wo.assignedCrew = crewName;
    if (crewName !== "Unassigned" && (wo.status === "Reported" || wo.status === "Verified")) {
      wo.status = "Dispatched";
    }
    wo.updatedAt = new Date().toISOString();
    wo.audit.unshift({ ts: wo.updatedAt, text: `Assigned ${crewName} (${wo.status}).` });

    const crew = state.crews.find((c) => c.name === crewName);
    if (crew && wo.status !== "Repaired") {
      crew.status = wo.status === "In Progress" ? "On Site" : "En Route";
      crew.mapX = Math.max(45, Math.min(955, wo.mapX + 16));
      crew.mapY = Math.max(45, Math.min(435, wo.mapY - 12));
    }

    if (viaAlertId) {
      const al = state.alerts.find((a) => a.id === viaAlertId);
      if (al) al.acknowledged = true;
    }
    saveState();
    renderAll();
    if (activeDrawerId === woId) openDrawer(woId);
  }

  function simulateAlert(fromUserClick = true) {
    const dist = SEED.DISTRICTS[Math.floor(Math.random() * SEED.DISTRICTS.length)];
    const sources = ["Fleet Dashcam #18", "LiDAR Patrol #04", "Citizen Mobile AI", "Transit Bus Sensor"];
    const defects = [
      { type: "D40 · Wheel-Path Cavity", sev: "Critical", w: 92, d: 8.8, area: 0.54, cost: 520, method: "Full-Depth Infrared Asphalt Patch", img: "/demo/images/pothole_nh48_01.jpg" },
      { type: "D40 · Wet Crosswalk Crater", sev: "Critical", w: 78, d: 7.5, area: 0.41, cost: 430, method: "Pump-Dry & Hot-Mix Patch", img: "/demo/images/pothole_city_02.jpg" },
      { type: "D20 · Alligator Fatigue Mesh", sev: "Moderate", w: 145, d: 5.2, area: 1.75, cost: 710, method: "50mm Asphalt Milling & Overlay", img: "/demo/images/alligator_crack_02.jpg" }
    ];
    const pick = defects[Math.floor(Math.random() * defects.length)];
    const coords = getDistrictCoords(dist.name);
    const woNum = 2409 + state.workOrders.length;
    const woId = `WO-${woNum}`;
    const nowIso = new Date().toISOString();

    const newWo = {
      id: woId,
      corridor: dist.corridor,
      district: dist.name,
      lat: Number((28.45 + Math.random() * 0.25).toFixed(4)),
      lon: Number((77.02 + Math.random() * 0.25).toFixed(4)),
      mapX: coords.mapX,
      mapY: coords.mapY,
      damageType: pick.type,
      severity: pick.sev,
      status: "Reported",
      widthCm: pick.w,
      depthCm: pick.d,
      areaM2: pick.area,
      confidence: Number((72 + Math.random() * 21).toFixed(1)),
      estimatedCost: pick.cost,
      slaHoursRemaining: pick.sev === "Critical" ? 12.0 : 36.0,
      assignedCrew: "Unassigned",
      repairMethod: pick.method,
      imageUrl: pick.img,
      notes: `Live telemetry alert triggered on ${dist.corridor}.`,
      createdAt: nowIso,
      updatedAt: nowIso,
      audit: [{ ts: nowIso, text: `Auto-generated from real-time ${pick.sev} alert trigger.` }]
    };

    const newAlert = {
      id: `ALT-${905 + state.alerts.length}`,
      workOrderId: woId,
      source: sources[Math.floor(Math.random() * sources.length)],
      corridor: dist.corridor,
      district: dist.name,
      severity: pick.sev,
      message: `${pick.type} (${pick.w}cm × ${pick.d}cm) detected along ${dist.corridor}.`,
      acknowledged: false,
      createdAt: nowIso
    };

    state.workOrders.unshift(newWo);
    state.alerts.unshift(newAlert);
    saveState();
    renderAll();

    showToast(
      `Incoming ${pick.sev} Alert (${woId})`,
      `${dist.corridor} · ${dist.name}`,
      fromUserClick ? "Inspect →" : "Open Console →",
      () => (fromUserClick ? openDrawer(woId) : switchView("alerts")),
      pick.sev === "Critical"
    );
  }

  // ---------- 1. Executive Operations Overview ----------
  function renderOverview() {
    const openOrders = state.workOrders.filter((w) => w.status !== "Repaired");
    const critOpen = openOrders.filter((w) => w.severity === "Critical");
    const repaired = state.workOrders.filter((w) => w.status === "Repaired");
    const unackAlerts = state.alerts.filter((a) => !a.acknowledged);
    const readyCrews = state.crews.filter((c) => c.status === "Available");
    const backlogCost = openOrders.reduce((s, w) => s + Number(w.estimatedCost || 0), 0);
    const cityPci = Math.round(SEED.DISTRICTS.reduce((s, d) => s + d.pci, 0) / SEED.DISTRICTS.length);

    document.getElementById("kpi-open-hazards").textContent = String(openOrders.length);
    document.getElementById("kpi-crit-tag").textContent = `${critOpen.length} Critical`;
    document.getElementById("kpi-repaired-total").textContent = String(repaired.length);
    document.getElementById("kpi-total-filed").textContent = `${state.workOrders.length} total filed`;
    document.getElementById("kpi-unack-alerts").textContent = String(unackAlerts.length);
    document.getElementById("kpi-crew-ready").textContent = `${readyCrews.length} / ${state.crews.length} Ready`;
    document.getElementById("kpi-backlog-cost").textContent = fmtMoney(backlogCost);
    document.getElementById("kpi-city-pci").textContent = String(cityPci);

    document.getElementById("nav-open-badge").textContent = String(openOrders.length);
    document.getElementById("nav-orders-badge").textContent = String(state.workOrders.length);
    document.getElementById("nav-alerts-badge").textContent = String(unackAlerts.length);

    renderSectorMap();

    // Priority Alerts Panel
    const prioEl = document.getElementById("ov-priority-alerts");
    const topAlerts = state.alerts.slice(0, 5);
    prioEl.innerHTML = topAlerts.length
      ? topAlerts.map((a) => `
        <div class="alert-card ${a.acknowledged ? "" : "unread"}" style="cursor:pointer;" data-open-wo="${esc(a.workOrderId)}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span class="pill sev-${esc(a.severity)}">${esc(a.severity)}</span>
            <span style="font-size:11px;color:var(--muted);">${esc(a.source)} · ${fmtTime(a.createdAt)}</span>
          </div>
          <div style="font-size:12.5px;font-weight:600;">${esc(a.corridor)} <span style="color:var(--muted);font-weight:400;">(${esc(a.district)})</span></div>
          <div style="font-size:12px;color:var(--muted);">${esc(a.message)}</div>
        </div>`).join("")
      : `<p style="font-size:12.5px;color:var(--muted);">No priority alerts.</p>`;

    // Active Dispatch Queue
    const queue = openOrders.slice(0, 6);
    document.getElementById("ov-dispatch-tbody").innerHTML = queue.length
      ? queue.map((w) => `
        <tr class="clickable-row" data-open-wo="${esc(w.id)}">
          <td><strong>${esc(w.id)}</strong></td>
          <td>${esc(w.corridor)}</td>
          <td>${esc(w.district)}</td>
          <td><span class="pill sev-${esc(w.severity)}">${esc(w.severity)}</span></td>
          <td class="num">${w.widthCm} × ${w.depthCm} cm</td>
          <td class="num">${w.slaHoursRemaining} hrs</td>
          <td>${esc(w.assignedCrew)}</td>
          <td><span class="pill ${statusClass(w.status)}">${esc(w.status)}</span></td>
        </tr>`).join("")
      : `<tr><td colspan="8" style="color:var(--muted);text-align:center;">All road hazards resolved.</td></tr>`;
  }

  function renderSectorMap() {
    const svg = document.getElementById("sector-svg");
    const tooltip = document.getElementById("map-tooltip");

    const districtHtml = SEED.DISTRICTS.map((d) => `
      <polygon points="${d.mapPolygon}" fill="rgba(20, 32, 56, 0.72)" stroke="rgba(148,163,184,0.22)" stroke-width="1.5"></polygon>
      <text x="${d.labelPos.x}" y="${d.labelPos.y}" fill="rgba(148,163,184,0.55)" font-size="13" font-weight="700" text-anchor="middle">${esc(d.short.toUpperCase())}</text>
      <text x="${d.labelPos.x}" y="${d.labelPos.y + 16}" fill="rgba(56,189,248,0.55)" font-size="11" text-anchor="middle">PCI ${d.pci}</text>
    `).join("");

    const corridorHtml = SEED.CORRIDORS.map((c) => `
      <path d="${c.path}" fill="none" stroke="rgba(59,130,246,0.34)" stroke-width="5" stroke-linecap="round"></path>
      <path d="${c.path}" fill="none" stroke="rgba(148,163,184,0.38)" stroke-width="1" stroke-dasharray="6 6"></path>
    `).join("");

    const filteredOrders = state.workOrders.filter((w) => {
      if (mapFilter === "OPEN") return w.status !== "Repaired";
      if (mapFilter === "CRITICAL") return w.severity === "Critical" && w.status !== "Repaired";
      return true;
    });

    const pinsHtml = filteredOrders.map((w) => {
      const color = w.status === "Repaired" ? SEV_COLORS.Repaired : (SEV_COLORS[w.severity] || "#38bdf8");
      const ring = w.severity === "Critical" && w.status !== "Repaired"
        ? `<circle cx="${w.mapX}" cy="${w.mapY}" r="14" fill="none" stroke="${color}" stroke-opacity="0.45" stroke-width="2"></circle>`
        : "";
      return `
        <g class="map-pin" data-pin-wo="${esc(w.id)}">
          ${ring}
          <circle cx="${w.mapX}" cy="${w.mapY}" r="7.5" fill="${color}" stroke="#060a13" stroke-width="2"></circle>
        </g>`;
    }).join("");

    const crewsHtml = showCrews
      ? state.crews.map((c) => `
        <g class="map-pin" data-crew-id="${esc(c.id)}">
          <polygon points="${c.mapX},${c.mapY - 10} ${c.mapX - 9},${c.mapY + 8} ${c.mapX + 9},${c.mapY + 8}" fill="#a855f7" stroke="#f8fafc" stroke-width="1.5"></polygon>
          <text x="${c.mapX}" y="${c.mapY + 20}" fill="#e9d5ff" font-size="10" font-weight="700" text-anchor="middle">${esc(c.name.replace("Crew ", ""))}</text>
        </g>`).join("")
      : "";

    svg.innerHTML = `
      <defs>
        <pattern id="grid40" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(148,163,184,0.06)" stroke-width="1"/>
        </pattern>
      </defs>
      <rect width="1000" height="480" fill="url(#grid40)"/>
      ${districtHtml}
      ${corridorHtml}
      ${pinsHtml}
      ${crewsHtml}`;

    svg.querySelectorAll("[data-pin-wo]").forEach((g) => {
      const wo = state.workOrders.find((w) => w.id === g.dataset.pinWo);
      if (!wo) return;
      g.addEventListener("mouseenter", (e) => {
        const rect = svg.getBoundingClientRect();
        tooltip.style.display = "block";
        tooltip.style.left = Math.min(rect.width - 230, Math.max(10, e.clientX - rect.left + 12)) + "px";
        tooltip.style.top = Math.min(rect.height - 95, Math.max(10, e.clientY - rect.top - 10)) + "px";
        tooltip.innerHTML = `
          <strong>${esc(wo.id)} · ${esc(wo.severity)}</strong>
          <div style="color:#cbd5e1;">${esc(wo.corridor)} (${esc(wo.district)})</div>
          <div style="color:#94a3b8;font-size:11px;margin-top:2px;">GPS: ${wo.lat.toFixed(4)}, ${wo.lon.toFixed(4)} · ${esc(wo.status)}</div>`;
      });
      g.addEventListener("mouseleave", () => { tooltip.style.display = "none"; });
      g.addEventListener("click", () => openDrawer(wo.id));
    });

    svg.querySelectorAll("[data-crew-id]").forEach((g) => {
      const c = state.crews.find((cr) => cr.id === g.dataset.crewId);
      if (!c) return;
      g.addEventListener("mouseenter", (e) => {
        const rect = svg.getBoundingClientRect();
        tooltip.style.display = "block";
        tooltip.style.left = Math.min(rect.width - 230, Math.max(10, e.clientX - rect.left + 12)) + "px";
        tooltip.style.top = Math.min(rect.height - 85, Math.max(10, e.clientY - rect.top - 10)) + "px";
        tooltip.innerHTML = `<strong>${esc(c.name)} (${esc(c.unitCode)})</strong><div style="color:#cbd5e1;">${esc(c.equipment)} · ${esc(c.status)}</div><div style="color:#94a3b8;font-size:11px;">${esc(c.district)}</div>`;
      });
      g.addEventListener("mouseleave", () => { tooltip.style.display = "none"; });
    });
  }

  document.getElementById("map-filter-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-map-filter]");
    if (!btn) return;
    mapFilter = btn.dataset.mapFilter;
    document.querySelectorAll("[data-map-filter]").forEach((b) => b.classList.toggle("active", b.dataset.mapFilter === mapFilter));
    renderSectorMap();
  });

  document.getElementById("toggle-crews-chk").addEventListener("change", (e) => {
    showCrews = e.target.checked;
    renderSectorMap();
  });

  // ---------- 2. AI Detection & Report Filing Studio ----------
  function initDetectStudio() {
    const demoGrid = document.getElementById("built-in-demos");
    demoGrid.innerHTML = SEED.DEMOS.map((d) => `
      <button type="button" class="demo-scene-card" data-demo-id="${esc(d.id)}">
        <img src="${esc(d.imageUrl)}" alt="${esc(d.title)}" />
        <div class="meta">
          <strong>${esc(d.title)}</strong>
          <span>${esc(d.subtitle)}</span>
        </div>
      </button>`).join("");

    demoGrid.addEventListener("click", (e) => {
      const card = e.target.closest("[data-demo-id]");
      if (!card) return;
      const demo = SEED.DEMOS.find((d) => d.id === card.dataset.demoId);
      if (demo) loadBuiltInDemo(demo);
    });

    const distSel = document.getElementById("file-district");
    const woDistFilter = document.getElementById("wo-district-filter");
    distSel.innerHTML = SEED.DISTRICTS.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join("");
    woDistFilter.innerHTML = `<option value="ALL">All Districts</option>` + SEED.DISTRICTS.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join("");

    loadBuiltInDemo(SEED.DEMOS[0]);
  }

  function loadBuiltInDemo(demo) {
    currentScene = clone(demo);
    inspectMediaKind = "image";
    document.querySelectorAll(".demo-scene-card").forEach((c) => c.classList.toggle("active", c.dataset.demoId === demo.id));

    const img = document.getElementById("inspect-img");
    const vid = document.getElementById("inspect-video");
    vid.pause();
    vid.classList.remove("visible");
    document.getElementById("video-controls").classList.remove("visible");

    img.onload = () => {
      img.classList.add("visible");
      applyAnalysisResult({
        title: demo.title,
        pci_score: demo.pciScore,
        pavement_context: demo.pavementContext,
        recommended_repair: demo.recommendedRepair,
        detections: demo.detections,
        corridor: demo.corridor,
        district: demo.district,
        lat: demo.lat,
        lon: demo.lon
      });
    };
    img.src = demo.imageUrl;
  }

  function loadVideoScene(videoMeta) {
    inspectMediaKind = "video";
    currentScene = {
      id: videoMeta.id,
      title: videoMeta.title,
      corridor: videoMeta.corridor,
      district: videoMeta.district,
      lat: videoMeta.lat,
      lon: videoMeta.lon
    };
    document.querySelectorAll(".demo-scene-card").forEach((c) => c.classList.remove("active"));

    const img = document.getElementById("inspect-img");
    const vid = document.getElementById("inspect-video");
    img.classList.remove("visible");
    vid.classList.add("visible");
    document.getElementById("video-controls").classList.add("visible");
    vid.src = videoMeta.url;
    vid.play().catch(() => {});

    document.getElementById("inspect-scene-title").textContent = videoMeta.title;
    document.getElementById("inspect-scene-context").textContent = `${videoMeta.corridor} · ${videoMeta.district} · Scrub & click Capture Frame & Scan`;
    currentDetections = [];
    drawInspectCanvas();
    renderDefectsTable();
    prefillFilingForm({
      corridor: videoMeta.corridor,
      district: videoMeta.district,
      lat: videoMeta.lat,
      lon: videoMeta.lon,
      severity: "Moderate",
      cost: 350,
      repair: "Full-Depth Infrared Asphalt Patch",
      notes: `Video dashcam inspection on ${videoMeta.corridor}.`
    });
  }

  function applyAnalysisResult(res) {
    currentDetections = res.detections || [];
    selectedDetIdx = 0;

    const totalCost = res.total_estimated_cost ?? currentDetections.reduce((s, d) => s + Number(d.estimated_cost || 0), 0);
    document.getElementById("inspect-scene-title").textContent = res.title || currentScene?.title || "Road Surface Inspection";
    document.getElementById("inspect-scene-context").textContent = res.pavement_context || "Bituminous Asphalt";
    document.getElementById("scan-pci").textContent = String(res.pci_score ?? 88);
    document.getElementById("scan-defect-count").textContent = String(currentDetections.length);
    document.getElementById("scan-total-cost").textContent = fmtMoney(totalCost);
    document.getElementById("scan-rec-repair").textContent = res.recommended_repair || "Standard Maintenance";

    drawInspectCanvas();
    renderDefectsTable();

    const top = currentDetections[0];
    prefillFilingForm({
      corridor: res.corridor || currentScene?.corridor || "NH-48 Arterial",
      district: res.district || currentScene?.district || "Northgate District",
      lat: res.lat ?? currentScene?.lat ?? 28.4595,
      lon: res.lon ?? currentScene?.lon ?? 77.0266,
      severity: top ? top.severity : "Minor",
      cost: totalCost || 180,
      repair: res.recommended_repair || (top ? top.repair_method : "QA Inspection Cleared"),
      notes: top ? `${currentDetections.length} defect(s) detected (${top.width_cm}×${top.depth_cm} cm). ${top.engineering_notes}` : "Post-repair QA surface verified; no structural cavities found."
    });
  }

  function prefillFilingForm(data) {
    document.getElementById("file-corridor").value = data.corridor;
    document.getElementById("file-district").value = data.district;
    document.getElementById("file-severity").value = data.severity;
    document.getElementById("file-lat").value = Number(data.lat).toFixed(4);
    document.getElementById("file-lon").value = Number(data.lon).toFixed(4);
    document.getElementById("file-cost").value = data.cost;
    document.getElementById("file-repair-method").value = data.repair;
    document.getElementById("file-notes").value = data.notes;
  }

  function getInspectMediaBounds() {
    const canvas = document.getElementById("inspect-canvas");
    const el = inspectMediaKind === "video" ? document.getElementById("inspect-video") : document.getElementById("inspect-img");
    const mw = inspectMediaKind === "video" ? el.videoWidth : el.naturalWidth;
    const mh = inspectMediaKind === "video" ? el.videoHeight : el.naturalHeight;
    if (!mw || !mh) return null;
    const cw = canvas.clientWidth || 800;
    const ch = canvas.clientHeight || 450;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    const fitScale = Math.min(cw / mw, ch / mh);
    const dw = mw * fitScale;
    const dh = mh * fitScale;
    const offX = (cw - dw) / 2;
    const offY = (ch - dh) / 2;
    return { canvas, el, mw, mh, cw, ch, dw, dh, offX, offY };
  }

  function drawInspectCanvas() {
    const canvas = document.getElementById("inspect-canvas");
    const ctx = canvas.getContext("2d");
    const b = getInspectMediaBounds();
    if (!b) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    ctx.clearRect(0, 0, b.cw, b.ch);
    drawnBoxes = [];

    if (showGrid) {
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.24)";
      ctx.lineWidth = 1;
      for (let gx = b.offX; gx <= b.offX + b.dw; gx += 48) {
        ctx.beginPath(); ctx.moveTo(gx, b.offY); ctx.lineTo(gx, b.offY + b.dh); ctx.stroke();
      }
      for (let gy = b.offY; gy <= b.offY + b.dh; gy += 48) {
        ctx.beginPath(); ctx.moveTo(b.offX, gy); ctx.lineTo(b.offX + b.dw, gy); ctx.stroke();
      }
      ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
      ctx.fillRect(b.offX + 10, b.offY + b.dh - 26, 118, 18);
      ctx.fillStyle = "#38bdf8";
      ctx.font = "600 10px Inter, sans-serif";
      ctx.fillText("GRID: 1.0m SCALE", b.offX + 16, b.offY + b.dh - 13);
      ctx.restore();
    }

    if (!showBoxes) return;

    ctx.font = "700 12px Inter, system-ui, sans-serif";
    currentDetections.forEach((d, idx) => {
      const rx = b.offX + d.bbox.x1 * b.dw;
      const ry = b.offY + d.bbox.y1 * b.dh;
      const rw = Math.max(12, (d.bbox.x2 - d.bbox.x1) * b.dw);
      const rh = Math.max(12, (d.bbox.y2 - d.bbox.y1) * b.dh);
      const isSel = idx === selectedDetIdx;
      const color = SEV_COLORS[d.severity] || "#38bdf8";

      drawnBoxes.push({ idx, x1: rx, y1: ry, x2: rx + rw, y2: ry + rh });

      ctx.save();
      ctx.strokeStyle = isSel ? "#ffffff" : color;
      ctx.lineWidth = isSel ? 3 : 2;
      ctx.strokeRect(rx, ry, rw, rh);
      if (isSel) {
        ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
        ctx.fillRect(rx, ry, rw, rh);
      }

      // Corner alignment reticles
      const rLen = Math.min(12, rw / 3, rh / 3);
      ctx.strokeStyle = color;
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(rx, ry + rLen); ctx.lineTo(rx, ry); ctx.lineTo(rx + rLen, ry);
      ctx.moveTo(rx + rw - rLen, ry); ctx.lineTo(rx + rw, ry); ctx.lineTo(rx + rw, ry + rLen);
      ctx.moveTo(rx, ry + rh - rLen); ctx.lineTo(rx, ry + rh); ctx.lineTo(rx + rLen, ry + rh);
      ctx.moveTo(rx + rw - rLen, ry + rh); ctx.lineTo(rx + rw, ry + rh); ctx.lineTo(rx + rw, ry + rh - rLen);
      ctx.stroke();

      const tag = `${d.class_code} ${d.severity} · ${d.confidence}%`;
      const tw = ctx.measureText(tag).width + 12;
      const ly = Math.max(2, ry - 22);
      ctx.fillStyle = color;
      ctx.fillRect(rx, ly, tw, 20);
      ctx.fillStyle = "#060a13";
      ctx.fillText(tag, rx + 6, ly + 14);
      ctx.restore();
    });
  }

  function renderDefectsTable() {
    const tbody = document.getElementById("defects-tbody");
    if (!currentDetections.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="color:#6ee7b7;text-align:center;">No surface defects detected — pavement surface passed QA threshold.</td></tr>`;
      return;
    }
    tbody.innerHTML = currentDetections.map((d, idx) => `
      <tr class="clickable-row" data-sel-det="${idx}" style="${idx === selectedDetIdx ? "background:rgba(56,189,248,0.12);" : ""}">
        <td><strong>${esc(d.class_code)}</strong> · ${esc(d.label)}</td>
        <td><span class="pill sev-${esc(d.severity)}">${esc(d.severity)}</span></td>
        <td class="num">${d.width_cm} cm</td>
        <td class="num">${d.depth_cm} cm</td>
        <td class="num">${d.area_m2} m²</td>
        <td class="num">${d.confidence}%</td>
        <td class="num">${fmtMoney(d.estimated_cost)}</td>
        <td style="color:var(--muted);max-width:230px;">${esc(d.engineering_notes)}</td>
      </tr>`).join("");
  }

  document.getElementById("defects-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("[data-sel-det]");
    if (!row) return;
    selectedDetIdx = Number(row.dataset.selDet);
    drawInspectCanvas();
    renderDefectsTable();
  });

  document.getElementById("inspect-canvas").addEventListener("click", (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hit = drawnBoxes.find((b) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2);
    if (hit) {
      selectedDetIdx = hit.idx;
      drawInspectCanvas();
      renderDefectsTable();
    }
  });

  document.getElementById("toggle-boxes-chk").addEventListener("change", (e) => { showBoxes = e.target.checked; drawInspectCanvas(); });
  document.getElementById("toggle-grid-chk").addEventListener("change", (e) => { showGrid = e.target.checked; drawInspectCanvas(); });
  window.addEventListener("resize", () => { if (activeView === "detect") drawInspectCanvas(); });

  async function scanImageBlobOnServer(blob, metaTitle) {
    const btn = document.getElementById("rescan-server-btn");
    btn.disabled = true;
    btn.textContent = "Scanning...";
    try {
      const form = new FormData();
      form.append("image", blob, "frame.jpg");
      const res = await fetch("/api/detect", { method: "POST", body: form });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      applyAnalysisResult({ ...data, title: metaTitle });
      showToast("AI Surface Scan Complete", `${data.detections.length} defect(s) detected · PCI ${data.pci_score}`);
    } catch (err) {
      showToast("AI Scan Error", err.message, null, null, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Re-Scan with Live AI";
    }
  }

  async function captureCurrentMediaBlob(includeAnnotations = false) {
    const b = getInspectMediaBounds();
    if (!b) return null;
    const off = document.createElement("canvas");
    off.width = b.mw;
    off.height = b.mh;
    const octx = off.getContext("2d");
    octx.drawImage(b.el, 0, 0, b.mw, b.mh);
    if (includeAnnotations && currentDetections.length) {
      octx.lineWidth = Math.max(3, Math.round(b.mw / 220));
      octx.font = `bold ${Math.max(14, Math.round(b.mw / 45))}px sans-serif`;
      currentDetections.forEach((d) => {
        const color = SEV_COLORS[d.severity] || "#38bdf8";
        const x1 = d.bbox.x1 * b.mw, y1 = d.bbox.y1 * b.mh;
        const w = (d.bbox.x2 - d.bbox.x1) * b.mw, h = (d.bbox.y2 - d.bbox.y1) * b.mh;
        octx.strokeStyle = color;
        octx.strokeRect(x1, y1, w, h);
        octx.fillStyle = color;
        octx.fillRect(x1, Math.max(0, y1 - 22), 140, 22);
        octx.fillStyle = "#000";
        octx.fillText(`${d.class_code} ${d.confidence}%`, x1 + 5, Math.max(16, y1 - 6));
      });
    }
    return new Promise((res) => off.toBlob(res, "image/jpeg", 0.86));
  }

  document.getElementById("rescan-server-btn").addEventListener("click", async () => {
    const blob = await captureCurrentMediaBlob(false);
    if (blob) await scanImageBlobOnServer(blob, currentScene?.title || "Live AI Re-Scan");
  });

  document.getElementById("capture-scan-btn").addEventListener("click", async () => {
    const vid = document.getElementById("inspect-video");
    vid.pause();
    const blob = await captureCurrentMediaBlob(false);
    if (blob) await scanImageBlobOnServer(blob, `${currentScene?.title || "Dashcam"} @ ${vid.currentTime.toFixed(1)}s`);
  });

  document.getElementById("load-vid-1-btn").addEventListener("click", () => loadVideoScene(SEED.EXTRA_MEDIA.videos[0]));
  document.getElementById("load-vid-2-btn").addEventListener("click", () => loadVideoScene(SEED.EXTRA_MEDIA.videos[1]));

  // Multi-format intake (Image / Video / Batch CSV & JSON)
  function handleMediaFile(file) {
    if (!file) return;
    const ext = file.name.split(".").pop().toLowerCase();
    if (ext === "csv" || ext === "json") {
      handleBatchFile(file);
      return;
    }
    if (uploadedMediaUrl) URL.revokeObjectURL(uploadedMediaUrl);
    uploadedMediaUrl = URL.createObjectURL(file);

    if (file.type.startsWith("video/") || ext === "mp4" || ext === "webm") {
      loadVideoScene({
        id: "upload-vid",
        title: file.name,
        url: uploadedMediaUrl,
        corridor: "Uploaded Dashcam Feed",
        district: "Central Core",
        lat: 28.5494,
        lon: 77.2001
      });
    } else {
      inspectMediaKind = "image";
      currentScene = { id: "upload-img", title: file.name, corridor: "Uploaded Inspection Photo", district: "Central Core", lat: 28.5494, lon: 77.2001 };
      document.querySelectorAll(".demo-scene-card").forEach((c) => c.classList.remove("active"));
      const img = document.getElementById("inspect-img");
      const vid = document.getElementById("inspect-video");
      vid.pause();
      vid.classList.remove("visible");
      document.getElementById("video-controls").classList.remove("visible");
      img.onload = async () => {
        img.classList.add("visible");
        await scanImageBlobOnServer(file, file.name);
      };
      img.src = uploadedMediaUrl;
    }
  }

  function parseCsv(text) {
    const lines = text.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const cols = line.split(",").map((c) => c.trim());
      const obj = {};
      headers.forEach((h, i) => { obj[h] = cols[i] ?? ""; });
      return obj;
    });
  }

  function handleBatchFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || "");
        const rows = file.name.toLowerCase().endsWith(".json") ? JSON.parse(text) : parseCsv(text);
        if (!Array.isArray(rows) || !rows.length) throw new Error("No valid rows found in batch file.");
        pendingBatchRows = rows.map((r) => ({
          corridor: r.corridor || "NH-48 Arterial",
          district: SEED.DISTRICTS.some((d) => d.name === r.district) ? r.district : "Central Core",
          damageType: r.damage_type || "D40 · Pothole Cavity",
          severity: ["Critical", "Moderate", "Minor"].includes(r.severity) ? r.severity : "Moderate",
          widthCm: Number(r.width_cm) || 75,
          depthCm: Number(r.depth_cm) || 6.0,
          areaM2: Number(r.area_m2) || 0.45,
          estimatedCost: Number(r.estimated_cost) || 320,
          lat: Number(r.lat) || 28.55,
          lon: Number(r.lon) || 77.20,
          notes: r.notes || `Imported from ${file.name}`
        }));

        document.getElementById("batch-preview-summary").textContent = `Parsed ${pendingBatchRows.length} hazard record(s) from ${file.name}. Confirm to bulk-import into the Work Order Ledger.`;
        document.getElementById("batch-preview-tbody").innerHTML = pendingBatchRows.map((r) => `
          <tr>
            <td>${esc(r.corridor)}</td>
            <td>${esc(r.district)}</td>
            <td>${esc(r.damageType)}</td>
            <td><span class="pill sev-${esc(r.severity)}">${esc(r.severity)}</span></td>
            <td class="num">${r.widthCm} × ${r.depthCm} cm</td>
            <td class="num">${fmtMoney(r.estimatedCost)}</td>
          </tr>`).join("");
        document.getElementById("batch-modal").classList.add("open");
      } catch (err) {
        showToast("Batch Parse Error", err.message, null, null, true);
      }
    };
    reader.readAsText(file);
  }

  document.getElementById("batch-confirm-btn").addEventListener("click", () => {
    const nowIso = new Date().toISOString();
    pendingBatchRows.forEach((r) => {
      const coords = getDistrictCoords(r.district);
      const woId = `WO-${2409 + state.workOrders.length}`;
      state.workOrders.unshift({
        id: woId,
        corridor: r.corridor,
        district: r.district,
        lat: r.lat,
        lon: r.lon,
        mapX: coords.mapX,
        mapY: coords.mapY,
        damageType: r.damageType,
        severity: r.severity,
        status: "Reported",
        widthCm: r.widthCm,
        depthCm: r.depthCm,
        areaM2: r.areaM2,
        confidence: 88.0,
        estimatedCost: r.estimatedCost,
        slaHoursRemaining: r.severity === "Critical" ? 16 : 36,
        assignedCrew: "Unassigned",
        repairMethod: "Full-Depth Infrared Asphalt Patch",
        imageUrl: "/demo/images/pothole_nh48_01.jpg",
        notes: r.notes,
        createdAt: nowIso,
        updatedAt: nowIso,
        audit: [{ ts: nowIso, text: "Bulk-imported via Batch Inspection Ledger." }]
      });
    });
    saveState();
    document.getElementById("batch-modal").classList.remove("open");
    showToast("Batch Import Complete", `${pendingBatchRows.length} work order(s) added to ledger.`);
    pendingBatchRows = [];
    renderAll();
    switchView("orders");
  });

  document.getElementById("batch-cancel-btn").addEventListener("click", () => {
    document.getElementById("batch-modal").classList.remove("open");
  });

  document.getElementById("download-sample-csv-btn").addEventListener("click", () => {
    const blob = new Blob([SEED.SAMPLE_CSV], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "roadguard_sample_batch.csv";
    a.click();
  });

  const dropzone = document.getElementById("dropzone");
  dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("dragover"); });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("dragover");
    if (e.dataTransfer.files[0]) handleMediaFile(e.dataTransfer.files[0]);
  });
  document.getElementById("media-intake-input").addEventListener("change", (e) => handleMediaFile(e.target.files[0]));
  document.getElementById("batch-intake-input").addEventListener("change", (e) => handleMediaFile(e.target.files[0]));

  // Work Order Filing Form Submission
  document.getElementById("filing-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const corridor = document.getElementById("file-corridor").value.trim();
    const district = document.getElementById("file-district").value;
    const severity = document.getElementById("file-severity").value;
    const lat = Number(document.getElementById("file-lat").value);
    const lon = Number(document.getElementById("file-lon").value);
    const cost = Number(document.getElementById("file-cost").value) || 250;
    const crew = document.getElementById("file-crew").value;
    const repairMethod = document.getElementById("file-repair-method").value.trim() || "Infrared Asphalt Patch";
    const notes = document.getElementById("file-notes").value.trim();

    const top = currentDetections[selectedDetIdx] || currentDetections[0];
    const nowIso = new Date().toISOString();
    const woId = `WO-${2409 + state.workOrders.length}`;
    const coords = getDistrictCoords(district);

    // Also upload annotated evidence snapshot to FastAPI /api/reports so Total Report Files updates live
    let uploadedImageUrl = currentScene?.imageUrl || "/demo/images/pothole_nh48_01.jpg";
    try {
      const blob = await captureCurrentMediaBlob(true);
      if (blob) {
        const form = new FormData();
        form.append("lat", String(lat));
        form.append("lon", String(lon));
        form.append("damage_type", top?.class_code || "D40");
        form.append("confidence", String((top?.confidence || 75) / 100));
        form.append("bumped", severity === "Critical" ? "true" : "false");
        form.append("image", blob, `${woId}.jpg`);
        const resp = await fetch("/api/reports", { method: "POST", body: form });
        if (resp.ok) {
          const rdata = await resp.json();
          if (rdata.incident?.image_path) uploadedImageUrl = rdata.incident.image_path;
        }
      }
    } catch {}

    const initStatus = crew !== "Unassigned" ? "Dispatched" : "Reported";
    const newWo = {
      id: woId,
      corridor,
      district,
      lat,
      lon,
      mapX: coords.mapX,
      mapY: coords.mapY,
      damageType: top ? `${top.class_code} · ${top.label}` : "D40 · Surface Hazard",
      severity,
      status: initStatus,
      widthCm: top ? top.width_cm : 68,
      depthCm: top ? top.depth_cm : 6.2,
      areaM2: top ? top.area_m2 : 0.42,
      confidence: top ? top.confidence : 82.0,
      estimatedCost: cost,
      slaHoursRemaining: severity === "Critical" ? 18.0 : 42.0,
      assignedCrew: crew,
      repairMethod,
      imageUrl: uploadedImageUrl,
      notes,
      createdAt: nowIso,
      updatedAt: nowIso,
      audit: [
        { ts: nowIso, text: `Filed via AI Detection Studio (${initStatus}).` }
      ]
    };

    if (crew !== "Unassigned") {
      const cObj = state.crews.find((c) => c.name === crew);
      if (cObj) cObj.status = "En Route";
      newWo.audit.unshift({ ts: nowIso, text: `Immediately dispatched ${crew}.` });
    }

    state.workOrders.unshift(newWo);

    if (severity === "Critical") {
      state.alerts.unshift({
        id: `ALT-${905 + state.alerts.length}`,
        workOrderId: woId,
        source: "AI Detection Studio",
        corridor,
        district,
        severity: "Critical",
        message: `Critical hazard filed (${newWo.widthCm}×${newWo.depthCm} cm) — ${repairMethod}.`,
        acknowledged: false,
        createdAt: nowIso
      });
    }

    saveState();
    renderAll();
    refreshServerStats();
    showToast(`Work Order Filed (${woId})`, `${corridor} · ${district} (${initStatus})`, "Inspect →", () => openDrawer(woId), severity === "Critical");
  });

  // ---------- 3. Work Order Ledger & Inspector Drawer ----------
  function getFilteredWorkOrders() {
    const q = document.getElementById("wo-search").value.trim().toLowerCase();
    const dist = document.getElementById("wo-district-filter").value;
    const sortBy = document.getElementById("wo-sort").value;

    let list = state.workOrders.filter((w) => {
      if (woTab === "OPEN" && w.status === "Repaired") return false;
      if (woTab === "CRITICAL" && (w.severity !== "Critical" || w.status === "Repaired")) return false;
      if (woTab === "REPAIRED" && w.status !== "Repaired") return false;
      if (dist !== "ALL" && w.district !== dist) return false;
      if (q) {
        const hay = `${w.id} ${w.corridor} ${w.district} ${w.repairMethod} ${w.damageType}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === "depth") list.sort((a, b) => b.depthCm - a.depthCm);
    else if (sortBy === "cost") list.sort((a, b) => b.estimatedCost - a.estimatedCost);
    else list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    return list;
  }

  function renderWorkOrders() {
    const list = getFilteredWorkOrders();
    const tbody = document.getElementById("wo-ledger-tbody");
    tbody.innerHTML = list.length
      ? list.map((w) => {
          const act = NEXT_ACTION[w.status];
          return `
            <tr class="clickable-row" data-open-wo="${esc(w.id)}">
              <td><strong>${esc(w.id)}</strong></td>
              <td><strong>${esc(w.corridor)}</strong><div style="font-size:11px;color:var(--muted);">${esc(w.district)}</div></td>
              <td>${esc(w.damageType)}</td>
              <td><span class="pill sev-${esc(w.severity)}">${esc(w.severity)}</span></td>
              <td class="num">${w.widthCm} × ${w.depthCm} cm</td>
              <td class="num">${w.areaM2} m²</td>
              <td class="num">${fmtMoney(w.estimatedCost)}</td>
              <td><span class="pill ${statusClass(w.status)}">${esc(w.status)}</span></td>
              <td>${esc(w.assignedCrew)}</td>
              <td>
                ${act ? `<button type="button" class="btn btn-sm btn-primary" data-advance-wo="${esc(w.id)}" data-next-st="${esc(act.next)}">${esc(act.label)}</button>` : `<span style="font-size:11px;color:#6ee7b7;">Closed</span>`}
              </td>
            </tr>`;
        }).join("")
      : `<tr><td colspan="10" style="text-align:center;color:var(--muted);">No work orders match the active filters.</td></tr>`;
  }

  document.getElementById("wo-status-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-wo-tab]");
    if (!btn) return;
    woTab = btn.dataset.woTab;
    document.querySelectorAll("[data-wo-tab]").forEach((b) => b.classList.toggle("active", b.dataset.woTab === woTab));
    renderWorkOrders();
  });

  ["wo-search", "wo-district-filter", "wo-sort"].forEach((id) => {
    document.getElementById(id).addEventListener("input", renderWorkOrders);
    document.getElementById(id).addEventListener("change", renderWorkOrders);
  });

  document.getElementById("export-csv-btn").addEventListener("click", () => {
    const list = getFilteredWorkOrders();
    const header = "id,corridor,district,damage_type,severity,status,width_cm,depth_cm,area_m2,estimated_cost,assigned_crew,repair_method\n";
    const body = list.map((w) => [w.id, w.corridor, w.district, w.damageType, w.severity, w.status, w.widthCm, w.depthCm, w.areaM2, w.estimatedCost, w.assignedCrew, `"${w.repairMethod}"`].join(",")).join("\n");
    const blob = new Blob([header + body], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "roadguard_work_orders.csv";
    a.click();
  });

  // Slide-Over Work Order Inspector Drawer
  function openDrawer(woId) {
    const wo = state.workOrders.find((w) => w.id === woId);
    if (!wo) return;
    activeDrawerId = woId;

    document.getElementById("dr-sev").className = `pill sev-${wo.severity}`;
    document.getElementById("dr-sev").textContent = wo.severity;
    document.getElementById("dr-title").textContent = `${wo.id} — ${wo.corridor}`;
    document.getElementById("dr-img").src = wo.imageUrl || "/demo/images/pothole_nh48_01.jpg";
    document.getElementById("dr-dims").textContent = `${wo.widthCm} × ${wo.depthCm} cm`;
    document.getElementById("dr-area").textContent = `${wo.areaM2} m²`;
    document.getElementById("dr-cost").textContent = fmtMoney(wo.estimatedCost);
    document.getElementById("dr-coords").value = `${wo.lat.toFixed(4)}, ${wo.lon.toFixed(4)}`;
    document.getElementById("dr-repair-spec").value = wo.repairMethod;
    document.getElementById("dr-notes").value = wo.notes || "";

    document.getElementById("dr-status-switcher").innerHTML = STAGES.map((st) => `
      <button type="button" class="seg-tab ${wo.status === st ? "active" : ""}" data-dr-stage="${esc(st)}">${esc(st)}</button>
    `).join("");

    const crewSel = document.getElementById("dr-crew-select");
    crewSel.innerHTML = `<option value="Unassigned">Unassigned</option>` + state.crews.map((c) => `<option value="${esc(c.name)}">${esc(c.name)} (${esc(c.status)})</option>`).join("");
    crewSel.value = wo.assignedCrew;

    document.getElementById("dr-audit-list").innerHTML = (wo.audit || []).map((a) => `
      <div class="audit-item">
        <div>${esc(a.text)}</div>
        <span>${fmtTime(a.ts)}</span>
      </div>`).join("");

    document.getElementById("wo-drawer-backdrop").classList.add("open");
  }

  document.getElementById("dr-close-btn").addEventListener("click", () => {
    activeDrawerId = null;
    document.getElementById("wo-drawer-backdrop").classList.remove("open");
  });
  document.getElementById("wo-drawer-backdrop").addEventListener("click", (e) => {
    if (e.target.id === "wo-drawer-backdrop") {
      activeDrawerId = null;
      e.currentTarget.classList.remove("open");
    }
  });

  document.getElementById("dr-status-switcher").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dr-stage]");
    if (!btn || !activeDrawerId) return;
    updateWorkOrderStatus(activeDrawerId, btn.dataset.drStage);
  });

  document.getElementById("dr-crew-select").addEventListener("change", (e) => {
    if (activeDrawerId) assignCrewToWorkOrder(activeDrawerId, e.target.value);
  });

  document.getElementById("dr-save-notes-btn").addEventListener("click", () => {
    const wo = state.workOrders.find((w) => w.id === activeDrawerId);
    if (!wo) return;
    wo.notes = document.getElementById("dr-notes").value;
    const nowIso = new Date().toISOString();
    wo.updatedAt = nowIso;
    wo.audit.unshift({ ts: nowIso, text: "Field notes updated by Inspector." });
    saveState();
    openDrawer(wo.id);
    showToast("Field Notes Saved", `${wo.id} updated.`);
  });

  // ---------- 4. Real-Time Alert Center & Crew Roster ----------
  function renderAlertsAndCrews() {
    const filtered = state.alerts.filter((a) => {
      if (alertFilter === "UNACK") return !a.acknowledged;
      if (alertFilter === "CRITICAL") return a.severity === "Critical";
      return true;
    });

    const crewOpts = state.crews.map((c) => `<option value="${esc(c.name)}">${esc(c.name)} (${esc(c.status)})</option>`).join("");
    document.getElementById("alerts-feed").innerHTML = filtered.length
      ? filtered.map((a) => `
        <div class="alert-card ${a.acknowledged ? "" : "unread"}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <span class="pill sev-${esc(a.severity)}">${esc(a.severity)}</span>
              <strong style="margin-left:6px;font-size:13px;">${esc(a.corridor)}</strong>
              <span style="font-size:11.5px;color:var(--muted);">· ${esc(a.district)}</span>
            </div>
            <span style="font-size:11px;color:var(--muted);">${esc(a.source)} · ${fmtTime(a.createdAt)}</span>
          </div>
          <div style="font-size:12.5px;color:#cbd5e1;">${esc(a.message)}</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;margin-top:2px;">
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button type="button" class="btn btn-sm" data-open-wo="${esc(a.workOrderId)}">Inspect ${esc(a.workOrderId)}</button>
              ${a.acknowledged ? `<span style="font-size:11px;color:#6ee7b7;align-self:center;">✓ Acknowledged</span>` : `<button type="button" class="btn btn-sm" data-ack-alert="${esc(a.id)}">Acknowledge</button>`}
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <select data-alert-crew="${esc(a.id)}" style="padding:5px 8px;font-size:11.5px;">${crewOpts}</select>
              <button type="button" class="btn btn-sm btn-primary" data-dispatch-alert="${esc(a.id)}" data-dispatch-wo="${esc(a.workOrderId)}">Dispatch Crew</button>
            </div>
          </div>
        </div>`).join("")
      : `<p style="font-size:13px;color:var(--muted);">No alerts match this filter.</p>`;

    document.getElementById("crew-roster").innerHTML = state.crews.map((c) => {
      const activeCount = state.workOrders.filter((w) => w.assignedCrew === c.name && w.status !== "Repaired").length;
      const stColor = c.status === "Available" ? "sev-Repaired" : c.status === "On Site" ? "sev-Moderate" : "sev-Minor";
      return `
        <div class="crew-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <div><strong>${esc(c.name)}</strong> <span style="font-size:11px;color:var(--muted);">(${esc(c.unitCode)})</span></div>
            <span class="pill ${stColor}">${esc(c.status)}</span>
          </div>
          <div style="font-size:12px;color:#cbd5e1;">${esc(c.equipment)} · Lead: ${esc(c.lead)}</div>
          <div style="font-size:11.5px;color:var(--muted);display:flex;justify-content:space-between;">
            <span>Zone: ${esc(c.district)}</span>
            <span>Active: <strong>${activeCount}</strong> · Weekly Done: <strong>${c.weeklyCompleted}</strong></span>
          </div>
        </div>`;
    }).join("");

    // Sync crew dropdown in Detect & File form
    const fileCrew = document.getElementById("file-crew");
    const prev = fileCrew.value;
    fileCrew.innerHTML = `<option value="Unassigned">Queue Only (Unassigned)</option>` + state.crews.map((c) => `<option value="${esc(c.name)}">${esc(c.name)} (${esc(c.status)})</option>`).join("");
    if ([...fileCrew.options].some((o) => o.value === prev)) fileCrew.value = prev;
  }

  document.getElementById("alert-filter-tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-alert-filter]");
    if (!btn) return;
    alertFilter = btn.dataset.alertFilter;
    document.querySelectorAll("[data-alert-filter]").forEach((b) => b.classList.toggle("active", b.dataset.alertFilter === alertFilter));
    renderAlertsAndCrews();
  });

  document.getElementById("ack-all-btn").addEventListener("click", () => {
    state.alerts.forEach((a) => { a.acknowledged = true; });
    saveState();
    renderAll();
  });

  document.getElementById("toggle-stream-btn").addEventListener("click", (e) => {
    if (streamTimer) {
      clearInterval(streamTimer);
      streamTimer = null;
      e.target.textContent = "▶ Start Auto-Stream";
      e.target.className = "btn btn-primary btn-sm";
    } else {
      streamTimer = setInterval(() => simulateAlert(false), 7000);
      e.target.textContent = "⏸ Pause Auto-Stream";
      e.target.className = "btn btn-warn btn-sm";
      simulateAlert(false);
    }
  });

  // ---------- 5. Budget & Pavement Analytics ----------
  function renderAnalytics() {
    const totalAlloc = SEED.DISTRICTS.reduce((s, d) => s + d.budgetAlloc, 0);
    const totalSpent = SEED.DISTRICTS.reduce((s, d) => s + d.budgetSpent, 0);
    const openOrders = state.workOrders.filter((w) => w.status !== "Repaired");
    const backlog = openOrders.reduce((s, w) => s + Number(w.estimatedCost || 0), 0);
    const cityPci = Math.round(SEED.DISTRICTS.reduce((s, d) => s + d.pci, 0) / SEED.DISTRICTS.length);
    const pctUsed = Math.round((totalSpent / totalAlloc) * 100);

    document.getElementById("an-city-pci").textContent = String(cityPci);
    document.getElementById("an-budget-pct").textContent = `${pctUsed}%`;
    document.getElementById("an-budget-sub").textContent = `${fmtMoney(totalSpent)} / ${fmtMoney(totalAlloc)}`;
    document.getElementById("an-backlog-cost").textContent = fmtMoney(backlog);

    const maxVal = Math.max(...SEED.THROUGHPUT_6M.flatMap((m) => [m.detected, m.repaired]));
    document.getElementById("throughput-chart").innerHTML = SEED.THROUGHPUT_6M.map((m) => {
      const dh = Math.round((m.detected / maxVal) * 145);
      const rh = Math.round((m.repaired / maxVal) * 145);
      return `
        <div class="chart-col">
          <div style="font-size:10.5px;color:var(--muted);">${m.detected}/${m.repaired}</div>
          <div class="chart-bars">
            <div class="bar bar-detected" style="height:${dh}px;" title="Detected: ${m.detected}"></div>
            <div class="bar bar-repaired" style="height:${rh}px;" title="Repaired: ${m.repaired}"></div>
          </div>
          <div style="font-size:12px;font-weight:700;">${m.month}</div>
        </div>`;
    }).join("");

    document.getElementById("district-analytics-tbody").innerHTML = SEED.DISTRICTS.map((d) => {
      const dOpen = openOrders.filter((w) => w.district === d.name).length;
      const util = Math.round((d.budgetSpent / d.budgetAlloc) * 100);
      return `
        <tr>
          <td><strong>${esc(d.name)}</strong><div style="font-size:11px;color:var(--muted);">${esc(d.corridor)}</div></td>
          <td class="num"><strong>${d.pci}</strong> / 100</td>
          <td class="num">${dOpen}</td>
          <td class="num">${d.slaAvgHrs} hrs</td>
          <td class="num">${fmtMoney(d.budgetSpent)} / ${fmtMoney(d.budgetAlloc)}</td>
          <td>
            <div style="display:flex;align-items:center;gap:8px;">
              <div class="progress-track"><div class="progress-fill" style="width:${util}%;"></div></div>
              <span class="num" style="font-size:11.5px;">${util}%</span>
            </div>
          </td>
        </tr>`;
    }).join("");
  }

  document.getElementById("export-brief-btn").addEventListener("click", () => {
    const totalAlloc = SEED.DISTRICTS.reduce((s, d) => s + d.budgetAlloc, 0);
    const totalSpent = SEED.DISTRICTS.reduce((s, d) => s + d.budgetSpent, 0);
    const openOrders = state.workOrders.filter((w) => w.status !== "Repaired");
    const backlog = openOrders.reduce((s, w) => s + w.estimatedCost, 0);
    const cityPci = Math.round(SEED.DISTRICTS.reduce((s, d) => s + d.pci, 0) / SEED.DISTRICTS.length);

    const lines = [
      "ROADGUARD MUNICIPAL — EXECUTIVE PAVEMENT & BUDGET BRIEF",
      `Generated: ${new Date().toISOString()}`,
      `Citywide PCI Score: ${cityPci} / 100`,
      `Monthly Asphalt Budget: ${fmtMoney(totalSpent)} / ${fmtMoney(totalAlloc)} (${Math.round((totalSpent / totalAlloc) * 100)}%)`,
      `Active Open Hazards: ${openOrders.length} | Backlog Estimate: ${fmtMoney(backlog)}`,
      "",
      "DISTRICT BREAKDOWN:"
    ];
    SEED.DISTRICTS.forEach((d) => {
      const cnt = openOrders.filter((w) => w.district === d.name).length;
      lines.push(`- ${d.name}: PCI=${d.pci}, Open=${cnt}, SLA=${d.slaAvgHrs}h, Spend=${fmtMoney(d.budgetSpent)}/${fmtMoney(d.budgetAlloc)}`);
    });

    const blob = new Blob([lines.join("\n")], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "municipal_pavement_brief.txt";
    a.click();
  });

  // Global delegated click handlers
  document.body.addEventListener("click", (e) => {
    const advBtn = e.target.closest("[data-advance-wo]");
    if (advBtn) {
      e.stopPropagation();
      updateWorkOrderStatus(advBtn.dataset.advanceWo, advBtn.dataset.nextSt);
      return;
    }
    const ackBtn = e.target.closest("[data-ack-alert]");
    if (ackBtn) {
      const al = state.alerts.find((a) => a.id === ackBtn.dataset.ackAlert);
      if (al) {
        al.acknowledged = true;
        saveState();
        renderAll();
      }
      return;
    }
    const dispBtn = e.target.closest("[data-dispatch-alert]");
    if (dispBtn) {
      const alertId = dispBtn.dataset.dispatchAlert;
      const woId = dispBtn.dataset.dispatchWo;
      const sel = document.querySelector(`[data-alert-crew="${alertId}"]`);
      assignCrewToWorkOrder(woId, sel ? sel.value : "Crew Alpha", alertId);
      showToast("Crew Dispatched", `${sel ? sel.value : "Crew"} assigned to ${woId}.`);
      return;
    }
    const openWoEl = e.target.closest("[data-open-wo]");
    if (openWoEl) {
      openDrawer(openWoEl.dataset.openWo);
    }
  });

  ["top-sim-alert-btn", "ov-sim-alert-btn", "alerts-sim-btn"].forEach((id) => {
    document.getElementById(id).addEventListener("click", () => simulateAlert(true));
  });
  document.getElementById("jump-alerts-link").addEventListener("click", (e) => { e.preventDefault(); switchView("alerts"); });
  document.getElementById("ov-open-alert-center").addEventListener("click", () => switchView("alerts"));
  document.getElementById("ov-open-ledger-btn").addEventListener("click", () => switchView("orders"));

  // Server Live Users & Report Files Heartbeat
  async function refreshServerStats() {
    try {
      const [, statsRes] = await Promise.all([
        fetch("/api/presence", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ client_id: CLIENT_ID, mode: activeView, page: "command" })
        }),
        fetch("/api/stats")
      ]);
      if (statsRes.ok) {
        const s = await statsRes.json();
        document.getElementById("top-live-users").textContent = String(s.live_users ?? 1);
        document.getElementById("top-report-files").textContent = String((s.total_report_files ?? 0) + state.workOrders.length);
      }
    } catch {}
  }

  function renderAll() {
    renderOverview();
    renderWorkOrders();
    renderAlertsAndCrews();
    renderAnalytics();
    document.getElementById("top-report-files").textContent = String(state.workOrders.length);
  }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  initDetectStudio();
  renderAll();
  refreshServerStats();
  setInterval(refreshServerStats, 5000);
})();
