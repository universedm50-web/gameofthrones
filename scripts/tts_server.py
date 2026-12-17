"""Local static web server + Microsoft Edge Neural TTS API with disk caching."""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import re
import sys
import threading
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

import edge_tts

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = PROJECT_ROOT / "data" / "tts_cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

CURATED_VOICES = {
    "vi": [
        {"id": "vi_VN-vais1000-medium", "label": "Piper Offline — Audiobook MP3 sẵn (0ms, không lỗi)"},
        {"id": "vi-VN-NamMinhNeural", "label": "Nam Minh — Edge Online (Nam)"},
        {"id": "vi-VN-HoaiMyNeural", "label": "Hoài My — Edge Online (Nữ)"},
    ],
    "en": [
        {"id": "en-GB-RyanNeural", "label": "Ryan — Anh-Anh Nam (Hợp phong cách GoT)"},
        {"id": "en-GB-SoniaNeural", "label": "Sonia — Anh-Anh Nữ"},
        {"id": "en-US-AndrewNeural", "label": "Andrew — Anh-Mỹ Nam (Kể chuyện)"},
        {"id": "en-US-AriaNeural", "label": "Aria — Anh-Mỹ Nữ (Tự nhiên)"},
        {"id": "en-US-GuyNeural", "label": "Guy — Anh-Mỹ Nam"},
    ],
}

_locks_guard = threading.Lock()
_key_locks: dict[str, threading.Lock] = {}


def _get_key_lock(key: str) -> threading.Lock:
    with _locks_guard:
        lock = _key_locks.get(key)
        if lock is None:
            lock = threading.Lock()
            _key_locks[key] = lock
        return lock


def clean_text_for_tts(text: str) -> str:
    """Remove markdown formatting symbols so TTS reads pure prose naturally."""
    cleaned = re.sub(r"\*+", "", text or "")
    cleaned = re.sub(r"[_#`~]", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned


async def _synthesize_edge_tts(text: str, voice: str, out_path: Path) -> None:
    last_err: Exception | None = None
    for attempt in range(1, 3):
        try:
            communicate = edge_tts.Communicate(text=text, voice=voice)
            await asyncio.wait_for(communicate.save(str(out_path)), timeout=15.0)
            if out_path.exists() and out_path.stat().st_size > 0:
                return
        except Exception as exc:
            last_err = exc
            if attempt < 2:
                await asyncio.sleep(0.6)
    raise RuntimeError(f"Edge TTS failed after retry: {last_err}")


def get_or_generate_mp3(text: str, voice: str) -> Path:
    """Return path to cached MP3, generating it via edge-tts if not yet cached."""
    clean_text = clean_text_for_tts(text)
    if not clean_text:
        raise ValueError("Empty text after cleaning.")

    digest = hashlib.sha256(f"{voice}|{clean_text}".encode("utf-8")).hexdigest()[:24]
    cache_file = CACHE_DIR / f"{digest}.mp3"

    if cache_file.exists() and cache_file.stat().st_size > 0:
        return cache_file

    lock = _get_key_lock(digest)
    with lock:
        if cache_file.exists() and cache_file.stat().st_size > 0:
            return cache_file

        tmp_file = CACHE_DIR / f"{digest}.{threading.get_ident()}.tmp.mp3"
        try:
            asyncio.run(_synthesize_edge_tts(clean_text, voice, tmp_file))
            if not tmp_file.exists() or tmp_file.stat().st_size == 0:
                raise RuntimeError("Edge TTS returned empty audio.")
            tmp_file.replace(cache_file)
            return cache_file
        finally:
            if tmp_file.exists():
                try:
                    tmp_file.unlink()
                except OSError:
                    pass


class BilingualReaderHandler(SimpleHTTPRequestHandler):
    """Serves project static files and handles /api/tts/* endpoints."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PROJECT_ROOT), **kwargs)

    def end_headers(self) -> None:
        parsed_path = urlparse(self.path).path
        if parsed_path.endswith((".html", ".js", ".css", "/")):
            self.send_header("Cache-Control", "no-cache, must-revalidate")
        elif parsed_path.endswith((".mp3", ".jpg", ".jpeg", ".png", ".webp")):
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
        super().end_headers()

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/tts/health":
            self._send_json(HTTPStatus.OK, {"status": "ok", "engine": "edge-tts"})
            return

        if parsed.path == "/api/tts/voices":
            self._send_json(HTTPStatus.OK, CURATED_VOICES)
            return

        if parsed.path in ("/", ""):
            self.send_response(HTTPStatus.FOUND)
            self.send_header("Location", "/web/")
            self.end_headers()
            return

        super().do_GET()

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/tts":
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
            raw_body = self.rfile.read(content_length)
            payload = json.loads(raw_body.decode("utf-8"))
        except Exception as exc:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": f"Invalid JSON: {exc}"})
            return

        text = str(payload.get("text", "")).strip()
        voice = str(payload.get("voice", "")).strip()
        if not text or not voice:
            self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Both 'text' and 'voice' are required."})
            return

        try:
            mp3_path = get_or_generate_mp3(text, voice)
            audio_bytes = mp3_path.read_bytes()
        except Exception as exc:
            print(f"[TTS Error] voice={voice}: {exc}")
            self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": str(exc)})
            return

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "audio/mpeg")
        self.send_header("Content-Length", str(len(audio_bytes)))
        self.send_header("Cache-Control", "public, max-age=86400")
        self.end_headers()
        try:
            self.wfile.write(audio_bytes)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Client aborted stale request after switching paragraph/voice — ignore cleanly
            pass

    def log_message(self, format: str, *args) -> None:
        # Keep console output clean; only log API calls or errors
        if args and isinstance(args[0], str) and ("/api/tts" in args[0] or (len(args) > 1 and str(args[1]).startswith(("4", "5")))):
            super().log_message(format, *args)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run local web reader + Edge Neural TTS server.")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8000, help="Bind port (default: 8000)")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), BilingualReaderHandler)
    print("=" * 68)
    print("  A Game of Thrones — Web Reader + Edge Neural TTS Server")
    print("=" * 68)
    print(f"  Truy cập web : http://{args.host}:{args.port}/web/")
    print(f"  TTS Engine   : Microsoft Edge Neural TTS (edge-tts)")
    print(f"  Audio Cache  : {CACHE_DIR}")
    print("  Nhấn Ctrl+C để dừng server.")
    print("=" * 68)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nĐã dừng server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
