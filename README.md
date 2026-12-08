# RoadGuard AI — Road Condition & Pothole Detection System

**RoadGuard AI** is an edge-inference road damage detection, civic incident reporting, and authority dispatch platform. It runs YOLOv8 object detection (`D00` Longitudinal Crack, `D10` Transverse Crack, `D20` Alligator Crack, `D40` Pothole) directly in the browser using **ONNX Runtime Web**, buffers reports offline via **IndexedDB**, sanitizes uploaded snapshots with **OpenCV** face blurring, deduplicates nearby incidents within 10 meters, and routes prioritized alerts to road authorities (`NHAI`, `STATE_PWD`, `MUNICIPAL`) on an interactive **Leaflet** portal.

---

## Features

- **Edge Browser AI Inference (`static/index.html`, `static/app.js`):**
  - Runs `static/models/best.onnx` (`[1, 3, 640, 640] -> [1, 8, 8400]`) client-side via WebGPU with WebAssembly (`wasm`) fallback.
  - Supports **Pre-recorded Demo** (8 curated Indian road images and 2 `.webm` dashcam clips in `static/demo/`), **Live Dashcam** (camera + Geolocation + `devicemotion` bump sensing + optional auto-reporting), and **Upload Media** (local images/videos).
  - Live confidence threshold slider (`10%–80%`, default `25%`) and click-to-file reporting.
- **Offline-First PWA & Live Telemetry (`static/sw.js`, `POST /api/presence`, `GET /api/stats`):**
  - Buffers reports in IndexedDB (`roadguard-queue`) when offline and auto-flushes on reconnect.
  - Tracks live active sessions (`live_users`) and total saved report evidence files (`total_report_files`).
- **Privacy, Deduplication & Authority Routing (`backend/main.py`):**
  - Blurs detected faces via OpenCV Haar Cascades (`haarcascade_frontalface_default.xml`) before saving snapshots to `uploads/`.
  - Merges duplicate unresolved reports of the same damage class within `10.0` meters (`haversine_meters`).
  - Reverse-geocodes coordinates via OpenStreetMap Nominatim to route alerts to `NHAI`, `STATE_PWD`, or `MUNICIPAL` (`backend/authorities.json`), with optional webhook and SMTP SSL email dispatch.
- **Authority Monitoring Portal (`static/dashboard.html` at `/dashboard`):**
  - Live Leaflet OpenStreetMap view with severity markers (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), search/status/severity filters, evidence preview modal, status updates (`OPEN`, `ACKNOWLEDGED`, `RESOLVED`), and dispatched alert logs.
- **Automated Training & ONNX Export (`road-monitor/train_and_export.py`):**
  - Streams `RDD2022/India.zip` from Figshare (`21431547`) via HTTP `Range` requests, merges `Pothole.Dataset.IVCNZ.zip` close-up pothole images + `10%` clean background frames (`v2_rdd_ivcnz_neg10`), trains YOLOv8, and exports `static/models/best.onnx`.

---

## Project Structure

```text
pothole_detection/
├── backend/
│   ├── __init__.py
│   ├── authorities.json          # Authority email & webhook configuration
│   └── main.py                   # FastAPI server, SQLite DB, privacy blur, routing & alerts
├── road-monitor/
│   └── train_and_export.py       # Dataset download/merge, YOLOv8 training & ONNX export
├── static/
│   ├── index.html                # Dashcam & Pre-recorded Demo Studio UI
│   ├── app.js                    # ONNX Runtime Web inference, IndexedDB queue & reporting
│   ├── dashboard.html            # Authority Monitoring Portal (Leaflet map & case management)
│   ├── manifest.json             # PWA manifest
│   ├── sw.js                     # Service Worker (roadguard-v4)
│   ├── demo/                     # Curated demo road images & WebM dashcam videos
│   └── models/
│       └── best.onnx             # Exported YOLOv8 ONNX model
├── PROJECT_REPORT.md             # Detailed technical architecture & audit report
└── PROJECT_REPORT.pdf            # Print-formatted PDF technical report
```

---

## Quick Start (Windows PowerShell)

1. **Create and activate a virtual environment:**
   ```powershell
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   ```

2. **Install Python dependencies:**
   ```powershell
   pip install fastapi uvicorn python-multipart opencv-python-headless numpy requests tqdm ultralytics torch torchvision onnx onnxslim onnxruntime
   ```

3. **Start the FastAPI server:**
   ```powershell
   .\venv\Scripts\python.exe -m backend.main
   ```

4. **Open in browser:**
   - Dashcam & Demo Studio: `http://localhost:8000/` (or `http://127.0.0.1:8000/`)
   - Authority Monitoring Portal: `http://localhost:8000/dashboard`

---

## Optional Environment Variables (Email Alerts)

Configured in `backend/main.py`:

| Variable | Required | Description |
| :--- | :--- | :--- |
| `SMTP_HOST` | Optional | SMTP server hostname (e.g., `smtp.gmail.com`) |
| `SMTP_PORT` | Optional | SMTP SSL port (defaults to `465`) |
| `SMTP_USER` | Optional | SMTP login username & `From` address |
| `SMTP_PASS` | Optional | SMTP password or app password |

---

## Retraining & Exporting the Model

```powershell
# Prepare merged RDD2022_India + IVCNZ close-up pothole dataset only:
.\venv\Scripts\python.exe .\road-monitor\train_and_export.py --prepare-only

# Train YOLOv8s (80 epochs) and export to static/models/best.onnx:
.\venv\Scripts\python.exe .\road-monitor\train_and_export.py
```

---

## Documentation

Full technical architecture, API contracts, database schema, sequence diagrams, and codebase audit details are available in [`PROJECT_REPORT.md`](./PROJECT_REPORT.md) and [`PROJECT_REPORT.pdf`](./PROJECT_REPORT.pdf).
