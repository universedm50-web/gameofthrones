"""Generate pre-rendered Vietnamese TTS audio per chapter with exact paragraph timestamps.

Outputs:
  - web/audio/vi/<chapter_id>.mp3   (single seamless MP3 for the whole chapter)
  - web/audio/vi/<chapter_id>.json  (exact start/end timestamps per paragraph ID)
  - web/audio/vi/index.json         (list of chapters that have audio ready)

Usage:
  python scripts/04_generate_tts.py --chapters chapter_004 chapter_005 chapter_006
  python scripts/04_generate_tts.py --all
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
DEFAULT_PAUSE_MS = 0
REQUEST_TIMEOUT_SEC = 35

# MPEG Layer III lookup tables for exact frame parsing
_BITRATES_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0]
_BITRATES_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0]
_SAMPLERATES = {
    3: [44100, 48000, 32000],  # MPEG 1
    2: [22050, 24000, 16000],  # MPEG 2
    0: [11025, 12000, 8000],   # MPEG 2.5
}


def parse_mp3_frames(data: bytes) -> tuple[bytes, float]:
    """Extract raw MPEG Layer III frames and compute exact playback duration in seconds."""
    n = len(data)
    pos = 0

    # Skip ID3v2 header if present
    if n >= 10 and data[:3] == b"ID3":
        size = (
            ((data[6] & 0x7F) << 21)
            | ((data[7] & 0x7F) << 14)
            | ((data[8] & 0x7F) << 7)
            | (data[9] & 0x7F)
        )
        pos = 10 + size

    frames = bytearray()
    total_duration = 0.0

    while pos + 4 <= n:
        # Check for ID3v1 tag at end
        if data[pos : pos + 3] == b"TAG":
            break

        b0, b1, b2 = data[pos], data[pos + 1], data[pos + 2]
        if b0 != 0xFF or (b1 & 0xE0) != 0xE0:
            pos += 1
            continue

        version = (b1 >> 3) & 0x03  # 0=2.5, 1=reserved, 2=2, 3=1
        layer = (b1 >> 1) & 0x03    # 1=Layer III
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
        # Skip Xing / Info VBR metadata frame if present
        if b"Xing" in frame[:64] or b"Info" in frame[:64]:
            pos += frame_len
            continue

        frames.extend(frame)
        total_duration += samples / samplerate
        pos += frame_len

    return bytes(frames), total_duration


def get_ffmpeg_exe() -> str | None:
    try:
        import imageio_ffmpeg

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return shutil.which("ffmpeg")


def trim_edge_silence_mp3(mp3_bytes: bytes, ffmpeg: str | None) -> bytes:
    """Trim leading and trailing dead silence from a single MP3 segment while preserving internal pauses."""
    if not ffmpeg or not mp3_bytes:
        return mp3_bytes
    af = (
        "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-40dB,"
        "areverse,"
        "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-40dB,"
        "areverse"
    )
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-f",
        "mp3",
        "-i",
        "pipe:0",
        "-af",
        af,
        "-c:a",
        "libmp3lame",
        "-b:a",
        "48k",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-f",
        "mp3",
        "pipe:1",
    ]
    res = subprocess.run(cmd, input=mp3_bytes, capture_output=True, check=False)
    if res.returncode == 0 and len(res.stdout) > 200:
        return res.stdout
    return mp3_bytes


def build_silence_mp3(duration_ms: int) -> tuple[bytes, float]:
    """Generate a silent 24kHz mono 48kbps MP3 matching edge-tts format."""
    if duration_ms <= 0:
        return b"", 0.0

    ffmpeg = get_ffmpeg_exe()
    if not ffmpeg:
        return b"", 0.0

    sec = f"{duration_ms / 1000.0:.3f}"
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "anullsrc=r=24000:cl=mono",
        "-t",
        sec,
        "-c:a",
        "libmp3lame",
        "-b:a",
        "48k",
        "-ar",
        "24000",
        "-ac",
        "1",
        "-f",
        "mp3",
        "pipe:1",
    ]
    res = subprocess.run(cmd, capture_output=True, check=False)
    if res.returncode != 0 or not res.stdout:
        return b"", 0.0
    return parse_mp3_frames(res.stdout)


def clean_tts_text(text: str) -> str:
    """Clean markdown emphasis and normalize whitespace for natural TTS reading."""
    s = (text or "").replace("*", "")
    s = re.sub(r"\s+", " ", s).strip()
    # Skip dividers or strings without any alphanumeric characters
    if not re.search(r"[0-9A-Za-zÀ-ỹ]", s):
        return ""
    return s


def split_long_text(text: str, max_chars: int = 380) -> list[str]:
    """Split long Vietnamese paragraphs at sentence boundaries for reliable Edge TTS."""
    if len(text) <= max_chars:
        return [text]
    sentences = re.split(r"(?<=[.!?…\"”])\s+", text)
    chunks: list[str] = []
    cur = ""
    for sent in sentences:
        if not sent:
            continue
        if cur and len(cur) + 1 + len(sent) > max_chars:
            chunks.append(cur)
            cur = sent
        else:
            cur = f"{cur} {sent}".strip() if cur else sent
    if cur:
        chunks.append(cur)
    return chunks or [text]


async def synth_chunk(
    text: str,
    voice: str,
    sem: asyncio.Semaphore,
    retries: int = 5,
) -> bytes | None:
    """Synthesize one text chunk and return raw MP3 bytes."""
    for attempt in range(1, retries + 1):
        try:
            async with sem:
                comm = edge_tts.Communicate(text=text, voice=voice)
                buf = bytearray()

                async def _collect() -> None:
                    async for chunk in comm.stream():
                        if chunk["type"] == "audio":
                            buf.extend(chunk["data"])

                await asyncio.wait_for(_collect(), timeout=REQUEST_TIMEOUT_SEC)
                await asyncio.sleep(0.12)
            if len(buf) > 200:
                return bytes(buf)
        except Exception as exc:
            if attempt == retries:
                print(f"    [WARN] Loi tao audio chunk ({len(text)} chars): {exc}", flush=True)
        await asyncio.sleep(min(2.0 * attempt, 10.0))
    return None


async def synth_one(
    text: str,
    out_path: Path,
    voice: str,
    sem: asyncio.Semaphore,
    retries: int = 5,
) -> bool:
    """Synthesize a single paragraph (auto-splitting long paragraphs) to out_path."""
    if out_path.exists() and out_path.stat().st_size > 200:
        return True

    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(".mp3.tmp")

    chunks = split_long_text(text)
    merged = bytearray()
    for ch_text in chunks:
        data = await synth_chunk(ch_text, voice, sem, retries=retries)
        if not data:
            return False
        frames, _ = parse_mp3_frames(data)
        if not frames:
            return False
        merged.extend(frames)

    if len(merged) > 200:
        tmp_path.write_bytes(bytes(merged))
        os.replace(tmp_path, out_path)
        return True
    return False


def write_audio_index() -> None:
    """Scan web/audio/vi/ and write index.json with all completed chapter IDs."""
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    ready = []
    for jf in sorted(OUT_DIR.glob("chapter_*.json")):
        ch_id = jf.stem
        if (OUT_DIR / f"{ch_id}.mp3").exists():
            ready.append(ch_id)
    idx_path = OUT_DIR / "index.json"
    tmp_path = idx_path.with_suffix(".tmp")
    tmp_path.write_text(
        json.dumps({"chapters": ready, "count": len(ready)}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    os.replace(tmp_path, idx_path)


async def generate_chapter(
    ch_id: str,
    voice: str,
    concurrency: int,
    silence_bytes: bytes,
    silence_dur: float,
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
        ok = await synth_one(text, p_file, voice, sem)
        done_count += 1
        if done_count % 20 == 0 or done_count == len(items):
            print(f"    {ch_id}: {done_count}/{len(items)} doan", flush=True)
        return pid, p_file, ok

    results = await asyncio.gather(
        *(_worker(i, pid, txt) for i, (pid, txt) in enumerate(items))
    )

    # Concatenate clean MP3 frames (with leading/trailing dead silence trimmed) + exact timestamps
    ffmpeg = get_ffmpeg_exe()
    merged = bytearray()
    segments: list[dict] = []
    cursor = 0.0
    failed = 0

    for idx, (pid, p_file, ok) in enumerate(results):
        if not ok or not p_file.exists():
            failed += 1
            continue
        raw_mp3 = trim_edge_silence_mp3(p_file.read_bytes(), ffmpeg)
        frames, dur = parse_mp3_frames(raw_mp3)
        if not frames or dur <= 0:
            failed += 1
            continue

        start = round(cursor, 3)
        merged.extend(frames)
        cursor += dur
        end = round(cursor, 3)
        segments.append({"id": pid, "start": start, "end": end})

        if idx + 1 < len(results) and silence_bytes:
            merged.extend(silence_bytes)
            cursor += silence_dur

    if not segments:
        print(f"  [ERR] {ch_id} khong tao duoc doan am thanh nao.", flush=True)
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

    # Clean up per-paragraph cache only if zero failures
    if failed == 0:
        shutil.rmtree(ch_cache, ignore_errors=True)

    elapsed = time.time() - t0
    size_mb = mp3_out.stat().st_size / (1024 * 1024)
    mins = cursor / 60.0
    print(
        f"  [DONE] {ch_id}: {len(segments)} doan, {mins:.1f} phut, {size_mb:.2f} MB (mat {elapsed:.1f}s, loi {failed})",
        flush=True,
    )
    return failed == 0


def load_ordered_chapter_ids() -> list[str]:
    """Return chapter IDs ordered with main story chapters first, then appendix, then front_matter."""
    toc = json.loads((BILINGUAL_DIR / "toc.json").read_text(encoding="utf-8"))
    chapters = toc.get("chapters", [])
    order = {"chapter": 0, "appendix": 1, "front_matter": 2}
    chapters.sort(key=lambda c: (order.get(c.get("section_type", "chapter"), 0), c["chapter_id"]))
    return [c["chapter_id"] for c in chapters]


def repack_chapter_no_pause(ch_id: str) -> bool:
    """Slice an existing chapter MP3 by its JSON timestamps, trim edge silences, and re-merge seamlessly."""
    mp3_path = OUT_DIR / f"{ch_id}.mp3"
    json_path = OUT_DIR / f"{ch_id}.json"
    if not mp3_path.exists() or not json_path.exists():
        print(f"  [SKIP] {ch_id} chua co file de repack.", flush=True)
        return False

    ffmpeg = get_ffmpeg_exe()
    if not ffmpeg:
        print("  [ERR] Khong tim thay ffmpeg.", flush=True)
        return False

    t0 = time.time()
    meta = json.loads(json_path.read_text(encoding="utf-8"))
    old_segs = meta.get("segments") or []
    old_dur = meta.get("duration", 0.0)

    af = (
        "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-40dB,"
        "areverse,"
        "silenceremove=start_periods=1:start_silence=0.02:start_threshold=-40dB,"
        "areverse"
    )

    merged = bytearray()
    new_segs: list[dict] = []
    cursor = 0.0

    for seg in old_segs:
        s_start = float(seg["start"])
        s_end = float(seg["end"])
        seg_dur = max(0.05, s_end - s_start)
        cmd = [
            ffmpeg,
            "-v",
            "error",
            "-ss",
            f"{s_start:.3f}",
            "-t",
            f"{seg_dur:.3f}",
            "-i",
            str(mp3_path),
            "-af",
            af,
            "-c:a",
            "libmp3lame",
            "-b:a",
            "48k",
            "-ar",
            "24000",
            "-ac",
            "1",
            "-f",
            "mp3",
            "pipe:1",
        ]
        res = subprocess.run(cmd, capture_output=True, check=False)
        if res.returncode != 0 or len(res.stdout) < 100:
            continue
        frames, dur = parse_mp3_frames(res.stdout)
        if not frames or dur <= 0:
            continue
        start = round(cursor, 3)
        merged.extend(frames)
        cursor += dur
        end = round(cursor, 3)
        new_segs.append({"id": seg["id"], "start": start, "end": end})

    if not new_segs:
        print(f"  [ERR] {ch_id} repack that bai.", flush=True)
        return False

    mp3_tmp = OUT_DIR / f"{ch_id}.mp3.tmp"
    json_tmp = OUT_DIR / f"{ch_id}.json.tmp"
    mp3_tmp.write_bytes(bytes(merged))
    meta["duration"] = round(cursor, 3)
    meta["segments"] = new_segs
    json_tmp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    os.replace(mp3_tmp, mp3_path)
    os.replace(json_tmp, json_path)

    saved_sec = old_dur - cursor
    print(
        f"  [REPACKED] {ch_id}: {len(new_segs)} doan | {old_dur/60:.1f}p -> {cursor/60:.1f}p (da cat {saved_sec:.1f}s khoang lang, mat {time.time()-t0:.1f}s)",
        flush=True,
    )
    return True


async def main_async(args: argparse.Namespace) -> int:
    if args.repack:
        ids = args.chapters or [p.stem for p in sorted(OUT_DIR.glob("chapter_*.json"))]
        print(f"Dang cat khoang nghi cho {len(ids)} chuong...", flush=True)
        ok_all = True
        for ch_id in ids:
            if not repack_chapter_no_pause(ch_id):
                ok_all = False
        write_audio_index()
        print("Hoan tat repack!", flush=True)
        return 0 if ok_all else 2

    if args.chapters:
        target_ids = args.chapters
    elif args.all:
        target_ids = load_ordered_chapter_ids()
    else:
        print("Vui long truyen --chapters <id...> hoac --all")
        return 1

    silence_bytes, silence_dur = build_silence_mp3(args.pause_ms)
    print(
        f"Voice: {args.voice} | Concurrency: {args.concurrency} | Pause: {silence_dur*1000:.0f}ms | Tong: {len(target_ids)} chuong",
        flush=True,
    )

    all_ok = True
    for i, ch_id in enumerate(target_ids, 1):
        print(f"[{i}/{len(target_ids)}] Dang xu ly {ch_id}...", flush=True)
        ok = await generate_chapter(
            ch_id=ch_id,
            voice=args.voice,
            concurrency=args.concurrency,
            silence_bytes=silence_bytes,
            silence_dur=silence_dur,
            force=args.force,
        )
        if not ok:
            all_ok = False

    write_audio_index()
    print("Hoan tat!", flush=True)
    return 0 if all_ok else 2


def main() -> int:
    if sys.platform == "win32":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Generate Vietnamese TTS audio for A Game of Thrones reader.")
    parser.add_argument("--chapters", nargs="+", help="List of chapter IDs (e.g. chapter_004 chapter_005)")
    parser.add_argument("--all", action="store_true", help="Generate audio for all chapters in toc.json")
    parser.add_argument("--voice", default=DEFAULT_VOICE, help=f"Edge TTS voice (default: {DEFAULT_VOICE})")
    parser.add_argument("--concurrency", type=int, default=DEFAULT_CONCURRENCY, help="Parallel TTS requests")
    parser.add_argument("--pause-ms", type=int, default=DEFAULT_PAUSE_MS, help="Silence pause between paragraphs (ms)")
    parser.add_argument("--force", action="store_true", help="Overwrite existing audio files")
    parser.add_argument("--repack", action="store_true", help="Repack existing chapter MP3s to strip inter-paragraph pauses")
    args = parser.parse_args()
    return asyncio.run(main_async(args))


if __name__ == "__main__":
    raise SystemExit(main())
