"""High-speed parallel Vietnamese Edge TTS generator for all remaining books:
Dune 1 -> Dune 6, then Game of Thrones 3 -> 5 (Books 1 & 2 are already 100% complete).

Runs 4 parallel chapter workers (each with concurrency 6 = 24 concurrent Edge TTS streams)
plus 260-char chunking for ~5x faster synthesis while staying within Edge TTS rate limits.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
PYTHON_EXE = PROJECT_ROOT / ".venv" / "Scripts" / "python.exe"
TTS_SCRIPT = PROJECT_ROOT / "scripts" / "04_generate_tts.py"

VOICE = "vi-VN-NamMinhNeural"
WORKERS = 3
CONCURRENCY_PER_WORKER = "3"

BOOKS_QUEUE = [
    ("dune1", "Dune (Tập 1)"),
    ("dune2", "Dune Messiah (Tập 2)"),
    ("dune3", "Children of Dune (Tập 3)"),
    ("dune4", "God Emperor of Dune (Tập 4)"),
    ("dune5", "Heretics of Dune (Tập 5)"),
    ("dune6", "Chapterhouse: Dune (Tập 6)"),
    ("book3", "GoT Tập 3: A Storm of Swords"),
    ("book4", "GoT Tập 4: A Feast for Crows"),
    ("book5", "GoT Tập 5: A Dance with Dragons"),
]


def load_remaining_chapters(bi_dir: Path, out_dir: Path) -> list[str]:
    toc = json.loads((bi_dir / "toc.json").read_text(encoding="utf-8"))
    chapters = toc.get("chapters", [])
    order = {"chapter": 0, "appendix": 1, "front_matter": 2}
    chapters.sort(key=lambda c: (order.get(c.get("section_type", "chapter"), 0), c["chapter_id"]))
    remaining = []
    for c in chapters:
        cid = c["chapter_id"]
        if not ((out_dir / f"{cid}.mp3").exists() and (out_dir / f"{cid}.json").exists()):
            remaining.append(cid)
    return remaining


def rebuild_index(out_dir: Path) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    ready = sorted(
        jf.stem for jf in out_dir.glob("chapter_*.json") if (out_dir / f"{jf.stem}.mp3").exists()
    )
    tmp = out_dir / f"index.json.{os.getpid()}.tmp"
    tmp.write_text(json.dumps({"chapters": ready, "count": len(ready)}, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, out_dir / "index.json")
    return len(ready)


def run_tts_book(book_id: str, label: str) -> None:
    bi_dir = PROJECT_ROOT / "data" / "books" / book_id / "bilingual"
    out_dir = PROJECT_ROOT / "web" / "audio" / book_id / "vi"
    cache_dir = PROJECT_ROOT / "data" / "audio_cache" / book_id / "vi"
    out_dir.mkdir(parents=True, exist_ok=True)

    attempt = 0
    while True:
        remaining = load_remaining_chapters(bi_dir, out_dir)
        if not remaining:
            cnt = rebuild_index(out_dir)
            print(f"[TTS QUEUE] HOÀN TẤT 100% giọng đọc cho {book_id}: {label} ({cnt} chương)!")
            return

        attempt += 1
        num_workers = min(WORKERS, len(remaining))
        slices = [remaining[i::num_workers] for i in range(num_workers)]

        print(f"\n{'=' * 72}")
        print(
            f"[TTS QUEUE] {book_id}: {label} | Còn {len(remaining)} chương | "
            f"Chạy {num_workers} luồng song song x {CONCURRENCY_PER_WORKER} (lượt {attempt})"
        )
        print(f"{'=' * 72}")

        def _worker(wid: int, ch_list: list[str]) -> None:
            cmd = [
                str(PYTHON_EXE),
                "-u",
                str(TTS_SCRIPT),
                "--chapters",
                *ch_list,
                "--voice",
                VOICE,
                "--concurrency",
                CONCURRENCY_PER_WORKER,
                "--bilingual-dir",
                str(bi_dir),
                "--out-dir",
                str(out_dir),
                "--cache-dir",
                str(cache_dir),
            ]
            print(f"[TTS-W{wid}] Bắt đầu {len(ch_list)} chương ({ch_list[0]}..{ch_list[-1]})")
            subprocess.run(cmd)
            print(f"[TTS-W{wid}] Kết thúc lượt {attempt}.")

        threads = [threading.Thread(target=_worker, args=(i + 1, s)) for i, s in enumerate(slices) if s]
        for t in threads:
            t.start()
            time.sleep(1.0)
        for t in threads:
            t.join()

        rebuild_index(out_dir)
        still_left = load_remaining_chapters(bi_dir, out_dir)
        if not still_left:
            cnt = rebuild_index(out_dir)
            print(f"[TTS QUEUE] HOÀN TẤT 100% giọng đọc cho {book_id}: {label} ({cnt} chương)!")
            return

        print(f"[TTS QUEUE] {book_id} còn {len(still_left)} chương bị ngắt mạng, tự thử lại sau 15s...")
        time.sleep(15)


def main() -> None:
    for book_id, label in BOOKS_QUEUE:
        run_tts_book(book_id, label)
    print("\n[TTS QUEUE] HOÀN TẤT GIỌNG ĐỌC CHO TOÀN BỘ 11 QUYỂN!")


if __name__ == "__main__":
    main()
