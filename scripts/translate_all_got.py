"""Sequentially translate Game of Thrones Books 3, 4, and 5 with automatic multi-key rotation
and static Vietnamese HTML generation.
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
GLOSSARY_GOT = PROJECT_ROOT / "scripts" / "glossary.json"

GOT_BOOKS = [
    ("book3", "A Storm of Swords"),
    ("book4", "A Feast for Crows"),
    ("book5", "A Dance with Dragons"),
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
        str(GLOSSARY_GOT),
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
            f"[GOT QUEUE] Dịch {book_id}: {book_title} | "
            f"API Key #{key_idx + 1}/{len(keys)} ({mask_key(active_key)})"
        )
        print(f"{'=' * 72}")

        res = subprocess.run(cmd, env=env)
        if res.returncode == 0:
            print(f"[GOT QUEUE] Đã dịch xong toàn bộ {book_id}: {book_title}!")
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

            key_idx = (key_idx + 1) % len(keys)
            exhausted_in_round = 0
            print(f"[GOT QUEUE] Tất cả {len(keys)} API key đều đang hết hạn mức/quá tải. Chờ 300s rồi thử lại...")
            time.sleep(300)
            continue

        print(f"[GOT QUEUE] Lỗi bất ngờ ở {book_id} (exit {res.returncode}). Chờ 30s thử lại...")
        time.sleep(30)

    if (bi_dir / "toc.json").exists():
        print(f"[GOT QUEUE] Đang tạo trang tĩnh Tiếng Việt cho {book_id} tại {vi_dir}...")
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
    print(f"[GOT QUEUE] Đã nạp {len(keys)} API key để tự động xoay vòng cho Game of Thrones Tập 3 -> 5.")
    key_idx = 0
    for book_id, book_title in GOT_BOOKS:
        key_idx = run_book(book_id, book_title, keys, key_idx)
    print("\n[GOT QUEUE] HOÀN TẤT TOÀN BỘ 5 TẬP GAME OF THRONES!")


if __name__ == "__main__":
    main()
