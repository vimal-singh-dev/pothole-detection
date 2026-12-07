import json
import math
import os
import smtplib
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
import requests
import uvicorn
from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"
UPLOAD_DIR = BASE_DIR / "uploads"
DB_PATH = BASE_DIR / "road_monitor.db"
AUTH_CONFIG_PATH = BASE_DIR / "backend" / "authorities.json"

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
AUTHORITIES = json.loads(AUTH_CONFIG_PATH.read_text())

app = FastAPI(title="Road Condition & Pothole Monitoring System")

PRESENCE_TTL_SECONDS = 25
_active_clients: dict[str, dict] = {}
_onnx_session = None

DEFECT_META = {
    0: {
        "code": "D00",
        "label": "Longitudinal Fracture",
        "repair": "Hot-Pour Rubberized Crack Sealing",
        "notes": "Linear wheel-path tensile fracture; seal before water ingress undermines sub-base.",
        "base_depth": 2.4,
        "rate_m2": 145,
    },
    1: {
        "code": "D10",
        "label": "Transverse Crack",
        "repair": "Rout & Seal Polymer-Modified Bitumen",
        "notes": "Thermal contraction joint separation; clean with compressed air and hot-seal.",
        "base_depth": 2.1,
        "rate_m2": 135,
    },
    2: {
        "code": "D20",
        "label": "Alligator Fatigue Cracking",
        "repair": "Localized Milling & 50mm Hot-Mix Overlay",
        "notes": "Interconnected fatigue mesh indicating sub-grade flexing under heavy axle loads.",
        "base_depth": 4.8,
        "rate_m2": 290,
    },
    3: {
        "code": "D40",
        "label": "Pothole Cavity",
        "repair": "Full-Depth Infrared Asphalt Patch",
        "notes": "Active structural pavement cavity posing immediate tire/suspension hazard.",
        "base_depth": 8.2,
        "rate_m2": 420,
    },
}


def _get_onnx_session():
    global _onnx_session
    if _onnx_session is None:
        model_path = STATIC_DIR / "models" / "best.onnx"
        if not model_path.exists():
            raise HTTPException(status_code=503, detail="ONNX model file not found")
        _onnx_session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    return _onnx_session


def _nms_boxes(boxes: list[dict], iou_thresh: float = 0.45) -> list[dict]:
    boxes = sorted(boxes, key=lambda b: b["confidence"], reverse=True)
    kept = []
    while boxes:
        top = boxes.pop(0)
        kept.append(top)
        remaining = []
        for b in boxes:
            if b["cls"] == top["cls"]:
                ix1 = max(top["px"]["x1"], b["px"]["x1"])
                iy1 = max(top["px"]["y1"], b["px"]["y1"])
                ix2 = min(top["px"]["x2"], b["px"]["x2"])
                iy2 = min(top["px"]["y2"], b["px"]["y2"])
                inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
                a1 = (top["px"]["x2"] - top["px"]["x1"]) * (top["px"]["y2"] - top["px"]["y1"])
                a2 = (b["px"]["x2"] - b["px"]["x1"]) * (b["px"]["y2"] - b["px"]["y1"])
                union = a1 + a2 - inter
                if union > 0 and (inter / union) > iou_thresh:
                    continue
            remaining.append(b)
        boxes = remaining
    return kept


def _analyze_road_image(image_bytes: bytes, conf_thresh: float = 0.30) -> dict:
    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Invalid image payload")

    h0, w0 = img.shape[:2]
    scale = min(640.0 / w0, 640.0 / h0)
    nw, nh = round(w0 * scale), round(h0 * scale)
    pad_x, pad_y = (640 - nw) // 2, (640 - nh) // 2

    canvas = np.full((640, 640, 3), 114, dtype=np.uint8)
    canvas[pad_y : pad_y + nh, pad_x : pad_x + nw] = cv2.resize(img, (nw, nh))
    inp = canvas[:, :, ::-1].transpose(2, 0, 1).astype(np.float32) / 255.0

    sess = _get_onnx_session()
    input_name = sess.get_inputs()[0].name
    out = sess.run(None, {input_name: inp[None]})[0][0]  # (8, 8400)

    raw_boxes = []
    scores = out[4:, :]
    best_cls_arr = np.argmax(scores, axis=0)
    best_score_arr = scores[best_cls_arr, np.arange(scores.shape[1])]
    mask = best_score_arr >= conf_thresh

    for idx in np.where(mask)[0]:
        cls_id = int(best_cls_arr[idx])
        score = float(best_score_arr[idx])
        cx, cy, bw, bh = out[:4, idx]
        x1 = max(0.0, min(float(w0), (float(cx - bw / 2) - pad_x) / scale))
        y1 = max(0.0, min(float(h0), (float(cy - bh / 2) - pad_y) / scale))
        x2 = max(0.0, min(float(w0), (float(cx + bw / 2) - pad_x) / scale))
        y2 = max(0.0, min(float(h0), (float(cy + bh / 2) - pad_y) / scale))
        if x2 <= x1 or y2 <= y1:
            continue
        raw_boxes.append({
            "cls": cls_id,
            "confidence": round(score * 100, 1),
            "px": {"x1": round(x1, 1), "y1": round(y1, 1), "x2": round(x2, 1), "y2": round(y2, 1)},
        })

    kept = _nms_boxes(raw_boxes, iou_thresh=0.45)[:15]
    detections = []
    total_cost = 0
    severity_penalty = 0

    for i, b in enumerate(kept):
        cls_id = b["cls"]
        meta = DEFECT_META.get(cls_id, DEFECT_META[3])
        nx1, ny1 = b["px"]["x1"] / w0, b["px"]["y1"] / h0
        nx2, ny2 = b["px"]["x2"] / w0, b["px"]["y2"] / h0
        rel_area = max(0.002, (nx2 - nx1) * (ny2 - ny1))

        # Calibrated metric estimates from perspective road frame geometry
        width_cm = round(max(18.0, min(220.0, (nx2 - nx1) * 340.0)), 1)
        area_m2 = round(max(0.08, min(6.5, rel_area * 12.5)), 2)
        depth_cm = round(meta["base_depth"] * (0.85 + min(0.8, rel_area * 4.5)), 1)

        if cls_id == 3 and (area_m2 >= 0.45 or b["confidence"] >= 58):
            sev = "Critical"
            severity_penalty += 22
        elif cls_id in (2, 3) and area_m2 >= 0.25:
            sev = "Moderate"
            severity_penalty += 12
        else:
            sev = "Minor"
            severity_penalty += 6

        est_cost = int(round(max(140, area_m2 * meta["rate_m2"] + (140 if sev == "Critical" else 60)) / 10.0) * 10)
        total_cost += est_cost

        detections.append({
            "id": f"DET-{i + 1}",
            "cls": cls_id,
            "class_code": meta["code"],
            "label": meta["label"],
            "severity": sev,
            "confidence": b["confidence"],
            "bbox": {"x1": round(nx1, 4), "y1": round(ny1, 4), "x2": round(nx2, 4), "y2": round(ny2, 4)},
            "px": b["px"],
            "width_cm": width_cm,
            "depth_cm": depth_cm,
            "area_m2": area_m2,
            "repair_method": meta["repair"],
            "engineering_notes": meta["notes"],
            "estimated_cost": est_cost,
        })

    # Environment / pavement context heuristics from image luminance & saturation
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    mean_v = float(hsv[:, :, 2].mean())
    mean_s = float(hsv[:, :, 1].mean())
    glare_ratio = float((hsv[:, :, 2] > 225).mean())
    surface_state = "Surface Moisture / Glare Detected" if (glare_ratio > 0.08 or mean_s < 28) else "Dry Daylight Asphalt"
    lighting = "Low-Light / Overcast" if mean_v < 95 else "Clear Daylight"
    pci_score = max(18, min(97, 94 - severity_penalty)) if detections else 94

    if detections:
        top_det = max(detections, key=lambda d: ({"Critical": 3, "Moderate": 2, "Minor": 1}[d["severity"]], d["confidence"]))
        rec_repair = top_det["repair_method"]
    else:
        rec_repair = "No Structural Repair Required — QA Cleared"

    return {
        "image_width": w0,
        "image_height": h0,
        "pci_score": pci_score,
        "pavement_context": f"Bituminous Asphalt · {surface_state} · {lighting}",
        "recommended_repair": rec_repair,
        "total_estimated_cost": total_cost,
        "detections": detections,
    }

DEMO_PRESETS = {
    "pothole_nh48_01.jpg": {"title": "NH-48 Deep Pothole Cluster", "tag": "D40 · Pothole", "lat": 28.4595, "lon": 77.0266, "location": "NH-48 Gurugram"},
    "pothole_city_02.jpg": {"title": "Outer Ring Road Pothole", "tag": "D40 · Pothole", "lat": 28.5494, "lon": 77.2001, "location": "Ring Road New Delhi"},
    "pothole_junction_03.jpg": {"title": "Arterial Junction Cavity", "tag": "D40 · Pothole", "lat": 12.9716, "lon": 77.5946, "location": "MG Road Bengaluru"},
    "alligator_crack_01.jpg": {"title": "Severe Alligator Cracking", "tag": "D20 · Alligator", "lat": 19.0760, "lon": 72.8777, "location": "Eastern Express Hwy Mumbai"},
    "alligator_crack_02.jpg": {"title": "Fatigue Cracked Carriageway", "tag": "D20 · Alligator", "lat": 18.5204, "lon": 73.8567, "location": "Mumbai-Pune Hwy Pune"},
    "longitudinal_crack_01.jpg": {"title": "Longitudinal Lane Fracture", "tag": "D00 · Long. Crack", "lat": 26.9124, "lon": 75.7873, "location": "NH-52 Jaipur"},
    "longitudinal_crack_02.jpg": {"title": "Wheel-Path Longitudinal Crack", "tag": "D00 · Long. Crack", "lat": 17.3850, "lon": 78.4867, "location": "ORR Hyderabad"},
    "surface_wear_01.jpg": {"title": "Multi-Zone Surface Distress", "tag": "D20 · Surface Wear", "lat": 23.0225, "lon": 72.5714, "location": "SG Highway Ahmedabad"},
    "repaired_qa_01.jpg": {"title": "Post-Repair QA Verification", "tag": "QA · Clean Surface", "lat": 28.6139, "lon": 77.2090, "location": "Civic Center Loop"},
    "highway_pothole_patrol.webm": {"title": "Highway Dashcam Patrol (NH-48)", "tag": "Video · 12 FPS", "lat": 28.4744, "lon": 77.0689, "location": "NH-48 Express Corridor"},
    "urban_arterial_scan.webm": {"title": "Urban Arterial Road Scan", "tag": "Video · 12 FPS", "lat": 12.9756, "lon": 77.6066, "location": "Central Arterial Bengaluru"},
}


def _prune_presence() -> int:
    cutoff = time.time() - PRESENCE_TTL_SECONDS
    stale = [cid for cid, meta in _active_clients.items() if meta["last_seen"] < cutoff]
    for cid in stale:
        _active_clients.pop(cid, None)
    return len(_active_clients)


def _list_demo_media() -> dict:
    demo_root = STATIC_DIR / "demo"
    images = []
    videos = []
    img_dir = demo_root / "images"
    vid_dir = demo_root / "videos"

    if img_dir.exists():
        for p in sorted(img_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                meta = DEMO_PRESETS.get(p.name, {})
                images.append({
                    "name": p.name,
                    "url": f"/demo/images/{p.name}",
                    "title": meta.get("title", p.stem.replace("_", " ").title()),
                    "tag": meta.get("tag", "Recorded Image"),
                    "lat": meta.get("lat", 28.6139),
                    "lon": meta.get("lon", 77.2090),
                    "location": meta.get("location", "India Road Network"),
                })

    if vid_dir.exists():
        for p in sorted(vid_dir.iterdir()):
            if p.is_file() and p.suffix.lower() in {".webm", ".mp4", ".mov"}:
                meta = DEMO_PRESETS.get(p.name, {})
                videos.append({
                    "name": p.name,
                    "url": f"/demo/videos/{p.name}",
                    "title": meta.get("title", p.stem.replace("_", " ").title()),
                    "tag": meta.get("tag", "Recorded Video"),
                    "lat": meta.get("lat", 28.4744),
                    "lon": meta.get("lon", 77.0689),
                    "location": meta.get("location", "India Highway Corridor"),
                })

    return {"images": images, "videos": videos}


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS incidents (
                id TEXT PRIMARY KEY,
                lat REAL NOT NULL,
                lon REAL NOT NULL,
                damage_type TEXT NOT NULL,
                max_confidence REAL NOT NULL,
                confirmations INTEGER DEFAULT 1,
                bumped_count INTEGER DEFAULT 0,
                severity TEXT NOT NULL,
                road_name TEXT,
                authority_code TEXT NOT NULL,
                authority_name TEXT NOT NULL,
                status TEXT DEFAULT 'OPEN',
                image_path TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS alerts_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                incident_id TEXT NOT NULL,
                authority_name TEXT NOT NULL,
                channel TEXT NOT NULL,
                recipient TEXT NOT NULL,
                message TEXT NOT NULL,
                sent_at TEXT NOT NULL
            )
            """
        )


init_db()


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def compute_severity(damage_type: str, confirmations: int, bumped_count: int, conf: float) -> str:
    score = 1
    if damage_type == "D40":
        score += 2
    elif damage_type == "D20":
        score += 1
    if bumped_count > 0:
        score += 1
    if confirmations >= 3 or conf >= 0.75:
        score += 1

    if score >= 5:
        return "CRITICAL"
    if score >= 4:
        return "HIGH"
    if score >= 2:
        return "MEDIUM"
    return "LOW"


def resolve_authority(lat: float, lon: float) -> tuple[str, str, str]:
    road_name = "Unknown Road"
    authority_code = "MUNICIPAL"
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/reverse",
            params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 17},
            headers={"User-Agent": "RoadMonitorSystem/1.0"},
            timeout=4,
        )
        if resp.ok:
            data = resp.json()
            address = data.get("address", {})
            road_name = address.get("road") or data.get("display_name", "Unknown Road").split(",")[0]
            road_type = data.get("type", "")
            city = address.get("city") or address.get("town") or address.get("county") or ""

            if road_type in ("motorway", "trunk") or "NH" in road_name.upper():
                authority_code = "NHAI"
            elif road_type in ("primary", "secondary") or "SH" in road_name.upper():
                authority_code = "STATE_PWD"
            else:
                authority_code = "MUNICIPAL"

            auth_name = AUTHORITIES[authority_code]["name"]
            if authority_code == "MUNICIPAL" and city:
                auth_name = f"{auth_name} ({city})"
            return authority_code, auth_name, road_name
    except Exception:
        pass

    return authority_code, AUTHORITIES[authority_code]["name"], road_name


def blur_privacy_regions(image_bytes: bytes) -> bytes:
    arr = np.frombuffer(image_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        return image_bytes

    cascade_path = getattr(cv2.data, "haarcascades", "") + "haarcascade_frontalface_default.xml"
    if Path(cascade_path).exists():
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        face_cascade = cv2.CascadeClassifier(cascade_path)
        for (x, y, w, h) in face_cascade.detectMultiScale(gray, 1.2, 4):
            roi = img[y : y + h, x : x + w]
            img[y : y + h, x : x + w] = cv2.GaussianBlur(roi, (35, 35), 20)

    ok, encoded = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
    return encoded.tobytes() if ok else image_bytes


def dispatch_authority_alert(incident: dict):
    auth = AUTHORITIES.get(incident["authority_code"], AUTHORITIES["MUNICIPAL"])
    msg_text = (
        f"[{incident['severity']}] Road Damage Detected ({incident['damage_type']}) "
        f"at {incident['road_name']} ({incident['lat']:.6f}, {incident['lon']:.6f}). "
        f"Map: https://maps.google.com/?q={incident['lat']},{incident['lon']}"
    )
    now = datetime.now(timezone.utc).isoformat()
    channel = "DASHBOARD_QUEUE"
    recipient = auth["email"]

    if auth.get("webhook_url"):
        try:
            requests.post(auth["webhook_url"], json=incident, timeout=4)
            channel = "WEBHOOK"
            recipient = auth["webhook_url"]
        except Exception:
            pass

    smtp_host = os.getenv("SMTP_HOST")
    smtp_user = os.getenv("SMTP_USER")
    smtp_pass = os.getenv("SMTP_PASS")
    if smtp_host and smtp_user and smtp_pass and auth.get("email"):
        try:
            email_msg = EmailMessage()
            email_msg["Subject"] = f"Road Alert [{incident['severity']}]: {incident['damage_type']} at {incident['road_name']}"
            email_msg["From"] = smtp_user
            email_msg["To"] = auth["email"]
            email_msg.set_content(msg_text)
            with smtplib.SMTP_SSL(smtp_host, int(os.getenv("SMTP_PORT", "465")), timeout=5) as srv:
                srv.login(smtp_user, smtp_pass)
                srv.send_message(email_msg)
            channel = "EMAIL_AND_QUEUE"
        except Exception:
            pass

    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO alerts_log (incident_id, authority_name, channel, recipient, message, sent_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (incident["id"], incident["authority_name"], channel, recipient, msg_text, now),
        )


@app.post("/api/reports")
async def create_report(
    lat: float = Form(...),
    lon: float = Form(...),
    damage_type: str = Form(...),
    confidence: float = Form(...),
    bumped: bool = Form(False),
    image: UploadFile = File(...),
):
    raw_bytes = await image.read()
    clean_bytes = blur_privacy_regions(raw_bytes)
    now = datetime.now(timezone.utc).isoformat()

    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM incidents WHERE status != 'RESOLVED' AND damage_type = ?",
            (damage_type,),
        ).fetchall()

        matched = None
        for r in rows:
            if haversine_meters(lat, lon, r["lat"], r["lon"]) <= 10.0:
                matched = r
                break

        if matched:
            new_confirms = matched["confirmations"] + 1
            new_bumps = matched["bumped_count"] + (1 if bumped else 0)
            new_max_conf = max(matched["max_confidence"], confidence)
            new_sev = compute_severity(damage_type, new_confirms, new_bumps, new_max_conf)

            conn.execute(
                """
                UPDATE incidents
                SET confirmations = ?, bumped_count = ?, max_confidence = ?, severity = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_confirms, new_bumps, new_max_conf, new_sev, now, matched["id"]),
            )
            return {
                "status": "merged",
                "incident_id": matched["id"],
                "confirmations": new_confirms,
                "severity": new_sev,
                "road_name": matched["road_name"],
                "authority_name": matched["authority_name"],
            }

        incident_id = str(uuid.uuid4())[:8]
        filename = f"{incident_id}.jpg"
        (UPLOAD_DIR / filename).write_bytes(clean_bytes)

        auth_code, auth_name, road_name = resolve_authority(lat, lon)
        bumps = 1 if bumped else 0
        severity = compute_severity(damage_type, 1, bumps, confidence)

        incident = {
            "id": incident_id,
            "lat": lat,
            "lon": lon,
            "damage_type": damage_type,
            "max_confidence": round(confidence, 3),
            "confirmations": 1,
            "bumped_count": bumps,
            "severity": severity,
            "road_name": road_name,
            "authority_code": auth_code,
            "authority_name": auth_name,
            "status": "OPEN",
            "image_path": f"/uploads/{filename}",
            "created_at": now,
            "updated_at": now,
        }
        conn.execute(
            """
            INSERT INTO incidents (
                id, lat, lon, damage_type, max_confidence, confirmations, bumped_count,
                severity, road_name, authority_code, authority_name, status, image_path, created_at, updated_at
            ) VALUES (
                :id, :lat, :lon, :damage_type, :max_confidence, :confirmations, :bumped_count,
                :severity, :road_name, :authority_code, :authority_name, :status, :image_path, :created_at, :updated_at
            )
            """,
            incident,
        )

    dispatch_authority_alert(incident)
    return {"status": "created", "incident": incident}


@app.post("/api/detect")
async def detect_road_defects(
    image: UploadFile | None = File(None),
    demo_url: str | None = Form(None),
):
    if image is not None:
        raw_bytes = await image.read()
    elif demo_url:
        rel = demo_url.lstrip("/")
        target = (STATIC_DIR / rel).resolve()
        if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
            raise HTTPException(status_code=404, detail="Demo image not found")
        raw_bytes = target.read_bytes()
    else:
        raise HTTPException(status_code=400, detail="Provide an image file or demo_url")

    return _analyze_road_image(raw_bytes)


@app.post("/api/presence")
def heartbeat_presence(payload: dict = Body(...)):
    client_id = str(payload.get("client_id", "")).strip()
    if client_id:
        _active_clients[client_id] = {
            "last_seen": time.time(),
            "mode": str(payload.get("mode", "viewer")),
            "page": str(payload.get("page", "studio")),
        }
    live_users = _prune_presence()
    return {"live_users": live_users, "modes": {cid: m["mode"] for cid, m in _active_clients.items()}}


@app.get("/api/stats")
def get_stats():
    live_users = _prune_presence()
    report_files_count = sum(1 for p in UPLOAD_DIR.iterdir() if p.is_file()) if UPLOAD_DIR.exists() else 0
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_incidents,
                COALESCE(SUM(confirmations), 0) AS total_confirmations,
                COALESCE(SUM(bumped_count), 0) AS total_bumps,
                COALESCE(SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END), 0) AS open_incidents,
                COALESCE(SUM(CASE WHEN status = 'ACKNOWLEDGED' THEN 1 ELSE 0 END), 0) AS acknowledged_incidents,
                COALESCE(SUM(CASE WHEN status = 'RESOLVED' THEN 1 ELSE 0 END), 0) AS resolved_incidents,
                COALESCE(SUM(CASE WHEN severity = 'CRITICAL' AND status != 'RESOLVED' THEN 1 ELSE 0 END), 0) AS critical_incidents,
                COALESCE(SUM(CASE WHEN severity = 'HIGH' AND status != 'RESOLVED' THEN 1 ELSE 0 END), 0) AS high_incidents
            FROM incidents
            """
        ).fetchone()
        alerts_count = conn.execute("SELECT COUNT(*) FROM alerts_log").fetchone()[0]

    return {
        "live_users": live_users,
        "total_report_files": report_files_count,
        "total_incidents": row["total_incidents"],
        "total_confirmations": row["total_confirmations"],
        "total_bumps": row["total_bumps"],
        "open_incidents": row["open_incidents"],
        "acknowledged_incidents": row["acknowledged_incidents"],
        "resolved_incidents": row["resolved_incidents"],
        "critical_incidents": row["critical_incidents"],
        "high_incidents": row["high_incidents"],
        "alerts_count": alerts_count,
        "demo_media": _list_demo_media(),
    }


@app.get("/api/incidents")
def list_incidents():
    with get_db() as conn:
        incidents = [dict(r) for r in conn.execute("SELECT * FROM incidents ORDER BY updated_at DESC").fetchall()]
        alerts = [dict(r) for r in conn.execute("SELECT * FROM alerts_log ORDER BY id DESC LIMIT 50").fetchall()]
    return {"incidents": incidents, "alerts": alerts}


@app.patch("/api/incidents/{incident_id}/status")
def update_status(incident_id: str, status: str = Form(...)):
    if status not in ("OPEN", "ACKNOWLEDGED", "RESOLVED"):
        raise HTTPException(status_code=400, detail="Invalid status")
    now = datetime.now(timezone.utc).isoformat()
    with get_db() as conn:
        cur = conn.execute(
            "UPDATE incidents SET status = ?, updated_at = ? WHERE id = ?",
            (status, now, incident_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Incident not found")
    return {"ok": True, "status": status}


app.mount("/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")


@app.get("/")
def serve_dashcam():
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/dashboard")
def serve_dashboard():
    return FileResponse(STATIC_DIR / "dashboard.html")


app.mount("/", StaticFiles(directory=str(STATIC_DIR)), name="static")

if __name__ == "__main__":
    uvicorn.run("backend.main:app", host="127.0.0.1", port=8000, reload=True)