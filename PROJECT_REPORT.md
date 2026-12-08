# RoadGuard AI — Technical Project Report

> **Edge AI & Civic Infrastructure Monitoring**  
> **Edge-Inference Road Damage Detection & Authority Dispatch System**
>
> **Repository:** `https://github.com/vimal-singh-dev/pothole-detection.git`  
> **Audit & Documentation Date:** 08 December 2026  
> **Primary Architecture:** FastAPI + SQLite + OpenCV + YOLOv8 + ONNX Runtime Web  
> **Target Domain:** Automated Road Surface Inspection & Civic Authority Routing  
> **System Scope:** Client Edge Inference PWA (`static/`), Backend API & Alert Engine (`backend/`), Dataset & ONNX Training Pipeline (`road-monitor/`)  
> **Core Deliverables:** Real-Time 4-Class Detector (`D00, D10, D20, D40`), OpenCV Privacy Blur & 10m Spatial Deduplication, Leaflet Authority Portal (`/dashboard`)

---

## Declaration

I hereby declare that the technical project report entitled **“RoadGuard AI — Edge-Inference Road Damage Detection & Authority Dispatch System”** is an authentic record of the software engineering and machine learning work carried out and documented in the repository `https://github.com/vimal-singh-dev/pothole-detection.git`.

All architectural descriptions, API contracts, database schemas, model metrics, and code listings presented in this report are derived directly from the implemented codebase (`backend/`, `static/`, and `road-monitor/`). External datasets, frameworks, and open-source libraries used in the system have been duly acknowledged in the References section.

* **Date:** 08 December 2026
* **Repository:** `vimal-singh-dev/pothole-detection`
* **Branch:** `main`

---

## Acknowledgement

I express my sincere gratitude to the open-source communities and research teams whose tools and datasets made **RoadGuard AI** possible. In particular, the multi-national **RDD2022** road damage dataset (Sekilab / CRDDC'2022, hosted on Figshare) and the **IVCNZ** close-up pothole dataset provided the labeled imagery essential for training and evaluating the YOLOv8 detection models.

Special appreciation is extended to the maintainers of **FastAPI**, **Ultralytics YOLOv8**, **ONNX Runtime Web**, **OpenCV**, **Leaflet**, and **OpenStreetMap Nominatim**, whose documentation and libraries enabled seamless integration across browser edge inference, privacy-preserving image ingestion, and geospatial authority dispatch.

Finally, I thank my peers, mentors, and well-wishers for their continuous support, constructive feedback, and encouragement throughout the design, testing, and documentation of this project.

---

## Abstract

Road surface deterioration—including potholes, alligator fatigue cracking, and longitudinal or transverse fractures—poses severe safety and vehicle-maintenance risks across urban and highway networks. Traditional municipal inspection relies on periodic manual surveys that miss rapidly forming cavities, while naive cloud-based dashcam architectures incur high bandwidth and server-side GPU costs when streaming raw video continuously. This report documents **RoadGuard AI**, an end-to-end edge-inference road damage detection and civic reporting platform engineered to solve both bottlenecks.

In the client tier, a Progressive Web Application (`static/index.html`, `static/app.js`) executes a simplified YOLOv8 model (`static/models/best.onnx`) directly in the browser via **ONNX Runtime Web** (preferring WebGPU with WebAssembly fallback). Users can inspect pre-recorded Indian road images and WebM dashcam clips, stream live camera feeds paired with browser Geolocation and `devicemotion` bump sensing, or upload custom road media. Reports are buffered offline in browser `IndexedDB` (`roadguard-queue`) and flushed automatically upon reconnection.

On the server tier, a Python **FastAPI** service (`backend/main.py`) sanitizes uploaded snapshots by detecting and Gaussian-blurring human faces via OpenCV Haar Cascades (`blur_privacy_regions`), deduplicates repeat sightings within `10.0` meters using the Haversine formula, computes an urgency severity tier (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), and reverse-geocodes coordinates via **OpenStreetMap Nominatim** to route alerts to Indian road authorities (`NHAI`, `STATE_PWD`, `MUNICIPAL`). Operators monitor cases on an interactive **Leaflet** portal (`/dashboard`). An automated training pipeline (`road-monitor/train_and_export.py`) prepares merged `RDD2022_India` and close-up `Pothole.Dataset.IVCNZ` data and exports `best.onnx`.

**Keywords:** Pothole detection, YOLOv8, ONNX Runtime Web, FastAPI, Edge AI, OpenCV privacy blurring, spatial deduplication, Leaflet, SQLite.

---

## Table of Contents

* [Introduction](#introduction)
* [1. Executive Summary](#1-executive-summary)
  * [1.1 Project Purpose & Problem Statement](#11-project-purpose--problem-statement)
  * [1.2 Architectural Design Goals & Baseline Metrics](#12-architectural-design-goals--baseline-metrics)
  * [1.3 Key Capabilities](#13-key-capabilities)
* [2. Technology Stack & External Services](#2-technology-stack--external-services)
  * [2.1 Core Tech Stack Inventory](#21-core-tech-stack-inventory)
  * [2.2 AI Models & External APIs](#22-ai-models--external-apis)
* [3. System Architecture & Repository Structure](#3-system-architecture--repository-structure)
  * [3.1 Operational Planes & Architecture Diagram](#31-operational-planes--architecture-diagram)
  * [3.2 Annotated Repository Structure & Module Matrix](#32-annotated-repository-structure--module-matrix)
* [4. Client Edge Inference & UI Module](#4-client-edge-inference--ui-module)
  * [4.1 Letterbox Preprocessing & Tensor Normalization](#41-letterbox-preprocessing--tensor-normalization)
  * [4.2 YOLOv8 Decoding, NMS & Aspect-Accurate Overlay](#42-yolov8-decoding-nms--aspect-accurate-overlay)
  * [4.3 Offline Queueing & Service Worker Caching](#43-offline-queueing--service-worker-caching)
* [5. Backend Ingestion, Privacy & Alerting Module](#5-backend-ingestion-privacy--alerting-module)
  * [5.1 Privacy Face Blurring & SQLite Schema](#51-privacy-face-blurring--sqlite-schema)
  * [5.2 Spatial Deduplication & Severity Scoring](#52-spatial-deduplication--severity-scoring)
  * [5.3 Authority Routing & Multi-Channel Dispatch](#53-authority-routing--multi-channel-dispatch)
* [6. ML Training & ONNX Export Pipeline](#6-ml-training--onnx-export-pipeline)
  * [6.1 Remote ZIP64 HTTP Range Extraction & Dataset Merging](#61-remote-zip64-http-range-extraction--dataset-merging)
  * [6.2 Training Progression & v2 Upgrade](#62-training-progression--v2-upgrade)
* [7. End-to-End Execution Workflow & API Design](#7-end-to-end-execution-workflow--api-design)
  * [7.1 REST API Contract Reference & Payloads](#71-rest-api-contract-reference--payloads)
  * [7.2 Step-by-Step Code Trace & Sequence Diagram](#72-step-by-step-code-trace--sequence-diagram)
* [8. Setup, Configuration & Deployment](#8-setup-configuration--deployment)
  * [8.1 Environment Variables & Authority Config](#81-environment-variables--authority-config)
  * [8.2 Installation & Execution Commands](#82-installation--execution-commands)
* [9. Technical Observations & Recommendations](#9-technical-observations--recommendations)
* [Conclusion](#conclusion)
* [References](#references)

---

## Introduction

Rapid urbanization and heavy freight traffic accelerate pavement wear, producing potholes, alligator cracking, and longitudinal fractures that endanger motorists and damage vehicles. Conventional road maintenance workflows depend on manual citizen complaints or infrequent inspection vans, resulting in delayed repairs and fragmented incident records across municipal and highway agencies.

**RoadGuard AI** addresses this challenge by combining browser-based deep learning inference with an automated civic reporting and authority dispatch backend. By running YOLOv8 directly on client devices via ONNX Runtime Web, the system eliminates server GPU bottlenecks while supporting pre-recorded demo media, live dashcam streams, offline IndexedDB buffering, OpenCV privacy protection, spatial deduplication, and real-time Leaflet map monitoring. The chapters that follow document the complete architecture, implementation details, training pipeline, API contracts, and deployment workflow.

---

## 1. Executive Summary

### 1.1 Project Purpose & Problem Statement
**RoadGuard AI** is an end-to-end edge-inference road damage detection, civic incident reporting, and authority dispatch platform. Traditional municipal road inspections rely on periodic manual surveys that miss rapidly forming potholes and incur prohibitive server bandwidth and GPU compute costs if raw dashcam video streams are uploaded continuously. RoadGuard AI resolves this by running YOLOv8 object detection directly inside the user's browser via **ONNX Runtime Web**, uploading only geotagged, privacy-blurred JPEG evidence snapshots when road damage is confirmed, spatially deduplicating repeat sightings within `10.0` meters, and routing prioritized alerts to the responsible Indian road authority (`NHAI`, `STATE_PWD`, or `MUNICIPAL`) on an interactive **Leaflet** portal.

### 1.2 Architectural Design Goals & Baseline Metrics
* **Zero-Server-GPU Edge Inference:** Offloads YOLOv8 object detection (`640×640` input) to the browser via WebGPU/WebAssembly, eliminating cloud GPU inference costs and providing immediate visual bounding-box feedback.
* **Offline-First Field Reliability:** Buffers pending reports in browser `IndexedDB` (`roadguard-queue`) during cellular dead zones and caches static assets via a network-first Service Worker (`static/sw.js`).
* **Privacy-by-Default Ingestion:** Automatically detects and Gaussian-blurs human faces on the backend (`blur_privacy_regions` via OpenCV Haar Cascades) before persisting evidence snapshots to `uploads/`.
* **Automated Civic Triage & Deduplication:** Combines GPS proximity matching (`haversine_meters <= 10.0`), accelerometer bump correlation, multi-pass confirmation counting, and OpenStreetMap Nominatim reverse-geocoding.

> **Observed System & Model Baseline**  
> Deployed Model: `static/models/best.onnx` (`12,776,203` bytes, ONNX opset 12) • 35-Epoch `yolov8n` Baseline: `mAP50 = 0.35895`, `recall = 0.36098`, `precision = 0.60222` • Prepared v2 Dataset (`v2_rdd_ivcnz_neg10`): `4,912` images (`4,175` train / `737` val) • Curated Demo Assets: `8` Indian road images + `2` VP8 WebM dashcam clips.

### 1.3 Key Capabilities
* **Multi-Mode Client Studio (`static/index.html`, `static/app.js`):** Supports **Pre-recorded Demo** (8 curated Indian road images and 2 `.webm` dashcam videos), **Live Dashcam** (camera stream + Geolocation API + `devicemotion` bump sensing + optional auto-reporting), and **Upload Media** (local images/videos), with a live confidence threshold slider (`10%–80%`, default `25%`).
* **Real-Time Telemetry & Presence (`POST /api/presence`, `GET /api/stats`):** Tracks active connected browser sessions (`live_users` with a 25-second TTL), saved evidence file counts (`total_report_files`), total confirmations, and unresolved severity totals.
* **Authority Monitoring Portal (`static/dashboard.html` at `/dashboard`):** Renders an interactive OpenStreetMap Leaflet map with severity-colored markers, search/status/severity filters, **Locate on Map** fly-to navigation, evidence preview modal, status lifecycle updates (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`), and dispatched alert logs.
* **Automated Dataset & Model Pipeline (`road-monitor/train_and_export.py`):** Streams `RDD2022/India.zip` (`526.7 MB`) from Figshare's `13.26 GB` ZIP64 bundle via HTTP `Range` requests, merges `Pothole.Dataset.IVCNZ.zip` (`1,243` close-up pothole images) plus `10%` clean background frames (`v2_rdd_ivcnz_neg10`), trains YOLOv8, and exports `static/models/best.onnx`.

---

## 2. Technology Stack & External Services

No `package.json`, `requirements.txt`, `pyproject.toml`, `Dockerfile`, or `.env.example` exists in the repository. All Python package versions in Table 2.1 are verified directly from the active virtual environment (`venv`), and frontend library versions from HTML CDN imports.

### 2.1 Core Tech Stack Inventory

**Table 2.1: Core Technology Stack**

| Category | Technology / Library | Version | Role in Project |
| :--- | :--- | :--- | :--- |
| Language (Backend & ML) | Python | `3.13.14` | Runtime for FastAPI server (`backend/main.py`) and ML pipeline |
| Web Framework | FastAPI | `0.165.2` | REST API (`/api/reports`, `/api/incidents`, `/api/stats`, `/api/presence`) & static hosting |
| ASGI Server | Uvicorn | `0.56.0` | Local ASGI web server with reload mode |
| Multipart Parsing | python-multipart | `0.0.34` | Parses `Form(...)` and `UploadFile` payloads |
| Database | SQLite (`sqlite3`) | Python stdlib | Embedded store (`road_monitor.db`) for `incidents` and `alerts_log` |
| Computer Vision | OpenCV (`opencv-python` / `headless`) | `5.1.0.95` | JPEG decode/encode and Haar Cascade face blurring |
| Numerical Computing | NumPy | `2.5.4` | Byte-buffer conversion (`np.frombuffer`) in `backend/main.py` |
| Deep Learning Training | Ultralytics YOLO | `8.4.230` | YOLOv8 training (`yolov8n.pt` / `yolov8s.pt`) and ONNX export |
| DL Framework | PyTorch / TorchVision | `2.15.0+cu132` / `0.29.2+cu132` | CUDA-enabled model training backend |
| ONNX Tooling | ONNX / ONNXSlim / ONNX Runtime | `1.23.2` / `0.1.99` / `1.32.0` | ONNX opset 12 export, graph slimming, and verification |
| HTTP Client | Requests | `2.34.2` | Nominatim geocoding, webhooks, Figshare API, dataset downloads |
| Progress CLI | tqdm | `4.70.1` | Streaming download progress bars in `train_and_export.py` |
| Browser AI Runtime | ONNX Runtime Web (`ort.webgpu.min.js`) | `1.20.1` (CDN) | In-browser YOLOv8 inference via WebGPU with WASM fallback |
| Mapping UI | Leaflet | `1.9.4` (CDN) | Interactive OpenStreetMap map in `static/dashboard.html` |
| Browser Storage & PWA | IndexedDB + Service Worker + Manifest | Browser Native | Offline queue (`roadguard-queue`) and network-first cache (`roadguard-v4`) |

### 2.2 AI Models & External APIs

**Table 2.2: AI Models & External Services**

| Model / Service Name | Provider | Exact File Where Invoked | Specific Purpose |
| :--- | :--- | :--- | :--- |
| `best.onnx` (YOLOv8n RDD2022 India) | Self-trained (Ultralytics / ORT Web) | `static/app.js` (`loadModel`, `runInferenceOnCurrentMedia`) | Client-side 4-class road damage detection (`D00, D10, D20, D40`) at `640×640` |
| `yolov8n.pt` / `yolov8s.pt` | Ultralytics | `road-monitor/train_and_export.py` (`train_and_export`) | Pretrained COCO backbone weights fine-tuned on road datasets |
| `haarcascade_frontalface_default.xml` | OpenCV (`cv2.data.haarcascades`) | `backend/main.py` (`blur_privacy_regions`) | Detects faces in uploaded road snapshots and applies `(35, 35)` Gaussian blur |
| OpenStreetMap Nominatim (`/reverse`) | OpenStreetMap | `backend/main.py` (`resolve_authority`) | Reverse-geocodes `(lat, lon)` to road name, road type, and city |
| OpenStreetMap Tile Server | OpenStreetMap | `static/dashboard.html` (`L.tileLayer`) | Serves raster map tiles for the Authority Portal |
| Figshare API v2 (`/v2/articles/21431547/files`) | Figshare | `road-monitor/train_and_export.py` (`download_rdd2022`) | Locates `RDD2022_released_through_CRDDC2022.zip` and streams `India.zip` via Range |
| GitHub Releases (`jaygala24/pothole-detection`) | GitHub | `road-monitor/train_and_export.py` (`download_closeup_potholes`) | Downloads `Pothole.Dataset.IVCNZ.zip` (`1,243` close-up pothole images) |
| Authority Webhooks & SMTP SSL | Configurable / SMTP Provider | `backend/main.py` (`dispatch_authority_alert`) | Sends JSON incident payloads to webhooks and emails via `smtplib.SMTP_SSL` |

---

## 3. System Architecture & Repository Structure

### 3.1 Operational Planes & Architecture Diagram
The architecture partitions responsibilities across three decoupled operational planes: (1) the **Client Edge Inference Plane** (`static/`), where all frame decoding, letterboxing, ONNX inference, and bounding-box rendering occur locally; (2) the **Backend Ingestion & Dispatch Plane** (`backend/main.py`), which handles privacy sanitization, spatial deduplication, severity scoring, authority routing, SQLite persistence, and alerting; and (3) the **Offline ML Training Plane** (`road-monitor/train_and_export.py`), which prepares datasets and publishes `best.onnx`.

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

**Figure 3.1: System Architecture of RoadGuard AI**

### 3.2 Annotated Repository Structure & Module Matrix
Listing 3.1 presents the clean repository layout (excluding `.git`, `venv`, `__pycache__`, `road-monitor/datasets`, and `road-monitor/runs`), and Table 3.1 summarizes each key file's responsibilities.

**Listing 3.1: Annotated Repository Structure**
```text
pothole_detection/
├── .gitignore                          # Excludes venv/, datasets/, runs/, *.pt, *.zip, road_monitor.db, uploads/
├── README.md                           # Quick-start guide, architecture overview & commands
├── PROJECT_REPORT.md                   # Technical architecture & audit report (Markdown)
├── PROJECT_REPORT.pdf                  # Print-formatted PDF export of the technical report
├── road_monitor.db                     # Local SQLite database storing incidents and alerts_log tables
├── backend/                            # FastAPI backend application package
│   ├── __init__.py                     # Package marker enabling `python -m backend.main`
│   ├── authorities.json                # Authority routing registry (NHAI, STATE_PWD, MUNICIPAL)
│   └── main.py                         # FastAPI app, REST endpoints, SQLite init, OpenCV blur, Nominatim & alerts
├── road-monitor/                       # Model training & ONNX export workspace
│   ├── train_and_export.py             # Downloads RDD2022 + IVCNZ, converts to YOLO, trains & exports best.onnx
│   ├── yolov8n.pt                      # Downloaded YOLOv8 nano base weights (initial 35-epoch run)
│   └── yolov8s.pt                      # YOLOv8 small base weights reference (v2 80-epoch run)
├── static/                             # Frontend PWA assets served by FastAPI
│   ├── index.html                      # Dashcam & Pre-recorded Demo Studio UI
│   ├── app.js                          # Client-side ONNX Runtime Web inference, IndexedDB queue & report filing
│   ├── dashboard.html                  # Authority Monitoring Portal (Leaflet map, filters, status PATCH, alerts)
│   ├── manifest.json                   # PWA web app manifest (landscape, standalone, #0a0d12 theme)
│   ├── sw.js                           # Service Worker (roadguard-v4) with network-first caching
│   ├── demo/                           # Curated pre-recorded road assets for zero-camera testing
│   │   ├── images/                     # 8 Indian road images (D40 potholes, D20 alligator, D00 cracks)
│   │   └── videos/                     # 2 VP8 WebM dashcam clips (highway_pothole_patrol.webm, urban_arterial_scan.webm)
│   └── models/                         # Exported inference model directory
│       └── best.onnx                   # Exported YOLOv8 ONNX model (12.78 MB, opset 12, [1,3,640,640]->[1,8,8400])
└── uploads/                            # Privacy-blurred JPEG evidence snapshots saved per incident
```

**Table 3.1: Module & File Responsibility Matrix**

| File Path | Primary Responsibility | Key Symbols / Exports |
| :--- | :--- | :--- |
| `backend/main.py` | FastAPI server, SQLite persistence, privacy blur, authority routing, alerts | `create_report`, `blur_privacy_regions`, `resolve_authority`, `dispatch_authority_alert` |
| `backend/authorities.json` | Target authority names, emails, and webhook URLs | `NHAI`, `STATE_PWD`, `MUNICIPAL` |
| `static/index.html` | Dashcam & Pre-recorded Demo Studio interface | KPI strip, mode tabs, `#conf-slider`, `#overlay`, Reports tab |
| `static/app.js` | Browser ONNX inference, NMS, canvas rendering, IndexedDB queue | `loadModel`, `preprocessElement`, `decodeYolo`, `enqueueReport` |
| `static/dashboard.html` | Authority Monitoring Portal with Leaflet map & triage controls | `loadData`, `renderIncidents`, `updateStatus`, `focusIncident` |
| `static/sw.js` | PWA Service Worker for network-first shell caching | `CACHE = "roadguard-v4"`, `fetch` listener |
| `road-monitor/train_and_export.py` | Dataset ingestion, YOLO conversion, training, ONNX export | `download_rdd2022`, `download_closeup_potholes`, `convert_voc_to_yolo`, `train_and_export` |

---

## 4. Client Edge Inference & UI Module

### 4.1 Letterbox Preprocessing & Tensor Normalization
To preserve road geometry without aspect-ratio distortion, `preprocessElement(el, mw, mh)` in `static/app.js` computes `scale = Math.min(640 / mw, 640 / mh)`, fills an offscreen `640×640` canvas (`prepCanvas`) with neutral gray `rgb(114,114,114)`, centers the scaled frame at `(padX, padY)`, and converts RGBA pixels into a planar `CHW` `Float32Array` normalized to `[0.0, 1.0]`. Inference calls are serialized by an `inferring` mutex so ONNX Runtime Web never throws concurrent session errors.

**Listing 4.1: Letterbox & Planar CHW Tensor Preprocessing (`static/app.js`)**
```javascript
const scale = Math.min(MODEL_SIZE / mw, MODEL_SIZE / mh);
const nw = Math.round(mw * scale), nh = Math.round(mh * scale);
const padX = Math.floor((MODEL_SIZE - nw) / 2), padY = Math.floor((MODEL_SIZE - nh) / 2);
prepCtx.fillStyle = "rgb(114,114,114)";
prepCtx.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE);
prepCtx.drawImage(el, padX, padY, nw, nh);
// Convert RGBA HWC -> normalized Float32 RGB CHW [1, 3, 640, 640]
```

### 4.2 YOLOv8 Decoding, NMS & Aspect-Accurate Overlay
`session.run(feeds)` produces tensor `output0` of shape `[1, 8, 8400]` (`4` box coordinates `cx, cy, w, h` plus `4` class confidence scores across `8,400` anchors). `decodeYolo()` filters anchors above `confThreshold` (default `0.25`, adjustable via `#conf-slider` from `10%` to `80%`), maps coordinates back to original media pixels, and executes class-wise greedy Non-Maximum Suppression (`IOU_THRESHOLD = 0.45`). `drawDetections()` computes the exact `object-fit: contain` transform onto `#overlay` so bounding boxes remain pixel-aligned and clickable.

**Listing 4.2: Anchor Decoding & Class-Wise NMS (`static/app.js`)**
```javascript
for (let i = 0; i < numAnchors; i++) {
  let bestCls = -1;
  let bestScore = confThreshold;
  for (let c = 0; c < CLASS_CODES.length; c++) {
    const score = data[(4 + c) * numAnchors + i];
    if (score > bestScore) { bestScore = score; bestCls = c; }
  }
  if (bestCls === -1) continue;
  // Un-pad and un-scale [cx, cy, w, h] back to source media coordinates
}
```

### 4.3 Offline Queueing & Service Worker Caching
Client sensors poll GPS via `navigator.geolocation.watchPosition` (`enableHighAccuracy: true, maximumAge: 1500`) and listen to `devicemotion` events (recording a bump when `|acceleration.z| > 4.5`). When the user clicks `#file-report-btn` (or auto-report triggers in Live Dashcam mode when `> 4000 ms` elapsed or `haversineMeters > 8 m`), `captureAnnotatedBlob()` renders the source frame and bounding boxes onto an offscreen canvas at JPEG quality `0.85` and persists the record in `IndexedDB` (`roadguard-queue`). `flushQueue()` immediately attempts upload to `POST /api/reports` and retries automatically on `window.addEventListener("online", ...)`. Meanwhile, `static/sw.js` (`roadguard-v4`) caches core shell assets using a network-first strategy for non-API `GET` requests.

---

## 5. Backend Ingestion, Privacy & Alerting Module

### 5.1 Privacy Face Blurring & SQLite Schema
Every uploaded snapshot passes through `blur_privacy_regions(image_bytes)` in `backend/main.py` before touching disk. OpenCV decodes the JPEG buffer, runs `haarcascade_frontalface_default.xml` (`scaleFactor=1.2`, `minNeighbors=4`), applies `cv2.GaussianBlur(roi, (35, 35), 20)` over each detected face region, and re-encodes at JPEG quality `80`. Persistent state is stored in `road_monitor.db` (initialized by `init_db()`) across two relational tables summarized in Table 5.1.

**Table 5.1: SQLite Database Schema (`road_monitor.db`)**

| Table Name | Columns & Constraints |
| :--- | :--- |
| `incidents` | `id` (`TEXT PRIMARY KEY`), `lat` (`REAL`), `lon` (`REAL`), `damage_type` (`TEXT`), `max_confidence` (`REAL`), `confirmations` (`INTEGER DEFAULT 1`), `bumped_count` (`INTEGER DEFAULT 0`), `severity` (`TEXT`), `road_name` (`TEXT`), `authority_code` (`TEXT`), `authority_name` (`TEXT`), `status` (`TEXT DEFAULT 'OPEN'`), `image_path` (`TEXT`), `created_at` (`TEXT`), `updated_at` (`TEXT`) |
| `alerts_log` | `id` (`INTEGER PRIMARY KEY AUTOINCREMENT`), `incident_id` (`TEXT`), `authority_name` (`TEXT`), `channel` (`TEXT`), `recipient` (`TEXT`), `message` (`TEXT`), `sent_at` (`TEXT`) |

### 5.2 Spatial Deduplication & Severity Scoring
In `create_report()`, existing unresolved incidents (`status != 'RESOLVED'`) of the same `damage_type` are checked using `haversine_meters()`. If a match exists within `10.0` meters, `confirmations` and `bumped_count` are incremented and `severity` is recomputed rather than creating a duplicate row. Severity is calculated deterministically by `compute_severity()` as summarized in Table 5.2.

**Table 5.2: Severity Scoring Rules (`compute_severity`)**

| Signal / Factor | Weight | Resulting Severity Bands |
| :--- | :--- | :--- |
| Base score | `+1` | `score >= 5` → **CRITICAL** |
| `damage_type == "D40"` (Pothole) / `"D20"` (Alligator) | `+2` / `+1` | `score >= 4` → **HIGH** |
| `bumped_count > 0` (Accelerometer or manual tag) | `+1` | `score >= 2` → **MEDIUM** |
| `confirmations >= 3` or `confidence >= 0.75` | `+1` | `score < 2` → **LOW** |

### 5.3 Authority Routing & Multi-Channel Dispatch
For new incidents, `resolve_authority(lat, lon)` queries OpenStreetMap Nominatim (`zoom=17`, `timeout=4`) and maps `motorway`/`trunk`/`"NH"` → `NHAI`, `primary`/`secondary`/`"SH"` → `STATE_PWD`, and all other roads → `MUNICIPAL (<city>)`. `dispatch_authority_alert()` then logs the alert into `alerts_log` (`DASHBOARD_QUEUE`), optionally `POST`s JSON to `webhook_url` (`WEBHOOK`), and optionally sends an email via `smtplib.SMTP_SSL` (`EMAIL_AND_QUEUE`).

---

## 6. ML Training & ONNX Export Pipeline

### 6.1 Remote ZIP64 HTTP Range Extraction & Dataset Merging
Figshare article `21431547` does not list `RDD2022_India.zip` as a standalone file; instead, it hosts the `13.26 GB` multi-country bundle `RDD2022_released_through_CRDDC2022.zip`. To avoid downloading 13.26 GB, `_find_remote_zip_entry()` in `road-monitor/train_and_export.py` reads the remote ZIP64 End of Central Directory and Central Directory via HTTP `Range` requests, locates `RDD2022/India.zip` (`526,709,145` bytes, stored uncompressed with `compress_method=0`), and streams only that `502.3 MB` slice through a `.part` temp file.

To fix domain generalization gaps on close-up and water-filled potholes (where the initial `RDD2022_India`-only `yolov8n` model scored `0.020–0.046` for `D40`), `download_closeup_potholes()` fetches `Pothole.Dataset.IVCNZ.zip` (`173.5 MB`, `1,243` close-up pothole images) and `_collect_ivcnz_pairs()` remaps its class `0` to `3` (`D40`). `convert_voc_to_yolo()` merges these with `3,223` annotated `RDD2022_India` images (containing `1,555` `D00`, `68` `D10`, `2,021` `D20`, and `3,187` `D40` labels) and `446` (`10%`) clean road background images (empty `.txt` labels), yielding `4,912` total images (`4,175` train / `737` val, version marker `v2_rdd_ivcnz_neg10`).

### 6.2 Training Progression & v2 Upgrade
The initial 35-epoch `yolov8n.pt` run (`road-monitor/runs/rdd_yolov8n/results.csv`) progressed from `mAP50 = 0.08973` (Epoch 1) to `0.25598` (Epoch 15) and peaked at `0.36324` (Epoch 34; Epoch 35 finished at `mAP50 = 0.35895`, `recall = 0.36098`, `precision = 0.60222`) with losses still decreasing. The updated `train_and_export()` upgrades to `yolov8s.pt`, `epochs=80` (`patience=20`), `batch=8`, `imgsz=640`, `scale=0.85`, `mosaic=1.0`, `copy_paste=0.1`, `hsv_s=0.7`, `hsv_v=0.5`, and sets `workers=0` on Windows to prevent `multiprocessing.spawn` DataLoader deadlocks, exporting `best.pt` to `static/models/best.onnx` (`opset=12`, `simplify=True`).

---

## 7. End-to-End Execution Workflow & API Design

### 7.1 REST API Contract Reference & Payloads

**Table 7.1: FastAPI Endpoints (`backend/main.py`)**

| Method & Path | Handler | Request Payload | Response / Behavior |
| :--- | :--- | :--- | :--- |
| `GET /` | `serve_dashcam()` | None | Serves `static/index.html` |
| `GET /dashboard` | `serve_dashboard()` | None | Serves `static/dashboard.html` |
| `POST /api/reports` | `create_report()` | `Form`: `lat, lon, damage_type, confidence, bumped`; `File`: `image` | Blurs faces, deduplicates within `10.0 m`, creates or merges incident, dispatches alert |
| `POST /api/presence` | `heartbeat_presence()` | `JSON`: `{ client_id, mode, page }` | Updates `_active_clients` (25s TTL), returns `{ live_users, modes }` |
| `GET /api/stats` | `get_stats()` | None | Returns `live_users`, `total_report_files`, incident aggregates, and `demo_media` |
| `GET /api/incidents` | `list_incidents()` | None | Returns `{ incidents: [...], alerts: [...] }` (latest 50 alerts) |
| `PATCH /api/incidents/{id}/status` | `update_status()` | `Form`: `status` (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`) | Updates status & `updated_at`; returns `400` on invalid status or `404` if missing |

**Listing 7.1: Representative API Responses (`/api/reports` & `/api/stats`)**
```json
// POST /api/reports (merged match within 10.0 meters)
{ "status": "merged", "incident_id": "51c9bf33", "confirmations": 2, "severity": "HIGH", "road_name": "NH-48", "authority_name": "National Highways Authority of India (NHAI)" }

// GET /api/stats
{ "live_users": 1, "total_report_files": 2, "total_incidents": 2, "total_confirmations": 3, "open_incidents": 2, "resolved_incidents": 0, "demo_media": { "images": [...], "videos": [...] } }
```

### 7.2 Step-by-Step Code Trace & Sequence Diagram
Figure 7.1 illustrates the complete runtime lifecycle from browser frame preprocessing and ONNX inference through IndexedDB buffering, server-side privacy blurring, spatial deduplication, Nominatim geocoding, SQLite persistence, and Authority Portal status resolution.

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

**Figure 7.1: End-to-End Detection, Filing, and Authority Dispatch Sequence**

---

## 8. Setup, Configuration & Deployment

### 8.1 Environment Variables & Authority Config
Table 8.1 documents all environment variables referenced in `backend/main.py` (lines 241–251). Authority recipients and webhook URLs are configured in `backend/authorities.json` under keys `NHAI`, `STATE_PWD`, and `MUNICIPAL` (Listing 8.1).

**Table 8.1: Environment Variables**

| Variable Name | Required? | Description / Example Format |
| :--- | :--- | :--- |
| `SMTP_HOST` | Optional | SMTP server hostname for email alerts (e.g., `smtp.gmail.com`). Skipped if unset. |
| `SMTP_PORT` | Optional | SMTP SSL port (defaults to `"465"` via `os.getenv("SMTP_PORT", "465")`). |
| `SMTP_USER` | Optional | Sender email username for SMTP SSL login and `From` header. |
| `SMTP_PASS` | Optional | SMTP password or app-specific token for `srv.login(smtp_user, smtp_pass)`. |

**Listing 8.1: Authority Routing Configuration (`backend/authorities.json`)**
```json
{
  "NHAI":      { "name": "National Highways Authority of India (NHAI)", "email": "nhai-alerts@example.gov.in", "webhook_url": "" },
  "STATE_PWD": { "name": "State Public Works Department (PWD)",        "email": "pwd-maintenance@example.gov.in", "webhook_url": "" },
  "MUNICIPAL": { "name": "Local Municipal Corporation / Road Dept",    "email": "municipal-roads@example.gov.in", "webhook_url": "" }
}
```

### 8.2 Installation & Execution Commands

**Listing 8.2: Virtual Environment Setup, Server Run & Model Training (Windows PowerShell)**
```powershell
# 1. Create and activate virtual environment
python -m venv venv
.\venv\Scripts\Activate.ps1

# 2. Install Python dependencies
pip install fastapi uvicorn python-multipart opencv-python-headless numpy requests tqdm ultralytics torch torchvision onnx onnxslim onnxruntime

# 3. Start the FastAPI server (open http://127.0.0.1:8000/ or http://localhost:8000/ and /dashboard)
.\venv\Scripts\python.exe -m backend.main

# 4. (Optional) Prepare v2 dataset only, or run full 80-epoch yolov8s training & ONNX export
.\venv\Scripts\python.exe .\road-monitor\train_and_export.py --prepare-only
.\venv\Scripts\python.exe .\road-monitor\train_and_export.py
```

*Note:* On Windows, open `http://localhost:8000/` rather than `http://0.0.0.0:8000/` (which raises `ERR_ADDRESS_INVALID` and lacks secure-context permissions for `getUserMedia` and Service Workers). After overwriting `static/models/best.onnx`, perform a hard refresh (`Ctrl+Shift+R`).

---

## 9. Technical Observations & Recommendations

1. **No Dependency Lockfile (`requirements.txt` / `pyproject.toml`):** *Evidence:* Dependencies exist only inside the gitignored `venv/` directory. *Impact:* Rebuilding in CI/CD requires manual package inference. *Recommendation:* Pin `requirements.txt` (runtime) and `requirements-train.txt` (PyTorch/Ultralytics).
2. **Blocking Synchronous I/O Inside `async def create_report` (`backend/main.py`):** *Evidence:* `create_report()` is declared `async def` (line 269) but synchronously calls `requests.get()` (Nominatim `timeout=4`), `requests.post()`, `smtplib.SMTP_SSL()`, OpenCV, and `sqlite3` on the event loop thread. *Recommendation:* Use a standard `def` handler (AnyIO threadpool) or offload `dispatch_authority_alert` to `BackgroundTasks` and switch HTTP calls to `httpx.AsyncClient`.
3. **In-Memory Presence & Single-Worker Assumption (`backend/main.py`):** *Evidence:* `_active_clients` (line 32) is an unguarded module-level `dict` and `uvicorn.run(..., reload=True)` is hardcoded at line 447. *Recommendation:* Move presence state to SQLite or Redis for multi-worker deployments and gate `reload=True` via an environment variable.
4. **Placeholder Authority Config & Unauthenticated Status Mutations (`backend/authorities.json`, `backend/main.py`):** *Evidence:* `authorities.json` uses `@example.gov.in` placeholder emails and empty `webhook_url` values, and `PATCH /api/incidents/{id}/status` lacks authentication. *Recommendation:* Add bearer/API-key authentication before public deployment and configure production webhooks/SMTP credentials.
5. **Model Domain Generalization & Missing Test Suite (`static/models/best.onnx`):** *Evidence:* The currently deployed `best.onnx` (`yolov8n`, 35 epochs on `RDD2022_India`, `mAP50 = 0.35895`) scored `0.020–0.046` on close-up water-filled potholes. Although `train_and_export.py` and `datasets/rdd_yolo` (`v2_rdd_ivcnz_neg10`, `4,912` images) are now prepared, the 80-epoch `yolov8s` training has not yet been executed. *Recommendation:* Run `train_and_export.py` to publish the upgraded `best.onnx` and add a `tests/` suite using `TestClient`.

---

## Conclusion

**RoadGuard AI** demonstrates a practical, scalable architecture for automated road condition monitoring by pairing client-side YOLOv8 ONNX inference with a lightweight FastAPI and SQLite dispatch backend. Offloading computer vision to WebGPU/WebAssembly keeps server infrastructure minimal while supporting offline IndexedDB queueing, automated face-blurring privacy protection, 10-meter spatial deduplication, and Nominatim-driven routing to Indian road authorities.

With the updated multi-source training pipeline (`v2_rdd_ivcnz_neg10`) ready to improve recall on close-up and wet-surface potholes, and clear engineering paths identified for async I/O offloading, dependency pinning, and endpoint authentication, the platform provides a solid foundation for production civic road monitoring.

---

## References

1. RoadGuard AI Repository: `https://github.com/vimal-singh-dev/pothole-detection.git`
2. RDD2022 Multi-National Road Damage Dataset (Figshare DOI): `https://doi.org/10.6084/m9.figshare.21431547`
3. IVCNZ Close-Up Pothole Dataset (GitHub Releases v1.0.0): `https://github.com/jaygala24/pothole-detection`
4. FastAPI Documentation: `https://fastapi.tiangolo.com/`; Ultralytics YOLOv8: `https://docs.ultralytics.com/`
5. ONNX Runtime Web & Leaflet: `https://onnxruntime.ai/`; `https://leafletjs.com/`; OpenStreetMap Nominatim: `https://nominatim.org/`
