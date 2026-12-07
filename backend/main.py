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

DEMO_PRESETS = {
    "pothole_nh48_01.jpg": {"title": "NH-48 Deep Pothole Cluster", "tag": "D40 · Pothole", "lat": 28.4595, "lon": 77.0266, "location": "NH-48 Gurugram"},
    "pothole_city_02.jpg": {"title": "Outer Ring Road Pothole", "tag": "D40 · Pothole", "lat": 28.5494, "lon": 77.2001, "location": "Ring Road New Delhi"},
    "pothole_junction_03.jpg": {"title": "Arterial Junction Cavity", "tag": "D40 · Pothole", "lat": 12.9716, "lon": 77.5946, "location": "MG Road Bengaluru"},
    "alligator_crack_01.jpg": {"title": "Severe Alligator Cracking", "tag": "D20 · Alligator", "lat": 19.0760, "lon": 72.8777, "location": "Eastern Express Hwy Mumbai"},
    "alligator_crack_02.jpg": {"title": "Fatigue Cracked Carriageway", "tag": "D20 · Alligator", "lat": 18.5204, "lon": 73.8567, "location": "Mumbai-Pune Hwy Pune"},
    "longitudinal_crack_01.jpg": {"title": "Longitudinal Lane Fracture", "tag": "D00 · Long. Crack", "lat": 26.9124, "lon": 75.7873, "location": "NH-52 Jaipur"},
    "longitudinal_crack_02.jpg": {"title": "Wheel-Path Longitudinal Crack", "tag": "D00 · Long. Crack", "lat": 17.3850, "lon": 78.4867, "location": "ORR Hyderabad"},
    "surface_wear_01.jpg": {"title": "Multi-Zone Surface Distress", "tag": "D20 · Surface Wear", "lat": 23.0225, "lon": 72.5714, "location": "SG Highway Ahmedabad"},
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