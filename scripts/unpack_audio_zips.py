"""Unpack downloaded GitHub Actions audio-*.zip artifacts straight into web/audio/<book>/vi/
and rebuild each book's index.json automatically.

Scans both the user's Downloads folder and the project root for audio-dune*.zip / audio-book*.zip.
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
WEB_AUDIO_DIR = PROJECT_ROOT / "web" / "audio"
VALID_BOOKS = {"dune1", "dune2", "dune3", "dune4", "dune5", "dune6", "book3", "book4", "book5"}


def rebuild_index(out_dir: Path) -> int:
    ready = sorted(
        jf.stem for jf in out_dir.glob("chapter_*.json") if (out_dir / f"{jf.stem}.mp3").exists()
    )
    (out_dir / "index.json").write_text(
        json.dumps({"chapters": ready, "count": len(ready)}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return len(ready)


def main() -> None:
    search_dirs = [Path.home() / "Downloads", PROJECT_ROOT]
    found_zips: list[tuple[str, Path]] = []

    for d in search_dirs:
        if not d.exists():
            continue
        for zp in sorted(d.glob("audio-*.zip"), key=lambda p: p.stat().st_mtime):
            m = re.match(r"^audio-(dune[1-6]|book[3-5])(?:-p\d+)?(?:\s*\(\d+\))?\.zip$", zp.name, re.I)
            if m:
                bid = m.group(1).lower()
                found_zips.append((bid, zp))

    if not found_zips:
        print("Không tìm thấy file audio-dune*.zip hoặc audio-book*.zip nào trong thư mục Downloads!")
        print("Hãy tải các file Artifact từ GitHub Actions vào thư mục Downloads rồi chạy lại.")
        return

    touched_books: set[str] = set()
    for bid, zp in found_zips:
        out_dir = WEB_AUDIO_DIR / bid / "vi"
        out_dir.mkdir(parents=True, exist_ok=True)
        extracted = 0
        with zipfile.ZipFile(zp, "r") as zf:
            for member in zf.namelist():
                if member.endswith("/"):
                    continue
                fname = Path(member).name
                if fname.endswith((".mp3", ".json")) and fname != "index.json":
                    (out_dir / fname).write_bytes(zf.read(member))
                    extracted += 1
        touched_books.add(bid)
        print(f"  [+] Giải nén {extracted:3d} file từ {zp.name} -> {bid}")

    print("\n--- TỔNG KẾT ---")
    for bid in sorted(touched_books):
        out_dir = WEB_AUDIO_DIR / bid / "vi"
        cnt = rebuild_index(out_dir)
        print(f"[OK] {bid}: {cnt} chương sẵn sàng tại {out_dir}")

    print("\nHoàn tất! Mở start_web.bat là nghe được ngay toàn bộ các cuốn đã giải nén.")


if __name__ == "__main__":
    main()
