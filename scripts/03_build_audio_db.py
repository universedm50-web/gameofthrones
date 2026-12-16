"""Pre-generate local MP3 audio database into data/tts_cache/ for zero-latency offline playback."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import re
import sys
import time
from pathlib import Path

import edge_tts

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"
CACHE_DIR = PROJECT_ROOT / "data" / "tts_cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)


def clean_text_for_tts(text: str) -> str:
    """Exact same text normalization as scripts/tts_server.py so cache keys match 100%."""
    cleaned = re.sub(r"\*+", "", text or "")
    cleaned = re.sub(r"[_#`~]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def get_cache_path(text: str, voice: str) -> Path:
    clean_text = clean_text_for_tts(text)
    digest = hashlib.sha256(f"{voice}|{clean_text}".encode("utf-8")).hexdigest()[:24]
    return CACHE_DIR / f"{digest}.mp3"


async def synthesize_one(
    sem: asyncio.Semaphore,
    text: str,
    voice: str,
    retries: int = 3,
) -> tuple[bool, bool]:
    """Generate MP3 if not cached. Returns (success, was_already_cached)."""
    clean_text = clean_text_for_tts(text)
    if not clean_text:
        return True, True

    cache_file = get_cache_path(clean_text, voice)
    if cache_file.exists() and cache_file.stat().st_size > 0:
        return True, True

    async with sem:
        if cache_file.exists() and cache_file.stat().st_size > 0:
            return True, True

        for attempt in range(1, retries + 1):
            tmp_file = CACHE_DIR / f"{cache_file.stem}.{attempt}.tmp.mp3"
            try:
                comm = edge_tts.Communicate(text=clean_text, voice=voice)
                await comm.save(str(tmp_file))
                if tmp_file.exists() and tmp_file.stat().st_size > 0:
                    tmp_file.replace(cache_file)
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
                    print(f"  [Warn] Failed after {retries} tries: {str(exc)[:100]}")
                    return False, False
    return False, False


async def build_database(lang: str, voice: str, concurrency: int, start_chapter: int) -> None:
    toc_path = BILINGUAL_DIR / "toc.json"
    with toc_path.open("r", encoding="utf-8") as f:
        toc = json.load(f)

    chapters = toc.get("chapters", [])
    # Order: start_chapter..end first (so main story Prologue/Bran are ready first), then earlier front_matter
    ordered = [c for c in chapters if int(c["chapter_id"].split("_")[1]) >= start_chapter]
    ordered += [c for c in chapters if int(c["chapter_id"].split("_")[1]) < start_chapter]

    sem = asyncio.Semaphore(concurrency)
    total_generated = 0
    total_cached = 0
    total_failed = 0
    t_start = time.time()

    print("=" * 72)
    print(f"  BUILD AUDIO DATABASE | Lang: {lang.upper()} | Voice: {voice}")
    print(f"  Chapters: {len(ordered)} | Concurrency: {concurrency} | Cache: {CACHE_DIR}")
    print("=" * 72)

    for ch_idx, entry in enumerate(ordered, start=1):
        ch_id = entry["chapter_id"]
        ch_file = BILINGUAL_DIR / f"{ch_id}.json"
        if not ch_file.exists():
            continue

        with ch_file.open("r", encoding="utf-8") as f:
            ch_data = json.load(f)

        paragraphs = ch_data.get("paragraphs", [])
        texts = [p.get(lang, "") for p in paragraphs if p.get(lang, "").strip()]
        if not texts:
            continue

        t0 = time.time()
        results = await asyncio.gather(*(synthesize_one(sem, t, voice) for t in texts))

        ch_gen = sum(1 for ok, cached in results if ok and not cached)
        ch_cached = sum(1 for ok, cached in results if ok and cached)
        ch_fail = sum(1 for ok, _ in results if not ok)

        total_generated += ch_gen
        total_cached += ch_cached
        total_failed += ch_fail

        title = entry.get("title_vi") or entry.get("title_en")
        print(
            f"[{ch_idx:02d}/{len(ordered)}] {ch_id} ({title}): "
            f"+{ch_gen} mới, {ch_cached} có sẵn, {ch_fail} lỗi ({time.time() - t0:.1f}s)"
        )

    elapsed = time.time() - t_start
    print("=" * 72)
    print(
        f"HOÀN TẤT ({elapsed / 60:.1f} phút) | "
        f"Tạo mới: {total_generated} | Đã có sẵn: {total_cached} | Lỗi: {total_failed}"
    )
    print("=" * 72)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build local MP3 audio database into data/tts_cache/.")
    parser.add_argument("--lang", choices=["vi", "en"], default="vi", help="Ngôn ngữ cần tạo audio (vi/en).")
    parser.add_argument("--voice", default="vi-VN-NamMinhNeural", help="Mã giọng Edge Neural TTS.")
    parser.add_argument("--concurrency", type=int, default=6, help="Số luồng tải song song (mặc định: 6).")
    parser.add_argument("--start-chapter", type=int, default=4, help="Bắt đầu từ chương số (mặc định: 4 - Mở đầu).")
    args = parser.parse_args()

    asyncio.run(build_database(args.lang, args.voice, args.concurrency, args.start_chapter))


if __name__ == "__main__":
    main()
