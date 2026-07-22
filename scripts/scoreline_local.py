#!/usr/bin/env python3
"""Run scoreline locally and save completed exports into the project folder."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import tempfile
import threading
import time
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
import webbrowser


ROOT = Path(__file__).resolve().parent.parent
EXPORTS = ROOT / "exports"
CHUNK_SIZE = 1024 * 1024
MAX_EXPORT_BYTES = 16 * 1024 * 1024 * 1024
MAX_FRAME_BATCH_BYTES = 128 * 1024 * 1024
WEBM_HEADER = bytes((0x1A, 0x45, 0xDF, 0xA3))


def find_binary(name: str) -> str | None:
    found = shutil.which(name)
    if found:
        return found
    for directory in ("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"):
        candidate = Path(directory) / name
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


def safe_filename(value: str, default_extension: str = "webm") -> str:
    name = Path(value or f"scoreline-export.{default_extension}").name
    stem = re.sub(r"[^A-Za-z0-9._-]+", "-", Path(name).stem).strip(".-") or "scoreline-export"
    extension = Path(name).suffix.lower().lstrip(".")
    if extension not in {"webm", "mp4"}:
        extension = default_extension
    return f"{stem[:180]}.{extension}"


def available_path(directory: Path, filename: str) -> Path:
    candidate = directory / filename
    if not candidate.exists():
        return candidate
    stem = candidate.stem
    for number in range(2, 10_000):
        alternate = directory / f"{stem}-{number}{candidate.suffix}"
        if not alternate.exists():
            return alternate
    raise RuntimeError("Too many exports share this filename")


def validate_video(path: Path) -> None:
    if path.stat().st_size < 64:
        raise ValueError("The rendered video is empty")
    with path.open("rb") as source:
        header = source.read(12)
    is_webm = header[:4] == WEBM_HEADER
    is_mp4 = len(header) >= 8 and header[4:8] == b"ftyp"
    if not is_webm and not is_mp4:
        raise ValueError("The rendered file is not a recognized video container")

    ffprobe = find_binary("ffprobe")
    if not ffprobe:
        return
    result = subprocess.run(
        [ffprobe, "-v", "error", "-show_entries", "format=format_name,duration", "-of", "json", str(path)],
        capture_output=True,
        text=True,
        timeout=45,
        check=False,
    )
    if result.returncode:
        detail = result.stderr.strip().splitlines()
        raise ValueError(detail[-1] if detail else "ffprobe could not read the rendered video")
    metadata = json.loads(result.stdout or "{}")
    format_name = metadata.get("format", {}).get("format_name", "")
    valid_format = any(name in format_name for name in ("webm", "matroska", "mov", "mp4"))
    if not valid_format:
        raise ValueError("The completed file is not a valid MP4 or WebM container")


class ScorelineServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.render_jobs: dict[str, dict] = {}
        self.render_lock = threading.Lock()


class Handler(SimpleHTTPRequestHandler):
    server_version = "scoreline-local/1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, message: str, *args) -> None:
        if self.path.startswith("/api/") and args:
            print(f"scoreline · {message % args}")

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_json(self, status: HTTPStatus, payload: dict) -> None:
        body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if urlparse(self.path).path == "/api/export-status":
            EXPORTS.mkdir(parents=True, exist_ok=True)
            self.send_json(HTTPStatus.OK, {
                "available": True,
                "destination": "exports/",
                "localOnly": True,
                "localRenderer": bool(find_binary("ffmpeg")),
                "localFormat": "MP4 · H.264/AAC",
                "validation": "ffprobe" if find_binary("ffprobe") else "container header",
            })
            return
        super().do_GET()

    def do_POST(self) -> None:
        path = urlparse(self.path).path
        if path == "/api/export":
            self.handle_completed_export()
            return
        if path == "/api/render/start":
            self.handle_render_start()
            return
        match = re.fullmatch(r"/api/render/([A-Za-z0-9_-]+)/([a-z-]+)", path)
        if match:
            self.handle_render_action(match.group(1), match.group(2))
            return
        self.send_error(HTTPStatus.NOT_FOUND)

    def content_length(self, maximum: int) -> int:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > maximum:
            raise ValueError("Invalid request size")
        return length

    def read_body(self, maximum: int) -> bytes:
        length = self.content_length(maximum)
        body = self.rfile.read(length)
        if len(body) != length:
            raise ConnectionError("The local transfer ended early")
        return body

    def handle_completed_export(self) -> None:

        try:
            length = self.content_length(MAX_EXPORT_BYTES)
        except ValueError:
            self.send_json(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"ok": False, "error": "Invalid export size"})
            return

        EXPORTS.mkdir(parents=True, exist_ok=True)
        filename = safe_filename(self.headers.get("X-Scoreline-Filename", ""))
        destination = available_path(EXPORTS, filename)
        partial = EXPORTS / f".{destination.name}.{os.getpid()}.{threading.get_ident()}.partial"
        remaining = length
        try:
            with partial.open("xb") as output:
                while remaining:
                    block = self.rfile.read(min(CHUNK_SIZE, remaining))
                    if not block:
                        raise ConnectionError("The local transfer ended before the video was complete")
                    output.write(block)
                    remaining -= len(block)
                output.flush()
                os.fsync(output.fileno())
            validate_video(partial)
            os.replace(partial, destination)
            self.send_json(HTTPStatus.CREATED, {
                "ok": True,
                "filename": destination.name,
                "relativePath": f"exports/{destination.name}",
                "bytes": destination.stat().st_size,
            })
            print(f"scoreline · saved {destination.relative_to(ROOT)}")
        except (BrokenPipeError, ConnectionError):
            partial.unlink(missing_ok=True)
        except Exception as error:
            partial.unlink(missing_ok=True)
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"ok": False, "error": str(error)})

    def handle_render_start(self) -> None:
        ffmpeg = find_binary("ffmpeg")
        if not ffmpeg:
            self.send_json(HTTPStatus.SERVICE_UNAVAILABLE, {"ok": False, "error": "FFmpeg is not installed"})
            return
        try:
            config = json.loads(self.read_body(16_384))
            width = int(config.get("width", 0))
            height = int(config.get("height", 0))
            fps = int(config.get("fps", 0))
            if (width, height) not in {(1920, 1080), (1080, 1920)} or fps not in {30, 60}:
                raise ValueError("Unsupported render dimensions or frame rate")
            filename = safe_filename(str(config.get("filename", "")), "mp4")
            EXPORTS.mkdir(parents=True, exist_ok=True)
            destination = available_path(EXPORTS, filename)
            directory = Path(tempfile.mkdtemp(prefix="scoreline-render-"))
            job_id = secrets.token_urlsafe(12).replace("-", "_")
            job = {
                "id": job_id,
                "created": time.monotonic(),
                "directory": directory,
                "audio": directory / "audio.wav",
                "output": directory / "video.mp4",
                "destination": destination,
                "width": width,
                "height": height,
                "fps": fps,
                "bitrate": int(config.get("bitrate", 7_000_000 if fps == 60 else 4_800_000)),
                "process": None,
                "frames": 0,
                "lock": threading.Lock(),
                "ffmpeg": ffmpeg,
            }
            with self.server.render_lock:
                self.server.render_jobs[job_id] = job
            self.send_json(HTTPStatus.CREATED, {"ok": True, "job": job_id})
        except Exception as error:
            self.send_json(HTTPStatus.BAD_REQUEST, {"ok": False, "error": str(error)})

    def get_job(self, job_id: str) -> dict:
        with self.server.render_lock:
            job = self.server.render_jobs.get(job_id)
        if not job:
            raise KeyError("Unknown or completed render job")
        return job

    def cleanup_job(self, job: dict) -> None:
        process = job.get("process")
        if process and process.poll() is None:
            process.kill()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                pass
        with self.server.render_lock:
            self.server.render_jobs.pop(job["id"], None)
        shutil.rmtree(job["directory"], ignore_errors=True)

    def handle_render_action(self, job_id: str, action: str) -> None:
        try:
            job = self.get_job(job_id)
            if action == "audio":
                self.receive_render_audio(job)
            elif action == "begin":
                self.begin_render(job)
            elif action == "frames":
                self.receive_render_frames(job)
            elif action == "finish":
                self.finish_render(job)
            elif action == "abort":
                self.cleanup_job(job)
                self.send_json(HTTPStatus.OK, {"ok": True})
            else:
                self.send_error(HTTPStatus.NOT_FOUND)
        except KeyError as error:
            self.send_json(HTTPStatus.NOT_FOUND, {"ok": False, "error": str(error)})
        except (BrokenPipeError, ConnectionError):
            try:
                self.cleanup_job(job)
            except Exception:
                pass
        except Exception as error:
            try:
                self.cleanup_job(job)
            except Exception:
                pass
            self.send_json(HTTPStatus.UNPROCESSABLE_ENTITY, {"ok": False, "error": str(error)})

    def receive_render_audio(self, job: dict) -> None:
        body = self.read_body(2 * 1024 * 1024 * 1024)
        if len(body) < 44 or body[:4] != b"RIFF" or body[8:12] != b"WAVE":
            raise ValueError("Invalid PCM audio stream")
        job["audio"].write_bytes(body)
        self.send_json(HTTPStatus.CREATED, {"ok": True, "bytes": len(body)})

    def begin_render(self, job: dict) -> None:
        if not job["audio"].is_file() or job.get("process"):
            raise ValueError("Render audio is missing or the encoder already started")
        command = [
            job["ffmpeg"], "-hide_banner", "-loglevel", "error", "-y",
            "-f", "image2pipe", "-vcodec", "mjpeg", "-framerate", str(job["fps"]), "-i", "pipe:0",
            "-i", str(job["audio"]), "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "h264_videotoolbox", "-allow_sw", "1", "-realtime", "true",
            "-b:v", str(max(2_000_000, min(24_000_000, job["bitrate"]))),
            "-maxrate", str(max(3_000_000, min(30_000_000, int(job["bitrate"] * 1.35)))),
            "-bufsize", str(max(4_000_000, min(40_000_000, job["bitrate"] * 2))),
            "-pix_fmt", "yuv420p", "-tag:v", "avc1",
            "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart",
            "-f", "mp4", str(job["output"]),
        ]
        job["process"] = subprocess.Popen(
            command,
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        self.send_json(HTTPStatus.CREATED, {"ok": True})

    def receive_render_frames(self, job: dict) -> None:
        process = job.get("process")
        if not process or not process.stdin or process.poll() is not None:
            detail = process.stderr.read().decode("utf-8", "replace").strip() if process and process.stderr else ""
            raise RuntimeError(detail or "Local encoder is not running")
        payload = self.read_body(MAX_FRAME_BATCH_BYTES)
        offset = 0
        frames = []
        while offset < len(payload):
            if offset + 4 > len(payload):
                raise ValueError("Invalid frame batch header")
            size = int.from_bytes(payload[offset:offset + 4], "big")
            offset += 4
            if size < 16 or offset + size > len(payload):
                raise ValueError("Invalid frame batch size")
            frame = payload[offset:offset + size]
            offset += size
            if frame[:2] != b"\xff\xd8" or frame[-2:] != b"\xff\xd9":
                raise ValueError("Frame is not a complete JPEG image")
            frames.append(frame)
        if not frames:
            raise ValueError("Empty frame batch")
        with job["lock"]:
            for frame in frames:
                process.stdin.write(frame)
            process.stdin.flush()
            job["frames"] += len(frames)
        self.send_json(HTTPStatus.CREATED, {"ok": True, "frames": job["frames"]})

    def finish_render(self, job: dict) -> None:
        process = job.get("process")
        if not process or not process.stdin or job["frames"] < 1:
            raise ValueError("The local render has no video frames")
        with job["lock"]:
            process.stdin.close()
        try:
            return_code = process.wait(timeout=300)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=10)
            raise RuntimeError("FFmpeg did not finish in time")
        detail = process.stderr.read().decode("utf-8", "replace").strip() if process.stderr else ""
        if return_code:
            raise RuntimeError(detail.splitlines()[-1] if detail else f"FFmpeg exited with {return_code}")
        validate_video(job["output"])
        destination = available_path(EXPORTS, job["destination"].name)
        os.replace(job["output"], destination)
        size = destination.stat().st_size
        frames = job["frames"]
        with self.server.render_lock:
            self.server.render_jobs.pop(job["id"], None)
        shutil.rmtree(job["directory"], ignore_errors=True)
        self.send_json(HTTPStatus.CREATED, {
            "ok": True,
            "filename": destination.name,
            "relativePath": f"exports/{destination.name}",
            "bytes": size,
            "frames": frames,
        })
        print(f"scoreline · rendered {destination.relative_to(ROOT)}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the offline scoreline app with direct local exports")
    parser.add_argument("--port", type=int, default=8777)
    parser.add_argument("--page", default="scoreline.html")
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()

    EXPORTS.mkdir(parents=True, exist_ok=True)
    try:
        server = ScorelineServer(("127.0.0.1", args.port), Handler)
    except OSError:
        server = ScorelineServer(("127.0.0.1", 0), Handler)
    actual_port = server.server_address[1]
    url = f"http://127.0.0.1:{actual_port}/{args.page.lstrip('/')}"
    print(f"scoreline → {url}")
    print(f"exports  → {EXPORTS}")
    if not args.no_open:
        threading.Timer(0.35, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        pass
    finally:
        with server.render_lock:
            unfinished = list(server.render_jobs.values())
            server.render_jobs.clear()
        for job in unfinished:
            process = job.get("process")
            if process and process.poll() is None:
                process.kill()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pass
            shutil.rmtree(job["directory"], ignore_errors=True)
        server.server_close()


if __name__ == "__main__":
    main()
