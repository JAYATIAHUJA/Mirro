from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from threading import BoundedSemaphore
import json

from faster_whisper import WhisperModel


model = WhisperModel("tiny", device="cpu", compute_type="int8", cpu_threads=4)
slot = BoundedSemaphore(1)
MAX_AUDIO = 2 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, body):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/transcribe":
            return self.respond(404, b"{}")
        try:
            size = int(self.headers.get("Content-Length", 0))
        except ValueError:
            size = 0
        if not 12 <= size <= MAX_AUDIO:
            return self.respond(400, b"{}")
        if not slot.acquire(blocking=False):
            return self.respond(429, b"{}")
        try:
            self.connection.settimeout(10)
            data = self.rfile.read(size)
            if len(data) != size:
                return self.respond(400, b"{}")
            segments, info = model.transcribe(BytesIO(data), beam_size=1, vad_filter=True)
            if info.duration > 35:
                return self.respond(400, b"{}")
            text = " ".join(segment.text.strip() for segment in segments).strip()[:1900]
        except Exception:
            return self.respond(422, b"{}")
        finally:
            slot.release()
        self.respond(200, json.dumps({"text": text}).encode())


ThreadingHTTPServer(("0.0.0.0", 8090), Handler).serve_forever()
