"""Build structured static MP3 audio database in data/audio/{lang}/{chapter_id}/{para_id}.mp3
so the web reader plays with 0ms synthesis delay both locally and on GitHub Pages."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import re
import shutil
import sys
import time
from pathlib import Path

import edge_tts

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"
CACHE_DIR = PROJECT_ROOT / "data" / "tts_cache"
AUDIO_ROOT = PROJECT_ROOT / "data" / "audio"
MANIFEST_PATH = AUDIO_ROOT / "manifest.json"


def clean_text_for_tts(text: str) -> str:
    """Exact same text normalization as scripts/tts_server.py."""
    cleaned = re.sub(r"\*+", "", text or "")
    cleaned = re.sub(r"[_#`~]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def get_legacy_cache_path(text: str, voice: str) -> Path:
    clean_text = clean_text_for_tts(text)
    digest = hashlib.sha256(f"{voice}|{clean_text}".encode("utf-8")).hexdigest()[:24]
    return CACHE_DIR / f"{digest}.mp3"


def update_manifest(lang: str, voice: str) -> None:
    """Scan data/audio/{lang}/ and write data/audio/manifest.json."""
    AUDIO_ROOT.mkdir(parents=True, exist_ok=True)
    manifest: dict = {}
    if MANIFEST_PATH.exists():
        try:
            manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    lang_dir = AUDIO_ROOT / lang
    chapters_ready: list[str] = []
    if lang_dir.exists():
        for ch_dir in sorted(lang_dir.iterdir()):
            if ch_dir.is_dir() and any(ch_dir.glob("*.mp3")):
                chapters_ready.append(ch_dir.name)

    manifest[lang] = {
        "voice": voice,
        "chapters": chapters_ready,
    }
    MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


async def synthesize_paragraph(
    sem: asyncio.Semaphore,
    text: str,
    voice: str,
    dest_file: Path,
    retries: int = 3,
) -> tuple[bool, bool]:
    """Ensure dest_file exists (reusing data/tts_cache/ if available). Returns (ok, was_reused)."""
    clean_text = clean_text_for_tts(text)
    if not clean_text:
        return True, True

    if dest_file.exists() and dest_file.stat().st_size > 0:
        return True, True

    # Reuse already-generated MP3 from data/tts_cache/ if present (0ms!)
    legacy_file = get_legacy_cache_path(clean_text, voice)
    if legacy_file.exists() and legacy_file.stat().st_size > 0:
        dest_file.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(legacy_file, dest_file)
        return True, True

    async with sem:
        if dest_file.exists() and dest_file.stat().st_size > 0:
            return True, True

        dest_file.parent.mkdir(parents=True, exist_ok=True)
        for attempt in range(1, retries + 1):
            tmp_file = dest_file.with_suffix(f".{attempt}.tmp.mp3")
            try:
                comm = edge_tts.Communicate(text=clean_text, voice=voice)
                await asyncio.wait_for(comm.save(str(tmp_file)), timeout=20.0)
                if tmp_file.exists() and tmp_file.stat().st_size > 0:
                    tmp_file.replace(dest_file)
                    return True, False
            except Exception as exc:
                if tmp_file.exists():
                    try:
                        tmp_file.unlink()
                    except OSError:
                        pass
                if attempt < retries:
                    await asyncio.sleep(1.5 * attempt)
                else:
                    print(f"  [Warn] Failed {dest_file.name} after {retries} tries: {str(exc)[:100]}")
                    return False, False
    return False, False


async def build_database(lang: str, voice: str, concurrency: int, start_chapter: int) -> None:
    toc_path = BILINGUAL_DIR / "toc.json"
    toc = json.loads(toc_path.read_text(encoding="utf-8"))

    chapters = toc.get("chapters", [])
    ordered = [c for c in chapters if int(c["chapter_id"].split("_")[1]) >= start_chapter]
    ordered += [c for c in chapters if int(c["chapter_id"].split("_")[1]) < start_chapter]

    sem = asyncio.Semaphore(concurrency)
    total_generated = 0
    total_reused = 0
    total_failed = 0
    t_start = time.time()

    print("=" * 74)
    print(f"  STATIC AUDIO DATABASE | Lang: {lang.upper()} | Voice: {voice}")
    print(f"  Output: {AUDIO_ROOT / lang} | Chapters: {len(ordered)} | Workers: {concurrency}")
    print("=" * 74)

    for ch_idx, entry in enumerate(ordered, start=1):
        ch_id = entry["chapter_id"]
        ch_file = BILINGUAL_DIR / f"{ch_id}.json"
        if not ch_file.exists():
            continue

        ch_data = json.loads(ch_file.read_text(encoding="utf-8"))
        paragraphs = ch_data.get("paragraphs", [])
        jobs = [
            (p["id"], p.get(lang, ""))
            for p in paragraphs
            if p.get(lang, "").strip()
        ]
        if not jobs:
            continue

        ch_out_dir = AUDIO_ROOT / lang / ch_id
        t0 = time.time()
        results = await asyncio.gather(
            *(
                synthesize_paragraph(sem, text, voice, ch_out_dir / f"{pid}.mp3")
                for pid, text in jobs
            )
        )

        ch_gen = sum(1 for ok, reused in results if ok and not reused)
        ch_reused = sum(1 for ok, reused in results if ok and reused)
        ch_fail = sum(1 for ok, _ in results if not ok)

        total_generated += ch_gen
        total_reused += ch_reused
        total_failed += ch_fail

        update_manifest(lang, voice)

        title = entry.get("title_vi") or entry.get("title_en")
        print(
            f"[{ch_idx:02d}/{len(ordered)}] {ch_id} ({title}): "
            f"+{ch_gen} mới, {ch_reused} có sẵn, {ch_fail} lỗi ({time.time() - t0:.1f}s)"
        )

    elapsed = time.time() - t_start
    print("=" * 74)
    print(
        f"HOÀN TẤT ({elapsed / 60:.1f} phút) | "
        f"Tạo mới: {total_generated} | Có sẵn: {total_reused} | Lỗi: {total_failed}"
    )
    print("=" * 74)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build static MP3 database in data/audio/.")
    parser.add_argument("--lang", choices=["vi", "en"], default="vi", help="Ngôn ngữ (vi/en).")
    parser.add_argument("--voice", default="vi-VN-NamMinhNeural", help="Mã giọng Edge Neural TTS.")
    parser.add_argument("--concurrency", type=int, default=4, help="Số luồng tải song song (mặc định: 4).")
    parser.add_argument("--start-chapter", type=int, default=4, help="Bắt đầu từ chương số (mặc định: 4).")
    args = parser.parse_args()

    asyncio.run(build_database(args.lang, args.voice, args.concurrency, args.start_chapter))


if __name__ == "__main__":
    main()
