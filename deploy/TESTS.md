# Local verification

These results describe disposable local fixtures. No public DNS, production APIs, customer data or remote infrastructure were used.

## Six-site load test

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
- Used Restic 0.20.0 with local Moto S3 and OpenSSH SFTP containers, generated test credentials and a pinned SSH host key. Verified snapshots by restoring files into disposable volumes. Ran repeated S3 backups, observed retention remove an old snapshot, ran prune and restored to a separate directory. Loaded the schedule into an isolated container crontab. Jobs were invoked directly without waiting for scheduled dates.
- Ran hardening preview, refusal without verified access, OpenSSH key acceptance and password-only rejection in an isolated Debian container. For actual UFW and systemd operations booted the exported container filesystem in an offline Linux guest with firewall modules. Logged in over loopback with a key, applied the policy, checked active IPv4 and IPv6 rules for 22, 80 and 443, then confirmed from a second SSH login. Verified the SSH effective configuration and unattended-upgrade settings file. In a separate boot I triggered the armed undo service directly. UFW returned to inactive and the SSH and APT overrides were removed. The five-minute timeout and reboot recovery were not exercised.

## Still requires a real server

Check public certificate issuance and renewal, Cloudflare forwarding, provider firewall and console recovery, remote storage permissions and bandwidth, scheduled execution and alerts, security package installation, real image releases and application data restoration. Measure peak RAM with cgroups enabled under the actual traffic mix. Check the simulator's external market data, sign-in and AI integrations separately.
