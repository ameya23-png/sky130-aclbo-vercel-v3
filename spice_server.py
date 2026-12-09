"""
spice_server.py — Local VS Code Bridge for Live SKY130 NGSPICE Execution
Start in VS Code Terminal:  python spice_server.py
Optional custom PDK path:   SKY130_LIB=/path/to/sky130.lib.spice python spice_server.py
"""
import json
import os
import re
import shutil
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer

HOST = "127.0.0.1"
PORT = 8765
PDK_LIB = os.environ.get(
    "SKY130_LIB",
    "/usr/share/pdk/sky130A/libs.tech/ngspice/sky130.lib.spice",
)


def parse_ngspice_output(output: str):
    def grab(name):
        m = re.search(rf"{name}\s*=\s*([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)", output)
        return float(m.group(1)) if m else None

    gain_db = grab("gain_db")
    gbw_hz = grab("gbw_hz")
    pm_deg = grab("pm_deg")
    pwr_mw = grab("pwr_mw")
    if None in (gain_db, gbw_hz, pm_deg, pwr_mw):
        return None

    gbw_mhz = gbw_hz / 1e6
    passed = (gain_db >= 60.0) and (gbw_mhz >= 50.0) and (pm_deg >= 60.0) and (pwr_mw <= 1.0)
    return {
        "gain_db": round(gain_db, 2),
        "gbw_mhz": round(gbw_mhz, 2),
        "pm_deg": round(pm_deg, 2),
        "power_mw": round(pwr_mw, 4),
        "passed": bool(passed),
    }


class NgspiceHandler(BaseHTTPRequestHandler):
    def _send_cors(self, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.end_headers()

    def do_OPTIONS(self):
        self._send_cors(204)

    def do_GET(self):
        if self.path == "/health":
            ng_path = shutil.which("ngspice")
            self._send_cors(200)
            self.wfile.write(json.dumps({
                "ok": True,
                "ngspice_found": bool(ng_path),
                "ngspice_path": ng_path or "",
                "pdk_found": os.path.exists(PDK_LIB),
                "pdk_path": PDK_LIB,
            }).encode("utf-8"))
        else:
            self._send_cors(404)
            self.wfile.write(b'{"error":"not found"}')

    def do_POST(self):
        if self.path != "/run-ngspice":
            self._send_cors(404)
            self.wfile.write(b'{"error":"not found"}')
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        netlist = body.get("netlist", "").replace("__SKY130_LIB__", PDK_LIB)

        ng_path = shutil.which("ngspice")
        if not ng_path:
            self._send_cors(200)
            self.wfile.write(json.dumps({
                "mode": "bridge_no_binary",
                "error": "ngspice executable not found in PATH. Install ngspice or add it to PATH.",
            }).encode("utf-8"))
            return

        if not os.path.exists(PDK_LIB):
            self._send_cors(200)
            self.wfile.write(json.dumps({
                "mode": "bridge_no_pdk",
                "error": f"SKY130 PDK not found at {PDK_LIB}. Set SKY130_LIB env var.",
            }).encode("utf-8"))
            return

        cir_path = None
        try:
            with tempfile.NamedTemporaryFile("w", suffix=".cir", delete=False, encoding="utf-8") as tf:
                tf.write(netlist)
                cir_path = tf.name

            proc = subprocess.run(
                [ng_path, "-b", cir_path],
                capture_output=True,
                text=True,
                timeout=30,
                check=False,
            )
            combined = (proc.stdout or "") + "\n" + (proc.stderr or "")
            self._send_cors(200)
            self.wfile.write(json.dumps({
                "mode": "live_ngspice",
                "returncode": proc.returncode,
                "parsed": parse_ngspice_output(combined),
                "stdout": combined.strip(),
            }).encode("utf-8"))
        except subprocess.TimeoutExpired:
            self._send_cors(200)
            self.wfile.write(json.dumps({
                "mode": "timeout",
                "error": "ngspice timed out after 30 seconds.",
            }).encode("utf-8"))
        finally:
            if cir_path and os.path.exists(cir_path):
                os.remove(cir_path)


if __name__ == "__main__":
    print(f"NGSPICE Local Bridge listening on http://{HOST}:{PORT}")
    print(f"ngspice binary: {shutil.which('ngspice') or 'NOT FOUND'}")
    print(f"SKY130 PDK lib: {PDK_LIB} ({'FOUND' if os.path.exists(PDK_LIB) else 'NOT FOUND'})")
    HTTPServer((HOST, PORT), NgspiceHandler).serve_forever()