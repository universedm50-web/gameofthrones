"""Generate pure static Vietnamese HTML pages in web/vi/ optimized for mobile Reader Mode & Read Aloud."""

from __future__ import annotations

import argparse
import html
import json
import re
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"
OUT_DIR = PROJECT_ROOT / "web" / "vi"
BOOK_TITLE = "A Game of Thrones"

SHARED_CSS = """
@import url('https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,600;1,400&display=swap');
:root { color-scheme: light dark; --bg: #f6f0e2; --fg: #261f17; --muted: #766653; --accent: #8b4513; --border: #dfd2b5; --card: #fbf7ec; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #15171a; --fg: #e7e2d8; --muted: #9aa0aa; --accent: #d4a359; --border: #2c313a; --card: #1d2026; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 19px/1.8 "Lora", "Noto Serif", "Times New Roman", serif; -webkit-font-smoothing: antialiased; }
nav { max-width: 720px; margin: 0 auto; padding: 14px 16px; display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; align-items: center; font-family: system-ui, -apple-system, sans-serif; font-size: 14px; border-bottom: 1px solid var(--border); }
nav.bottom { border-bottom: none; border-top: 1px solid var(--border); margin-top: 32px; padding-bottom: 36px; }
nav a { color: var(--accent); text-decoration: none; font-weight: 600; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--card); }
nav a:hover { opacity: .85; }
main { max-width: 720px; margin: 0 auto; padding: 24px 18px 16px; }
article h1 { font-size: 1.75rem; line-height: 1.3; margin: 0 0 8px; text-align: center; color: var(--fg); }
article .subtitle { text-align: center; color: var(--muted); font-size: 0.95rem; margin: 0 0 28px; font-style: italic; }
article p { margin: 0 0 1.1em; text-indent: 1.4em; text-align: left; }
.toc-list { list-style: none; padding: 0; margin: 16px 0 32px; display: flex; flex-direction: column; gap: 6px; font-family: system-ui, -apple-system, sans-serif; }
.toc-list a { display: flex; justify-content: space-between; gap: 12px; padding: 10px 14px; border-radius: 10px; border: 1px solid var(--border); background: var(--card); color: var(--fg); text-decoration: none; font-size: 15px; }
.toc-list a span.meta { color: var(--muted); font-size: 13px; white-space: nowrap; }
""".strip()


def render_md_italics(text: str) -> str:
    escaped = html.escape(text or "")
    return re.sub(r"\*([^*]+)\*", r"<em>\1</em>", escaped)


def build_chapter_html(
    ch: dict,
    prev_ch: dict | None,
    next_ch: dict | None,
) -> str:
    ch_id = ch["chapter_id"]
    num = ch_id.replace("chapter_", "")
    title_vi = ch.get("title_vi") or ch.get("title_en") or ch_id
    title_en = ch.get("title_en") or ""
    paras = ch.get("paragraphs", [])

    prev_link = (
        f'<a href="{prev_ch["chapter_id"]}.html" rel="prev">← {html.escape(prev_ch.get("title_vi") or prev_ch["title_en"])}</a>'
        if prev_ch
        else "<span></span>"
    )
    next_link = (
        f'<a href="{next_ch["chapter_id"]}.html" rel="next">{html.escape(next_ch.get("title_vi") or next_ch["title_en"])} →</a>'
        if next_ch
        else "<span></span>"
    )

    body_paras = "\n".join(
        f"      <p>{render_md_italics(p['vi'])}</p>"
        for p in paras
        if (p.get("vi") or "").strip()
    )
    if not body_paras:
        body_paras = "      <p><em>(Trang phân cách chương)</em></p>"

    subtitle = f"Chương #{num} — {title_en}" if title_en and title_en.lower() != title_vi.lower() else f"Chương #{num}"

    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(title_vi)} — {html.escape(BOOK_TITLE)} (Tiếng Việt)</title>
  <link rel="stylesheet" href="reader.css?v=2" />
</head>
<body>
  <nav aria-label="Điều hướng đầu trang">
    <a href="index.html">☰ Mục lục</a>
    <a href="../index.html">🌐 Bản song ngữ</a>
  </nav>

  <main>
    <article lang="vi">
      <h1>{html.escape(title_vi)}</h1>
      <div class="subtitle">{html.escape(subtitle)}</div>
{body_paras}
    </article>
  </main>

  <nav class="bottom" aria-label="Điều hướng cuối trang">
    {prev_link}
    <a href="index.html">Mục lục</a>
    {next_link}
  </nav>
</body>
</html>
"""


def build_index_html(chapters: list[dict]) -> str:
    items = []
    for c in chapters:
        ch_id = c["chapter_id"]
        num = ch_id.replace("chapter_", "")
        title_vi = c.get("title_vi") or c["title_en"]
        count = c.get("paragraph_count", 0)
        items.append(
            f'      <li><a href="{ch_id}.html"><span><strong>{num}.</strong> {html.escape(title_vi)}</span>'
            f'<span class="meta">{count} đoạn</span></a></li>'
        )
    list_html = "\n".join(items)
    return f"""<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(BOOK_TITLE)} — Bản Tiếng Việt (Tối ưu Đọc to trên Điện thoại)</title>
  <link rel="stylesheet" href="reader.css?v=2" />
</head>
<body>
  <nav aria-label="Điều hướng">
    <strong>{html.escape(BOOK_TITLE)} (Tiếng Việt)</strong>
    <a href="../index.html">🌐 Bản song ngữ</a>
  </nav>

  <main>
    <article lang="vi">
      <h1>{html.escape(BOOK_TITLE)} — Bản Tiếng Việt</h1>
      <div class="subtitle">Trang tĩnh tối ưu cho Chế độ đọc (Reading Mode) &amp; Đọc to (Read Aloud / Speak) trên điện thoại</div>
      <ul class="toc-list">
{list_html}
      </ul>
    </article>
  </main>
</body>
</html>
"""


def main() -> None:
    global BILINGUAL_DIR, OUT_DIR, BOOK_TITLE
    parser = argparse.ArgumentParser(description="Build static Vietnamese HTML pages for mobile Reader Mode / Read Aloud.")
    parser.add_argument("--bilingual-dir", type=Path, default=BILINGUAL_DIR, help="Source bilingual JSON directory")
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR, help="Output static HTML directory")
    parser.add_argument("--book-title", default=None, help="Book title displayed in HTML pages")
    args = parser.parse_args()

    BILINGUAL_DIR = args.bilingual_dir
    OUT_DIR = args.out_dir

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "reader.css").write_text(SHARED_CSS + "\n", encoding="utf-8")

    toc = json.loads((BILINGUAL_DIR / "toc.json").read_text(encoding="utf-8"))
    BOOK_TITLE = args.book_title or toc.get("book_title") or BOOK_TITLE
    chapters = toc.get("chapters", [])

    # Only link non-empty chapters for seamless prev/next
    for i, entry in enumerate(chapters):
        ch_id = entry["chapter_id"]
        ch_data = json.loads((BILINGUAL_DIR / f"{ch_id}.json").read_text(encoding="utf-8"))
        prev_ch = chapters[i - 1] if i > 0 else None
        next_ch = chapters[i + 1] if i + 1 < len(chapters) else None
        page_html = build_chapter_html(ch_data, prev_ch, next_ch)
        (OUT_DIR / f"{ch_id}.html").write_text(page_html, encoding="utf-8")

    (OUT_DIR / "index.html").write_text(build_index_html(chapters), encoding="utf-8")
    print(f"Đã tạo thành công {len(chapters)} trang chương + index.html + reader.css tại {OUT_DIR}")


if __name__ == "__main__":
    main()
