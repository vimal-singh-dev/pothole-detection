import argparse
import os
import random
import shutil
import struct
import zipfile
import zlib
import xml.etree.ElementTree as ET
from pathlib import Path

import requests
import torch
from tqdm import tqdm
from ultralytics import YOLO

FIGSHARE_ARTICLE_ID = 21431547
TARGET_ZIP = "RDD2022_India.zip"
ARCHIVE_ZIP = "RDD2022_released_through_CRDDC2022.zip"
INNER_ZIP_SUFFIX = "/India.zip"
IVCNZ_URL = "https://github.com/jaygala24/pothole-detection/releases/download/v1.0.0/Pothole.Dataset.IVCNZ.zip"
IVCNZ_ZIP = "Pothole.Dataset.IVCNZ.zip"
IVCNZ_DIR_NAME = "ivcnz_potholes"
DATASET_VERSION = "v2_rdd_ivcnz_neg10"
CLASSES = ["D00", "D10", "D20", "D40"]  # Long. Crack, Trans. Crack, Alligator Crack, Pothole
IMAGE_EXTS = {".jpg", ".jpeg", ".png"}

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = (
    BASE_DIR.parent
    if (BASE_DIR.parent / "static").exists() and not (BASE_DIR / "static").exists()
    else BASE_DIR
)
DATA_DIR = BASE_DIR / "datasets"
RAW_DIR = DATA_DIR / "raw"
YOLO_DIR = DATA_DIR / "rdd_yolo"
MODEL_OUT = PROJECT_ROOT / "static" / "models" / "best.onnx"


def _fetch_range(url: str, start: int, end: int, timeout: int = 60) -> bytes:
    """Fetch an inclusive byte range from an HTTP resource that supports Range requests."""
    resp = requests.get(
        url,
        headers={"Range": f"bytes={start}-{end}"},
        allow_redirects=True,
        timeout=timeout,
    )
    if resp.status_code != 206:
        raise RuntimeError(
            f"Expected HTTP 206 Partial Content for range {start}-{end}, got {resp.status_code}"
        )
    return resp.content


def _find_remote_zip_entry(url: str, archive_size: int, target_suffix: str) -> tuple[int, int, int]:
    """Locate an entry inside a remote ZIP/ZIP64 archive via HTTP Range requests."""
    tail_len = min(archive_size, 65558)
    tail_start = archive_size - tail_len
    tail = _fetch_range(url, tail_start, archive_size - 1)

    eocd_idx = tail.rfind(b"PK\x05\x06")
    if eocd_idx == -1:
        raise RuntimeError("Could not find ZIP End of Central Directory in remote archive.")

    _, _, _, _, _, cd_size, cd_offset, _ = struct.unpack(
        "<IHHHHIIH", tail[eocd_idx : eocd_idx + 22]
    )

    if cd_size == 0xFFFFFFFF or cd_offset == 0xFFFFFFFF:
        loc_idx = tail.rfind(b"PK\x06\x07", 0, eocd_idx)
        if loc_idx != -1:
            zip64_eocd_off = struct.unpack("<Q", tail[loc_idx + 8 : loc_idx + 16])[0]
            if zip64_eocd_off >= tail_start:
                rel = zip64_eocd_off - tail_start
                zip64_eocd = tail[rel : rel + 56]
            else:
                zip64_eocd = _fetch_range(url, zip64_eocd_off, zip64_eocd_off + 55)
        else:
            eocd64_idx = tail.rfind(b"PK\x06\x06", 0, eocd_idx)
            if eocd64_idx == -1:
                raise RuntimeError("ZIP64 archive detected but ZIP64 EOCD record not found.")
            zip64_eocd = tail[eocd64_idx : eocd64_idx + 56]

        if zip64_eocd[:4] != b"PK\x06\x06":
            raise RuntimeError("Invalid ZIP64 End of Central Directory signature.")
        _, _, _, _, _, _, _, _, cd_size, cd_offset = struct.unpack(
            "<IQHHIIQQQQ", zip64_eocd[:56]
        )

    cd = _fetch_range(url, cd_offset, cd_offset + cd_size - 1)
    pos = 0
    while pos + 46 <= len(cd):
        if cd[pos : pos + 4] != b"PK\x01\x02":
            raise RuntimeError("Corrupt Central Directory entry in remote ZIP.")
        (
            _,
            _,
            _,
            comp_method,
            _,
            _,
            _,
            comp_size,
            uncomp_size,
            fn_len,
            ex_len,
            cm_len,
            _,
            _,
            _,
            lfh_off,
        ) = struct.unpack("<HHHHHHIIIHHHHHII", cd[pos + 4 : pos + 46])

        fn_end = pos + 46 + fn_len
        ex_end = fn_end + ex_len
        filename = cd[pos + 46 : fn_end].decode("utf-8", errors="replace")
        extra = cd[fn_end:ex_end]

        epos = 0
        while epos + 4 <= len(extra):
            eid, esz = struct.unpack("<HH", extra[epos : epos + 4])
            if eid == 1:
                eoff = epos + 4
                if uncomp_size == 0xFFFFFFFF:
                    uncomp_size = struct.unpack("<Q", extra[eoff : eoff + 8])[0]
                    eoff += 8
                if comp_size == 0xFFFFFFFF:
                    comp_size = struct.unpack("<Q", extra[eoff : eoff + 8])[0]
                    eoff += 8
                if lfh_off == 0xFFFFFFFF:
                    lfh_off = struct.unpack("<Q", extra[eoff : eoff + 8])[0]
                    eoff += 8
            epos += 4 + esz

        if filename == target_suffix.lstrip("/") or filename.endswith(target_suffix):
            lfh = _fetch_range(url, lfh_off, lfh_off + 29)
            if lfh[:4] != b"PK\x03\x04":
                raise RuntimeError(f"Invalid Local File Header for {filename}.")
            lfh_fn_len, lfh_ex_len = struct.unpack("<HH", lfh[26:30])
            data_start = lfh_off + 30 + lfh_fn_len + lfh_ex_len
            return data_start, comp_size, comp_method

        pos = ex_end + cm_len

    raise RuntimeError(f"Entry ending with '{target_suffix}' not found in remote archive.")


def _stream_to_file(url: str, dest: Path, total_size: int, headers: dict | None = None, comp_method: int = 0):
    """Stream an HTTP response to a temporary .part file and atomically rename on completion."""
    part_path = dest.with_suffix(dest.suffix + ".part")
    decompressor = zlib.decompressobj(-zlib.MAX_WBITS) if comp_method == 8 else None
    if comp_method not in (0, 8):
        raise RuntimeError(f"Unsupported ZIP compression method: {comp_method}")

    received = 0
    with requests.get(url, headers=headers or {}, stream=True, allow_redirects=True, timeout=60) as r:
        r.raise_for_status()
        if headers and "Range" in headers and r.status_code != 206:
            raise RuntimeError(f"Expected HTTP 206 Partial Content, got {r.status_code}")
        with open(part_path, "wb") as f, tqdm(total=total_size, unit="B", unit_scale=True) as pbar:
            for chunk in r.iter_content(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                received += len(chunk)
                out = decompressor.decompress(chunk) if decompressor else chunk
                if out:
                    f.write(out)
                pbar.update(len(chunk))
            if decompressor:
                tail = decompressor.flush()
                if tail:
                    f.write(tail)

    if received != total_size:
        part_path.unlink(missing_ok=True)
        raise RuntimeError(f"Incomplete download: expected {total_size} bytes, got {received}")
    part_path.replace(dest)


def download_rdd2022():
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = RAW_DIR / TARGET_ZIP
    if zip_path.exists() and not zipfile.is_zipfile(zip_path):
        print(f"Removing corrupted archive: {zip_path}")
        zip_path.unlink()

    if not zip_path.exists():
        print(f"Fetching Figshare file list for article {FIGSHARE_ARTICLE_ID}...")
        resp = requests.get(f"https://api.figshare.com/v2/articles/{FIGSHARE_ARTICLE_ID}/files", timeout=30)
        resp.raise_for_status()
        files = resp.json()

        direct_match = next((f for f in files if f["name"] == TARGET_ZIP), None)
        if direct_match:
            url = direct_match["download_url"]
            size = direct_match["size"]
            print(f"Downloading {TARGET_ZIP} ({size / (1024**2):.1f} MB)...")
            _stream_to_file(url, zip_path, size)
        else:
            bundle = next((f for f in files if f["name"] == ARCHIVE_ZIP), None) or next(
                (f for f in files if f["name"].endswith(".zip")), None
            )
            if not bundle:
                raise RuntimeError(
                    f"Neither {TARGET_ZIP} nor a bundle ZIP found in Figshare article {FIGSHARE_ARTICLE_ID}"
                )
            url = bundle["download_url"]
            bundle_size = bundle["size"]
            print(f"{TARGET_ZIP} not listed separately; extracting {INNER_ZIP_SUFFIX} from {bundle['name']} via HTTP Range...")
            data_start, comp_size, comp_method = _find_remote_zip_entry(url, bundle_size, INNER_ZIP_SUFFIX)
            print(f"Downloading {TARGET_ZIP} ({comp_size / (1024**2):.1f} MB)...")
            _stream_to_file(
                url,
                zip_path,
                comp_size,
                headers={"Range": f"bytes={data_start}-{data_start + comp_size - 1}"},
                comp_method=comp_method,
            )

    extract_marker = RAW_DIR / ".extracted"
    if not extract_marker.exists():
        print("Extracting dataset...")
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(RAW_DIR)
        extract_marker.touch()


def download_closeup_potholes():
    """Download and extract close-up / wet pothole dataset (IVCNZ) to complement dashcam views."""
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    zip_path = RAW_DIR / IVCNZ_ZIP
    if zip_path.exists() and not zipfile.is_zipfile(zip_path):
        print(f"Removing corrupted archive: {zip_path}")
        zip_path.unlink()

    if not zip_path.exists():
        print(f"Downloading close-up pothole dataset ({IVCNZ_ZIP})...")
        head = requests.head(IVCNZ_URL, allow_redirects=True, timeout=30)
        head.raise_for_status()
        total_size = int(head.headers.get("Content-Length", "0"))
        if total_size <= 0:
            raise RuntimeError(f"Could not determine size for {IVCNZ_URL}")
        _stream_to_file(IVCNZ_URL, zip_path, total_size)

    ivcnz_dir = RAW_DIR / IVCNZ_DIR_NAME
    extract_marker = ivcnz_dir / ".extracted"
    if not extract_marker.exists():
        print("Extracting close-up pothole dataset...")
        ivcnz_dir.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(zip_path, "r") as zf:
            zf.extractall(ivcnz_dir)
        extract_marker.touch()


def _resolve_image_for_xml(xml_path: Path, images_by_key: dict[str, Path]) -> Path | None:
    """Resolve the matching image for a PascalVOC XML, preferring sibling images/ directory."""
    if xml_path.parent.name == "xmls" and xml_path.parent.parent.name == "annotations":
        sibling_images_dir = xml_path.parent.parent.parent / "images"
        for ext in IMAGE_EXTS:
            candidate = sibling_images_dir / f"{xml_path.stem}{ext}"
            if candidate.exists():
                return candidate
    return images_by_key.get(xml_path.stem)


def _collect_ivcnz_pairs(ivcnz_dir: Path) -> list[tuple[Path, str, str]]:
    """Collect close-up pothole pairs from IVCNZ YOLO labels, remapping class 0 -> D40 (3)."""
    if not ivcnz_dir.exists():
        return []
    images_by_stem = {
        p.stem: p
        for p in ivcnz_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    }
    pothole_cls_id = CLASSES.index("D40")
    results = []
    for txt_path in sorted(ivcnz_dir.rglob("*.txt")):
        if txt_path.stem.lower() == "classes":
            continue
        img_path = images_by_stem.get(txt_path.stem)
        if not img_path:
            continue
        remapped_lines = []
        for raw_line in txt_path.read_text(encoding="utf-8", errors="ignore").splitlines():
            parts = raw_line.strip().split()
            if len(parts) != 5:
                continue
            try:
                cx, cy, bw, bh = (float(v) for v in parts[1:])
            except ValueError:
                continue
            cx = max(0.0, min(1.0, cx))
            cy = max(0.0, min(1.0, cy))
            bw = max(0.0, min(1.0, bw))
            bh = max(0.0, min(1.0, bh))
            if bw > 0 and bh > 0:
                remapped_lines.append(f"{pothole_cls_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")
        if remapped_lines:
            out_stem = f"ivcnz_{img_path.stem}"
            results.append((img_path, "\n".join(remapped_lines), out_stem))
    return results


def convert_voc_to_yolo():
    version_file = YOLO_DIR / ".dataset_version"
    if (
        (YOLO_DIR / "data.yaml").exists()
        and version_file.exists()
        and version_file.read_text(encoding="utf-8").strip() == DATASET_VERSION
    ):
        print("YOLO dataset already prepared (v2).")
        return

    if YOLO_DIR.exists():
        shutil.rmtree(YOLO_DIR)

    for split in ("train", "val"):
        (YOLO_DIR / "images" / split).mkdir(parents=True, exist_ok=True)
        (YOLO_DIR / "labels" / split).mkdir(parents=True, exist_ok=True)

    india_root = RAW_DIR / "India"
    voc_search_root = india_root if india_root.exists() else RAW_DIR
    images_by_key = {
        p.stem: p
        for p in voc_search_root.rglob("*")
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    }

    pairs: list[tuple[Path, str, str]] = []
    bg_pairs: list[tuple[Path, str, str]] = []
    for xml_path in sorted(voc_search_root.rglob("*.xml")):
        img_path = _resolve_image_for_xml(xml_path, images_by_key)
        if not img_path:
            continue
        tree = ET.parse(xml_path)
        root = tree.getroot()
        size_node = root.find("size")
        if size_node is None:
            continue
        w_text = size_node.findtext("width")
        h_text = size_node.findtext("height")
        if not w_text or not h_text:
            continue
        w = float(w_text)
        h = float(h_text)
        if w <= 0 or h <= 0:
            continue

        yolo_lines = []
        for obj in root.findall("object"):
            cls_text = obj.findtext("name")
            if not cls_text:
                continue
            cls_name = cls_text.strip()
            if cls_name not in CLASSES:
                continue
            cls_id = CLASSES.index(cls_name)
            bnd = obj.find("bndbox")
            if bnd is None:
                continue
            coords = [bnd.findtext(tag) for tag in ("xmin", "ymin", "xmax", "ymax")]
            if any(c is None for c in coords):
                continue
            xmin_raw, ymin_raw, xmax_raw, ymax_raw = (float(c) for c in coords)
            xmin = max(0.0, min(w, xmin_raw))
            ymin = max(0.0, min(h, ymin_raw))
            xmax = max(0.0, min(w, xmax_raw))
            ymax = max(0.0, min(h, ymax_raw))
            bw = (xmax - xmin) / w
            bh = (ymax - ymin) / h
            cx = ((xmin + xmax) / 2.0) / w
            cy = ((ymin + ymax) / 2.0) / h
            if bw > 0 and bh > 0:
                yolo_lines.append(f"{cls_id} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}")

        if yolo_lines:
            pairs.append((img_path, "\n".join(yolo_lines), img_path.stem))
        else:
            bg_pairs.append((img_path, "", img_path.stem))

    ivcnz_pairs = _collect_ivcnz_pairs(RAW_DIR / IVCNZ_DIR_NAME)
    if ivcnz_pairs:
        print(f"Merging {len(ivcnz_pairs)} close-up pothole images (IVCNZ -> D40)...")
        pairs.extend(ivcnz_pairs)

    if not pairs:
        raise RuntimeError("No valid annotated image pairs found!")

    # Include ~10% clean road background images as negative examples to reduce background false positives
    rng = random.Random(42)
    neg_count = min(len(bg_pairs), max(1, int(len(pairs) * 0.10)))
    if neg_count > 0:
        sampled_bg = rng.sample(bg_pairs, neg_count)
        print(f"Adding {len(sampled_bg)} clean road background images as negative samples...")
        pairs.extend(sampled_bg)

    rng.shuffle(pairs)
    split_idx = int(len(pairs) * 0.85)
    splits = {"train": pairs[:split_idx], "val": pairs[split_idx:]}

    print(f"Preparing {len(pairs)} total images ({split_idx} train, {len(pairs) - split_idx} val)...")
    for split, items in splits.items():
        for img_path, label_text, out_stem in items:
            shutil.copy2(img_path, YOLO_DIR / "images" / split / f"{out_stem}{img_path.suffix.lower()}")
            (YOLO_DIR / "labels" / split / f"{out_stem}.txt").write_text(
                label_text, encoding="utf-8"
            )

    yaml_content = (
        f"path: {YOLO_DIR.as_posix()}\n"
        f"train: images/train\n"
        f"val: images/val\n"
        f"nc: {len(CLASSES)}\n"
        f"names: {CLASSES}\n"
    )
    (YOLO_DIR / "data.yaml").write_text(yaml_content, encoding="utf-8")
    version_file.write_text(DATASET_VERSION, encoding="utf-8")


def train_and_export():
    device = 0 if torch.cuda.is_available() else "cpu"
    workers = 0 if os.name == "nt" else 2
    model = YOLO(str(BASE_DIR / "yolov8s.pt"))
    results = model.train(
        data=str(YOLO_DIR / "data.yaml"),
        epochs=80,
        patience=20,
        imgsz=640,
        batch=8,
        scale=0.85,
        mosaic=1.0,
        copy_paste=0.1,
        hsv_s=0.7,
        hsv_v=0.5,
        device=device,
        workers=workers,
        project=str(BASE_DIR / "runs"),
        name="rdd_yolov8s",
        exist_ok=True,
    )
    best_pt = Path(results.save_dir) / "weights" / "best.pt"
    best_model = YOLO(str(best_pt))
    exported_path = Path(best_model.export(format="onnx", imgsz=640, opset=12, simplify=True))
    if not exported_path.exists():
        raise RuntimeError(f"ONNX export failed: {exported_path} was not created.")

    MODEL_OUT.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(exported_path, MODEL_OUT)
    print(f"\nModel exported successfully to: {MODEL_OUT}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Prepare RDD2022 + close-up pothole dataset and train YOLOv8.")
    parser.add_argument("--prepare-only", action="store_true", help="Download and prepare dataset without running training.")
    args = parser.parse_args()

    download_rdd2022()
    download_closeup_potholes()
    convert_voc_to_yolo()
    if not args.prepare_only:
        train_and_export()