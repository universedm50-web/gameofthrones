"""Auto-translate A Game of Thrones chapters from data/en/ to data/bilingual/ using google-genai."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from google import genai
from google.genai import errors as genai_errors
from google.genai import types
from pydantic import BaseModel

# Ensure UTF-8 unbuffered console output on Windows
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
ENV_PATH = PROJECT_ROOT / ".env"
GLOSSARY_PATH = PROJECT_ROOT / "scripts" / "glossary.json"
EN_DIR = PROJECT_ROOT / "data" / "en"
BILINGUAL_DIR = PROJECT_ROOT / "data" / "bilingual"

BATCH_SIZE = 20
CONTEXT_PAIRS = 3
REQUEST_DELAY_SECONDS = 12
MAX_VALIDATION_RETRIES = 3
RATE_LIMIT_BACKOFFS = [30, 60, 120]

PREFERRED_FLASH_MODELS = [
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-2.5-flash-lite",
    "gemini-2.0-flash-lite",
]

EXHAUSTED_DAILY_MODELS: set[str] = set()


class QuotaExhaustedError(RuntimeError):
    """Raised when the API daily quota or persistent 429 limit is reached."""


class TranslatedParagraph(BaseModel):
    id: str
    vi: str


class TranslatedTitle(BaseModel):
    title_vi: str


def load_glossary(glossary_path: Path = GLOSSARY_PATH) -> dict[str, Any]:
    with glossary_path.open("r", encoding="utf-8") as f:
        return json.load(f)


def build_system_instruction(glossary: dict[str, Any]) -> str:
    role = glossary.get(
        "system_role",
        "Bạn là dịch giả văn học chuyên dịch tiểu thuyết kỳ ảo cổ trang phương Tây "
        "(A Song of Ice and Fire / A Game of Thrones của George R. R. Martin) sang tiếng Việt.",
    )
    rules = "\n".join(f"- {rule}" for rule in glossary.get("style_rules", []))
    terms = "\n".join(
        f"- {en} -> {vi}" for en, vi in glossary.get("terms", {}).items()
    )
    return (
        f"{role}\n\n"
        "QUY TẮC DỊCH THUẬT:\n"
        f"{rules}\n"
        "- Giữ nguyên định dạng in nghiêng markdown (*...*) nếu bản gốc có.\n"
        "- Chỉ trả về đúng JSON hợp lệ theo schema yêu cầu, không thêm lời bình.\n\n"
        "BẢNG THUẬT NGỮ BẮT BUỘC:\n"
        f"{terms}"
    )


def _is_auth_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    auth_markers = [
        "api key not valid",
        "api_key_invalid",
        "unauthenticated",
        "permission_denied",
        "401",
        "403",
        "invalid api key",
        "credentials",
    ]
    return any(m in msg for m in auth_markers)


def _is_transient_server_error(exc: Exception) -> bool:
    if isinstance(exc, genai_errors.APIError) and getattr(exc, "code", None) in (500, 502, 503, 504):
        return True
    msg = str(exc).lower()
    return any(k in msg for k in ("503", "504", "unavailable", "high demand", "overloaded", "deadline_exceeded", "timed out"))


def _is_rate_limit_error(exc: Exception) -> bool:
    if isinstance(exc, genai_errors.APIError) and getattr(exc, "code", None) == 429:
        return True
    msg = str(exc).lower()
    return "429" in msg or "resource_exhausted" in msg or "rate limit" in msg or "quota" in msg


def _is_daily_quota_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    daily_markers = [
        "per day",
        "per_day",
        "daily",
        "generaterequestsperday",
        "requestsperday",
    ]
    return any(m in msg for m in daily_markers)


def _discover_flash_models(client: genai.Client) -> list[str]:
    """Try listing models from the client and prioritize newest Gemini Flash models."""
    candidates: list[str] = []
    try:
        for m in client.models.list():
            name = (getattr(m, "name", "") or "").replace("models/", "")
            lower = name.lower()
            if "gemini" in lower and "flash" in lower:
                # Skip specialized non-text models (audio/image/tts/live/omni/embedding)
                if any(skip in lower for skip in ("tts", "image", "audio", "live", "thinking", "exp", "omni")):
                    continue
                candidates.append(name)
    except Exception:
        pass

    # Prefer newest discovered models first (stable before preview/lite), then fallback list
    def sort_key(model_name: str) -> tuple[int, str]:
        lower = model_name.lower()
        is_preview_or_lite = 1 if ("preview" in lower or "lite" in lower) else 0
        return (is_preview_or_lite, "")

    discovered_sorted = sorted(candidates, reverse=True)
    discovered_sorted.sort(key=lambda n: 1 if ("preview" in n.lower() or "lite" in n.lower()) else 0)

    ordered: list[str] = []
    for name in discovered_sorted + PREFERRED_FLASH_MODELS:
        if name not in ordered:
            ordered.append(name)
    return ordered


def init_genai_client(api_key: str) -> tuple[genai.Client, list[str]]:
    """Initialize genai.Client (AI Studio first, fallback to Vertex AI if AQ. key requires it)
    and auto-select available Gemini Flash models in priority order."""
    modes = [
        ("Gemini Developer API", {"api_key": api_key}),
        ("Vertex AI Express", {"vertexai": True, "api_key": api_key}),
    ]

    last_error: Exception | None = None
    for mode_name, kwargs in modes:
        print(f"[Init] Đang thử kết nối qua {mode_name}...")
        try:
            probe_client = genai.Client(
                **kwargs,
                http_options=types.HttpOptions(timeout=15000),
            )
        except Exception as exc:
            last_error = exc
            print(f"[Init] Không thể khởi tạo client ({mode_name}): {exc}")
            continue

        models_to_try = _discover_flash_models(probe_client)
        working_models: list[str] = []
        auth_failed = False

        for model_name in models_to_try:
            try:
                probe_client.models.generate_content(
                    model=model_name,
                    contents="Reply with OK.",
                    config=types.GenerateContentConfig(max_output_tokens=8),
                )
                print(f"[Init] Model khả dụng ({mode_name}): {model_name}")
                working_models.append(model_name)
                if len(working_models) >= 3:
                    break
            except Exception as exc:
                last_error = exc
                if _is_auth_error(exc):
                    print(f"[Init] Lỗi xác thực key ở {mode_name}, chuyển chế độ dự phòng...")
                    auth_failed = True
                    break
                print(f"[Init] Bỏ qua model {model_name}: {str(exc)[:140]}")

        if working_models:
            client = genai.Client(
                **kwargs,
                http_options=types.HttpOptions(timeout=120000),
            )
            print(
                f"[Init] Kết nối thành công ({mode_name}) | "
                f"Model chính: {working_models[0]} | Dự phòng: {working_models[1:]}"
            )
            return client, working_models

        if not auth_failed and last_error is not None:
            continue

    raise RuntimeError(f"Không thể kết nối Gemini API với key hiện tại. Lỗi cuối: {last_error}")


def call_with_rate_limit_handling(
    client: genai.Client,
    models: list[str],
    contents: str,
    config: types.GenerateContentConfig,
) -> Any:
    """Invoke generate_content with 429 exponential backoff, 503/504 model failover, and daily quota detection."""
    active_models = [m for m in models if m not in EXHAUSTED_DAILY_MODELS]
    if not active_models:
        raise QuotaExhaustedError("Tất cả các model trong phiên này đều đã hết hạn mức ngày.")

    for model_idx, model_name in enumerate(active_models):
        for attempt in range(max(len(RATE_LIMIT_BACKOFFS), 4) + 1):
            try:
                return client.models.generate_content(
                    model=model_name,
                    contents=contents,
                    config=config,
                )
            except Exception as exc:
                is_429 = _is_rate_limit_error(exc)
                is_503 = _is_transient_server_error(exc)
                if not (is_429 or is_503):
                    raise

                if is_429 and _is_daily_quota_error(exc):
                    EXHAUSTED_DAILY_MODELS.add(model_name)
                    if model_idx + 1 < len(active_models):
                        next_model = active_models[model_idx + 1]
                        print(f"[Daily Quota] {model_name} hết hạn mức ngày (sẽ bỏ qua trong phiên này), chuyển sang: {next_model}...")
                        break
                    raise QuotaExhaustedError(f"Đã chạm hạn mức ngày (daily quota): {exc}") from exc

                if is_503:
                    # Retry transient 503/504 a few times on the same model with short backoff before failing over
                    short_waits = [5, 10, 15, 25]
                    if attempt < len(short_waits):
                        wait_sec = short_waits[attempt]
                        print(f"[Server 503/504] {model_name} tạm quá tải, chờ {wait_sec}s thử lại (lần {attempt + 1}/{len(short_waits)})...")
                        time.sleep(wait_sec)
                        continue
                    if model_idx + 1 < len(active_models):
                        next_model = active_models[model_idx + 1]
                        print(f"[Server 503/504] {model_name} vẫn quá tải, chuyển sang model dự phòng: {next_model}...")
                        break
                    raise QuotaExhaustedError(
                        f"Model {model_name} vẫn quá tải (503/504) sau {len(short_waits)} lần thử: {exc}"
                    ) from exc

                # 429 rate limit exponential backoff: 30s -> 60s -> 120s
                if attempt >= len(RATE_LIMIT_BACKOFFS):
                    raise QuotaExhaustedError(
                        f"Vẫn gặp lỗi 429 sau {len(RATE_LIMIT_BACKOFFS)} lần backoff: {exc}"
                    ) from exc

                wait_sec = RATE_LIMIT_BACKOFFS[attempt]
                print(f"[Rate Limit 429] Chờ {wait_sec}s trước khi thử lại (lần {attempt + 1}/{len(RATE_LIMIT_BACKOFFS)})...")
                time.sleep(wait_sec)

    raise QuotaExhaustedError("Tất cả các model dự phòng đều quá tải hoặc hết hạn mức.")


def translate_title(
    client: genai.Client,
    models: list[str],
    system_instruction: str,
    title_en: str,
    section_type: str,
) -> str:
    """Translate chapter/section title to Vietnamese using structured output."""
    prompt = (
        f"Dịch tiêu đề chương/mục sau của tiểu thuyết '{BOOK_TITLE}' sang tiếng Việt "
        f"(section_type: {section_type}).\n"
        "- Nếu là tên riêng nhân vật POV (như BRAN, CATELYN, DAENERYS, EDDARD, JON, ARYA, TYRION, SANSA), "
        "hãy giữ nguyên tên nhân vật (viết hoa chữ cái đầu hoặc in hoa gọn gàng, ví dụ: 'Bran').\n"
        "- Nếu là PROLOGUE, dịch là 'Mở đầu' (hoặc 'Chương mở đầu').\n"
        "- Nếu là tên gia tộc như HOUSE STARK, dịch là 'Nhà Stark'.\n"
        "- Nếu là Chapter 01, Chapter 02..., dịch gọn là 'Chương 1', 'Chương 2'...\n"
        "- Nếu là Book One: Dune, dịch là 'Quyển Một: Dune' (tương tự cho Book Two, Book Three).\n"
        "- Nếu là Appendix I: ..., dịch là 'Phụ lục I: ...'.\n\n"
        f"Tiêu đề gốc: {title_en}"
    )

    config = types.GenerateContentConfig(
        system_instruction=system_instruction,
        temperature=0.2,
        response_mime_type="application/json",
        response_schema=TranslatedTitle,
    )

    response = call_with_rate_limit_handling(client, models, prompt, config)
    parsed = json.loads(response.text)
    title_vi = str(parsed.get("title_vi", "")).strip()
    return title_vi or title_en


def translate_batch(
    client: genai.Client,
    models: list[str],
    system_instruction: str,
    batch_paragraphs: list[dict[str, str]],
    context_pairs: list[dict[str, str]],
    chapter_title_en: str,
) -> list[dict[str, str]]:
    """Translate a batch of paragraphs using structured output, retrying up to 3 times on ID mismatch."""
    expected_ids = [p["id"] for p in batch_paragraphs]
    expected_id_set = set(expected_ids)

    context_block = ""
    if context_pairs:
        ctx_json = json.dumps(context_pairs, ensure_ascii=False, indent=2)
        context_block = (
            "NGỮ CẢNH THAM KHẢO (3 đoạn cuối của lô liền trước — CHỈ ĐỂ GIỮ MẠCH XƯNG HÔ & VĂN PHONG, "
            "TUYỆT ĐỐI KHÔNG DỊCH LẠI VÀ KHÔNG ĐƯA CÁC ID NÀY VÀO KẾT QUẢ):\n"
            f"{ctx_json}\n\n"
        )

    input_json = json.dumps(batch_paragraphs, ensure_ascii=False, indent=2)
    prompt = (
        f"Chương hiện tại: {chapter_title_en}\n\n"
        f"{context_block}"
        f"HÃY DỊCH ĐÚNG {len(batch_paragraphs)} ĐOẠN VĂN SAU SANG TIẾNG VIỆT.\n"
        "Trả về mảng JSON gồm đúng các object {\"id\": \"...\", \"vi\": \"...\"} "
        "khớp chính xác 100% số lượng và giá trị id đầu vào.\n\n"
        f"{input_json}"
    )

    safety_settings = [
        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HARASSMENT, threshold=types.HarmBlockThreshold.BLOCK_NONE),
        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold=types.HarmBlockThreshold.BLOCK_NONE),
        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold=types.HarmBlockThreshold.BLOCK_NONE),
        types.SafetySetting(category=types.HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold=types.HarmBlockThreshold.BLOCK_NONE),
    ]

    config = types.GenerateContentConfig(
        system_instruction=system_instruction,
        temperature=0.35,
        response_mime_type="application/json",
        response_schema=list[TranslatedParagraph],
        safety_settings=safety_settings,
    )

    last_issue = ""
    for attempt in range(1, MAX_VALIDATION_RETRIES + 1):
        response = call_with_rate_limit_handling(client, models, prompt, config)
        raw_text = (response.text or "").strip()

        try:
            data = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            last_issue = f"JSON không hợp lệ: {exc}"
            print(f"  [Retry {attempt}/{MAX_VALIDATION_RETRIES}] {last_issue}")
            if attempt < MAX_VALIDATION_RETRIES:
                time.sleep(REQUEST_DELAY_SECONDS)
            continue

        if not isinstance(data, list):
            last_issue = "Kết quả không phải mảng JSON."
            print(f"  [Retry {attempt}/{MAX_VALIDATION_RETRIES}] {last_issue}")
            if attempt < MAX_VALIDATION_RETRIES:
                time.sleep(REQUEST_DELAY_SECONDS)
            continue

        vi_by_id: dict[str, str] = {}
        valid_structure = True
        for item in data:
            if not isinstance(item, dict) or "id" not in item or "vi" not in item:
                valid_structure = False
                break
            pid = str(item["id"]).strip()
            vi_text = str(item["vi"]).strip()
            if pid in expected_id_set and vi_text:
                vi_by_id[pid] = vi_text

        missing_ids = [pid for pid in expected_ids if pid not in vi_by_id]
        extra_ids = [
            str(item.get("id", ""))
            for item in data
            if isinstance(item, dict) and str(item.get("id", "")).strip() not in expected_id_set
        ]

        if valid_structure and not missing_ids and not extra_ids and len(vi_by_id) == len(expected_ids):
            return [
                {
                    "id": p["id"],
                    "en": p["en"],
                    "vi": vi_by_id[p["id"]],
                }
                for p in batch_paragraphs
            ]

        last_issue = f"Lệch/thiếu ID (thiếu: {missing_ids[:5]}, dư: {extra_ids[:5]})"
        print(f"  [Retry {attempt}/{MAX_VALIDATION_RETRIES}] {last_issue}")
        if attempt < MAX_VALIDATION_RETRIES:
            time.sleep(REQUEST_DELAY_SECONDS)

    if "Expecting value: line 1 column 1 (char 0)" in last_issue:
        # Provider hard-blocked a graphic literary passage; if batch > 1, bisect to translate all non-blocked paragraphs
        if len(batch_paragraphs) > 1:
            mid = len(batch_paragraphs) // 2
            print(f"  [Safety Split] Tách lô {len(batch_paragraphs)} đoạn thành {mid} + {len(batch_paragraphs) - mid} để dịch tối đa...")
            left = translate_batch(client, models, system_instruction, batch_paragraphs[:mid], context_pairs, chapter_title_en)
            right_ctx = (context_pairs + left)[-CONTEXT_PAIRS:]
            right = translate_batch(client, models, system_instruction, batch_paragraphs[mid:], right_ctx, chapter_title_en)
            return left + right
        p = batch_paragraphs[0]
        print(f"  [Safety Skip] Đoạn {p['id']} bị bộ lọc nội dung Gemini chặn, giữ nguyên tiếng Anh kèm ghi chú.")
        return [{"id": p["id"], "en": p["en"], "vi": "(Đoạn văn gốc chứa nội dung nhạy cảm bị bộ lọc tự động chặn — vui lòng đọc bản tiếng Anh phía trên.)"}]

    raise RuntimeError(f"Không thể xác thực kết quả dịch sau {MAX_VALIDATION_RETRIES} lần thử: {last_issue}")


def save_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    with tmp_path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp_path, path)


BOOK_TITLE = "A Game of Thrones"


def update_bilingual_toc() -> None:
    """Rebuild bilingual toc.json from all completed bilingual chapter files."""
    BILINGUAL_DIR.mkdir(parents=True, exist_ok=True)
    chapter_files = sorted(
        p for p in BILINGUAL_DIR.glob("chapter_*.json") if not p.name.endswith(".partial.json")
    )

    entries: list[dict[str, Any]] = []
    total_paragraphs = 0

    for ch_file in chapter_files:
        with ch_file.open("r", encoding="utf-8") as f:
            ch = json.load(f)
        para_count = len(ch.get("paragraphs", []))
        total_paragraphs += para_count
        entries.append(
            {
                "chapter_id": ch["chapter_id"],
                "source_file": ch["source_file"],
                "title_en": ch["title_en"],
                "title_vi": ch.get("title_vi", ch["title_en"]),
                "section_type": ch["section_type"],
                "paragraph_count": para_count,
            }
        )

    toc_data = {
        "book_title": BOOK_TITLE,
        "translated_chapters": len(entries),
        "translated_paragraphs": total_paragraphs,
        "chapters": entries,
    }
    save_json(BILINGUAL_DIR / "toc.json", toc_data)


def translate_chapter(
    client: genai.Client,
    models: list[str],
    system_instruction: str,
    chapter_num: int,
    force: bool = False,
) -> Path | None:
    """Translate a single chapter by 1-based chapter number. Returns output path if completed."""
    chapter_id = f"chapter_{chapter_num:03d}"
    en_path = EN_DIR / f"{chapter_id}.json"
    out_path = BILINGUAL_DIR / f"{chapter_id}.json"
    partial_path = BILINGUAL_DIR / f"{chapter_id}.partial.json"

    if not en_path.exists():
        raise FileNotFoundError(f"Không tìm thấy file nguồn: {en_path}")

    if out_path.exists() and not force:
        print(f"[Skip] {chapter_id} đã được dịch tại {out_path.name} (dùng --force để dịch lại).")
        return out_path

    with en_path.open("r", encoding="utf-8") as f:
        en_data = json.load(f)

    title_en: str = en_data["title_en"]
    section_type: str = en_data["section_type"]
    source_paragraphs: list[dict[str, str]] = en_data.get("paragraphs", [])

    # Resume from partial progress if available and not --force
    translated_paragraphs: list[dict[str, str]] = []
    title_vi: str | None = None

    if partial_path.exists() and not force:
        with partial_path.open("r", encoding="utf-8") as f:
            partial_data = json.load(f)
        translated_paragraphs = partial_data.get("paragraphs", [])
        title_vi = partial_data.get("title_vi")
        print(
            f"[Resume] Tiếp tục {chapter_id} ({title_en}) từ đoạn "
            f"{len(translated_paragraphs) + 1}/{len(source_paragraphs)}."
        )
    else:
        print(f"[Start] Dịch {chapter_id}: {title_en} ({len(source_paragraphs)} đoạn)...")

    def persist_partial() -> None:
        save_json(
            partial_path,
            {
                "chapter_id": chapter_id,
                "source_file": en_data["source_file"],
                "title_en": title_en,
                "title_vi": title_vi or title_en,
                "section_type": section_type,
                "paragraphs": translated_paragraphs,
            },
        )

    try:
        # Step 1: Translate title if not done yet
        if not title_vi:
            title_vi = translate_title(
                client, models, system_instruction, title_en, section_type
            )
            print(f"  [Title] {title_en} -> {title_vi}")
            if source_paragraphs:
                time.sleep(REQUEST_DELAY_SECONDS)

        # Step 2: Translate remaining paragraphs in batches of BATCH_SIZE
        done_count = len(translated_paragraphs)
        total_count = len(source_paragraphs)

        while done_count < total_count:
            batch = source_paragraphs[done_count : done_count + BATCH_SIZE]
            batch_no = (done_count // BATCH_SIZE) + 1
            total_batches = (total_count + BATCH_SIZE - 1) // BATCH_SIZE
            context = translated_paragraphs[-CONTEXT_PAIRS:] if translated_paragraphs else []

            print(
                f"  [Batch {batch_no}/{total_batches}] Đang dịch đoạn "
                f"{done_count + 1}..{done_count + len(batch)} ({batch[0]['id']}..{batch[-1]['id']})..."
            )

            translated_batch = translate_batch(
                client=client,
                models=models,
                system_instruction=system_instruction,
                batch_paragraphs=batch,
                context_pairs=context,
                chapter_title_en=title_en,
            )

            translated_paragraphs.extend(translated_batch)
            done_count = len(translated_paragraphs)

            # Save intermediate progress after every batch
            persist_partial()

            if done_count < total_count:
                time.sleep(REQUEST_DELAY_SECONDS)

    except QuotaExhaustedError as exc:
        persist_partial()
        print(f"\n[STOPPED - QUOTA] {exc}")
        print(f"Đã lưu tiến độ an toàn tại: {partial_path}")
        print("Hãy chạy lại script vào ngày hôm sau để tự động dịch tiếp từ đoạn đang dở.")
        sys.exit(2)

    # Save completed chapter
    final_data = {
        "chapter_id": chapter_id,
        "source_file": en_data["source_file"],
        "title_en": title_en,
        "title_vi": title_vi or title_en,
        "section_type": section_type,
        "paragraphs": translated_paragraphs,
    }
    save_json(out_path, final_data)
    if partial_path.exists():
        partial_path.unlink()

    update_bilingual_toc()
    print(f"[Done] Đã lưu {out_path} ({len(translated_paragraphs)} đoạn) và cập nhật toc.json.")
    return out_path


def print_sample_pairs(chapter_path: Path, count: int = 5) -> None:
    with chapter_path.open("r", encoding="utf-8") as f:
        data = json.load(f)

    print("\n" + "=" * 88)
    print(f"KIỂM TRA VĂN PHONG - {data['chapter_id']}: {data['title_en']} -> {data['title_vi']}")
    print("=" * 88)
    for pair in data.get("paragraphs", [])[:count]:
        print(f"[{pair['id']}]")
        print(f"  EN: {pair['en']}")
        print(f"  VI: {pair['vi']}")
        print("-" * 88)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Dịch song ngữ Anh - Việt cho dự án A Game of Thrones bằng Google GenAI."
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--chapter",
        type=int,
        help="Số thứ tự chương cần dịch (ví dụ: 4 cho chapter_004 - PROLOGUE).",
    )
    group.add_argument(
        "--all",
        action="store_true",
        help="Dịch lần lượt tất cả các chương trong data/en/toc.json.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Dịch lại từ đầu kể cả khi file đã tồn tại.",
    )
    parser.add_argument("--en-dir", type=Path, default=EN_DIR, help="Thư mục đầu vào data/en")
    parser.add_argument("--out-dir", type=Path, default=BILINGUAL_DIR, help="Thư mục đầu ra data/bilingual")
    parser.add_argument("--glossary", type=Path, default=GLOSSARY_PATH, help="File glossary JSON cho bộ truyện")
    parser.add_argument("--book-title", default=None, help="Tên sách ghi vào toc.json")
    parser.add_argument("--model", default=None, help="Chỉ định trực tiếp model ưu tiên (ví dụ: gemini-3.5-flash-lite)")
    parser.add_argument("--delay", type=float, default=REQUEST_DELAY_SECONDS, help="Độ trễ giữa các batch (giây)")
    parser.add_argument("--start-chapter", type=int, default=1, help="Chương bắt đầu (1-based) khi dùng --all")
    parser.add_argument("--end-chapter", type=int, default=None, help="Chương kết thúc (1-based, inclusive) khi dùng --all")
    return parser.parse_args()


def main() -> None:
    global EN_DIR, BILINGUAL_DIR, BOOK_TITLE, REQUEST_DELAY_SECONDS
    args = parse_args()
    EN_DIR = args.en_dir
    BILINGUAL_DIR = args.out_dir
    REQUEST_DELAY_SECONDS = args.delay
    if args.book_title:
        BOOK_TITLE = args.book_title
    elif (EN_DIR / "toc.json").exists():
        try:
            BOOK_TITLE = json.loads((EN_DIR / "toc.json").read_text(encoding="utf-8")).get("book_title", BOOK_TITLE)
        except Exception:
            pass
    load_dotenv(ENV_PATH)

    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise ValueError(f"Không tìm thấy GEMINI_API_KEY trong {ENV_PATH}")

    glossary = load_glossary(args.glossary)
    system_instruction = build_system_instruction(glossary)
    if args.model:
        client = genai.Client(api_key=api_key, http_options=types.HttpOptions(timeout=120000))
        fallbacks = [m for m in ("gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite") if m != args.model]
        models = [args.model] + fallbacks
        print(f"[Init] Dùng model chỉ định: {models[0]} | Dự phòng: {models[1:]}")
    else:
        client, models = init_genai_client(api_key)

    if args.chapter is not None:
        out_path = translate_chapter(
            client=client,
            models=models,
            system_instruction=system_instruction,
            chapter_num=args.chapter,
            force=args.force,
        )
        if out_path is not None:
            print_sample_pairs(out_path, count=5)
    elif args.all:
        toc_path = EN_DIR / "toc.json"
        with toc_path.open("r", encoding="utf-8") as f:
            toc_data = json.load(f)
        chapters = toc_data.get("chapters", [])
        start_idx = max(1, args.start_chapter)
        end_idx = min(len(chapters), args.end_chapter) if args.end_chapter else len(chapters)
        for idx in range(start_idx, end_idx + 1):
            translate_chapter(
                client=client,
                models=models,
                system_instruction=system_instruction,
                chapter_num=idx,
                force=args.force,
            )
            if idx < end_idx:
                time.sleep(REQUEST_DELAY_SECONDS)


if __name__ == "__main__":
    main()
