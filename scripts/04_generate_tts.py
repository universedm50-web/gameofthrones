"""Generate pre-rendered Vietnamese TTS audio per chapter with exact paragraph timestamps.

Uses fast short-chunk Edge TTS (<=160 chars per request, split at sentence/clause boundaries)
with SentenceBoundary frame-level trimming for:
  - 100% reliability (avoids Edge TTS hangs on >200-char Vietnamese inputs)
  - Continuous, zero-pause speech between paragraphs
  - Lossless MP3 frame slicing (no re-encoding) and exact per-paragraph timestamps
  - Per-paragraph disk cache (crash-safe resume) and optional auto git push every N chapters

Outputs:
  - web/audio/vi/<chapter_id>.mp3   (single seamless MP3 for the whole chapter)
  - web/audio/vi/<chapter_id>.json  (exact start/end timestamps per paragraph ID)
  - web/audio/vi/index.json         (list of chapters that have audio ready)
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import edge_tts

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"
CACHE_DIR = PROJECT_ROOT / "data" / "audio_cache" / "vi"
OUT_DIR = PROJECT_ROOT / "web" / "audio" / "vi"

DEFAULT_VOICE = "vi-VN-NamMinhNeural"
DEFAULT_CONCURRENCY = 4
MAX_CHUNK_CHARS = 150
REQUEST_TIMEOUT_SEC = 25

# MPEG Layer III lookup tables for exact frame parsing
_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
_SAMPLERATES = {
    3: [44100, 48000, 32000],  # MPEG 1
    2: [22050, 24000, 16000],  # MPEG 2
    0: [11025, 12000, 8000],   # MPEG 2.5
}


def parse_mp3_frames_list(data: bytes) -> list[tuple[bytes, float]]:
    """Return list of (frame_bytes, frame_duration_sec) for all valid MPEG Layer III frames."""
    n = len(data)
    pos = 0

    if n >= 10 and data[:3] == b"ID3":
        size = (
            ((data[6] & 0x7F) << 21)
            | ((data[7] & 0x7F) << 14)
            | ((data[8] & 0x7F) << 7)
            | (data[9] & 0x7F)
        )
        pos = 10 + size

    out: list[tuple[bytes, float]] = []
    while pos + 4 <= n:
        if data[pos : pos + 3] == b"TAG":
            break

        b0, b1, b2 = data[pos], data[pos + 1], data[pos + 2]
        if b0 != 0xFF or (b1 & 0xE0) != 0xE0:
            pos += 1
            continue

        version = (b1 >> 3) & 0x03
        layer = (b1 >> 1) & 0x03
        br_idx = (b2 >> 4) & 0x0F
        sr_idx = (b2 >> 2) & 0x03
        padding = (b2 >> 1) & 0x01

        if version == 1 or layer != 1 or br_idx in (0, 15) or sr_idx == 3:
            pos += 1
            continue

        bitrate = (_BITRATES_V1_L3 if version == 3 else _BITRATES_V2_L3)[br_idx] * 1000
        samplerate = _SAMPLERATES[version][sr_idx]
        samples = 1152 if version == 3 else 576
        frame_len = (samples * bitrate) // (8 * samplerate) + padding

        if frame_len < 4 or pos + frame_len > n:
            break

        frame = data[pos : pos + frame_len]
        if b"Xing" in frame[:64] or b"Info" in frame[:64]:
            pos += frame_len
            continue

        out.append((frame, samples / samplerate))
        pos += frame_len

    return out


def slice_mp3_frames(data: bytes, start_sec: float, end_sec: float) -> tuple[bytes, float]:
    """Losslessly slice MP3 frames to [start_sec, end_sec]. Returns (bytes, actual_dur)."""
    frames = parse_mp3_frames_list(data)
    if not frames:
        return b"", 0.0

    t = 0.0
    buf = bytearray()
    actual_dur = 0.0

    for fbytes, fdur in frames:
        f_end = t + fdur
        if f_end > start_sec and t < end_sec:
            buf.extend(fbytes)
            actual_dur += fdur
        t = f_end

    if not buf:
        for fbytes, fdur in frames:
            buf.extend(fbytes)
            actual_dur += fdur
    return bytes(buf), actual_dur


def clean_tts_text(text: str) -> str:
    """Clean markdown emphasis and normalize whitespace for natural TTS reading."""
    s = (text or "").replace("*", "")
    s = re.sub(r"\s+", " ", s).strip()
    if not re.search(r"[0-9A-Za-zÀ-ỹ]", s):
        return ""
    return s


def split_short_chunks(text: str, max_chars: int = MAX_CHUNK_CHARS) -> list[str]:
    """Split text into <=max_chars chunks at sentence, clause, or word boundaries."""
    if len(text) <= max_chars:
        return [text]

    # Step 1: split at sentence endings
    raw_parts = re.split(r"(?<=[.!?…\"”])\s+", text)
    chunks: list[str] = []

    def _split_clause(part: str) -> list[str]:
        if len(part) <= max_chars:
            return [part]
        sub = re.split(r"(?<=[,;:\u2014–-])\s+", part)
        res: list[str] = []
        cur = ""
        for sp in sub:
            if not sp:
                continue
            if cur and len(cur) + 1 + len(sp) > max_chars:
                res.append(cur)
                cur = sp
            elif len(sp) > max_chars:
                if cur:
                    res.append(cur)
                    cur = ""
                # Word wrap as last resort
                words = sp.split()
                wcur = ""
                for w in words:
                    if wcur and len(wcur) + 1 + len(w) > max_chars:
                        res.append(wcur)
                        wcur = w
                    else:
                        wcur = f"{wcur} {w}".strip() if wcur else w
                if wcur:
                    cur = wcur
            else:
                cur = f"{cur} {sp}".strip() if cur else sp
        if cur:
            res.append(cur)
        return res

    cur = ""
    for p in raw_parts:
        p = p.strip()
        if not p:
            continue
        if len(p) > max_chars:
            if cur:
                chunks.append(cur)
                cur = ""
            chunks.extend(_split_clause(p))
        elif cur and len(cur) + 1 + len(p) > max_chars:
            chunks.append(cur)
            cur = p
        else:
            cur = f"{cur} {p}".strip() if cur else p
    if cur:
        chunks.append(cur)

    return [c for c in chunks if re.search(r"[0-9A-Za-zÀ-ỹ]", c)] or [text]


async def synth_chunk_trimmed(
    text: str,
    voice: str,
    sem: asyncio.Semaphore,
    retries: int = 5,
) -> bytes | None:
    """Synthesize a short chunk (<=160 chars) and losslessly trim leading/trailing silence."""
    for attempt in range(1, retries + 1):
        try:
            async with sem:
                comm = edge_tts.Communicate(
                    text=text,
                    voice=voice,
                    boundary="SentenceBoundary",
                )
                audio_buf = bytearray()
                first_off: float | None = None
                last_end: float = 0.0

                async def _collect() -> None:
                    nonlocal first_off, last_end
                    async for msg in comm.stream():
                        mtype = msg.get("type")
                        if mtype == "audio":
                            audio_buf.extend(msg["data"])
                        elif mtype in ("SentenceBoundary", "WordBoundary"):
                            off = msg["offset"] / 10_000_000.0
                            dur = msg["duration"] / 10_000_000.0
                            if first_off is None:
                                first_off = off
                            last_end = max(last_end, off + dur)

                await asyncio.wait_for(_collect(), timeout=REQUEST_TIMEOUT_SEC)
                await asyncio.sleep(0.10)

            if len(audio_buf) > 200:
                raw = bytes(audio_buf)
                if first_off is not None and last_end > first_off:
                    sliced, _ = slice_mp3_frames(raw, max(0.0, first_off - 0.01), last_end + 0.015)
                    if len(sliced) > 200:
                        return sliced
                frames = parse_mp3_frames_list(raw)
                return b"".join(f for f, _ in frames)
        except Exception as exc:
            if attempt == retries:
                print(f"    [WARN] Loi chunk ({len(text)}c): {type(exc).__name__}", flush=True)
        await asyncio.sleep(min(1.5 * attempt, 8.0))
    return None


async def synth_paragraph(
    text: str,
    out_path: Path,
    voice: str,
    sem: asyncio.Semaphore,
) -> bool:
    """Synthesize one paragraph into out_path with zero trailing/leading silence."""
    if out_path.exists() and out_path.stat().st_size > 200:
        return True

    out_path.parent.mkdir(parents=True, exist_ok=True)
    chunks = split_short_chunks(text, MAX_CHUNK_CHARS)
    results = await asyncio.gather(*(synth_chunk_trimmed(c, voice, sem) for c in chunks))
    if any(r is None for r in results):
        return False

    merged = b"".join(r for r in results if r)
    if len(merged) < 200:
        return False

    tmp_path = out_path.with_suffix(".mp3.tmp")
    tmp_path.write_bytes(merged)
    os.replace(tmp_path, out_path)
    return True


def write_audio_index() -> None:
    """Scan web/audio/vi/ and write index.json with all completed chapter IDs."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ready = []
    for jf in sorted(OUT_DIR.glob("chapter_*.json")):
        ch_id = jf.stem
        if (OUT_DIR / f"{ch_id}.mp3").exists():
            ready.append(ch_id)
    idx_path = OUT_DIR / "index.json"
    tmp_path = OUT_DIR / f"index.json.{os.getpid()}.tmp"
    tmp_path.write_text(
        json.dumps({"chapters": ready, "count": len(ready)}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    try:
        os.replace(tmp_path, idx_path)
    except PermissionError:
        tmp_path.unlink(missing_ok=True)


async def generate_chapter(
    ch_id: str,
    voice: str,
    concurrency: int,
    force: bool = False,
) -> bool:
    """Generate chapter_XXX.mp3 and chapter_XXX.json for one chapter."""
    mp3_out = OUT_DIR / f"{ch_id}.mp3"
    json_out = OUT_DIR / f"{ch_id}.json"
    if not force and mp3_out.exists() and json_out.exists():
        print(f"  [SKIP] {ch_id} da co san file am thanh.", flush=True)
        return True

    src_path = BILINGUAL_DIR / f"{ch_id}.json"
    if not src_path.exists():
        print(f"  [ERR] Khong tim thay {src_path}", flush=True)
        return False

    data = json.loads(src_path.read_text(encoding="utf-8"))
    title_vi = clean_tts_text(data.get("title_vi") or data.get("title_en") or "")
    paras = data.get("paragraphs") or []

    items: list[tuple[str, str]] = []
    if title_vi:
        items.append(("title", title_vi))
    for p in paras:
        txt = clean_tts_text(p.get("vi") or "")
        if txt:
            items.append((p["id"], txt))

    if not items:
        print(f"  [SKIP] {ch_id} khong co doan van tieng Viet.", flush=True)
        return True

    ch_cache = CACHE_DIR / ch_id
    ch_cache.mkdir(parents=True, exist_ok=True)

    t0 = time.time()
    print(
        f"  [START] {ch_id} — {data.get('title_vi') or data.get('title_en')} ({len(items)} doan)...",
        flush=True,
    )

    sem = asyncio.Semaphore(concurrency)
    done_count = 0

    async def _worker(idx: int, pid: str, text: str) -> tuple[str, Path, bool]:
        nonlocal done_count
        p_file = ch_cache / f"{idx:04d}_{pid}.mp3"
        ok = await synth_paragraph(text, p_file, voice, sem)
        done_count += 1
        if done_count % 20 == 0 or done_count == len(items):
            print(f"    {ch_id}: {done_count}/{len(items)} doan", flush=True)
        return pid, p_file, ok

    results = await asyncio.gather(
        *(_worker(i, pid, txt) for i, (pid, txt) in enumerate(items))
    )

    # Immediate in-chapter retry for any paragraphs that failed due to transient rate-limiting
    missing_indices = [i for i, (_, p_file, ok) in enumerate(results) if not ok or not p_file.exists()]
    if missing_indices and len(missing_indices) < len(items):
        print(f"    {ch_id}: thu lai ngay {len(missing_indices)} doan bi gian doan sau 8s...", flush=True)
        await asyncio.sleep(8)
        retry_sem = asyncio.Semaphore(max(1, min(2, concurrency)))
        for i in missing_indices:
            pid, txt = items[i]
            p_file = ch_cache / f"{i:04d}_{pid}.mp3"
            ok = await synth_paragraph(txt, p_file, voice, retry_sem)
            results[i] = (pid, p_file, ok)

    merged = bytearray()
    segments: list[dict] = []
    cursor = 0.0
    failed = 0

    for pid, p_file, ok in results:
        if not ok or not p_file.exists():
            failed += 1
            continue
        frames = parse_mp3_frames_list(p_file.read_bytes())
        if not frames:
            failed += 1
            continue
        dur = sum(d for _, d in frames)
        start = round(cursor, 3)
        for fb, _ in frames:
            merged.extend(fb)
        cursor += dur
        end = round(cursor, 3)
        segments.append({"id": pid, "start": start, "end": end})

    if failed > 0 or not segments:
        print(f"  [ERR] {ch_id} bi loi {failed}/{len(items)} doan. Se tu dong thu lai.", flush=True)
        return False

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    mp3_tmp = OUT_DIR / f"{ch_id}.mp3.tmp"
    json_tmp = OUT_DIR / f"{ch_id}.json.tmp"

    mp3_tmp.write_bytes(bytes(merged))
    meta = {
        "chapter_id": ch_id,
        "voice": voice,
        "duration": round(cursor, 3),
        "segments": segments,
    }
    json_tmp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")

    os.replace(mp3_tmp, mp3_out)
    os.replace(json_tmp, json_out)
    write_audio_index()

    shutil.rmtree(ch_cache, ignore_errors=True)
    shutil.rmtree(CACHE_DIR / f"{ch_id}_batches", ignore_errors=True)

    elapsed = time.time() - t0
    size_mb = mp3_out.stat().st_size / (1024 * 1024)
    print(
        f"  [DONE] {ch_id}: {len(segments)} doan, {cursor/60:.1f} phut, {size_mb:.2f} MB (mat {elapsed:.1f}s)",
        flush=True,
    )
    return True


def load_ordered_chapter_ids() -> list[str]:
    """Return chapter IDs ordered with main story chapters first, then appendix, then front_matter."""
    toc = json.loads((BILINGUAL_DIR / "toc.json").read_text(encoding="utf-8"))
    chapters = toc.get("chapters", [])
    order = {"chapter": 0, "appendix": 1, "front_matter": 2}
    chapters.sort(key=lambda c: (order.get(c.get("section_type", "chapter"), 0), c["chapter_id"]))
    return [c["chapter_id"] for c in chapters]


def git_push_batch(total_ready: int, total_all: int, git_label: str = "Vietnamese TTS audio") -> None:
    """Commit and push newly generated audio files to GitHub."""
    try:
        rel_out = str(OUT_DIR.relative_to(PROJECT_ROOT))
        subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "add", rel_out, "scripts/04_generate_tts.py"],
            check=True,
            capture_output=True,
        )
        msg = f"Add {git_label} ({total_ready}/{total_all} chapters ready)"
        c = subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "commit", "-m", msg],
            check=False,
            capture_output=True,
            text=True,
        )
        if c.returncode == 0:
            p = subprocess.run(
                ["git", "-C", str(PROJECT_ROOT), "push", "origin", "main"],
                check=False,
                capture_output=True,
                text=True,
            )
            if p.returncode == 0:
                print(f"  [GIT] Da day len GitHub ({total_ready}/{total_all} chuong)!", flush=True)
            else:
                print(f"  [GIT WARN] Push loi: {p.stderr.strip()[:200]}", flush=True)
    except Exception as exc:
        print(f"  [GIT WARN] Khong the push: {exc}", flush=True)


async def main_async(args: argparse.Namespace) -> int:
    if args.chapters:
        target_ids = args.chapters
    elif args.all:
        target_ids = load_ordered_chapter_ids()
    else:
        print("Vui long truyen --chapters <id...> hoac --all")
        return 1

    print(
        f"Voice: {args.voice} | Mode: Short-Chunk (<=160c) | Concurrency: {args.concurrency} | Tong: {len(target_ids)} chuong",
        flush=True,
    )

    newly_done = 0
    failed_ids: list[str] = []

    for i, ch_id in enumerate(target_ids, 1):
        already = (OUT_DIR / f"{ch_id}.mp3").exists() and (OUT_DIR / f"{ch_id}.json").exists()
        print(f"[{i}/{len(target_ids)}] Dang xu ly {ch_id}...", flush=True)
        ok = await generate_chapter(
            ch_id=ch_id,
            voice=args.voice,
            concurrency=args.concurrency,
            force=args.force,
        )
        if not ok:
            failed_ids.append(ch_id)
            print("  [COOLDOWN] Tam nghi 15s...", flush=True)
            await asyncio.sleep(15)
        elif not already:
            newly_done += 1
            if args.push_every > 0 and newly_done % args.push_every == 0:
                ready_cnt = len(list(OUT_DIR.glob("chapter_*.json")))
                git_push_batch(ready_cnt, len(target_ids))

    for retry_pass in range(1, 4):
        if not failed_ids:
            break
        print(f"\n[RETRY PASS {retry_pass}] Thu lai {len(failed_ids)} chuong loi sau 20s...", flush=True)
        await asyncio.sleep(20)
        still_failed: list[str] = []
        for ch_id in failed_ids:
            ok = await generate_chapter(
                ch_id=ch_id,
                voice=args.voice,
                concurrency=args.concurrency,
                force=False,
            )
            if ok:
                newly_done += 1
                if args.push_every > 0 and newly_done % args.push_every == 0:
                    ready_cnt = len(list(OUT_DIR.glob("chapter_*.json")))
                    git_push_batch(ready_cnt, len(target_ids))
            else:
                still_failed.append(ch_id)
                await asyncio.sleep(15)
        failed_ids = still_failed

    write_audio_index()
    if args.push_every > 0 and newly_done > 0:
        ready_cnt = len(list(OUT_DIR.glob("chapter_*.json")))
        git_push_batch(ready_cnt, len(target_ids))

    print(f"Hoan tat! Con loi: {len(failed_ids)} chuong.", flush=True)
    return 0 if not failed_ids else 2


def main() -> int:
    global BILINGUAL_DIR, OUT_DIR, CACHE_DIR
    if sys.platform == "win32":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Generate Vietnamese TTS audio for A Game of Thrones reader.")
    parser.add_argument("--chapters", nargs="+", help="List of chapter IDs (e.g. chapter_007 chapter_008)")
    parser.add_argument("--all", action="store_true", help="Generate audio for all chapters in toc.json")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help=f"Edge TTS voice (default: {DEFAULT_VOICE})")
    parser.add_argument("--concurrency", type=int, default=DEFAULT_CONCURRENCY, help="Parallel chunk requests")
    parser.add_argument("--push-every", type=int, default=0, help="Auto git commit & push every N newly generated chapters")
    parser.add_argument("--force", action="store_true", help="Overwrite existing audio files")
    parser.add_argument("--bilingual-dir", type=Path, default=BILINGUAL_DIR, help="Source bilingual JSON directory")
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR, help="Output audio directory")
    parser.add_argument("--cache-dir", type=Path, default=CACHE_DIR, help="Temporary cache directory")
    args = parser.parse_args()

    BILINGUAL_DIR = args.bilingual_dir
    OUT_DIR = args.out_dir
    CACHE_DIR = args.cache_dir
    return asyncio.run(main_async(args))


if __name__ == "__main__":
    raise SystemExit(main())
