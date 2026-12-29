"""Local-only browser checks for the example names in PROJECTS.md."""
import argparse
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=443)
parser.add_argument("--chromium", default="/usr/bin/chromium")
args = parser.parse_args()
sites = {
    "learn": "CodeBridge",
    "count": "Approximate counting",
    "eq": "EQ",
    "digits": "Draw a digit",
    "life": "Game of Life",
    "dialog": "Dioxus Dialog Editor",
    "estate": "Estate Studio",
    "projects": "Projects",
}


def local_only(route):
    host = urlsplit(route.request.url).hostname
    if host == "localhost" or (host and host.endswith(".localhost")):
        route.continue_()
    else:
        route.abort()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium, headless=True,
                                        args=["--no-proxy-server", "--enable-unsafe-swiftshader"])
    failures = []
    for name, label in sites.items():
        context = browser.new_context(ignore_https_errors=True, service_workers="block",
                                      viewport={"width": 390, "height": 844})
        context.route("**/*", local_only)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        page.on("response", lambda r: errors.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        try:
            result = page.goto(f"https://{name}.localhost:{args.port}/", wait_until="domcontentloaded")
            assert result.status == 200
            if name == "learn":
                page.wait_for_url("**/Education_Playground/")
            page.wait_for_timeout(1200)
            body = page.locator("body").inner_text()
            print(name, page.title(), repr(body[:70]), errors[:5])
            assert label.lower() in body.lower(), label
            assert not errors
            if name == "dialog":
                assert page.locator("#main button").count() > 0
            if name == "life":
                assert "camera=(self)" in result.headers["permissions-policy"]
                assert page.locator("canvas").count() > 0
            if name == "projects":
                assert page.locator("li a").count() == 8
                for link in page.locator("li a").all():
                    assert urlsplit(link.get_attribute("href")).port in ({None, 443} if args.port == 443 else {args.port})
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        except Exception as exc:
            failures.append((name, str(exc)[:160]))
        finally:
            context.close()
    browser.close()
    if failures:
        raise SystemExit(str(failures))
