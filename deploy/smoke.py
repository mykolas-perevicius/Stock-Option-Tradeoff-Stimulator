"""Run with python3 deploy/smoke.py https://app.example.com (direct origin)."""
import json
import re
import sys
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import urlopen

rules = json.loads((Path(__file__).resolve().parents[1] / "vercel.json").read_text())
base = sys.argv[1].rstrip("/")


def check(path, expected=200):
    try:
        response = urlopen(base + path, timeout=10)
    except HTTPError as error:
        response = error
    with response:
        print(response.status, path)
        assert response.status == expected, path
        for rule in rules["headers"]:
            if re.fullmatch(rule["source"], path):
                for header in rule["headers"]:
                    key = header["key"]
                    assert response.headers.get(key) == header["value"], (path, key)
        return response.read()


home = check("/")
assert b'<div id="root">' in home
assert check("/deep/link") == home
asset = re.search(rb'src="(/assets/[^"]+\.js)"', home).group(1).decode()
assert check(asset) != home
for path in ("robots.txt", "sitemap.xml", "favicon.svg", "apple-touch-icon.png", "og-image.png"):
    assert check("/" + path) != home
for path in ("/assets/missing.js", "/api/missing", "/favicon-missing"):
    check(path, 404)
assert json.loads(check("/api/prices/health"))["status"] == "healthy"
assert json.loads(check("/api/ai-interpret", 405))["error"] == "Method not allowed"
