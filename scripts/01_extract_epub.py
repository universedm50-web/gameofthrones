"""Extract chapters, paragraphs, TOC, and images from raw/got_book1.epub."""

from __future__ import annotations

import json
import re
import sys
import warnings
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

from bs4 import BeautifulSoup, NavigableString, Tag, XMLParsedAsHTMLWarning

warnings.filterwarnings("ignore", category=XMLParsedAsHTMLWarning)

# Ensure UTF-8 output on Windows consoles
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EPUB_PATH = PROJECT_ROOT / "raw" / "got_book1.epub"
OUTPUT_EN_DIR = PROJECT_ROOT / "data" / "en"
OUTPUT_IMAGES_DIR = PROJECT_ROOT / "web" / "assets" / "images"

OPF_PATH = "OEBPS/content.opf"
NCX_PATH = "OEBPS/toc.ncx"
IMAGES_PREFIX = "OEBPS/Images/"


def parse_opf_spine(zf: zipfile.ZipFile) -> list[str]:
    """Return ordered list of OEBPS-relative hrefs from content.opf spine."""
    opf_xml = zf.read(OPF_PATH).decode("utf-8")
    root = ET.fromstring(opf_xml)
    ns = {"opf": "http://www.idpf.org/2007/opf"}

    manifest: dict[str, str] = {}
    for item in root.findall(".//opf:manifest/opf:item", ns):
        item_id = item.attrib.get("id")
        href = item.attrib.get("href")
        if item_id and href:
            manifest[item_id] = href

    spine_hrefs: list[str] = []
    for itemref in root.findall(".//opf:spine/opf:itemref", ns):
        idref = itemref.attrib.get("idref")
        if idref and idref in manifest:
            spine_hrefs.append(manifest[idref])

    return spine_hrefs


def parse_toc_ncx(zf: zipfile.ZipFile) -> dict[str, str]:
    """Return mapping of OEBPS-relative href -> chapter title from toc.ncx."""
    ncx_xml = zf.read(NCX_PATH).decode("utf-8")
    root = ET.fromstring(ncx_xml)
    ns = {"ncx": "http://www.daisy.org/z3986/2005/ncx/"}

    toc_map: dict[str, str] = {}
    for nav_point in root.findall(".//ncx:navPoint", ns):
        content_el = nav_point.find("ncx:content", ns)
        label_el = nav_point.find("ncx:navLabel/ncx:text", ns)
        if content_el is None or label_el is None:
            continue
        src = content_el.attrib.get("src", "").split("#")[0].strip()
        title = (label_el.text or "").strip()
        if src and title and src not in toc_map:
            toc_map[src] = title

    return toc_map


def extract_images(zf: zipfile.ZipFile) -> int:
    """Extract all images from OEBPS/Images/ to web/assets/images/."""
    OUTPUT_IMAGES_DIR.mkdir(parents=True, exist_ok=True)
    count = 0
    for member in zf.namelist():
        if member.startswith(IMAGES_PREFIX) and not member.endswith("/"):
            filename = Path(member).name
            dest_path = OUTPUT_IMAGES_DIR / filename
            dest_path.write_bytes(zf.read(member))
            count += 1
    return count


def render_inline_markdown(node: Tag | NavigableString) -> str:
    """Recursively render HTML inline content, preserving <i>/<em> as *...*."""
    if isinstance(node, NavigableString):
        return str(node).replace("\xa0", " ")

    if not isinstance(node, Tag):
        return ""

    tag_name = node.name.lower() if node.name else ""

    if tag_name == "br":
        return "\n"

    inner = "".join(render_inline_markdown(child) for child in node.children)

    if tag_name in {"i", "em"}:
        if not inner.strip():
            return inner
        # Keep leading/trailing whitespace outside markdown italic markers
        leading_len = len(inner) - len(inner.lstrip())
        trailing_len = len(inner) - len(inner.rstrip())
        leading = inner[:leading_len]
        trailing = inner[len(inner) - trailing_len :] if trailing_len else ""
        core = inner.strip()
        return f"{leading}*{core}*{trailing}"

    return inner


def clean_paragraph_text(raw_text: str) -> str:
    """Normalize whitespace in extracted paragraph text."""
    # Normalize each line separately if <br> introduced newlines
    lines = raw_text.splitlines()
    cleaned_lines = [re.sub(r"[ \t]+", " ", line).strip() for line in lines]
    cleaned = "\n".join(line for line in cleaned_lines if line)
    return cleaned.strip()


def extract_paragraphs(html_content: str) -> list[str]:
    """Extract clean non-empty paragraphs from <p> tags."""
    soup = BeautifulSoup(html_content, "lxml")
    paragraphs: list[str] = []

    for p_tag in soup.find_all("p"):
        raw = render_inline_markdown(p_tag)
        text = clean_paragraph_text(raw)
        if text:
            paragraphs.append(text)

    return paragraphs


def classify_sections(items: list[dict]) -> None:
    """Classify each item into front_matter, chapter, or appendix."""
    seen_prologue = False
    seen_appendix = False

    for item in items:
        title_upper = item["title_en"].upper()
        if title_upper == "PROLOGUE":
            seen_prologue = True
        if title_upper == "APPENDIX" or title_upper.startswith("HOUSE ") or title_upper == "ACKNOWLEDGMENTS":
            seen_appendix = True

        if seen_appendix:
            item["section_type"] = "appendix"
        elif seen_prologue:
            item["section_type"] = "chapter"
        else:
            item["section_type"] = "front_matter"


def infer_fallback_title(href: str, paragraphs: list[str]) -> str:
    """Provide a readable fallback title for spine files absent from toc.ncx."""
    joined = " ".join(paragraphs).lower()
    if "publishing history" in joined or "bantam" in joined or "copyright" in joined:
        return "COPYRIGHT & PUBLISHING INFO"
    if "for melinda" in joined:
        return "DEDICATION"
    return Path(href).stem.upper()


def main() -> None:
    if not EPUB_PATH.exists():
        raise FileNotFoundError(f"EPUB file not found: {EPUB_PATH}")

    OUTPUT_EN_DIR.mkdir(parents=True, exist_ok=True)
    # Remove stale chapter JSON files if re-running
    for old_file in OUTPUT_EN_DIR.glob("chapter_*.json"):
        old_file.unlink()

    with zipfile.ZipFile(EPUB_PATH, "r") as zf:
        image_count = extract_images(zf)
        spine_hrefs = parse_opf_spine(zf)
        toc_map = parse_toc_ncx(zf)

        raw_chapters: list[dict] = []
        for href in spine_hrefs:
            full_member = f"OEBPS/{href}"
            if full_member not in zf.namelist():
                continue

            html_content = zf.read(full_member).decode("utf-8", errors="replace")
            paragraphs = extract_paragraphs(html_content)
            in_toc = href in toc_map

            # Skip untitled image-only pages (cover, map plates, etc.)
            if not in_toc and not paragraphs:
                continue

            title_en = toc_map[href] if in_toc else infer_fallback_title(href, paragraphs)
            raw_chapters.append(
                {
                    "source_file": href,
                    "title_en": title_en,
                    "raw_paragraphs": paragraphs,
                }
            )

    classify_sections(raw_chapters)

    toc_entries: list[dict] = []
    total_paragraphs = 0

    for chapter_index, item in enumerate(raw_chapters, start=1):
        chapter_id = f"chapter_{chapter_index:03d}"
        formatted_paragraphs = [
            {
                "id": f"c{chapter_index:03d}_p{para_index:04d}",
                "en": text,
            }
            for para_index, text in enumerate(item["raw_paragraphs"], start=1)
        ]

        chapter_data = {
            "chapter_id": chapter_id,
            "source_file": item["source_file"],
            "title_en": item["title_en"],
            "section_type": item["section_type"],
            "paragraphs": formatted_paragraphs,
        }

        chapter_file = OUTPUT_EN_DIR / f"{chapter_id}.json"
        with chapter_file.open("w", encoding="utf-8") as f:
            json.dump(chapter_data, f, ensure_ascii=False, indent=2)

        para_count = len(formatted_paragraphs)
        total_paragraphs += para_count
        toc_entries.append(
            {
                "chapter_id": chapter_id,
                "source_file": item["source_file"],
                "title_en": item["title_en"],
                "section_type": item["section_type"],
                "paragraph_count": para_count,
            }
        )

    toc_data = {
        "book_title": "A Game of Thrones",
        "source_epub": EPUB_PATH.name,
        "total_chapters": len(toc_entries),
        "total_paragraphs": total_paragraphs,
        "extracted_images": image_count,
        "chapters": toc_entries,
    }

    toc_file = OUTPUT_EN_DIR / "toc.json"
    with toc_file.open("w", encoding="utf-8") as f:
        json.dump(toc_data, f, ensure_ascii=False, indent=2)

    # Print summary table
    print("=" * 88)
    print("EPUB EXTRACTION SUMMARY - A Game of Thrones")
    print("=" * 88)
    print(f"Total chapters / sections : {len(toc_entries)}")
    print(f"Total paragraphs          : {total_paragraphs:,}")
    print(f"Extracted images          : {image_count}")
    print(f"Output directory          : {OUTPUT_EN_DIR}")
    print(f"Images directory          : {OUTPUT_IMAGES_DIR}")
    print("-" * 88)

    header = f"{'ID':<12} | {'Type':<12} | {'Title':<34} | {'Paras':>6} | {'Source File'}"
    print("FIRST 10 ITEMS:")
    print(header)
    print("-" * 88)
    for entry in toc_entries[:10]:
        print(
            f"{entry['chapter_id']:<12} | {entry['section_type']:<12} | "
            f"{entry['title_en'][:34]:<34} | {entry['paragraph_count']:>6} | {entry['source_file']}"
        )

    print("-" * 88)
    print("LAST 5 ITEMS:")
    print(header)
    print("-" * 88)
    for entry in toc_entries[-5:]:
        print(
            f"{entry['chapter_id']:<12} | {entry['section_type']:<12} | "
            f"{entry['title_en'][:34]:<34} | {entry['paragraph_count']:>6} | {entry['source_file']}"
        )
    print("=" * 88)


if __name__ == "__main__":
    main()
