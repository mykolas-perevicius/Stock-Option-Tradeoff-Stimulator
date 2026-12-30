"""Manage the kit's gateway. State changes share the release scripts' lock."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import ssl
import subprocess
from string import Template
import sys
import time

ROOT = Path(__file__).resolve().parent
SITES = ROOT / "sites"
STATE = ROOT / "state"
EDGE = ["docker", "compose", "-f", "edge.yaml"]
EXEC = EDGE + ["exec", "-T", "gateway"]
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"


def run(*args, data=None, quiet=False):
    return subprocess.run(args, input=data, text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL if quiet else None,
                          check=True).stdout.strip()


def check_host(name):
    if len(name) > 253 or not re.fullmatch(rf"(?:{LABEL}\.)+[a-z][a-z0-9-]*", name) or not all(
            re.fullmatch(LABEL, part) for part in name.split(".")):
        raise ValueError("Expected a lowercase DNS hostname")


def primary():
    return run(*EXEC, "printenv", "SITE_HOST")


def reload_gateway():
    for command in ("validate", "reload"):
        result = subprocess.run([*EXEC, "caddy", command, "--config", "/etc/caddy/Caddyfile"],
                                capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(result.stderr.strip() or "Gateway reload failed")


def port():
    return int(run(*EDGE, "port", "gateway", "443").splitlines()[0].rsplit(":", 1)[1])


def probe(name, https_port, path="/"):
    # Inspect the certificate served by this machine, even during local CA tests.
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    with socket.create_connection(("127.0.0.1", https_port), 3) as sock:
        with context.wrap_socket(sock, server_hostname=name) as tls:
            cert = ssl.DER_cert_to_PEM_cert(tls.getpeercert(True))
            tls.sendall(f"GET {path} HTTP/1.1\r\nHost: {name}\r\nConnection: close\r\n\r\n".encode())
            code = int(tls.makefile("rb").readline(1024).split()[1])
    end = run("openssl", "x509", "-enddate", "-noout", data=cert).split("=", 1)[1]
    return code, (ssl.cert_time_to_seconds(end) - time.time()) / 86400


def healthy(name, path="/", attempts=12):
    p = port()
    for _ in range(attempts):
        try:
            code, days = probe(name, p, path)
            if 200 <= code < 400 and days > 0:
                return
        except (OSError, IndexError, ValueError):
            pass
        time.sleep(1)
    raise RuntimeError(f"{name}{path} failed HTTPS health check")


def launch(spec, image):
    name = "kit-" + secrets.token_hex(8)
    run("docker", "run", "-d", "--name", name, "--network", "shared-edge",
        "--restart", "unless-stopped", "--memory", "96m", "--pids-limit", "128",
        "--security-opt", "no-new-privileges", "--log-opt", "max-size=5m",
        "--log-opt", "max-file=3", "--log-driver", "json-file", image)
    spec["container"] = name
    spec["id"] = run("docker", "inspect", "-f", "{{.Image}}", name)
    for _ in range(12):
        try:
            run(*EXEC, "wget", "-Y", "off", "-T", "3", "-qO", "/dev/null",
                f"http://{name}:{spec['port']}/", quiet=True)
            return
        except subprocess.CalledProcessError:
            time.sleep(1)
    raise RuntimeError("Candidate failed internal HTTP check")


def discard(spec):
    name = spec.get("container")
    if name:
        if not re.fullmatch(r"kit-[0-9a-f]{16}", name):
            raise ValueError("Refusing to remove an unmanaged container")
        if run("docker", "ps", "-aq", "--filter", f"name=^/{name}$"):
            run("docker", "rm", "-f", name)


def publish(host, spec, image=None, previous=None):
    folder = SITES / host
    route = SITES / (host + ".caddy")
    old = route.read_bytes() if route.exists() else None
    tmp = SITES / (host + ".pending")
    try:
        if image:
            launch(spec, image)
            action = f"reverse_proxy {spec['container']}:{spec['port']}"
        else:
            camera = "(self)" if spec.get("camera") else "()"
            action = (f"root * /etc/caddy/sites/{host}/public\n"
                      f' header Permissions-Policy "camera={camera}, microphone=()"\n'
                      ' header Cache-Control "no-cache"\n'
                      ' header X-Content-Type-Options nosniff\n'
                      ' header /*.wasm Content-Type application/wasm\n'
                      ' encode zstd gzip\n file_server')
        tmp.write_text(f"{host} {{\n {action}\n}}\n")
        tmp.replace(route)
        reload_gateway()
        healthy(host, attempts=60 if not previous else 10)
        tmp.write_text(json.dumps(spec))
        tmp.replace(folder / "site.json")
    except BaseException:
        if old is None:
            route.unlink(missing_ok=True)
        else:
            route.write_bytes(old)
        try:
            reload_gateway()
        finally:
            if image:
                discard(spec)
        raise
    if previous:
        discard(previous)


def add(args):
    host = args.host
    folder = SITES / host
    if host == primary() or (SITES / (host + ".caddy")).exists() or folder.exists():
        raise ValueError("Site already exists")
    if args.static:
        src = args.static.resolve(strict=True)
        if (not (src / "index.html").is_file() or src in folder.parents
                or ROOT in src.parents or src == ROOT
                or any(p.name in {".git", ".env", ".ssh"} or p.is_symlink()
                       or not (p.is_dir() or p.is_file()) for p in src.rglob("*"))):
            raise ValueError("Use a standalone static directory with index.html and no links or special files")
    elif not (args.port and 1 <= args.port <= 65535 and
              re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._/@:-]*", args.image)):
        raise ValueError("Expected an image and a valid HTTP port")
    folder.mkdir()
    try:
        if args.static:
            shutil.copytree(src, folder / "public")
            publish(host, {"camera": args.camera})
        else:
            publish(host, {"image": args.image, "port": args.port}, args.image)
    except BaseException:
        shutil.rmtree(folder)
        raise


def remove(host):
    folder = SITES / host
    spec = json.loads((folder / "site.json").read_text())
    route = SITES / (host + ".caddy")
    hidden = route.with_suffix(".removing")
    route.replace(hidden)
    try:
        reload_gateway()
    except BaseException:
        hidden.replace(route)
        reload_gateway()
        raise
    discard(spec)
    hidden.unlink()
    shutil.rmtree(folder)


def update_images(offline=False, restore=False):
    failures = []
    for path in sorted(SITES.glob("*/site.json")):
        old = json.loads(path.read_text())
        if not old.get("image"):
            continue
        name = path.parent.name
        check_host(name)
        try:
            image = old["image"]
            if not offline:
                run("docker", "pull", image)
            if not restore and run("docker", "image", "inspect", "-f", "{{.Id}}", image) == old["id"]:
                healthy(name)
                continue
            publish(name, {"image": image, "port": old["port"]}, image, None if restore else old)
        except Exception as error:
            print(name, error, file=sys.stderr)
            failures.append(name)
    if failures:
        raise RuntimeError("Could not replace " + ", ".join(failures))


def status():
    mem = {k: int(v.split()[0]) for k, v in
           (line.split(":") for line in Path("/proc/meminfo").read_text().splitlines())}
    disk = shutil.disk_usage(ROOT)
    print(f"RAM used {(mem['MemTotal']-mem['MemAvailable'])//1024}/{mem['MemTotal']//1024} MiB"
          f"   disk free {disk.free/2**30:.1f}/{disk.total/2**30:.1f} GiB")
    stamp = STATE / "last-backup"
    print("Last verified remote backup:", stamp.read_text().strip() if stamp.exists() else "none")
    try:
        main_host, p = primary(), port()
        config = json.loads(run(*EXEC, "wget", "-Y", "off", "-qO-", "http://127.0.0.1:2019/config/", quiet=True))
        names = {host for server in config["apps"]["http"]["servers"].values()
                 for route in server.get("routes", []) for match in route.get("match", [])
                 for host in match.get("host", [])}
    except (subprocess.CalledProcessError, ValueError, IndexError, KeyError):
        main_host = json.loads(run(*EDGE, "config", "--format", "json"))["services"]["gateway"]["environment"]["SITE_HOST"]
        names, p = set(), 443
    names.update([main_host, *(f.parent.name for f in SITES.glob("*/site.json"))])
    print(f"{'Site':38} HTTP    Cert days left")
    for name in sorted(names):
        try:
            code, days = probe(name, p)
            print(f"{name:38} {code}     {days:.2f}")
        except (OSError, ValueError, IndexError, subprocess.CalledProcessError):
            print(f"{name:38} DOWN    ?")


def render_index(host):
    # Only include kit-managed sites. Manual routes may be private.
    names = {primary()}
    for file in SITES.glob("*/site.json"):
        if not json.loads(file.read_text()).get("index"):
            names.add(file.parent.name)
    rows, online = [], 0
    https_port = port()
    suffix = "" if https_port == 443 else f":{https_port}"
    for name in sorted(names - {host}):
        if name != "localhost":
            check_host(name)
        try:
            code, days = probe(name, https_port)
            up = 200 <= code < 400 and days > 0
        except (OSError, ValueError, IndexError, subprocess.CalledProcessError):
            up = False
        online += up
        label = "Online" if up else "Check"
        style = "" if up else ' class="down"'
        rows.append(f'<li><a href="https://{name}{suffix}/"><strong>{name}</strong>'
                    f'<span{style}>{label} ↗</span></a></li>')
    now = time.gmtime()
    page = Template((ROOT / "index.template.html").read_text()).substitute(
        online=online, total=len(rows), rows="\n".join(rows),
        iso=time.strftime("%Y-%m-%dT%H:%M:%SZ", now), when=time.strftime("%d %b %Y, %H:%M", now))
    target = SITES / host / "public" / "index.html"
    temp = target.with_suffix(".pending")
    temp.write_text(page)
    temp.replace(target)


def directory(host):
    if host is None:
        for file in SITES.glob("*/site.json"):
            if json.loads(file.read_text()).get("index"):
                render_index(file.parent.name)
        return
    check_host(host)
    folder = SITES / host
    if host == primary() or folder.exists() or (SITES / (host + ".caddy")).exists():
        raise ValueError("Site already exists")
    folder.mkdir()
    try:
        (folder / "public").mkdir()
        render_index(host)
        publish(host, {"index": True})
    except BaseException:
        shutil.rmtree(folder)
        raise
    print(f"Serving https://{host}")


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="action", required=True)
    a = sub.add_parser("add-site")
    a.add_argument("host")
    group = a.add_mutually_exclusive_group(required=True)
    group.add_argument("--static", type=Path)
    group.add_argument("--image")
    a.add_argument("--port", type=int)
    a.add_argument("--camera", action="store_true")
    sub.add_parser("remove-site").add_argument("host")
    sub.add_parser("status")
    index = sub.add_parser("site-index").add_mutually_exclusive_group(required=True)
    index.add_argument("host", nargs="?")
    index.add_argument("--refresh", action="store_true")
    sub.add_parser("restore-sites")
    sub.add_parser("refresh").add_argument("--offline", action="store_true")
    sub.add_parser("check")
    sub.add_parser("check-all")
    args = parser.parse_args()
    if getattr(args, "static", None):
        args.static = args.static.resolve()
        if args.port is not None:
            parser.error("--port requires --image")
    if getattr(args, "camera", False) and not args.static:
        parser.error("--camera requires --static")
    os.chdir(ROOT)
    os.umask(0o077)
    if args.action == "status":
        return status()
    if args.action in ("check", "check-all"):
        healthy(primary())
        healthy(primary(), "/api/prices/health")
        if args.action == "check-all":
            for site in SITES.glob("*/site.json"):
                healthy(site.parent.name)
        return
    if args.action != "refresh":
        lock = (STATE / "lock").open("a")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if args.action == "site-index":
        return directory(args.host)
    if args.action in ("refresh", "restore-sites"):
        return update_images(getattr(args, "offline", False), args.action == "restore-sites")
    check_host(args.host)
    if args.action == "add-site":
        add(args)
        print(f"Serving https://{args.host}")
    else:
        remove(args.host)
        print(f"Removed {args.host}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
