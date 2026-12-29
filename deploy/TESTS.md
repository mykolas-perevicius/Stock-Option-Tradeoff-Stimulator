# Local verification

These results describe disposable local fixtures. No public DNS, production APIs, customer data or remote infrastructure were used.

## Simulator plus five real projects under 2 GiB

The second workload ran the built Vite site, Node AI adapter, FastAPI and TLS gateway with Count Lab, EQ Lab, Digit Lab, Estate Studio and Dialog Editor. Each extra project used its actual static output. The guest booted Debian with two emulated CPUs, 2,048 MiB RAM, no swap and no external NIC. The workspace's rootless Docker daemon cannot enforce memory limits. QEMU enforced the guest limit. Inside it, runc launched exported Docker filesystems in separate containers sharing loopback. The guest also ran the client, backup and image switch.

| Measurement | Result |
|---|---:|
| Simultaneous clients | 8 |
| Requests matching expected responses | 1,755 of 1,755 |
| Duration | 47.065 s |
| Throughput | 37.29 requests/s |
| Median / p95 latency | 162 / 481 ms |
| MemTotal / minimum MemAvailable | 2,024,336 / 1,520,760 KiB |
| Highest sampled total minus available | 492 MiB |
| Backup and update overlap | 28.08 s |

The [Go client](tests/mixed/traffic.go) made 189 simulator page requests, 179 FastAPI health requests, 189 AI method checks and 1,198 other homepage requests. The AI GET was expected to return 405. Other requests expected 200. Each client used a local TLS hostname and checked a response marker. No market or inference service was called. The client ran until the guest touched /finished after both operations. Memory samples were taken every 250 ms, so shorter spikes may be missed.

At guest uptime 94.22 s Restic began an encrypted local snapshot. At 94.68 s the replacement web image started. The original site ran on Caddy 2.10.2 with the built assets. The replacement used the simulator web image with Caddy 2.11.9 on a second loopback port. After readiness the gateway switched upstream, checked the public price route and retired the old container. Backup ended at 122.76 s and replacement at 132.99 s. The later restore verified all 80 files (7.388 MiB). A preliminary run checked the candidate too early and stopped. The reported run waited for readiness.

This was an overlapping runtime stress test using prepared images. The production scripts intentionally serialize maintenance with a lock. Their scheduled tests used Docker separately. The guest measurement excludes Docker daemon overhead, builds, registry downloads and off-site bandwidth. Do not interpret this as a guarantee for a particular VPS or six backend-heavy applications.

## Recovery and scheduling

- **Timeout.** A fresh SSH key login applied hardening to an isolated Debian systemd guest. No confirmation or manual undo was issued. The five-minute timer ran the undo service. UFW was inactive and the temporary SSH and APT overrides were absent. A new key connection returned UID 0 through sudo.
- **Reboot.** In a second VM with a persistent ext4 disk, the test rebooted eight seconds after arming and inspecting the timer. The boot ID changed. The recovery service completed, the same three settings reverted and a new SSH key login succeeded with sudo. Both checks used guest loopback. Provider network paths and console access still need testing.
- **Cron.** Supercronic read the kit's job commands with test times substituted. At 21:06 UTC the backup ran against local Moto S3 and verified its restore. At 21:07 the Tuesday update ran with --offline using locally available images. Cron recorded successful exits at 21:06:10 and 21:07:36. The directory refresh fired at 21:12 and updated its timestamp at 21:12:01. This exercised timer dispatch, the commands and health checks without waiting for production hours or promoting remote images.
- **Browsers.** Fresh clones, local builds and all seven add-site commands are documented in [PROJECTS.md](PROJECTS.md). Headless Chromium 156 opened every project plus the directory at 390 × 844. Each passed its rendered-content checks. The Wasm editor displayed seven nodes, and the directory showed eight online with no horizontal overflow. The test blocks external requests. Optional camera inference, real camera permission, third-party links and full interaction flows were outside this check.

To repeat the browser checks on a disposable localhost deployment, follow the project recipes, create the directory and install Python Playwright and Chromium. Run `python3 deploy/tests/projects.py --port 18443` from the kit checkout, substituting the published TLS port. Use only the eight expected sites and the directory. The test accepts local certificates.

## Earlier six-site static load test

The workspace Docker daemon reported no cgroup driver. To make the limit real, QEMU ran inside a disposable Caddy container with 2 GiB guest RAM, two emulated CPUs, no swap and no external network interface. A Linux guest ran Caddy 2.11.9 as a TLS gateway plus six Caddy file servers, each in its own PID and mount namespaces. The load generator also ran inside the guest.

| Measurement | Observed |
|---|---:|
| Concurrent clients | 12 |
| Requests per hostname | 100 |
| Correct HTTP 200 responses | 600 of 600 |
| Elapsed | 5.969 s |
| Throughput | 100.52 requests/s |
| Median latency | 97.330 ms |
| 95th percentile latency | 163.548 ms |
| Guest MemTotal | 2,024,348 KiB |
| Minimum sampled MemAvailable | 1,718,796 KiB |
| SwapTotal | 0 KiB |

Each client reused an HTTPS connection to one hostname, including its first handshake in timing. The Go client checked the entire 4 KiB body for the correct site. Trust verification was disabled for the guest's local certificates. Available memory was sampled every 250 ms during requests. The largest sampled difference between total and available was about 298 MiB including the guest and load generator. Brief peaks may be missed.

To repeat from the repository root on x86-64, allow package downloads and extra memory for the harness. Check for `errors=0 successful=600` in the serial output. A normal guest shutdown alone does not imply success.

```sh
docker run --rm --entrypoint sh -v "$PWD/deploy/tests:/bench:ro" caddy:2-alpine /bench/bench.sh
```

This measures lightweight sites under software emulation. It excludes Docker daemon overhead, real WAN latency, the simulator APIs, image builds and backup jobs. Do not use these rates to size arbitrary applications.

## Real container checks outside the limited guest

- Ran a separate Docker Compose stack on loopback with the built simulator, FastAPI, Node adapter and gateway. Used local CA trust for package installation in the temporary build fixture and alternate loopback ports. The smoke test passed for deep links, exclusions, security headers, caching and API routing.
- Added both static and image sites, checked duplicate and unsafe input rejection and removed both. All 54 primary health requests in the final run succeeded during those changes. In a separate six-host check, status showed HTTP 200 and local certificate lifetimes for the simulator, four static sites and one image site.
- Rebuilt using available images. Injected a simulator price health failure, an unhealthy gateway image and an extra image that passed internal HTTP but failed the public host check. Observed rollback in all three cases. Checked the old simulator tag, recovery of the HTTPS routes and successful offline refresh. No production registry release was promoted.
- Used Restic 0.20.0 with local Moto S3 and OpenSSH SFTP containers, generated test credentials and a pinned SSH host key. Verified snapshots by restoring files into disposable volumes. Ran repeated S3 backups, observed retention remove an old snapshot, ran prune and restored to a separate directory. The later cron trials are described above.
- Ran hardening preview, refusal without verified access, OpenSSH key acceptance and password-only rejection in an isolated Debian container. For actual UFW and systemd operations booted the exported container filesystem in an offline Linux guest with firewall modules. Logged in over loopback with a key, applied the policy, checked active IPv4 and IPv6 rules for 22, 80 and 443, then confirmed from a second SSH login. Verified the SSH effective configuration and unattended-upgrade settings file. In a separate boot I triggered the armed undo service directly. UFW returned to inactive and the SSH and APT overrides were removed. The independent expiry and reboot trials are described above.

## Still requires a real server

Check public certificate issuance and renewal, Cloudflare forwarding, provider firewall and console recovery, remote storage permissions and bandwidth, scheduled execution and alerts, security package installation, real image releases and application data restoration. Measure peak RAM with cgroups enabled under the actual traffic mix. Check the simulator's external market data, sign-in and AI integrations separately.
