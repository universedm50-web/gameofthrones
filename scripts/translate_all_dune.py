"""Sequentially translate Dune Books 1 through 6 with automatic multi-key rotation
and static Vietnamese HTML generation.

Reads GEMINI_API_KEYS (comma-separated) from .env, starting with Key #1. Whenever a key
hits daily quota / persistent 503 (exit code 2), automatically switches to the next key
and resumes seamlessly from completed chapters and .partial.json files.
"""

from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

from dotenv import dotenv_values

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = PROJECT_ROOT / ".env"
PYTHON_EXE = PROJECT_ROOT / ".venv" / "Scripts" / "python.exe"
TRANSLATE_SCRIPT = PROJECT_ROOT / "scripts" / "02_translate.py"
STATIC_VI_SCRIPT = PROJECT_ROOT / "scripts" / "03_build_static_vi.py"
GLOSSARY_DUNE = PROJECT_ROOT / "scripts" / "glossary_dune.json"

DUNE_BOOKS = [
    ("dune1", "Dune"),
    ("dune2", "Dune Messiah"),
    ("dune3", "Children of Dune"),
    ("dune4", "God Emperor of Dune"),
    ("dune5", "Heretics of Dune"),
    ("dune6", "Chapterhouse: Dune"),
]


def load_api_keys() -> list[str]:
    vals = dotenv_values(ENV_PATH)
    raw_list = (vals.get("GEMINI_API_KEYS") or "").strip()
    keys = [k.strip() for k in raw_list.split(",") if k.strip()]
    if not keys:
        single = (vals.get("GEMINI_API_KEY") or os.getenv("GEMINI_API_KEY") or "").strip()
        if single:
            keys = [single]
    if not keys:
        raise ValueError(f"Không tìm thấy GEMINI_API_KEYS hoặc GEMINI_API_KEY trong {ENV_PATH}")
    return keys


def mask_key(k: str) -> str:
    return f"{k[:10]}...{k[-4:]}" if len(k) > 16 else "***"


def run_book(book_id: str, book_title: str, keys: list[str], key_idx: int) -> int:
    en_dir = PROJECT_ROOT / "data" / "books" / book_id / "en"
    bi_dir = PROJECT_ROOT / "data" / "books" / book_id / "bilingual"
    vi_dir = PROJECT_ROOT / "web" / f"vi_{book_id}"

    cmd = [
        str(PYTHON_EXE),
        "-u",
        str(TRANSLATE_SCRIPT),
        "--all",
        "--en-dir",
        str(en_dir),
        "--out-dir",
        str(bi_dir),
        "--glossary",
        str(GLOSSARY_DUNE),
        "--book-title",
        book_title,
        "--model",
        "gemini-3.5-flash-lite",
        "--delay",
        "2",
    ]

    exhausted_in_round = 0
    while True:
        active_key = keys[key_idx]
        env = os.environ.copy()
        env["GEMINI_API_KEY"] = active_key

        print(f"\n{'=' * 72}")
        print(
            f"[QUEUE] Dịch {book_id}: {book_title} | "
            f"API Key #{key_idx + 1}/{len(keys)} ({mask_key(active_key)})"
        )
        print(f"{'=' * 72}")

        res = subprocess.run(cmd, env=env)
        if res.returncode == 0:
            print(f"[QUEUE] Đã dịch xong toàn bộ {book_id}: {book_title}!")
            break

        if res.returncode == 2:
            exhausted_in_round += 1
            if len(keys) > 1 and exhausted_in_round < len(keys):
                key_idx = (key_idx + 1) % len(keys)
                print(
                    f"[KEY ROTATE] Key trước chạm hạn mức/quá tải -> "
                    f"chuyển ngay sang API Key #{key_idx + 1}/{len(keys)} ({mask_key(keys[key_idx])}) sau 5s..."
                )
                time.sleep(5)
                continue

            # All keys hit quota/overload in this round -> wait before trying Key #1 again
            key_idx = (key_idx + 1) % len(keys)
            exhausted_in_round = 0
            print(f"[QUEUE] Tất cả {len(keys)} API key đều đang hết hạn mức/quá tải. Chờ 300s rồi thử lại...")
            time.sleep(300)
            continue

        print(f"[QUEUE] Lỗi bất ngờ ở {book_id} (exit {res.returncode}). Chờ 30s thử lại...")
        time.sleep(30)

    if (bi_dir / "toc.json").exists():
        print(f"[QUEUE] Đang tạo trang tĩnh Tiếng Việt cho {book_id} tại {vi_dir}...")
        subprocess.run(
            [
                str(PYTHON_EXE),
                str(STATIC_VI_SCRIPT),
                "--bilingual-dir",
                str(bi_dir),
                "--out-dir",
                str(vi_dir),
                "--book-title",
                book_title,
            ],
            check=False,
        )

    return key_idx


def main() -> None:
    keys = load_api_keys()
    print(f"[QUEUE] Đã nạp {len(keys)} API key để tự động xoay vòng khi hết hạn mức.")
    key_idx = 0
    for book_id, book_title in DUNE_BOOKS:
        key_idx = run_book(book_id, book_title, keys, key_idx)
    print("\n[QUEUE] HOÀN TẤT TOÀN BỘ 6 TẬP DUNE!")


if __name__ == "__main__":
    main()
