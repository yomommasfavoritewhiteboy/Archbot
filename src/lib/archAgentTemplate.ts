export interface AgentConfigInput {
  listenHost: string;
  listenPort: number;
  ollamaUrl: string;
  pairingToken: string;
  allowElevated: boolean;
  transportMode: 'ssh-tunnel' | 'wss-tls';
  tlsCertPath?: string;
  tlsKeyPath?: string;
}

export function generateArchDaemonPython(config: AgentConfigInput): string {
  const isTunnelOnly = config.transportMode === 'ssh-tunnel';
  const host = isTunnelOnly ? '127.0.0.1' : (config.listenHost.trim() || '0.0.0.0');
  const port = Number.isFinite(config.listenPort) ? config.listenPort : 8765;
  const ollamaUrl = config.ollamaUrl.trim() || 'http://127.0.0.1:11434';
  const tokenPlaceholder = config.pairingToken.trim() || 'CHANGE_ME_PAIRING_TOKEN';
  const certPath = config.tlsCertPath?.trim() || '~/.config/archpulse/cert.pem';
  const keyPath = config.tlsKeyPath?.trim() || '~/.config/archpulse/key.pem';

  return `#!/usr/bin/env python3
"""
ArchPulse Encrypted Desktop Bridge (Arch Linux + Ollama + ydotool Needle Engine)
Security:
  - ${isTunnelOnly ? 'SSH Tunnel Mode: bound strictly to 127.0.0.1 (unreachable from LAN)' : 'Encrypted WSS Mode: TLS 1.3 WebSocket using SSLContext'}
  - HMAC-SHA256 signed command envelopes with 60s anti-replay nonce cache

Install on Arch Linux:
  sudo pacman -S --needed python python-websockets lm_sensors ydotool openssh
  systemctl --user enable --now ydotool
${isTunnelOnly ? '' : `  mkdir -p ~/.config/archpulse && openssl req -x509 -newkey rsa:4096 -keyout ${keyPath} -out ${certPath} -days 365 -nodes -subj "/CN=archpulse.local"\n`}
Run:
  ARCHPULSE_TOKEN="${tokenPlaceholder}" python3 archpulse_daemon.py
"""
import argparse
import asyncio
import hashlib
import hmac
import json
import os
import shutil
import ssl
import subprocess
import sys
import time
import urllib.request
import websockets

LISTEN_HOST = os.environ.get("ARCHPULSE_HOST", "${host}")
LISTEN_PORT = int(os.environ.get("ARCHPULSE_PORT", "${port}"))
OLLAMA_URL = os.environ.get("OLLAMA_URL", "${ollamaUrl}").rstrip("/")
PAIRING_TOKEN = os.environ.get("ARCHPULSE_TOKEN", "${tokenPlaceholder}")
ALLOW_ELEVATED = ${config.allowElevated ? 'True' : 'False'}
USE_TLS = ${isTunnelOnly ? 'False' : 'True'}
TLS_CERT = os.path.expanduser("${certPath}")
TLS_KEY = os.path.expanduser("${keyPath}")

SEEN_NONCES = {}
drop_task = None
drop_running = False
needle_mode = False


def normalize_envelope(msg: dict) -> dict:
    if msg.get("v") == 2:
        return {
            "id": msg.get("id", ""),
            "timestamp": msg.get("ts", 0),
            "nonce": msg.get("n", ""),
            "action": msg.get("act", ""),
            "payload": msg.get("p", {}),
            "signature": msg.get("sig", ""),
        }
    return msg


def verify_envelope(raw_msg: dict) -> tuple[bool, str, dict]:
    msg = normalize_envelope(raw_msg)
    now = int(time.time())
    ts = int(msg.get("timestamp", 0))
    nonce = str(msg.get("nonce", ""))
    msg_id = str(msg.get("id", ""))
    action = str(msg.get("action", ""))
    payload = msg.get("payload", {})
    signature = str(msg.get("signature", ""))

    if abs(now - ts) > 60:
        return False, "Timestamp outside 60s window", msg
    if not nonce or nonce in SEEN_NONCES:
        return False, "Duplicate or missing nonce", msg

    # Prune expired nonces
    for k in list(SEEN_NONCES.keys()):
        if now - SEEN_NONCES[k] > 90:
            del SEEN_NONCES[k]
    SEEN_NONCES[nonce] = now

    canonical = f"{msg_id}|{ts}|{nonce}|{action}|{json.dumps(payload, separators=(',', ':'))}"
    expected = hmac.new(PAIRING_TOKEN.encode("utf-8"), canonical.encode("utf-8"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        return False, "HMAC-SHA256 signature mismatch", msg
    return True, "ok", msg


def read_sensors():
    temps = {"cpuTempC": 0.0, "gpuTempC": 0.0, "nvmeTempC": 0.0, "fanRpm": 0}
    if shutil.which("sensors"):
        try:
            out = subprocess.check_output(["sensors", "-j"], text=True, timeout=2)
            data = json.loads(out)
            for chip, entries in data.items():
                if not isinstance(entries, dict):
                    continue
                for label, vals in entries.items():
                    if not isinstance(vals, dict):
                        continue
                    for k, v in vals.items():
                        if "temp" in k and "input" in k and isinstance(v, (int, float)):
                            if "tctl" in label.lower() or "package" in label.lower() or "k10temp" in chip.lower():
                                temps["cpuTempC"] = round(float(v), 1)
                            elif "nvme" in chip.lower():
                                temps["nvmeTempC"] = round(float(v), 1)
                        if "fan" in k and "input" in k and isinstance(v, (int, float)) and v > 0:
                            temps["fanRpm"] = int(v)
        except Exception:
            pass
    if shutil.which("nvidia-smi"):
        try:
            gpu = subprocess.check_output(
                ["nvidia-smi", "--query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
                text=True,
                timeout=2,
            ).strip().split(",")
            if len(gpu) >= 4:
                temps["gpuTempC"] = float(gpu[0].strip())
                temps["gpuUtilPercent"] = float(gpu[1].strip())
                temps["vramUsedMb"] = int(float(gpu[2].strip()))
                temps["vramTotalMb"] = int(float(gpu[3].strip()))
        except Exception:
            pass
    return temps


def query_ollama(model: str, prompt: str):
    payload = json.dumps({
        "model": model,
        "messages": [
            {"role": "system", "content": "You are the local Arch Linux desktop AI connected via ArchPulse. Respond concisely with exact Arch commands when requested."},
            {"role": "user", "content": prompt},
        ],
        "stream": False,
    }).encode("utf-8")
    req = urllib.request.Request(
        f"{OLLAMA_URL}/api/chat",
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
        return data.get("message", {}).get("content", "")


async def run_command(send_fn, msg_id: str, cmd: str, approved: bool = False):
    if not cmd.strip():
        return {"exitCode": 1, "stdout": "", "stderr": "Empty command"}
    lower = cmd.strip().lower()
    is_elevated = any(tok in lower for tok in ("sudo ", "doas ", "pkexec ", "pacman -s", "systemctl restart"))
    if is_elevated:
        if not ALLOW_ELEVATED:
            return {"exitCode": 126, "stdout": "", "stderr": "Elevated commands disabled by ArchPulse policy."}
        if not approved:
            return {"exitCode": 126, "stdout": "", "stderr": "Permission required: elevated command was not explicitly approved."}
    proc = await asyncio.create_subprocess_exec(
        "/bin/bash",
        "-lc",
        cmd,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout_lines = []
    stderr_lines = []

    async def pump(stream, target_list, stream_name):
        while True:
            line = await stream.readline()
            if not line:
                break
            text = line.decode("utf-8", errors="replace")
            target_list.append(text)
            await send_fn({
                "type": "exec_chunk",
                "id": msg_id,
                "stream": stream_name,
                "text": text,
            })

    try:
        await asyncio.wait_for(
            asyncio.gather(
                pump(proc.stdout, stdout_lines, "stdout"),
                pump(proc.stderr, stderr_lines, "stderr"),
                proc.wait(),
            ),
            timeout=600,
        )
    except asyncio.TimeoutError:
        proc.kill()
        return {"exitCode": 124, "stdout": "".join(stdout_lines), "stderr": "Command timed out after 600s"}
    return {
        "exitCode": proc.returncode,
        "stdout": "".join(stdout_lines),
        "stderr": "".join(stderr_lines),
    }


async def drop_loop(send_fn, interval_ms: int, is_needle: bool):
    global drop_running
    delay = max(0.004 if is_needle else 0.08, interval_ms / 1000.0)
    cycle = 0
    while drop_running:
        cycle += 1
        if shutil.which("ydotool"):
            sub_delay = "1" if is_needle else "25"
            await asyncio.create_subprocess_exec(
                "ydotool", "click", "--next-delay", sub_delay, "0xC0",
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
        await send_fn({
            "type": "drop_tick",
            "cycle": cycle,
            "needle": is_needle,
            "timestamp": time.time(),
        })
        await asyncio.sleep(delay)


async def dispatch_frame(raw: str, send_fn):
    global drop_task, drop_running, needle_mode
    try:
        raw_msg = json.loads(raw)
    except json.JSONDecodeError:
        return

    ok, reason, msg = verify_envelope(raw_msg)
    if not ok:
        await send_fn({"type": "error", "message": f"Auth failed: {reason}"})
        return

    action = msg.get("action")
    payload = msg.get("payload", {})
    if action == "ping":
        await send_fn({"type": "pong", "sensors": read_sensors()})
    elif action == "exec":
        res = await run_command(send_fn, str(msg.get("id", "")), str(payload.get("command", "")), bool(payload.get("approved", False)))
        await send_fn({"type": "exec_result", "id": msg.get("id"), **res})
    elif action == "ollama_chat":
        try:
            reply = await asyncio.to_thread(query_ollama, payload.get("model", "qwen2.5-coder:7b"), payload.get("prompt", ""))
            await send_fn({"type": "ollama_reply", "id": msg.get("id"), "reply": reply})
        except Exception as exc:
            await send_fn({"type": "ollama_error", "id": msg.get("id"), "error": str(exc)})
    elif action == "drop_start":
        drop_running = True
        needle_mode = bool(payload.get("needle", False))
        interval_ms = int(payload.get("intervalMs", 16 if needle_mode else 180))
        if drop_task and not drop_task.done():
            drop_task.cancel()
        drop_task = asyncio.create_task(drop_loop(send_fn, interval_ms, needle_mode))
        await send_fn({"type": "drop_state", "running": True, "needle": needle_mode})
    elif action == "drop_stop":
        drop_running = False
        if drop_task and not drop_task.done():
            drop_task.cancel()
        await send_fn({"type": "drop_state", "running": False, "needle": needle_mode})


async def handle_client(ws):
    async def send_ws(obj: dict):
        await ws.send(json.dumps(obj, separators=(",", ":")))

    async for raw in ws:
        await dispatch_frame(raw, send_ws)


async def run_stdio_ndjson():
    """Zero-port NDJSON transport over SSH stdin/stdout (ssh -T user@arch ... --stdio)."""
    async def send_stdout(obj: dict):
        sys.stdout.write(json.dumps(obj, separators=(",", ":")) + "\\n")
        sys.stdout.flush()

    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader()
    protocol = asyncio.StreamReaderProtocol(reader)
    await loop.connect_read_pipe(lambda: protocol, sys.stdin)

    while True:
        line = await reader.readline()
        if not line:
            break
        text = line.decode("utf-8", errors="replace").strip()
        if text:
            await dispatch_frame(text, send_stdout)


async def main():
    parser = argparse.ArgumentParser(description="ArchPulse Desktop Bridge")
    parser.add_argument("--stdio", action="store_true", help="Run zero-port NDJSON mode over SSH stdio")
    args = parser.parse_args()

    if args.stdio:
        await run_stdio_ndjson()
        return

    ssl_ctx = None
    proto = "ws"
    if USE_TLS:
        ssl_ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ssl_ctx.load_cert_chain(TLS_CERT, TLS_KEY)
        proto = "wss"
    print(f"ArchPulse encrypted bridge listening on {proto}://{LISTEN_HOST}:{LISTEN_PORT} -> Ollama {OLLAMA_URL}")
    async with websockets.serve(handle_client, LISTEN_HOST, LISTEN_PORT, ssl=ssl_ctx):
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
`;
}

export function generateSystemdService(pairingToken: string): string {
  const token = pairingToken.trim() || 'CHANGE_ME_PAIRING_TOKEN';
  return `[Unit]
Description=ArchPulse Encrypted Phone-to-Arch Desktop & Ollama Bridge
After=network-online.target ollama.service ydotool.service

[Service]
Type=simple
Environment="ARCHPULSE_TOKEN=${token}"
Environment="OLLAMA_URL=http://127.0.0.1:11434"
ExecStart=/usr/bin/python3 %h/.local/bin/archpulse_daemon.py
Restart=on-failure
RestartSec=3
Nice=-5
IOSchedulingClass=best-effort
MemoryMax=64M

[Install]
WantedBy=default.target
`;
}
