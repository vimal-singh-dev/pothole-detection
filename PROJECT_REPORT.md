# RoadGuard AI — Technical Architecture & Audit Report

> **Repository:** `pothole_detection` (`https://github.com/vimal-singh-dev/pothole-detection.git`)  
> **Audit Date:** 2026-12-08  
> **Scope:** Full-stack audit of backend API (`backend/`), browser PWA & edge inference (`static/`), and ML training/export pipeline (`road-monitor/`).  
> **Dependency Manifest Note:** No `package.json`, `requirements.txt`, `pyproject.toml`, `Dockerfile`, or `.env.example` exists in the repository; Python package versions are verified directly from `venv`, and frontend library versions from the HTML script/stylesheet imports.

---

## 1. Executive Summary

### Project Purpose
**RoadGuard AI** is an end-to-end edge-inference road damage detection, civic incident reporting, and authority dispatch platform. Traditional municipal road inspections rely on periodic manual surveys that miss rapidly forming potholes and incur high server bandwidth costs if raw dashcam video streams are uploaded continuously. RoadGuard AI solves this by moving computer vision inference to the client browser using **ONNX Runtime Web**, capturing and uploading only geotagged, privacy-blurred JPEG evidence snapshots when road damage is detected, spatially deduplicating repeat sightings within 10 meters, and automatically routing prioritized alerts to the responsible Indian road authority (`NHAI`, `STATE_PWD`, or `MUNICIPAL`) on a live **Leaflet** monitoring portal.

### Architectural Design Goals
* **Zero-Server-GPU Edge Inference:** Offloads YOLOv8 object detection (`640×640` input) to the user's browser via WebGPU/WebAssembly, eliminating cloud GPU inference costs and enabling sub-second visual feedback.
* **Offline-First Field Reliability:** Buffers reports in browser `IndexedDB` (`roadguard-queue`) during cellular dead zones and caches static assets via a network-first Service Worker (`static/sw.js`).
* **Privacy-by-Default Ingestion:** Automatically detects and Gaussian-blurs human faces on the backend (`blur_privacy_regions` via OpenCV Haar Cascades) before saving evidence snapshots to `uploads/`.
* **Automated Civic Triage & Deduplication:** Combines GPS proximity matching (`haversine_meters <= 10.0`), accelerometer bump correlation, multi-pass confirmation counting, and OpenStreetMap Nominatim reverse-geocoding to prevent duplicate tickets and route alerts accurately.

### Key Capabilities
* **Multi-Mode Client Studio (`static/index.html`, `static/app.js`):** Supports **Pre-recorded Demo** (8 curated Indian road images and 2 `.webm` dashcam videos), **Live Dashcam** (rear/webcam stream + Geolocation API + `devicemotion` bump sensing + optional auto-reporting), and **Upload Media** (local images/videos), with a live confidence slider (`10%–80%`, default `25%`).
* **Real-Time Telemetry & Presence (`POST /api/presence`, `GET /api/stats`):** Tracks active connected browser sessions (`live_users` with 25-second TTL), saved evidence file counts (`total_report_files`), total confirmations, and unresolved severity totals.
* **Authority Monitoring Portal (`static/dashboard.html` at `/dashboard`):** Displays an interactive OpenStreetMap Leaflet map with severity-coded markers, search/status/severity filters, **Locate on Map** fly-to navigation, evidence preview modal, status lifecycle management (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`), and dispatched alert logs.
* **Automated Dataset & Model Pipeline (`road-monitor/train_and_export.py`):** Streams `RDD2022/India.zip` (`526.7 MB`) from Figshare's `13.26 GB` ZIP64 bundle via HTTP `Range` requests, merges `Pothole.Dataset.IVCNZ.zip` (`1,243` close-up pothole images) plus `10%` clean background frames (`v2_rdd_ivcnz_neg10`), trains YOLOv8, and exports `static/models/best.onnx`.

---

## 2. Technology Stack & External Services

### Table A — Core Tech Stack

| Category | Technology / Library | Version | Role in Project |
| :--- | :--- | :--- | :--- |
| Language (Backend & ML) | Python | `3.13.14` | Runtime for FastAPI server (`backend/main.py`) and ML pipeline (`train_and_export.py`) |
| Web Framework | FastAPI | `0.165.2` | REST API (`/api/reports`, `/api/incidents`, `/api/stats`, `/api/presence`) & static hosting |
| ASGI Server | Uvicorn | `0.56.0` | Local ASGI web server with hot-reload (`uvicorn.run("backend.main:app", ...)`) |
| Multipart Parsing | python-multipart | `0.0.34` | Parses `multipart/form-data` fields (`Form`, `UploadFile`) in `POST /api/reports` & `PATCH` |
| Database | SQLite (`sqlite3`) | Python stdlib | Embedded relational persistence (`road_monitor.db`) for `incidents` and `alerts_log` |
| Computer Vision | OpenCV (`opencv-python` / `opencv-python-headless`) | `5.1.0.95` | JPEG decode/encode (`imdecode`, `imencode`) and Haar Cascade face blurring (`GaussianBlur`) |
| Numerical Computing | NumPy | `2.5.4` | Byte-buffer-to-array conversion (`np.frombuffer`) in `backend/main.py` |
| Deep Learning Training | Ultralytics YOLO | `8.4.230` | YOLOv8 model training (`yolov8n.pt` / `yolov8s.pt`) and ONNX graph export |
| Deep Learning Framework | PyTorch / TorchVision | `2.15.0+cu132` / `0.29.2+cu132` | CUDA-enabled neural network training backend on RTX 3050 GPU |
| ONNX Tooling | ONNX / ONNXSlim / ONNX Runtime | `1.23.2` / `0.1.99` / `1.32.0` | ONNX opset 12 export, graph slimming (`simplify=True`), and model verification |
| HTTP Client | Requests | `2.34.2` | Nominatim reverse-geocoding, webhook delivery, Figshare API, and dataset streaming |
| Progress CLI | tqdm | `4.70.1` | Terminal download progress bars in `road-monitor/train_and_export.py` |
| Browser AI Runtime | ONNX Runtime Web (`ort.webgpu.min.js`) | `1.20.1` (CDN) | In-browser YOLOv8 inference using WebGPU with WebAssembly (`wasm`) fallback |
| Mapping UI | Leaflet | `1.9.4` (CDN) | Interactive OpenStreetMap incident map in `static/dashboard.html` |
| Browser Storage & PWA | IndexedDB + Service Worker + Web Manifest | Browser Native | Offline report queue (`roadguard-queue`) and network-first PWA caching (`roadguard-v4`) |

### Table B — AI Models & External APIs

| Model / Service Name | Provider | Exact File Where Invoked | Specific Purpose |
| :--- | :--- | :--- | :--- |
| `best.onnx` (YOLOv8n trained on RDD2022 India) | Self-trained (`ultralytics` / ONNX Runtime Web) | `static/app.js` (`loadModel`, `runInferenceOnCurrentMedia`) | Client-side 4-class road damage detection (`D00`, `D10`, `D20`, `D40`) at `640×640` |
| `yolov8n.pt` / `yolov8s.pt` | Ultralytics | `road-monitor/train_and_export.py` (`train_and_export`) | Pretrained COCO backbone weights fine-tuned on road damage datasets |
| `haarcascade_frontalface_default.xml` | OpenCV (`cv2.data.haarcascades`) | `backend/main.py` (`blur_privacy_regions`) | Detects pedestrian/driver faces in uploaded snapshots and applies `(35, 35)` Gaussian blur |
| OpenStreetMap Nominatim (`/reverse`) | OpenStreetMap | `backend/main.py` (`resolve_authority`) | Reverse-geocodes `(lat, lon)` to road name, road type, and city for authority routing |
| OpenStreetMap Tile Server | OpenStreetMap | `static/dashboard.html` (`L.tileLayer`) | Serves raster map tiles for the Authority Monitoring Portal |
| Figshare API v2 (`/v2/articles/21431547/files`) | Figshare | `road-monitor/train_and_export.py` (`download_rdd2022`) | Locates `RDD2022_released_through_CRDDC2022.zip` and streams `RDD2022/India.zip` via Range |
| GitHub Releases (`jaygala24/pothole-detection`) | GitHub | `road-monitor/train_and_export.py` (`download_closeup_potholes`) | Downloads `Pothole.Dataset.IVCNZ.zip` (`1,243` close-up/wet pothole images) |
| Authority Webhooks & SMTP SSL | Configurable per authority / SMTP provider | `backend/main.py` (`dispatch_authority_alert`) | Sends JSON incident payloads to webhooks and alert emails via `smtplib.SMTP_SSL` |

---

## 3. Annotated Repository Structure

*(Excludes `.git`, `venv`, `__pycache__`, `road-monitor/datasets`, and `road-monitor/runs`.)*

```text
pothole_detection/
├── .gitignore                          # Excludes venv/, datasets/, runs/, *.pt, *.zip, road_monitor.db, uploads/
├── PROJECT_REPORT.md                   # Comprehensive technical architecture & audit report (Markdown)
├── PROJECT_REPORT.pdf                  # Print-formatted PDF export of PROJECT_REPORT.md
├── road_monitor.db                     # Local SQLite database storing incidents and alerts_log tables
├── backend/                            # FastAPI backend application package
│   ├── __init__.py                     # Package marker enabling `python -m backend.main`
│   ├── authorities.json                # Authority routing registry (NHAI, STATE_PWD, MUNICIPAL)
│   └── main.py                         # FastAPI app, REST endpoints, SQLite init, OpenCV blur, Nominatim & alerts
├── road-monitor/                       # Model training & ONNX export workspace
│   ├── train_and_export.py             # Downloads RDD2022 + IVCNZ, converts to YOLO, trains & exports best.onnx
│   ├── yolov8n.pt                      # Downloaded YOLOv8 nano base weights (used in initial 35-epoch run)
│   └── yolov8s.pt                      # YOLOv8 small base weights reference (configured for v2 80-epoch run)
├── static/                             # Frontend PWA assets served by FastAPI
│   ├── index.html                      # Dashcam & Pre-recorded Demo Studio UI (KPIs, canvas, demo library, feed)
│   ├── app.js                          # Client-side ONNX Runtime Web inference, IndexedDB queue & report filing
│   ├── dashboard.html                  # Authority Monitoring Portal (Leaflet map, filters, status PATCH, alerts)
│   ├── manifest.json                   # PWA web app manifest (landscape, standalone, #0a0d12 theme)
│   ├── sw.js                           # Service Worker (roadguard-v4) with network-first caching & offline fallback
│   ├── demo/                           # Curated pre-recorded road assets for zero-camera testing
│   │   ├── images/                     # 8 Indian road images (potholes, alligator cracks, longitudinal cracks)
│   │   └── videos/                     # 2 VP8 WebM dashcam clips (highway_pothole_patrol.webm, urban_arterial_scan.webm)
│   └── models/                         # Exported inference model directory
│       └── best.onnx                   # Exported YOLOv8 ONNX model (12.78 MB, opset 12, [1,3,640,640]->[1,8,8400])
└── uploads/                            # Privacy-blurred JPEG evidence snapshots saved per incident (e.g. 51c9bf33.jpg)
```

---

## 4. System Architecture Diagram

The system separates into three distinct operational planes:
1. **Client Edge Inference Plane (`static/`):** All video/image decoding, `640×640` letterboxing, neural network inference (`best.onnx`), and bounding-box rendering run inside the browser. Only confirmed/filed events cross the network.
2. **Backend Ingestion & Dispatch Plane (`backend/main.py`):** Handles privacy sanitization (face blurring), spatial deduplication, severity scoring, reverse-geocoded authority assignment, SQLite persistence, and multi-channel alert dispatch.
3. **Offline ML Training Plane (`road-monitor/train_and_export.py`):** Independently fetches public road damage datasets, normalizes annotations to 4 YOLO classes, trains on CUDA GPU, and publishes `best.onnx` into `static/models/`.

```mermaid
flowchart TD
    subgraph Browser["Browser Client (PWA)"]
        UI["Dashcam & Demo Studio (static/index.html + app.js)"]
        Dash["Authority Portal (static/dashboard.html)"]
        ORT["ONNX Runtime Web (best.onnx via WebGPU/WASM)"]
        IDB["IndexedDB (roadguard-queue)"]
        SW["Service Worker (static/sw.js)"]
    end

    subgraph Backend["FastAPI Backend (backend/main.py)"]
        API["REST Endpoints (/api/reports, /api/incidents, /api/stats, /api/presence)"]
        Blur["Privacy Filter (OpenCV Haar Cascade Blur)"]
        Geo["Authority Router (resolve_authority)"]
        Alert["Alert Dispatcher (dispatch_authority_alert)"]
        Pres["In-Memory Presence Store (_active_clients)"]
    end

    subgraph Storage["Local Persistence"]
        DB["SQLite (road_monitor.db: incidents, alerts_log)"]
        Uploads["Evidence Store (uploads/*.jpg)"]
        AuthCfg["Authority Config (backend/authorities.json)"]
        DemoAssets["Demo Media (static/demo/images & videos)"]
    end

    subgraph External["External Services & Training Sources"]
        Nom["OpenStreetMap Nominatim API"]
        Tiles["OpenStreetMap Tile Server"]
        Webhook["Authority Webhook / SMTP SSL"]
        Train["Training Pipeline (road-monitor/train_and_export.py)"]
        Figshare["Figshare API (RDD2022) & GitHub (IVCNZ)"]
    end

    UI -->|"Preprocess 640x640 frame"| ORT
    ORT -->|"Detections [x1,y1,x2,y2,cls,conf]"| UI
    UI -->|"Offline buffer"| IDB
    IDB -->|"Flush on online"| API
    SW -->|"Network-first cache"| UI
    UI -->|"Heartbeat & stats poll (5s)"| API
    Dash -->|"Fetch incidents, stats & PATCH status"| API
    Dash -->|"Map tiles"| Tiles

    API --> Pres
    API --> DemoAssets
    API --> Blur
    Blur --> Uploads
    API --> Geo
    Geo -->|"Reverse geocode"| Nom
    API --> DB
    API --> Alert
    AuthCfg --> Alert
    Alert --> Webhook

    Figshare -->|"Download & merge datasets"| Train
    Train -->|"Export opset 12"| ORT
```

---

## 5. End-to-End Execution Workflow

### A. REST API Contract Reference (`backend/main.py`)

| Method & Path | Handler | Request Payload | Response / Behavior |
| :--- | :--- | :--- | :--- |
| `GET /` | `serve_dashcam()` | None | Returns `static/index.html` |
| `GET /dashboard` | `serve_dashboard()` | None | Returns `static/dashboard.html` |
| `POST /api/reports` | `create_report()` | `Form`: `lat`, `lon`, `damage_type`, `confidence`, `bumped` (`bool`); `File`: `image` | Blurs faces, deduplicates within `10.0m`, creates or merges incident, dispatches alert |
| `POST /api/presence` | `heartbeat_presence()` | `JSON`: `{ client_id, mode, page }` | Updates `_active_clients` (25s TTL), returns `{ live_users, modes }` |
| `GET /api/stats` | `get_stats()` | None | Returns `live_users`, `total_report_files`, incident status/severity aggregates, and `demo_media` |
| `GET /api/incidents` | `list_incidents()` | None | Returns `{ incidents: [...], alerts: [...] }` (latest 50 alerts) |
| `PATCH /api/incidents/{id}/status` | `update_status()` | `Form`: `status` (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`) | Updates incident status & `updated_at`; returns `400` on invalid status or `404` if missing |

### B. SQLite Schema (`road_monitor.db` via `init_db()`)

* **`incidents` table:** `id` (`TEXT PRIMARY KEY`), `lat` (`REAL`), `lon` (`REAL`), `damage_type` (`TEXT`), `max_confidence` (`REAL`), `confirmations` (`INTEGER DEFAULT 1`), `bumped_count` (`INTEGER DEFAULT 0`), `severity` (`TEXT`), `road_name` (`TEXT`), `authority_code` (`TEXT`), `authority_name` (`TEXT`), `status` (`TEXT DEFAULT 'OPEN'`), `image_path` (`TEXT`), `created_at` (`TEXT`), `updated_at` (`TEXT`).
* **`alerts_log` table:** `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`), `incident_id` (`TEXT`), `authority_name` (`TEXT`), `channel` (`TEXT`), `recipient` (`TEXT`), `message` (`TEXT`), `sent_at` (`TEXT`).

### C. Step-by-Step Code Trace & Domain Logic

1. **Client Media Intake & Letterbox Preprocessing (`static/app.js`):**
   * On page load, `loadModel()` initializes `ort.InferenceSession.create("/models/best.onnx", ...)` preferring `["webgpu", "wasm"]` with fallback to `["wasm"]`. Simultaneously, `refreshTelemetryAndReports()` posts a heartbeat to `/api/presence`, fetches `/api/stats` and `/api/incidents`, populates the demo media library, and auto-loads the first demo road image (`pothole_nh48_01.jpg`).
   * `runInferenceOnCurrentMedia()` (guarded by an `inferring` mutex so concurrent ONNX `session.run()` calls cannot overlap) invokes `preprocessElement(el, mw, mh)`. It computes `scale = Math.min(640 / mw, 640 / mh)`, fills `prepCanvas` (`640×640`) with `rgb(114,114,114)`, draws the centered media frame, and converts RGBA pixels into a planar `CHW` `Float32Array` normalized to `[0.0, 1.0]` inside `ort.Tensor("float32", floatData, [1, 3, 640, 640])`.
2. **YOLOv8 Anchor Decoding, NMS & Aspect-Accurate Rendering (`static/app.js`):**
   * `session.run(feeds)` returns `output0` of shape `[1, 8, 8400]` (`4` box coordinates `cx, cy, w, h` + `4` class scores `D00, D10, D20, D40` across `8,400` anchors).
   * `decodeYolo()` filters anchors exceeding `confThreshold` (default `0.25`, live-adjustable via `#conf-slider`), un-pads/un-scales bounding boxes to original media coordinates, and runs class-wise greedy NMS (`iou(top, cand) > 0.45`).
   * `drawDetections()` computes the `object-fit: contain` transform (`fitScale`, `offX`, `offY`) onto `#overlay` so bounding boxes align pixel-for-pixel across arbitrary image/video aspect ratios. Clicking any box on `#overlay` or chip in `#det-list` selects that detection (`selectedDetIdx`).
3. **Annotated Snapshot Capture & Offline Queueing (`static/app.js`):**
   * Clicking `#file-report-btn` (or triggering Live Dashcam auto-report when `> 4000ms` elapsed or `haversineMeters > 8m`) runs `fileSelectedReport()`, which draws the source frame and bounding boxes onto an offscreen canvas (`captureAnnotatedBlob()`), encodes a JPEG (`0.85`), persists the record in IndexedDB via `enqueueReport()`, and calls `flushQueue()` -> `postReportRecord()` (`POST /api/reports`). If offline, the record remains queued until `window.addEventListener("online", ...)` fires.
4. **Privacy Blurring, Spatial Deduplication & Severity Scoring (`backend/main.py`):**
   * `create_report()` sanitizes the image with `blur_privacy_regions()`: decodes via `cv2.imdecode`, runs `haarcascade_frontalface_default.xml` (`scaleFactor=1.2, minNeighbors=4`), blurs each face ROI with `cv2.GaussianBlur(..., (35, 35), 20)`, and re-encodes at JPEG quality `80`.
   * **Deduplication:** Queries unresolved incidents (`status != 'RESOLVED' AND damage_type = ?`) and checks `haversine_meters(lat, lon, r["lat"], r["lon"]) <= 10.0`. Matches increment `confirmations` and `bumped_count` and update `max_confidence` and `severity`.
   * **Severity Formula (`compute_severity`):** Starts at `score = 1`; adds `+2` for `D40` (Pothole) or `+1` for `D20` (Alligator); `+1` if `bumped_count > 0`; `+1` if `confirmations >= 3` or `conf >= 0.75`. Maps `>=5 -> CRITICAL`, `>=4 -> HIGH`, `>=2 -> MEDIUM`, `<2 -> LOW`.
5. **Authority Routing & Multi-Channel Alerting (`backend/main.py` & `static/dashboard.html`):**
   * New incidents are saved to `uploads/<uuid[:8]>.jpg`. `resolve_authority(lat, lon)` queries OpenStreetMap Nominatim (`zoom=17`, `timeout=4`) and classifies `motorway`/`trunk`/`NH` -> `NHAI`, `primary`/`secondary`/`SH` -> `STATE_PWD`, otherwise `MUNICIPAL (<city>)`.
   * `dispatch_authority_alert()` logs an alert with a Google Maps link into `alerts_log` (`channel = "DASHBOARD_QUEUE"`), optionally `POST`s JSON to `webhook_url` (`channel = "WEBHOOK"`), and optionally sends an email via `smtplib.SMTP_SSL` (`channel = "EMAIL_AND_QUEUE"`).
   * `static/dashboard.html` polls `/api/incidents` and `/api/stats` every 5 seconds to render Leaflet markers and allow status transitions (`PATCH /api/incidents/{id}/status`).

### D. End-to-End Request Sequence Diagram

```mermaid
sequenceDiagram
    actor User
    participant Studio as "Studio UI (app.js)"
    participant ORT as "ONNX Runtime Web (best.onnx)"
    participant IDB as "IndexedDB Queue"
    participant API as "FastAPI (backend/main.py)"
    participant Nom as "Nominatim API"
    participant DB as "SQLite (road_monitor.db)"
    participant Portal as "Authority Portal (dashboard.html)"

    User->>Studio: Load demo / upload media / start dashcam
    Studio->>ORT: preprocessElement() -> Tensor [1,3,640,640]
    ORT-->>Studio: output0 [1,8,8400]
    Studio->>Studio: decodeYolo() + NMS -> drawDetections()
    User->>Studio: Click "File Report"
    Studio->>IDB: enqueueReport(lat, lon, cls, conf, bumped, blob)
    IDB->>API: POST /api/reports (multipart/form-data)
    API->>API: blur_privacy_regions() (Haar Cascade GaussianBlur)
    API->>DB: Query unresolved incidents of same damage_type
    alt Within 10.0 meters
        API->>DB: UPDATE confirmations, bumped_count, severity
        API-->>Studio: 200 {"status": "merged"}
    else New incident
        API->>Nom: GET /reverse?lat=...&lon=...
        Nom-->>API: road_name, road_type, city
        API->>DB: INSERT INTO incidents + save uploads/{id}.jpg
        API->>DB: dispatch_authority_alert() -> INSERT INTO alerts_log
        API-->>Studio: 200 {"status": "created", "incident": ...}
    end
    Portal->>API: GET /api/incidents & GET /api/stats (every 5s)
    API-->>Portal: Incidents, alerts, live_users, total_report_files
    User->>Portal: Change status (OPEN/ACKNOWLEDGED/RESOLVED)
    Portal->>API: PATCH /api/incidents/{id}/status
    API->>DB: UPDATE incidents SET status = ?
```

### E. ML Training & ONNX Export Pipeline (`road-monitor/train_and_export.py`)

1. **Remote ZIP64 Range Extraction (`download_rdd2022`):** Because Figshare article `21431547` bundles all 6 countries inside a `13.26 GB` ZIP64 archive (`RDD2022_released_through_CRDDC2022.zip`), `_find_remote_zip_entry()` parses the remote ZIP64 End of Central Directory and Central Directory via HTTP `Range` requests, locates `RDD2022/India.zip` (`526,709,145` bytes, stored uncompressed with `compress_method=0`), and streams only that `502.3 MB` slice via a `.part` temp file.
2. **Close-Up Pothole Augmentation (`download_closeup_potholes` & `convert_voc_to_yolo`):** Downloads `Pothole.Dataset.IVCNZ.zip` (`173.5 MB`, `1,243` close-up pothole images) and remaps its class `0` -> `3` (`D40`), merges `3,223` annotated `RDD2022_India` images plus `446` (`10%`) clean road background images with empty `.txt` labels, producing `4,912` total images (`4,175` train / `737` val, marker `v2_rdd_ivcnz_neg10`).
3. **Training & Export (`train_and_export`):** Configured for `yolov8s.pt`, `80` epochs (`patience=20`), `imgsz=640`, `batch=8`, `scale=0.85`, `mosaic=1.0`, `copy_paste=0.1`, `workers=0` on Windows (preventing `multiprocessing.spawn` DataLoader deadlocks), exporting `best.pt` to `static/models/best.onnx` (`opset=12`, `simplify=True`). *(Note: the currently deployed `best.onnx` is from the prior `yolov8n` 35-epoch `RDD2022_India`-only run: `mAP50 = 0.35895`, `recall = 0.36098`, `precision = 0.60222`.)*

---

## 6. Setup, Configuration & Deployment

### Environment Variables

*(Extracted from `backend/main.py` lines 241–251; no `.env.example` file exists in the repository.)*

| Variable Name | Required? | Description / Example Format |
| :--- | :--- | :--- |
| `SMTP_HOST` | Optional | SMTP server hostname for email alerts (e.g., `smtp.gmail.com`). Email dispatch is skipped if unset. |
| `SMTP_PORT` | Optional | SMTP SSL port (defaults to `"465"` in `os.getenv("SMTP_PORT", "465")`). |
| `SMTP_USER` | Optional | Sender email username for SMTP SSL login and `From` header (e.g., `alerts@example.com`). |
| `SMTP_PASS` | Optional | SMTP password or app-specific token for `srv.login(smtp_user, smtp_pass)`. |

### Authority Configuration (`backend/authorities.json`)
Authority recipients and webhook endpoints are defined under keys `NHAI`, `STATE_PWD`, and `MUNICIPAL`, each containing `name`, `email`, and `webhook_url`.

### Installation & Run Commands

1. **Create and activate a Python virtual environment (Windows PowerShell):**
   ```powershell
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   ```

2. **Install required Python dependencies:**
   ```powershell
   pip install fastapi uvicorn python-multipart opencv-python-headless numpy requests tqdm ultralytics torch torchvision onnx onnxslim onnxruntime
   ```

3. **Run the FastAPI web application:**
   ```powershell
   .\venv\Scripts\python.exe -m backend.main
   ```
   * **Dashcam & Demo Studio:** Open `http://127.0.0.1:8000/` or `http://localhost:8000/` *(Use `localhost` on Windows for camera `getUserMedia`, GPS, and Service Worker secure-context support; do not navigate to `0.0.0.0`, which raises `ERR_ADDRESS_INVALID` on Windows.)*
   * **Authority Monitoring Portal:** Open `http://127.0.0.1:8000/dashboard`

4. **(Optional) Prepare dataset, train `yolov8s`, and export `static/models/best.onnx`:**
   ```powershell
   # Prepare merged RDD2022_India + IVCNZ close-up pothole dataset only:
   .\venv\Scripts\python.exe .\road-monitor\train_and_export.py --prepare-only

   # Full training (80 epochs, yolov8s.pt) and ONNX export to static/models/best.onnx:
   .\venv\Scripts\python.exe .\road-monitor\train_and_export.py
   ```
   After overwriting `static/models/best.onnx`, hard-refresh the browser (`Ctrl+Shift+R`) so the browser loads the new ONNX weights.

---

## 7. Technical Observations & Recommendations

1. **No Dependency Lockfile (`requirements.txt` / `pyproject.toml`):**
   * *Evidence:* No manifest exists at the repository root; packages are only installed inside the gitignored `venv/`.
   * *Impact:* Rebuilding on another machine or CI/CD runner requires manually inferring package versions.
   * *Recommendation:* Split and pin `requirements.txt` (lightweight FastAPI + OpenCV runtime) and `requirements-train.txt` (`torch`, `ultralytics`, `onnx`, `onnxslim`).
2. **Blocking Synchronous I/O Inside `async def create_report` (`backend/main.py`):**
   * *Evidence:* `create_report()` is declared `async def` (line 269) but synchronously executes `requests.get()` (Nominatim `timeout=4`), `requests.post()`, `smtplib.SMTP_SSL()`, `cv2` image decoding/blurring, and `sqlite3` writes on the event loop thread.
   * *Impact:* High-latency Nominatim or SMTP calls stall all concurrent API requests, including `/api/presence` and `/api/stats` polling.
   * *Recommendation:* Change `create_report` to a standard `def` (so FastAPI runs it in AnyIO's threadpool) or move `dispatch_authority_alert` to `BackgroundTasks` and use `httpx.AsyncClient`.
3. **In-Memory Presence & Single-Worker Assumption (`backend/main.py`):**
   * *Evidence:* `_active_clients` (line 32) is an unguarded module-level `dict`, and `uvicorn.run(..., reload=True)` (line 447) forces single-process reload mode.
   * *Impact:* Scaling to `--workers > 1` causes split-brain `live_users` counts; leaving `reload=True` in production wastes CPU on file watching.
   * *Recommendation:* Store presence heartbeats in SQLite/Redis for multi-worker deployments and gate `reload=True` behind an environment variable (e.g., `UVICORN_RELOAD`).
4. **Placeholder Authority Config & Unauthenticated Status Mutations (`backend/authorities.json`, `backend/main.py`):**
   * *Evidence:* `authorities.json` uses `@example.gov.in` placeholder emails and empty `webhook_url` strings; `PATCH /api/incidents/{incident_id}/status` (line 416) has no authentication check.
   * *Impact:* Anyone on the network can mark incidents `RESOLVED`, and external notifications default to `DASHBOARD_QUEUE` only.
   * *Recommendation:* Add bearer/API-key authentication to `PATCH /api/incidents/{id}/status` and populate real webhook/SMTP endpoints before public deployment.
5. **Model Domain Generalization & Missing Test Suite (`static/models/best.onnx`, `road-monitor/train_and_export.py`):**
   * *Evidence:* Empirical evaluation of the current `best.onnx` (`yolov8n`, 35 epochs on `RDD2022_India`, `mAP50 = 0.35895`, `recall = 0.36098`) on close-up water-filled potholes yielded `D40` confidences of `0.020–0.046`, below detection thresholds. While `train_and_export.py` and `datasets/rdd_yolo` (`v2_rdd_ivcnz_neg10`, `4,912` images) are now updated, the `80`-epoch `yolov8s` training has not yet been executed.
   * *Recommendation:* Run `.\venv\Scripts\python.exe .\road-monitor\train_and_export.py` to publish the upgraded `best.onnx`, and add a `tests/` suite using `fastapi.testclient.TestClient` to cover deduplication, severity scoring, and endpoint contracts.
