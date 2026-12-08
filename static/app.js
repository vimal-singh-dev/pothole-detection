const CLASSES = ["D00 (Long. Crack)", "D10 (Trans. Crack)", "D20 (Alligator)", "D40 (Pothole)"];
const CLASS_CODES = ["D00", "D10", "D20", "D40"];
const COLORS = ["#facc15", "#fb923c", "#f97316", "#ef4444"];
const MODEL_SIZE = 640;
let confThreshold = 0.25;
const IOU_THRESHOLD = 0.45;

const video = document.getElementById("video");
const demoImg = document.getElementById("demo-image");
const overlay = document.getElementById("overlay");
const ctx = overlay.getContext("2d");
const viewportEmpty = document.getElementById("viewport-empty");

const modelBadge = document.getElementById("model-status");
const gpsBadge = document.getElementById("gps-status");
const queueBadge = document.getElementById("queue-status");
const liveUsersHeaderEl = document.getElementById("live-users-count");
const totalFilesHeaderEl = document.getElementById("total-files-count");

const kpiLiveUsers = document.getElementById("kpi-live-users");
const kpiReportFiles = document.getElementById("kpi-report-files");
const kpiConfirmations = document.getElementById("kpi-confirmations");
const kpiOpenCases = document.getElementById("kpi-open-cases");

const hudSource = document.getElementById("hud-source");
const hudCoords = document.getElementById("hud-coords");
const hudTelemetry = document.getElementById("hud-telemetry");

const toggleCamBtn = document.getElementById("toggle-cam-btn");
const autoReportWrap = document.getElementById("auto-report-wrap");
const autoReportChk = document.getElementById("auto-report-chk");
const rescanBtn = document.getElementById("rescan-btn");
const confSlider = document.getElementById("conf-slider");
const confValLabel = document.getElementById("conf-val-label");

const videoBar = document.getElementById("video-bar");
const vidPlayBtn = document.getElementById("vid-play-btn");
const vidSeek = document.getElementById("vid-seek");
const vidTime = document.getElementById("vid-time");
const vidLoopChk = document.getElementById("vid-loop-chk");

const detListEl = document.getElementById("det-list");
const locationPresetEl = document.getElementById("location-preset");
const manualBumpChk = document.getElementById("manual-bump-chk");
const fileReportBtn = document.getElementById("file-report-btn");

const demoVideosList = document.getElementById("demo-videos-list");
const demoImagesGrid = document.getElementById("demo-images-grid");
const demoCountChip = document.getElementById("demo-count-chip");
const reportsCountChip = document.getElementById("reports-count-chip");
const roadReportsList = document.getElementById("road-reports-list");
const mediaUploadInput = document.getElementById("media-upload-input");
const hiddenUploadInput = document.getElementById("hidden-upload-input");

const toastStack = document.getElementById("toast-stack");
const previewModal = document.getElementById("preview-modal");
const modalImg = document.getElementById("modal-img");
const modalCaption = document.getElementById("modal-caption");
const modalCloseBtn = document.getElementById("modal-close-btn");

const prepCanvas = document.createElement("canvas");
prepCanvas.width = MODEL_SIZE;
prepCanvas.height = MODEL_SIZE;
const prepCtx = prepCanvas.getContext("2d", { willReadFrequently: true });

const CLIENT_ID = (() => {
  let id = sessionStorage.getItem("rg_client_id");
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    sessionStorage.setItem("rg_client_id", id);
  }
  return id;
})();

let session = null;
let inferring = false;
let currentMode = "demo";
let mediaKind = "none";
let liveRunning = false;
let loopTimer = null;
let wakeLock = null;
let flushing = false;
let activeDemoMeta = { title: "NH-48 Gurugram", lat: 28.4595, lon: 77.0266, location: "NH-48 Gurugram", url: "" };
let currentGeo = { lat: null, lon: null, speedKmh: 0 };
let lastBumpTime = 0;
let lastAutoReportMeta = { lat: 0, lon: 0, time: 0 };

let currentDetections = [];
let selectedDetIdx = 0;
let drawnBoxes = [];
let sessionDetectionsCount = 0;
let cachedIncidents = [];
let reportFilter = "ALL";
let demoMediaCatalog = { images: [], videos: [] };
let uploadedObjectUrl = null;

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

function showToast(title, detail = "", isError = false) {
  const el = document.createElement("div");
  el.className = "toast";
  if (isError) el.style.borderLeftColor = "#ef4444";
  el.innerHTML = `<strong>${escapeHtml(title)}</strong>${detail ? `<div style="color:#94a3b8;font-size:12px;margin-top:3px;">${escapeHtml(detail)}</div>` : ""}`;
  toastStack.appendChild(el);
  setTimeout(() => el.remove(), 4800);
}

function openQueueDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("roadguard-queue", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("reports", { keyPath: "id", autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function enqueueReport(record) {
  const db = await openQueueDB();
  const tx = db.transaction("reports", "readwrite");
  tx.objectStore("reports").add(record);
  await new Promise((r) => (tx.oncomplete = r));
  await updateQueueCount();
  return flushQueue();
}

async function updateQueueCount() {
  const db = await openQueueDB();
  const count = await new Promise((resolve) => {
    const req = db.transaction("reports", "readonly").objectStore("reports").count();
    req.onsuccess = () => resolve(req.result);
  });
  queueBadge.textContent = `Queue: ${count}`;
  queueBadge.className = count > 0 ? "badge warn" : "badge ok";
}

async function postReportRecord(item) {
  const form = new FormData();
  form.append("lat", item.lat);
  form.append("lon", item.lon);
  form.append("damage_type", item.damage_type);
  form.append("confidence", item.confidence);
  form.append("bumped", item.bumped ? "true" : "false");
  form.append("image", item.imageBlob, "frame.jpg");

  const res = await fetch("/api/reports", { method: "POST", body: form });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function flushQueue() {
  if (flushing || !navigator.onLine) return null;
  flushing = true;
  let lastResult = null;
  try {
    const db = await openQueueDB();
    const items = await new Promise((resolve) => {
      const req = db.transaction("reports", "readonly").objectStore("reports").getAll();
      req.onsuccess = () => resolve(req.result);
    });

    for (const item of items) {
      lastResult = await postReportRecord(item);
      const delTx = db.transaction("reports", "readwrite");
      delTx.objectStore("reports").delete(item.id);
      await new Promise((r) => (delTx.oncomplete = r));
    }
  } catch (err) {
    console.warn("Upload paused (queued offline):", err);
  } finally {
    flushing = false;
    await updateQueueCount();
  }
  return lastResult;
}

window.addEventListener("online", () => {
  flushQueue().then(() => refreshTelemetryAndReports());
});

async function loadModel() {
  try {
    ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/";
    let provider = "WASM";
    try {
      session = await ort.InferenceSession.create("/models/best.onnx", {
        executionProviders: ["webgpu", "wasm"]
      });
      provider = "WebGPU/WASM";
    } catch {
      session = await ort.InferenceSession.create("/models/best.onnx", {
        executionProviders: ["wasm"]
      });
    }
    modelBadge.textContent = `AI Ready (${provider})`;
    modelBadge.className = "badge ok";
    if (mediaKind !== "none") await runInferenceOnCurrentMedia();
  } catch (err) {
    modelBadge.textContent = "Model Error";
    modelBadge.className = "badge err";
    console.error("Failed to load /models/best.onnx:", err);
    showToast("ONNX Model Load Failed", err.message, true);
  }
}

function getEffectiveCoords() {
  const presetVal = locationPresetEl.value;
  if (presetVal === "gps" && currentGeo.lat !== null) {
    return { lat: currentGeo.lat, lon: currentGeo.lon, label: "Live GPS" };
  }
  if (presetVal !== "demo" && presetVal !== "gps" && presetVal.includes(",")) {
    const [la, lo] = presetVal.split(",").map(Number);
    return { lat: la, lon: lo, label: locationPresetEl.options[locationPresetEl.selectedIndex].text };
  }
  if (currentMode === "live" && currentGeo.lat !== null) {
    return { lat: currentGeo.lat, lon: currentGeo.lon, label: "Live GPS" };
  }
  return {
    lat: activeDemoMeta.lat ?? 28.4595,
    lon: activeDemoMeta.lon ?? 77.0266,
    label: activeDemoMeta.location || "Demo Location"
  };
}

function updateHudCoords() {
  const c = getEffectiveCoords();
  hudCoords.textContent = `Lat: ${c.lat.toFixed(5)}, Lon: ${c.lon.toFixed(5)} (${c.label})`;
}

function startSensors() {
  if ("geolocation" in navigator) {
    navigator.geolocation.watchPosition(
      (pos) => {
        currentGeo.lat = pos.coords.latitude;
        currentGeo.lon = pos.coords.longitude;
        currentGeo.speedKmh = Math.round((pos.coords.speed || 0) * 3.6);
        gpsBadge.textContent = "GPS: Locked";
        gpsBadge.className = "badge ok";
        updateHudCoords();
      },
      () => {
        gpsBadge.textContent = currentMode === "demo" ? "GPS: Preset" : "GPS: Unavailable";
        gpsBadge.className = "badge";
      },
      { enableHighAccuracy: true, maximumAge: 1500 }
    );
  }

  window.addEventListener("devicemotion", (e) => {
    const z = e.acceleration?.z || 0;
    if (Math.abs(z) > 4.5) lastBumpTime = Date.now();
  });
}

function getActiveMediaSource() {
  if (mediaKind === "image" && demoImg.naturalWidth > 0) {
    return { el: demoImg, width: demoImg.naturalWidth, height: demoImg.naturalHeight };
  }
  if ((mediaKind === "video" || mediaKind === "camera") && video.readyState >= 2 && video.videoWidth > 0) {
    return { el: video, width: video.videoWidth, height: video.videoHeight };
  }
  return null;
}

function preprocessElement(el, mw, mh) {
  const scale = Math.min(MODEL_SIZE / mw, MODEL_SIZE / mh);
  const nw = Math.round(mw * scale);
  const nh = Math.round(mh * scale);
  const padX = Math.floor((MODEL_SIZE - nw) / 2);
  const padY = Math.floor((MODEL_SIZE - nh) / 2);

  prepCtx.fillStyle = "rgb(114,114,114)";
  prepCtx.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE);
  prepCtx.drawImage(el, padX, padY, nw, nh);

  const imgData = prepCtx.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;
  const area = MODEL_SIZE * MODEL_SIZE;
  const floatData = new Float32Array(3 * area);

  for (let i = 0; i < area; i++) {
    floatData[i] = imgData[i * 4] / 255.0;
    floatData[area + i] = imgData[i * 4 + 1] / 255.0;
    floatData[2 * area + i] = imgData[i * 4 + 2] / 255.0;
  }

  return {
    tensor: new ort.Tensor("float32", floatData, [1, 3, MODEL_SIZE, MODEL_SIZE]),
    scale,
    padX,
    padY
  };
}

function iou(a, b) {
  const x1 = Math.max(a.x1, b.x1);
  const y1 = Math.max(a.y1, b.y1);
  const x2 = Math.min(a.x2, b.x2);
  const y2 = Math.min(a.y2, b.y2);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
  return union > 0 ? inter / union : 0;
}

function decodeYolo(output, scale, padX, padY, mw, mh) {
  const data = output.data;
  const numAnchors = output.dims[2];
  const candidates = [];

  for (let i = 0; i < numAnchors; i++) {
    let bestCls = -1;
    let bestScore = confThreshold;
    for (let c = 0; c < CLASS_CODES.length; c++) {
      const score = data[(4 + c) * numAnchors + i];
      if (score > bestScore) {
        bestScore = score;
        bestCls = c;
      }
    }
    if (bestCls === -1) continue;

    const cx = data[0 * numAnchors + i];
    const cy = data[1 * numAnchors + i];
    const w = data[2 * numAnchors + i];
    const h = data[3 * numAnchors + i];

    candidates.push({
      cls: bestCls,
      score: bestScore,
      x1: Math.max(0, (cx - w / 2 - padX) / scale),
      y1: Math.max(0, (cy - h / 2 - padY) / scale),
      x2: Math.min(mw, (cx + w / 2 - padX) / scale),
      y2: Math.min(mh, (cy + h / 2 - padY) / scale)
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  const kept = [];
  while (candidates.length > 0) {
    const top = candidates.shift();
    kept.push(top);
    for (let i = candidates.length - 1; i >= 0; i--) {
      if (candidates[i].cls === top.cls && iou(top, candidates[i]) > IOU_THRESHOLD) {
        candidates.splice(i, 1);
      }
    }
  }
  return kept;
}

function drawDetections() {
  const cw = overlay.clientWidth || 960;
  const ch = overlay.clientHeight || 540;
  if (overlay.width !== cw || overlay.height !== ch) {
    overlay.width = cw;
    overlay.height = ch;
  }
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  drawnBoxes = [];

  const src = getActiveMediaSource();
  if (!src) return;

  const fitScale = Math.min(overlay.width / src.width, overlay.height / src.height);
  const offX = (overlay.width - src.width * fitScale) / 2;
  const offY = (overlay.height - src.height * fitScale) / 2;

  ctx.font = "600 13px Inter, system-ui, sans-serif";

  currentDetections.forEach((d, idx) => {
    const rx = offX + d.x1 * fitScale;
    const ry = offY + d.y1 * fitScale;
    const rw = Math.max(4, (d.x2 - d.x1) * fitScale);
    const rh = Math.max(4, (d.y2 - d.y1) * fitScale);
    const isSel = idx === selectedDetIdx;
    const color = COLORS[d.cls];

    drawnBoxes.push({ idx, x1: rx, y1: ry, x2: rx + rw, y2: ry + rh });

    ctx.save();
    ctx.strokeStyle = isSel ? "#38bdf8" : color;
    ctx.lineWidth = isSel ? 3.5 : 2.5;
    ctx.strokeRect(rx, ry, rw, rh);

    if (isSel) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.12)";
      ctx.fillRect(rx, ry, rw, rh);
    }

    const label = `${CLASSES[d.cls]} ${(d.score * 100).toFixed(0)}%`;
    const tw = ctx.measureText(label).width + 12;
    const ly = Math.max(0, ry - 24);
    ctx.fillStyle = isSel ? "#38bdf8" : color;
    ctx.fillRect(rx, ly, tw, 22);
    ctx.fillStyle = "#060a13";
    ctx.fillText(label, rx + 6, ly + 15);
    ctx.restore();
  });
}

function renderDetectionChips() {
  if (!currentDetections.length) {
    detListEl.innerHTML = `<span style="font-size:12px;color:var(--muted);">No damage detected above ${(confThreshold * 100).toFixed(0)}% threshold on this frame.</span>`;
    fileReportBtn.disabled = true;
    fileReportBtn.textContent = "Click to File Report";
    return;
  }

  if (selectedDetIdx >= currentDetections.length) selectedDetIdx = 0;
  fileReportBtn.disabled = false;
  const sel = currentDetections[selectedDetIdx];
  fileReportBtn.textContent = `File ${CLASS_CODES[sel.cls]} Report (${(sel.score * 100).toFixed(0)}%)`;

  detListEl.innerHTML = currentDetections
    .map((d, idx) => {
      const active = idx === selectedDetIdx ? "selected" : "";
      return `
        <button type="button" class="det-chip ${active}" data-det-idx="${idx}">
          <span class="det-dot" style="background:${COLORS[d.cls]};"></span>
          <span><strong>${CLASS_CODES[d.cls]}</strong> ${CLASSES[d.cls].split(" ").slice(1).join(" ")}</span>
          <span style="color:#94a3b8;">${(d.score * 100).toFixed(0)}%</span>
        </button>`;
    })
    .join("");
}

detListEl.addEventListener("click", (e) => {
  const chip = e.target.closest("[data-det-idx]");
  if (!chip) return;
  selectedDetIdx = Number(chip.dataset.detIdx);
  drawDetections();
  renderDetectionChips();
});

overlay.addEventListener("click", (e) => {
  if (!drawnBoxes.length) return;
  const rect = overlay.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;
  const hit = drawnBoxes.find((b) => x >= b.x1 && x <= b.x2 && y >= b.y1 && y <= b.y2);
  if (hit) {
    selectedDetIdx = hit.idx;
    drawDetections();
    renderDetectionChips();
  }
});

window.addEventListener("resize", () => drawDetections());

async function runInferenceOnCurrentMedia() {
  if (!session || inferring) return;
  const src = getActiveMediaSource();
  if (!src) return;

  inferring = true;
  try {
    const { tensor, scale, padX, padY } = preprocessElement(src.el, src.width, src.height);
    const feeds = { [session.inputNames[0]]: tensor };
    const results = await session.run(feeds);
    currentDetections = decodeYolo(results[session.outputNames[0]], scale, padX, padY, src.width, src.height);

    currentDetections.sort((a, b) => (b.cls === 3 ? 1 : 0) - (a.cls === 3 ? 1 : 0) || b.score - a.score);
    selectedDetIdx = 0;

    if (currentDetections.length > 0) sessionDetectionsCount += currentDetections.length;
    hudTelemetry.textContent = `Detections: ${currentDetections.length} | Speed: ${currentGeo.speedKmh} km/h`;

    drawDetections();
    renderDetectionChips();
  } catch (err) {
    console.error("Inference error:", err);
  } finally {
    inferring = false;
  }
}

async function captureAnnotatedBlob() {
  const src = getActiveMediaSource();
  if (!src) throw new Error("No active media frame to capture.");

  const snap = document.createElement("canvas");
  snap.width = src.width;
  snap.height = src.height;
  const sctx = snap.getContext("2d");
  sctx.drawImage(src.el, 0, 0, src.width, src.height);

  sctx.lineWidth = Math.max(3, Math.round(src.width / 240));
  sctx.font = `bold ${Math.max(15, Math.round(src.width / 42))}px system-ui`;
  currentDetections.forEach((d, idx) => {
    const color = idx === selectedDetIdx ? "#38bdf8" : COLORS[d.cls];
    sctx.strokeStyle = color;
    sctx.strokeRect(d.x1, d.y1, d.x2 - d.x1, d.y2 - d.y1);
    const label = `${CLASS_CODES[d.cls]} ${(d.score * 100).toFixed(0)}%`;
    const padY = Math.max(22, Math.round(src.width / 30));
    sctx.fillStyle = color;
    sctx.fillRect(d.x1, Math.max(0, d.y1 - padY), sctx.measureText(label).width + 12, padY);
    sctx.fillStyle = "#000";
    sctx.fillText(label, d.x1 + 6, Math.max(padY - 5, d.y1 - 6));
  });

  return new Promise((res) => snap.toBlob(res, "image/jpeg", 0.85));
}

async function fileSelectedReport(isAuto = false) {
  if (!currentDetections.length) return;
  const det = currentDetections[selectedDetIdx] || currentDetections[0];
  const coords = getEffectiveCoords();
  const bumped = manualBumpChk.checked || Date.now() - lastBumpTime < 2000;

  if (!isAuto) {
    fileReportBtn.disabled = true;
    fileReportBtn.textContent = "Filing Report...";
  }

  try {
    const blob = await captureAnnotatedBlob();
    const record = {
      lat: coords.lat,
      lon: coords.lon,
      damage_type: CLASS_CODES[det.cls],
      confidence: det.score,
      bumped,
      imageBlob: blob
    };

    const result = await enqueueReport(record);
    if (result?.status === "created") {
      showToast(
        `Report Filed (${result.incident.severity})`,
        `${result.incident.damage_type} on ${result.incident.road_name} → ${result.incident.authority_name}`
      );
    } else if (result?.status === "merged") {
      showToast(
        `Report Confirmed (#${result.confirmations})`,
        `Merged with ${result.road_name || "nearby incident"} (${result.severity || "Updated"})`
      );
    } else {
      showToast("Report Queued Offline", "Will auto-upload once network reconnects.");
    }
    await refreshTelemetryAndReports();
  } catch (err) {
    showToast("Failed to File Report", err.message, true);
  } finally {
    renderDetectionChips();
  }
}

fileReportBtn.addEventListener("click", () => fileSelectedReport(false));

function stopPlaybackAndStreams() {
  if (loopTimer) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
  if (liveRunning) {
    liveRunning = false;
    video.srcObject?.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    if (wakeLock) {
      wakeLock.release().catch(() => {});
      wakeLock = null;
    }
    toggleCamBtn.textContent = "Start Dashcam";
    toggleCamBtn.className = "btn btn-primary";
  }
  video.pause();
  video.removeAttribute("src");
  video.load();
  video.classList.remove("visible");
  demoImg.classList.remove("visible");
  videoBar.classList.remove("visible");
}

function setMode(mode) {
  currentMode = mode;
  document.querySelectorAll(".mode-tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === mode));
  toggleCamBtn.style.display = mode === "live" ? "inline-flex" : "none";
  autoReportWrap.style.display = mode === "live" ? "inline-flex" : "none";

  if (mode === "live") {
    stopPlaybackAndStreams();
    mediaKind = "none";
    currentDetections = [];
    drawDetections();
    renderDetectionChips();
    viewportEmpty.style.display = "block";
    hudSource.textContent = "Live Dashcam: Ready";
    updateHudCoords();
  } else if (mode === "upload") {
    hiddenUploadInput.click();
  } else if (mode === "demo") {
    if (liveRunning) {
      stopPlaybackAndStreams();
      if (demoMediaCatalog.images[0]) loadDemoImage(demoMediaCatalog.images[0]);
    }
    switchSideTab("demo-lib");
  }
}

document.querySelectorAll(".mode-tab").forEach((tab) => {
  tab.addEventListener("click", () => setMode(tab.dataset.mode));
});

function markActiveDemoCard(url) {
  document.querySelectorAll("[data-demo-url]").forEach((el) => {
    el.classList.toggle("active", el.dataset.demoUrl === url);
  });
}

function loadDemoImage(item) {
  stopPlaybackAndStreams();
  currentMode = "demo";
  document.querySelectorAll(".mode-tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === "demo"));
  toggleCamBtn.style.display = "none";
  autoReportWrap.style.display = "none";

  activeDemoMeta = item;
  markActiveDemoCard(item.url);
  viewportEmpty.style.display = "none";
  mediaKind = "image";
  demoImg.onload = async () => {
    demoImg.classList.add("visible");
    hudSource.textContent = `Demo Image: ${item.title}`;
    updateHudCoords();
    await runInferenceOnCurrentMedia();
  };
  demoImg.src = item.url;
}

function loadDemoVideo(item) {
  stopPlaybackAndStreams();
  currentMode = "demo";
  document.querySelectorAll(".mode-tab").forEach((t) => t.classList.toggle("active", t.dataset.mode === "demo"));
  toggleCamBtn.style.display = "none";
  autoReportWrap.style.display = "none";

  activeDemoMeta = item;
  markActiveDemoCard(item.url);
  viewportEmpty.style.display = "none";
  mediaKind = "video";
  video.loop = vidLoopChk.checked;
  video.src = item.url;
  video.classList.add("visible");
  videoBar.classList.add("visible");
  hudSource.textContent = `Demo Video: ${item.title}`;
  updateHudCoords();

  video.onloadeddata = () => {
    video.play().catch(() => {});
    vidPlayBtn.textContent = "Pause";
    runInferenceOnCurrentMedia();
  };
  loopTimer = setInterval(async () => {
    if (!video.paused && !video.ended) {
      await runInferenceOnCurrentMedia();
    }
  }, 300);
}

function handleUploadedFile(file) {
  if (!file) return;
  if (uploadedObjectUrl) URL.revokeObjectURL(uploadedObjectUrl);
  uploadedObjectUrl = URL.createObjectURL(file);

  const meta = {
    title: file.name,
    url: uploadedObjectUrl,
    lat: currentGeo.lat ?? activeDemoMeta.lat ?? 28.6139,
    lon: currentGeo.lon ?? activeDemoMeta.lon ?? 77.2090,
    location: "Uploaded Road Media"
  };

  if (file.type.startsWith("video/")) {
    loadDemoVideo(meta);
    hudSource.textContent = `Uploaded Video: ${file.name}`;
  } else {
    loadDemoImage(meta);
    hudSource.textContent = `Uploaded Image: ${file.name}`;
  }
}

mediaUploadInput.addEventListener("change", (e) => handleUploadedFile(e.target.files[0]));
hiddenUploadInput.addEventListener("change", (e) => handleUploadedFile(e.target.files[0]));

function fmtSec(s) {
  if (!isFinite(s)) return "0:00";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

video.addEventListener("timeupdate", () => {
  if (!video.duration || mediaKind !== "video") return;
  vidSeek.value = String((video.currentTime / video.duration) * 100);
  vidTime.textContent = `${fmtSec(video.currentTime)} / ${fmtSec(video.duration)}`;
});

vidSeek.addEventListener("input", () => {
  if (!video.duration) return;
  video.currentTime = (Number(vidSeek.value) / 100) * video.duration;
  setTimeout(() => runInferenceOnCurrentMedia(), 60);
});

vidPlayBtn.addEventListener("click", () => {
  if (video.paused) {
    video.play();
    vidPlayBtn.textContent = "Pause";
  } else {
    video.pause();
    vidPlayBtn.textContent = "Play";
    runInferenceOnCurrentMedia();
  }
});

vidLoopChk.addEventListener("change", () => {
  video.loop = vidLoopChk.checked;
});

rescanBtn.addEventListener("click", () => runInferenceOnCurrentMedia());
if (confSlider) {
  confSlider.addEventListener("input", () => {
    confThreshold = Number(confSlider.value) / 100;
    if (confValLabel) confValLabel.textContent = `${confSlider.value}%`;
    runInferenceOnCurrentMedia();
  });
}
locationPresetEl.addEventListener("change", () => updateHudCoords());

toggleCamBtn.addEventListener("click", async () => {
  if (!liveRunning) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      stopPlaybackAndStreams();
      viewportEmpty.style.display = "none";
      mediaKind = "camera";
      video.srcObject = stream;
      video.classList.add("visible");
      await video.play();
      if ("wakeLock" in navigator) {
        try { wakeLock = await navigator.wakeLock.request("screen"); } catch {}
      }
      liveRunning = true;
      toggleCamBtn.textContent = "Stop Dashcam";
      toggleCamBtn.className = "btn btn-danger";
      hudSource.textContent = "Live Dashcam: Streaming";

      loopTimer = setInterval(async () => {
        if (!liveRunning) return;
        await runInferenceOnCurrentMedia();
        if (autoReportChk.checked && currentDetections.length > 0 && currentGeo.lat !== null) {
          const now = Date.now();
          const moved = haversineMeters(lastAutoReportMeta.lat, lastAutoReportMeta.lon, currentGeo.lat, currentGeo.lon);
          if (now - lastAutoReportMeta.time > 4000 || moved > 8) {
            lastAutoReportMeta = { lat: currentGeo.lat, lon: currentGeo.lon, time: now };
            await fileSelectedReport(true);
          }
        }
      }, 280);
    } catch (err) {
      showToast("Camera Access Denied", err.message || "Check browser camera permissions.", true);
    }
  } else {
    stopPlaybackAndStreams();
    mediaKind = "none";
    viewportEmpty.style.display = "block";
    hudSource.textContent = "Live Dashcam: Stopped";
  }
});

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function switchSideTab(target) {
  document.querySelectorAll(".side-tab").forEach((b) => b.classList.toggle("active", b.dataset.side === target));
  document.getElementById("sec-demo-lib").classList.toggle("active", target === "demo-lib");
  document.getElementById("sec-reports-feed").classList.toggle("active", target === "reports-feed");
}

document.querySelectorAll(".side-tab").forEach((btn) => {
  btn.addEventListener("click", () => switchSideTab(btn.dataset.side));
});

document.getElementById("report-filters").addEventListener("click", (e) => {
  const pill = e.target.closest("[data-filter]");
  if (!pill) return;
  reportFilter = pill.dataset.filter;
  document.querySelectorAll(".filter-pill").forEach((p) => p.classList.toggle("active", p.dataset.filter === reportFilter));
  renderRoadReports();
});

function renderDemoLibrary(media) {
  demoMediaCatalog = media || { images: [], videos: [] };
  const totalCount = demoMediaCatalog.images.length + demoMediaCatalog.videos.length;
  demoCountChip.textContent = String(totalCount);

  demoVideosList.innerHTML = demoMediaCatalog.videos.length
    ? demoMediaCatalog.videos
        .map(
          (v, idx) => `
          <button type="button" class="media-card" data-demo-type="video" data-demo-idx="${idx}" data-demo-url="${escapeHtml(v.url)}">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <div class="media-icon">▶</div>
              <div style="min-width:0;">
                <div style="font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(v.title)}</div>
                <div style="font-size:11px;color:var(--muted);">${escapeHtml(v.location)} · ${escapeHtml(v.tag)}</div>
              </div>
            </div>
            <span class="mini-btn">Play</span>
          </button>`
        )
        .join("")
    : `<p style="font-size:12px;color:var(--muted);">No recorded demo videos found.</p>`;

  demoImagesGrid.innerHTML = demoMediaCatalog.images.length
    ? demoMediaCatalog.images
        .map(
          (img, idx) => `
          <button type="button" class="img-card" data-demo-type="image" data-demo-idx="${idx}" data-demo-url="${escapeHtml(img.url)}">
            <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.title)}" loading="lazy" />
            <div class="img-card-meta">
              <div class="title">${escapeHtml(img.title)}</div>
              <div class="sub">
                <span>${escapeHtml(img.tag)}</span>
                <span>${escapeHtml(img.location.split(" ")[0])}</span>
              </div>
            </div>
          </button>`
        )
        .join("")
    : `<p style="font-size:12px;color:var(--muted);">No recorded demo images found.</p>`;
}

demoVideosList.addEventListener("click", (e) => {
  const card = e.target.closest("[data-demo-idx]");
  if (!card) return;
  const item = demoMediaCatalog.videos[Number(card.dataset.demoIdx)];
  if (item) loadDemoVideo(item);
});

demoImagesGrid.addEventListener("click", (e) => {
  const card = e.target.closest("[data-demo-idx]");
  if (!card) return;
  const item = demoMediaCatalog.images[Number(card.dataset.demoIdx)];
  if (item) loadDemoImage(item);
});

function renderRoadReports() {
  const filtered = cachedIncidents.filter((inc) => {
    if (reportFilter === "OPEN") return inc.status === "OPEN";
    if (reportFilter === "RESOLVED") return inc.status === "RESOLVED";
    if (reportFilter === "CRITICAL_HIGH") return inc.severity === "CRITICAL" || inc.severity === "HIGH";
    return true;
  });

  reportsCountChip.textContent = String(cachedIncidents.length);

  if (!filtered.length) {
    roadReportsList.innerHTML = `<div style="padding:18px;text-align:center;color:var(--muted);font-size:13px;background:var(--surface-2);border-radius:10px;border:1px solid var(--border);">No road reports match this filter yet. Inspect a demo image or video and click <strong>File Report</strong>!</div>`;
    return;
  }

  roadReportsList.innerHTML = filtered
    .map(
      (inc) => `
      <div class="report-card">
        <img src="${escapeHtml(inc.image_path)}" alt="Evidence" data-preview-src="${escapeHtml(inc.image_path)}" data-preview-cap="${escapeHtml(inc.damage_type)} (${escapeHtml(inc.severity)}) — ${escapeHtml(inc.road_name)}" />
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="sev-pill ${escapeHtml(inc.severity)}">${escapeHtml(inc.severity)}</span>
            <strong style="font-size:13px;">${escapeHtml(inc.damage_type)}</strong>
            <span style="font-size:11px;color:var(--muted);">· ${escapeHtml(inc.status)}</span>
          </div>
          <div style="font-size:12px;color:#cbd5e1;margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${escapeHtml(inc.road_name)}
          </div>
          <div style="font-size:11px;color:var(--muted);margin-top:2px;">
            ${escapeHtml(inc.authority_name)} · Conf: ${(inc.max_confidence * 100).toFixed(0)}% · Reports: <strong>${inc.confirmations}</strong>
          </div>
          <div class="report-actions">
            <button type="button" class="mini-btn" data-preview-src="${escapeHtml(inc.image_path)}" data-preview-cap="${escapeHtml(inc.damage_type)} (${escapeHtml(inc.severity)}) — ${escapeHtml(inc.road_name)}">View Evidence</button>
            <a class="mini-btn" href="/dashboard">Authority Map →</a>
          </div>
        </div>
      </div>`
    )
    .join("");
}

roadReportsList.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-preview-src]");
  if (!trigger) return;
  modalImg.src = trigger.dataset.previewSrc;
  modalCaption.textContent = trigger.dataset.previewCap || "Incident Evidence";
  previewModal.classList.add("open");
});

modalCloseBtn.addEventListener("click", () => previewModal.classList.remove("open"));
previewModal.addEventListener("click", (e) => {
  if (e.target === previewModal) previewModal.classList.remove("open");
});

let demoInitialized = false;
async function refreshTelemetryAndReports() {
  try {
    const [presRes, statsRes, incRes] = await Promise.all([
      fetch("/api/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_id: CLIENT_ID, mode: currentMode, page: "studio" })
      }),
      fetch("/api/stats"),
      fetch("/api/incidents")
    ]);

    if (presRes.ok && statsRes.ok) {
      const stats = await statsRes.json();
      const liveUsers = stats.live_users ?? 1;
      liveUsersHeaderEl.textContent = String(liveUsers);
      totalFilesHeaderEl.textContent = String(stats.total_report_files ?? 0);
      kpiLiveUsers.textContent = String(liveUsers);
      kpiReportFiles.textContent = String(stats.total_report_files ?? 0);
      kpiConfirmations.textContent = String(stats.total_confirmations ?? 0);
      kpiOpenCases.textContent = String(stats.open_incidents ?? 0);

      if (!demoInitialized && stats.demo_media) {
        demoInitialized = true;
        renderDemoLibrary(stats.demo_media);
        if (stats.demo_media.images.length > 0 && mediaKind === "none") {
          loadDemoImage(stats.demo_media.images[0]);
        }
      }
    }

    if (incRes.ok) {
      const data = await incRes.json();
      cachedIncidents = data.incidents || [];
      renderRoadReports();
    }
  } catch (err) {
    console.warn("Telemetry refresh failed:", err);
  }
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
startSensors();
updateQueueCount();
flushQueue();
loadModel();
refreshTelemetryAndReports();
setInterval(refreshTelemetryAndReports, 5000);
