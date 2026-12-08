#!/usr/bin/env python3
"""Read-only pre-flight doctor checking worktree ports, API/PWA HTTP health, and Kiota parity."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]


def resolve_ports(root: Path) -> tuple[int, int, str]:
    meta_file = root / ".task/swarm-worktree.json"
    if meta_file.is_file():
        try:
            saved = json.loads(meta_file.read_text(encoding="utf-8"))
            pwa_port = int(os.environ.get("WFS_PWA_PORT", saved.get("pwa_port", 3000)))
            api_port = int(os.environ.get("WFS_API_PORT", saved.get("api_port", 9001)))
            return pwa_port, api_port, str(saved.get("name", "worktree"))
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            pass
    return (
        int(os.environ.get("WFS_PWA_PORT", "3000")),
        int(os.environ.get("WFS_API_PORT", "9001")),
        "default",
    )


def port_listening(port: int, host: str = "127.0.0.1") -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex((host, port)) == 0


def http_status(url: str) -> int | None:
    try:
        with urllib.request.urlopen(url, timeout=1.5) as resp:
            return resp.status
    except urllib.error.HTTPError as exc:
        return exc.code
    except (OSError, urllib.error.URLError, TimeoutError):
        return None


def check_kiota_parity(root: Path) -> str:
    res = subprocess.run(
        [sys.executable, "-B", "scripts/agent/kiota_client.py", "check"],
        cwd=root,
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode == 0:
        return "passed"
    return "blocked" if res.returncode == 2 else "failed"


def run_doctor(root: Path) -> dict[str, object]:
    pwa_port, api_port, source = resolve_ports(root)
    pwa_up = port_listening(pwa_port)
    api_up = port_listening(api_port)
    pwa_http = http_status(f"http://127.0.0.1:{pwa_port}/api/health") if pwa_up else None
    api_http = http_status(f"http://127.0.0.1:{api_port}/api/health") if api_up else None
    kiota = check_kiota_parity(root)
    return {
        "worktree": source,
        "pwa": {"port": pwa_port, "listening": pwa_up, "health_status": pwa_http},
        "api": {"port": api_port, "listening": api_up, "health_status": api_http},
        "kiota_parity": kiota,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT)
    parser.add_argument("--format", choices=("text", "json"), default="text")
    args = parser.parse_args(argv)
    report = run_doctor(args.root.resolve())
    if args.format == "json":
        print(json.dumps(report, indent=2))
    else:
        pwa = report["pwa"]
        api = report["api"]
        print(f"Doctor ({report['worktree']}):")
        print(f"  PWA :{pwa['port']} listening={pwa['listening']} health={pwa['health_status']}")
        print(f"  API :{api['port']} listening={api['listening']} health={api['health_status']}")
        print(f"  Kiota parity: {report['kiota_parity']}")
    return 1 if report["kiota_parity"] == "failed" else 0


if __name__ == "__main__":
    raise SystemExit(main())
