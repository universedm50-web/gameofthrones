"""Build 100% OFFLINE 1-MP3-per-chapter audiobook database + exact paragraph timestamps
in data/audiobook/vi/ using Piper TTS (ONNX on local CPU) + imageio-ffmpeg."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import imageio_ffmpeg
from piper_tts import PiperVoice

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"
AUDIOBOOK_ROOT = PROJECT_ROOT / "data" / "audiobook"
MANIFEST_PATH = AUDIOBOOK_ROOT / "manifest.json"
DEFAULT_MODEL = PROJECT_ROOT / "models" / "piper" / "vi_VN-vais1000-medium.onnx"
VOICE_ID = "vi_VN-vais1000-medium"
PAUSE_BETWEEN_PARAS_SEC = 0.35


def clean_text_for_tts(text: str) -> str:
    cleaned = re.sub(r"\*+", "", text or "")
    cleaned = re.sub(r"[_#`~]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def update_manifest(lang: str, voice: str) -> None:
    AUDIOBOOK_ROOT.mkdir(parents=True, exist_ok=True)
    manifest: dict = {}
    if MANIFEST_PATH.exists():
        try:
            manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    lang_dir = AUDIOBOOK_ROOT / lang
    chapters_ready: list[str] = []
    if lang_dir.exists():
        for mp3 in sorted(lang_dir.glob("chapter_*.mp3")):
            if mp3.stat().st_size > 0 and mp3.with_suffix(".json").exists():
                chapters_ready.append(mp3.stem)

    manifest[lang] = {"voice": voice, "chapters": chapters_ready}
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


def encode_pcm_to_mp3(pcm_bytes: bytes, sample_rate: int, out_mp3: Path, bitrate: str = "48k") -> None:
    """Encode 16-bit signed mono PCM bytes directly into MP3 via bundled ffmpeg."""
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    tmp_mp3 = out_mp3.with_suffix(".tmp.mp3")
    cmd = [
        ffmpeg_exe,
        "-y",
        "-f", "s16le",
        "-ar", str(sample_rate),
        "-ac", "1",
        "-i", "pipe:0",
        "-codec:a", "libmp3lame",
        "-b:a", bitrate,
        "-loglevel", "error",
        str(tmp_mp3),
    ]
    res = subprocess.run(cmd, input=pcm_bytes, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if res.returncode != 0 or not tmp_mp3.exists() or tmp_mp3.stat().st_size == 0:
        if tmp_mp3.exists():
            tmp_mp3.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg failed: {res.stderr.decode('utf-8', errors='replace')}")
    tmp_mp3.replace(out_mp3)


def synthesize_chapter_offline(
    voice: PiperVoice,
    ch_id: str,
    paragraphs: list[tuple[str, str]],
    mp3_path: Path,
    ts_path: Path,
    bitrate: str = "48k",
) -> float:
    """Synthesize every paragraph locally on CPU, track exact timestamps, and save 1 MP3 + 1 JSON."""
    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    sample_rate = voice.config.sample_rate
    bytes_per_sec = sample_rate * 2  # 16-bit mono = 2 bytes/sample
    silence_bytes = b"\x00" * (int(sample_rate * PAUSE_BETWEEN_PARAS_SEC) * 2)

    pcm_buf = bytearray()
    aligned: list[dict] = []
    cur_sec = 0.0

    for idx, (pid, text) in enumerate(paragraphs):
        para_pcm = bytearray()
        for chunk in voice.synthesize(text):
            para_pcm.extend(chunk.audio_int16_bytes)

        dur_sec = len(para_pcm) / bytes_per_sec
        start_sec = cur_sec
        end_sec = cur_sec + dur_sec
        aligned.append({"id": pid, "start": round(start_sec, 2), "end": round(end_sec, 2)})

        pcm_buf.extend(para_pcm)
        cur_sec = end_sec

        if idx + 1 < len(paragraphs):
            pcm_buf.extend(silence_bytes)
            cur_sec += PAUSE_BETWEEN_PARAS_SEC

    encode_pcm_to_mp3(bytes(pcm_buf), sample_rate, mp3_path, bitrate=bitrate)

    ts_payload = {
        "chapter_id": ch_id,
        "voice": VOICE_ID,
        "duration": round(cur_sec, 2),
        "paragraphs": aligned,
    }
    ts_path.write_text(json.dumps(ts_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return cur_sec


def git_commit_and_push(message: str) -> None:
    try:
        subprocess.run(["git", "-C", str(PROJECT_ROOT), "add", "data/audiobook/"], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        diff = subprocess.run(["git", "-C", str(PROJECT_ROOT), "diff", "--cached", "--quiet"], check=False)
        if diff.returncode == 0:
            return
        subprocess.run(["git", "-C", str(PROJECT_ROOT), "commit", "-m", message], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        res = subprocess.run(
            ["git", "-C", str(PROJECT_ROOT), "push", "origin", "main"],
            check=False, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8", errors="replace",
        )
        if res.returncode == 0:
            print(f"  [Git] Đã tự động push lên GitHub: {message}")
        else:
            print(f"  [Git Warn] Push lỗi (sẽ thử lại đợt sau): {res.stderr.strip()[:160]}")
    except Exception as exc:
        print(f"  [Git Warn] {exc}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build 100% offline Piper TTS audiobook MP3s.")
    parser.add_argument("--lang", choices=["vi", "en"], default="vi")
    parser.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    parser.add_argument("--start-chapter", type=int, default=1)
    parser.add_argument("--only-chapter", type=int, default=None, help="Chỉ chạy 1 chương để test.")
    parser.add_argument("--bitrate", default="48k")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--auto-push", action="store_true")
    parser.add_argument("--push-every", type=int, default=15)
    args = parser.parse_args()

    if not args.model.exists():
        raise FileNotFoundError(f"Không tìm thấy model Piper: {args.model}")

    print("=" * 74)
    print(f"  PIPER OFFLINE AUDIOBOOK BUILDER | Model: {args.model.name} | Bitrate: {args.bitrate}")
    print("=" * 74)

    voice = PiperVoice.load(str(args.model))
    toc = json.loads((BILINGUAL_DIR / "toc.json").read_text(encoding="utf-8"))
    chapters = toc.get("chapters", [])

    if args.only_chapter is not None:
        target_id = f"chapter_{args.only_chapter:03d}"
        ordered = [c for c in chapters if c["chapter_id"] == target_id]
    else:
        ordered = [c for c in chapters if int(c["chapter_id"].split("_")[1]) >= args.start_chapter]
        ordered += [c for c in chapters if int(c["chapter_id"].split("_")[1]) < args.start_chapter]

    out_dir = AUDIOBOOK_ROOT / args.lang
    out_dir.mkdir(parents=True, exist_ok=True)

    t_all = time.time()
    created = skipped = 0

    for idx, entry in enumerate(ordered, start=1):
        ch_id = entry["chapter_id"]
        mp3_path = out_dir / f"{ch_id}.mp3"
        ts_path = out_dir / f"{ch_id}.json"

        if not args.force and mp3_path.exists() and mp3_path.stat().st_size > 0 and ts_path.exists():
            skipped += 1
            continue

        ch_file = BILINGUAL_DIR / f"{ch_id}.json"
        if not ch_file.exists():
            continue

        ch_data = json.loads(ch_file.read_text(encoding="utf-8"))
        paras = [
            (p["id"], clean_text_for_tts(p.get(args.lang, "")))
            for p in ch_data.get("paragraphs", [])
            if clean_text_for_tts(p.get(args.lang, ""))
        ]
        if not paras:
            continue

        t0 = time.time()
        dur = synthesize_chapter_offline(voice, ch_id, paras, mp3_path, ts_path, bitrate=args.bitrate)
        created += 1
        update_manifest(args.lang, VOICE_ID)

        size_mb = mp3_path.stat().st_size / (1024 * 1024)
        elapsed = time.time() - t0
        speed_x = dur / elapsed if elapsed > 0 else 0
        title = entry.get("title_vi") or entry.get("title_en")
        print(
            f"[{idx:02d}/{len(ordered)}] {ch_id} ({title}): "
            f"{size_mb:.2f}MB | {dur / 60:.1f}p audio | xong trong {elapsed:.1f}s ({speed_x:.1f}x realtime)"
        )

        if args.auto_push and created % args.push_every == 0:
            git_commit_and_push(f"Add offline Piper VI audiobook batch ({created} chapters, up to {ch_id})")

    update_manifest(args.lang, VOICE_ID)
    if args.auto_push:
        git_commit_and_push("Complete offline Piper VI audiobook database (all 87 chapters)")

    print("=" * 74)
    print(f"HOÀN TẤT ({(time.time() - t_all) / 60:.1f} phút) | Tạo mới: {created} | Đã có: {skipped}")
    print("=" * 74)


if __name__ == "__main__":
    main()
