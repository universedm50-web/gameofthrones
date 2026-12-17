"""Build 1-MP3-per-chapter audiobook database + paragraph timestamps in data/audiobook/{lang}/
using 1 single Edge Neural TTS stream per chapter (~78x fewer requests, 0ms gap playback)."""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import edge_tts

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"
AUDIOBOOK_ROOT = PROJECT_ROOT / "data" / "audiobook"
MANIFEST_PATH = AUDIOBOOK_ROOT / "manifest.json"


def clean_text_for_tts(text: str) -> str:
    cleaned = re.sub(r"\*+", "", text or "")
    cleaned = re.sub(r"[_#`~]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


def norm_chars(text: str) -> str:
    return re.sub(r"\W+", "", (text or "").lower())


def align_sentences_to_paragraphs(
    paragraphs: list[tuple[str, str]],
    sentences: list[tuple[float, float, str]],
) -> list[dict]:
    """Align ordered SentenceBoundary events to ordered (para_id, clean_text) paragraphs."""
    aligned: list[dict] = []
    sent_idx = 0
    total_sents = len(sentences)
    last_end = 0.0

    for p_idx, (pid, text) in enumerate(paragraphs):
        target_norm = norm_chars(text)
        target_len = len(target_norm)

        if sent_idx >= total_sents or target_len == 0:
            aligned.append({"id": pid, "start": round(last_end, 2), "end": round(last_end, 2)})
            continue

        start_time = sentences[sent_idx][0]
        end_time = sentences[sent_idx][1]
        consumed = len(norm_chars(sentences[sent_idx][2]))
        sent_idx += 1

        # Consume remaining sentences belonging to this paragraph
        remaining_paras = len(paragraphs) - p_idx - 1
        while sent_idx < total_sents and consumed < target_len * 0.88:
            # Leave at least 1 sentence if possible for future non-empty paragraphs only if overshoot is huge
            next_s_start, next_s_end, next_s_txt = sentences[sent_idx]
            next_norm = norm_chars(next_s_txt)
            # Stop if this next sentence clearly matches the START of the next paragraph
            if remaining_paras > 0 and consumed >= target_len * 0.65:
                next_p_norm = norm_chars(paragraphs[p_idx + 1][1])
                if next_norm and next_p_norm.startswith(next_norm[: min(16, len(next_norm))]):
                    break
            end_time = next_s_end
            consumed += len(next_norm)
            sent_idx += 1

        if start_time < last_end:
            start_time = last_end
        if end_time < start_time:
            end_time = start_time
        last_end = end_time
        aligned.append({"id": pid, "start": round(start_time, 2), "end": round(end_time, 2)})

    # If any trailing sentences remained, extend last paragraph end
    if aligned and sent_idx < total_sents:
        aligned[-1]["end"] = round(max(aligned[-1]["end"], sentences[-1][1]), 2)

    return aligned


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
            ts_file = mp3.with_suffix(".json")
            if mp3.stat().st_size > 0 and ts_file.exists():
                chapters_ready.append(mp3.stem)

    manifest[lang] = {
        "voice": voice,
        "chapters": chapters_ready,
    }
    MANIFEST_PATH.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")


async def synthesize_chunk(
    text: str,
    voice: str,
    retries: int = 5,
) -> tuple[bytes, list[tuple[float, float, str]], float]:
    """Synthesize a ~2,000-char chunk with per-chunk retry. Returns (mp3_bytes, sentences, duration)."""
    for attempt in range(1, retries + 1):
        audio_chunks = bytearray()
        sentences: list[tuple[float, float, str]] = []
        try:
            comm = edge_tts.Communicate(text=text, voice=voice, boundary="SentenceBoundary")

            async def _collect() -> None:
                async for chunk in comm.stream():
                    ctype = chunk.get("type")
                    if ctype == "audio":
                        audio_chunks.extend(chunk["data"])
                    elif ctype == "SentenceBoundary":
                        offset_s = chunk["offset"] / 1e7
                        dur_s = chunk["duration"] / 1e7
                        sentences.append((offset_s, offset_s + dur_s, chunk.get("text", "")))

            await asyncio.wait_for(_collect(), timeout=90.0)
            if audio_chunks and sentences:
                # Edge TTS MP3 is 24kHz 48kbps CBR (6000 bytes/sec); use max(last_sent_end, byte_dur)
                byte_dur = len(audio_chunks) / 6000.0
                chunk_dur = max(sentences[-1][1], byte_dur)
                return bytes(audio_chunks), sentences, chunk_dur
            raise RuntimeError("Empty audio chunk")
        except Exception as exc:
            if attempt < retries:
                await asyncio.sleep(min(12.0, 2.0 * attempt))
            else:
                raise RuntimeError(f"Chunk failed after {retries} tries: {type(exc).__name__}: {str(exc)[:100]}") from exc
    raise RuntimeError("Chunk failed")


def group_paragraphs_into_chunks(
    paragraphs: list[tuple[str, str]],
    max_chars: int = 2000,
) -> list[list[tuple[str, str]]]:
    """Group paragraphs into safe ~2,000-char chunks so each Edge TTS call completes in ~2-4s."""
    chunks: list[list[tuple[str, str]]] = []
    cur: list[tuple[str, str]] = []
    cur_len = 0
    for pid, txt in paragraphs:
        if cur and cur_len + len(txt) + 2 > max_chars:
            chunks.append(cur)
            cur = []
            cur_len = 0
        cur.append((pid, txt))
        cur_len += len(txt) + 2
    if cur:
        chunks.append(cur)
    return chunks


async def synthesize_chapter(
    ch_id: str,
    paragraphs: list[tuple[str, str]],
    voice: str,
    mp3_path: Path,
    ts_path: Path,
) -> tuple[bool, float]:
    """Synthesize an entire chapter via safe ~2,000-char chunks and concatenate into 1 MP3 + exact timestamps."""
    mp3_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_mp3 = mp3_path.with_suffix(".tmp.mp3")

    chunks = group_paragraphs_into_chunks(paragraphs, max_chars=900)
    full_audio = bytearray()
    all_aligned: list[dict] = []
    time_offset = 0.0

    try:
        for c_idx, chunk_paras in enumerate(chunks, start=1):
            chunk_text = "\n\n".join(txt for _, txt in chunk_paras)
            mp3_bytes, sents, chunk_dur = await synthesize_chunk(chunk_text, voice)
            full_audio.extend(mp3_bytes)

            shifted_sents = [(s + time_offset, e + time_offset, t) for s, e, t in sents]
            aligned_chunk = align_sentences_to_paragraphs(chunk_paras, shifted_sents)
            all_aligned.extend(aligned_chunk)
            time_offset += chunk_dur
            await asyncio.sleep(0.4)

        tmp_mp3.write_bytes(full_audio)
        tmp_mp3.replace(mp3_path)
        ts_payload = {
            "chapter_id": ch_id,
            "voice": voice,
            "duration": round(time_offset, 2),
            "paragraphs": all_aligned,
        }
        ts_path.write_text(json.dumps(ts_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        return True, time_offset
    except Exception as exc:
        if tmp_mp3.exists():
            try:
                tmp_mp3.unlink()
            except OSError:
                pass
        print(f"  [FAIL] {ch_id}: {exc}")
        return False, 0.0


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
            print(f"  [Git] Đã push lên GitHub: {message}")
        else:
            print(f"  [Git Warn] Push lỗi (sẽ thử lại đợt sau): {res.stderr.strip()[:160]}")
    except Exception as exc:
        print(f"  [Git Warn] {exc}")


async def build_audiobook(
    lang: str,
    voice: str,
    start_chapter: int,
    auto_push: bool,
    push_every: int,
) -> None:
    toc = json.loads((BILINGUAL_DIR / "toc.json").read_text(encoding="utf-8"))
    chapters = toc.get("chapters", [])
    ordered = [c for c in chapters if int(c["chapter_id"].split("_")[1]) >= start_chapter]
    ordered += [c for c in chapters if int(c["chapter_id"].split("_")[1]) < start_chapter]

    out_dir = AUDIOBOOK_ROOT / lang
    out_dir.mkdir(parents=True, exist_ok=True)

    print("=" * 74)
    print(f"  AUDIOBOOK BUILDER (1 MP3 / CHAPTER) | Lang: {lang.upper()} | Voice: {voice}")
    print(f"  Output: {out_dir} | Chapters: {len(ordered)} | Auto-push: {auto_push}")
    print("=" * 74)

    t_all = time.time()
    created = skipped = failed = 0

    for idx, entry in enumerate(ordered, start=1):
        ch_id = entry["chapter_id"]
        mp3_path = out_dir / f"{ch_id}.mp3"
        ts_path = out_dir / f"{ch_id}.json"

        if mp3_path.exists() and mp3_path.stat().st_size > 0 and ts_path.exists():
            skipped += 1
            continue

        ch_file = BILINGUAL_DIR / f"{ch_id}.json"
        if not ch_file.exists():
            continue

        ch_data = json.loads(ch_file.read_text(encoding="utf-8"))
        paras = [
            (p["id"], clean_text_for_tts(p.get(lang, "")))
            for p in ch_data.get("paragraphs", [])
            if clean_text_for_tts(p.get(lang, ""))
        ]
        if not paras:
            continue

        t0 = time.time()
        ok, dur = await synthesize_chapter(ch_id, paras, voice, mp3_path, ts_path)
        title = entry.get("title_vi") or entry.get("title_en")

        if ok:
            created += 1
            update_manifest(lang, voice)
            size_mb = mp3_path.stat().st_size / (1024 * 1024)
            print(
                f"[{idx:02d}/{len(ordered)}] {ch_id} ({title}): "
                f"OK {size_mb:.2f}MB | {dur / 60:.1f} phút audio ({time.time() - t0:.1f}s)"
            )
            if auto_push and created % push_every == 0:
                git_commit_and_push(f"Add {lang.upper()} chapter audiobook MP3s ({created} new, up to {ch_id})")
            await asyncio.sleep(1.5)
        else:
            failed += 1

    update_manifest(lang, voice)
    if auto_push:
        git_commit_and_push(f"Complete {lang.upper()} chapter audiobook MP3 database")

    print("=" * 74)
    print(f"HOÀN TẤT ({(time.time() - t_all) / 60:.1f} phút) | Tạo mới: {created} | Đã có: {skipped} | Lỗi: {failed}")
    print("=" * 74)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build 1-MP3-per-chapter audiobook + timestamps.")
    parser.add_argument("--lang", choices=["vi", "en"], default="vi")
    parser.add_argument("--voice", default="vi-VN-NamMinhNeural")
    parser.add_argument("--start-chapter", type=int, default=4)
    parser.add_argument("--auto-push", action="store_true")
    parser.add_argument("--push-every", type=int, default=12)
    args = parser.parse_args()

    asyncio.run(build_audiobook(args.lang, args.voice, args.start_chapter, args.auto_push, args.push_every))


if __name__ == "__main__":
    main()
