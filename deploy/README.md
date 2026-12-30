# One server, several sites
1. Use a clean Linux server with Docker Compose v2, Git, Python 3, OpenSSL and TCP 80/443 free.
2. Point a test hostname at it. Leave production alone for now.
3. Clone this branch, enter the checkout and run `install -m 600 deploy/.env.example deploy/.env`.
4. Set SITE_HOST in `deploy/.env` to the test hostname, with no https:// or path.
5. Run `./deploy/deploy.sh` and then `./deploy/status`. Look for HTTP 200.
6. For a static site run `./deploy/add-site docs.example.com --static /srv/docs`.
7. For a container run `./deploy/add-site app.example.com --image nginx:alpine --port 80`.
8. Undo either with `./deploy/remove-site app.example.com` using its own hostname.
9. [Set up backups and updates](#encrypted-backups-and-updates) and preview host changes with `./deploy/harden`.

---

## Project directory

See [the seven project recipes](PROJECTS.md) for the source branches, build steps, exact commands and free hosting alternatives. To publish an optional phone-friendly directory, point a separate hostname at the gateway and run `./deploy/site-index projects.example.com`. It lists the primary site and every kit-managed site with a timestamp and a local HTTPS result. Anyone with access can see the names. Leave it off for private projects.

Run `./deploy/site-index --refresh` after changes. The new line in `./deploy/schedule` refreshes existing directories every five minutes. Add just that line if the other jobs are already installed. During maintenance a busy lock can skip a refresh. Remove the page with `./deploy/remove-site projects.example.com`. Use `--camera` with `add-site --static` only when that origin needs camera permission. Existing static copies retain their original headers until re-added.

## Managing sites (1–3 min each)

Use your own DNS names in the commands above. For each site point DNS at this server first. Run commands as the same trusted Docker user. The gateway is the only public listener. Caddy validates the new route, reloads in place and checks the local HTTPS response. Allow up to a minute for initial issuance. A failed check restores the old entry. Site changes share a lock with updates and backups. Retry a busy operation later.

- **Static** copies a public build directory containing index.html. Use only files you intend to publish. No symlinks, private config or source checkouts. It is a snapshot. To replace it, remove and add again. The original folder is untouched.
- **Image** starts a separate trusted, stateless container on shared-edge. Supply an HTTP port with a working GET /, no host port mapping and no required environment or persistent data. Each gets 96 MiB, a PID limit and rotated logs. Removal deletes its container and writable layer. Use a separate Compose project for databases, secrets, custom networks or larger limits. Never attach untrusted workloads to this network.
- **Status** probes the origin on loopback with each site's TLS name. HTTP codes and days until the presented certificate expires are independent of public DNS, browser trust and Cloudflare. Memory and disk are server totals for the host and checkout filesystem. The timestamp covers successful remote backup drills. Check `docker stats --no-stream` for individual containers.
- **Capacity** with the simulator and five image sites is 1,344 MiB in runtime limits. Static copies share the gateway. Leave space for the kernel, Docker, builds, traffic spikes and the backup job (up to 512 MiB). Stagger builds and backups, enable swap and measure your own workload. The kit does not guarantee that six arbitrary images fit.

## Encrypted backups and updates

Allow 10–20 min for setup. Use a dedicated empty bucket prefix or SFTP directory outside this host. Restic encrypts before upload. Save the password, repository address, credentials, SSH key and verified host keys separately in a password manager. Losing the password loses the backup. Run these setup commands **once** after deploying.

```sh
umask 077
mkdir -p deploy/state/vault
cp -n deploy/vault.example deploy/state/vault/env
( set -C; openssl rand -base64 32 >deploy/state/vault/password )
```

Edit deploy/state/vault/env using literal Docker env-file values, without quotes. Use one backend.

- **S3** uses `RESTIC_REPOSITORY=s3:https://storage.example.com/bucket/prefix`. Fill in the access key ID, secret and region. Grant only the required list, read, write and delete permissions for that repository. Use provider-side protection against deletion where available.
- **SSH** uses `RESTIC_REPOSITORY=sftp:backup@storage.example.com:/data/kit`. Put a dedicated unattended private key in deploy/state/vault/id (mode 600). Install its public key on the destination and pin the independently verified server key in deploy/state/vault/known_hosts. The remote account needs SFTP access. Leave AWS fields blank.

```sh
./deploy/vault init       # new repository only
./deploy/vault run        # upload, restore, verify, then expire old snapshots
./deploy/vault snapshots
./deploy/vault drill      # repeat the verified restore on demand
./deploy/schedule         # print the jobs to add once with crontab -e
```

Install cron, ensure its service is running and use the Docker user's crontab. Use a checkout path without spaces. Check cron mail or configure job alerts. The daily 02:17 local backup retains the latest two plus seven daily, four weekly and six monthly snapshots. These groups overlap. Expiration and pruning run only after a complete restore with file verification in a temporary Docker volume. Leave disk space for that copy. Backup time depends on data size and bandwidth. Use a dedicated repository because prune operates across it.

At 04:17 on Tuesdays `./deploy/security-update` pulls new Caddy and base image versions, rebuilds the simulator and refreshes managed image sites. This follows trusted upstream tags and includes fixes and other changes. Digest pins stay pinned. It does not change Git, lockfiles or third-party projects. The gateway may briefly restart during replacement. A failed gateway health or route check restores its saved image. An unhealthy simulator release restores the previous release. For each changed image site the old container stays available until its replacement passes internal HTTP and gateway HTTPS checks. A failed switch restores the old entry. Review failures before retrying. Run `./deploy/security-update --offline` to use locally available images for controlled testing. Builds can still fetch dependencies.

### Disaster recovery (15–45 min plus transfer and DNS)

Use a fresh checkout with Docker. Create a temporary deploy/.env from the example and supply the saved state/vault files. **Skip init.** Run `./deploy/vault snapshots` and `./deploy/vault restore /absolute/new-directory [snapshot-id]` (omit the last argument for latest). Keep the result private. It contains kit/.env, site files and metadata, the gateway configuration, release records, data and config. Treat all restored content as privileged.

From the new checkout replace the placeholder .env and restore the sites and gateway volumes. Use an empty installation and substitute the actual restore path. Compare archived gateway settings with the checkout and reapply customizations first.

```sh
saved=/absolute/new-directory
sudo cp -a "$saved/kit/.env" "$saved/kit/sites" deploy/
sudo chown -R "$(id -u):$(id -g)" deploy/.env deploy/sites
docker network inspect shared-edge >/dev/null 2>&1 || docker network create shared-edge
sudo tar -cf - -C "$saved" data config | docker compose -f deploy/edge.yaml run --rm -T --no-deps --entrypoint tar gateway -xf - -C /
./deploy/deploy.sh
python3 deploy/fleet.py restore-sites
./deploy/status
```

Restore-sites recreates image containers from their configured tags on a **new host only**. Retain image digests or separate image archives if exact reproduction matters. Static copies are in the backup. Release history starts fresh. The snapshot excludes Docker images, external data, extra container volumes, the backup credentials and the host itself. Reinstall cron and repeat the backup drill. Transfer DNS separately when ready.

## Host hardening (10–15 min)

Run `./deploy/harden` for a read-only plan. Use a fresh Debian or Ubuntu systemd host with stock OpenSSH, sudo, inactive UFW, unattended-upgrades installed and apt-daily-upgrade.timer enabled. Review existing firewall rules, VPNs, IPv6, Docker-published ports and any other access needs separately. Docker can bypass UFW. This policy allows the SSH port and web traffic and sets default inbound deny. Existing allow rules remain. The distribution controls which upgrades are eligible.

First verify the provider's recovery console and a non-root sudo user's SSH key. Keep the current session open. Open a new key login without connection sharing, then run the following within five minutes.

```sh
sudo env SSH_CONNECTION="$SSH_CONNECTION" ./deploy/harden --apply
```

The script checks the journal for this key login, verifies the actual SSH port and arms a rollback before changing access. It checks the effective SSH policy, allows SSH first and reloads sshd. In another **fresh** key login test sudo and the websites. Only if all work, run the following in that new session within five minutes.

```sh
sudo env SSH_CONNECTION="$SSH_CONNECTION" ./deploy/harden --confirm
```

Otherwise wait for automatic reversal. A boot recovery unit also reverts unconfirmed changes after a reboot. If the SSH journal, service or timer checks fail, investigate instead of bypassing them. Keep console access available throughout. Timer, firewall and host failures can still require recovery.

## First installation

1. **Prepare the server (15–30 min).** Use a supported Linux distribution with 2 GB RAM, a few GB free disk, Git, Bash, flock (util-linux), curl, Python 3.10+, OpenSSL, cron and tar. Follow [Docker Engine installation](https://docs.docker.com/engine/install/) for your distribution including the Compose v2 plugin. Use a trusted account that can run Docker (effectively root). Check with `docker info` and `docker compose version`. Use current Compose with `up --wait` and cgroups with memory accounting. Allow SSH from your admin network and inbound TCP 80 and 443. Check `sudo ss -ltnp` first. If another proxy owns those ports, use the existing proxy instructions below. Leave room for builds with swap or build during quiet hours.

2. **Point a test hostname at the server (5 min plus DNS propagation).** Add an A record and only add AAAA if IPv6 reaches this machine. Start with Cloudflare DNS only. Caddy obtains and renews certificates automatically. Both ports must reach the gateway. Leave production records alone.

3. **Make a dedicated checkout (2 min).** Copy the repository HTTPS clone URL from GitHub. While this kit is on its own branch run the following. After it lands on your normal release branch, clone that branch instead. Updates follow the checked-out branch.

   ```sh
   git clone --branch codex/self-host-kit REPOSITORY_URL simulator
   cd simulator
   install -m 600 deploy/.env.example deploy/.env
   nano deploy/.env
   ```

4. **Copy settings by hand (5–15 min).** Set SITE_HOST to one bare hostname. Copy the public VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY together from the frontend settings if using sign-in. These go into browser JavaScript at build time. Never use a service role key. Keep the existing Supabase project, check row level security and add the new origin and callback URLs to the auth redirect allowlist. Update the canonical auth site URL at cutover. No database is copied. Moving Supabase itself requires a separate migration of data, auth and storage.

   For server AI, copy GEMINI_API_KEY from the function settings or issue a replacement and optionally set GEMINI_MODEL. Only Node gets these runtime settings. Without a key, POST returns 502 and the client can fall back. Configure provider spending limits. EXTRA_CORS_ORIGINS accepts comma-separated additional origins if needed. Same-origin prices work without it. Leave TRUSTED_PROXIES empty for direct traffic. Use Compose dotenv syntax and avoid overriding values in the shell. Keep this file private and never share rendered Compose output.

5. **Start and check (3–10 min).** Run the following with your own hostname. The first command creates the shared network, validates the gateway, builds one service at a time and starts the containers. It also recreates the shared gateway, briefly interrupting other sites if repeated.

   ```sh
   ./deploy/deploy.sh
   docker compose -f deploy/compose.yaml ps
   docker compose -f deploy/edge.yaml ps
   python3 deploy/smoke.py https://app.example.com
   ```

   Allow a minute for issuance. If a check fails, inspect `docker compose -f deploy/edge.yaml logs --tail=60` and `docker compose -f deploy/compose.yaml logs --tail=60`. Check DNS, ports, CAA and available RAM. Health checks test local services without spending API quota. Docker restarts exited processes. An unhealthy running container needs investigation.

6. **Test and switch by hand (10–30 min plus DNS caches).** Check a deep link, real quote, sign-in and AI in a browser. Hosted analytics and speed insights need Vercel infrastructure and may show missing script requests. Record old DNS values and lower TTL in advance. When ready, change SITE_HOST, point the intended domain to the server and rerun deploy.sh. Repeat checks. Keep old services for DNS rollback until traffic has settled. Retire them separately only when ready.

## Cloudflare (5–10 min)

After direct HTTPS works, choose **Full (strict)** and enable proxying. Keep HTTP ACME challenges reachable, bypass cache for /api/* and avoid rules that redirect or challenge /.well-known/acme-challenge/*. Switch back to DNS only if certificate validation fails. For per-client AI limits, set TRUSTED_PROXIES to a quoted space-separated list of the [current Cloudflare IPv4 and IPv6 ranges](https://www.cloudflare.com/ips/), maintain it and rerun deploy.sh. Only trusted peers can supply CF-Connecting-IP. Otherwise requests through one proxy can share a limit. Never trust arbitrary IP ranges. Consider Cloudflare rate limits for the public price and AI routes.

## What runs

Only the gateway publishes ports. The application Caddy serves Vite output and mirrors vercel.json including report-only CSP, asset caching and SPA exclusions. /api/prices/* strips the prefix before FastAPI. The frontend embeds /api/prices so no Render URL is needed. /api/ai-interpret runs the unchanged function with a Node HTTP adapter and a 1 MiB body limit. Render's ping-backend warmer is unnecessary here and returns 404. Price caches and AI limits reset on restart.

Runtime caps are 512 MiB for prices, 128 each for Node and the gateway and 96 for the site (864 MiB total). Each container retains up to three 5 MB logs. Build memory is separate. Watch `docker stats`, `free -h` and `docker system df` before adding workloads. A cap is not a load test.

## Routine operations

- **Optional unencrypted local backup (under 1 min plus off-site transfer).** Run `./deploy/backup.sh` after installation and before updates. It creates a private compressed archive in deploy/backups with .env, gateway config, site snippets, both Caddy volumes (including private keys for every site) and release metadata. This is a live file copy. Avoid concurrent certificate or config changes. Encrypt before transferring off-server, verify with `tar -tzf ARCHIVE` and rotate copies manually. Keep separate backups of Supabase, other apps, DNS settings and any user browser data. Git source and Docker images are excluded.
- **Update (1–10 min).** Run `./deploy/update.sh` then repeat the smoke check. It fast-forwards from the configured upstream, builds locally and waits for health. Expect brief downtime during replacement. A failed build leaves running containers intact. A failed startup attempts to restart the recorded current release. A pull stays in the checkout even on failure. The gateway is separate so other projects keep running. Review gateway or script changes manually and rerun deploy.sh when gateway settings change.
- **Roll back the app (about 1 min).** Run `./deploy/rollback.sh` and smoke test. It swaps the two latest successful release records using the retained Compose files and tagged images without rebuilding. A second run swaps back. It leaves Git, runtime .env, gateway, DNS and external data alone. Restore changed runtime values by hand first. Check `cat deploy/state/active` for current and previous tags. Remove older image tags and stale release folders manually as disk fills. Avoid broad Docker prune commands.
- **Restore a local archive on a fresh server (15–30 min plus DNS).** Install prerequisites and check out the desired commit using the Git prefix in the saved active tag. From the new checkout use the commands below with a trusted archive. Review archived gateway files against Git before applying any customizations. The new checkout rebuilds images and starts fresh rollback history. Restore shared certificates only onto the intended gateway. Never use `down -v` on a shared gateway.

```sh
archive=/absolute/path/to/backup.tar.gz
tar -xzf "$archive" -C deploy --strip-components=1 kit/.env kit/sites
chmod 600 deploy/.env
docker network inspect shared-edge >/dev/null 2>&1 || docker network create shared-edge
docker compose -f deploy/edge.yaml run --rm -T --no-deps --entrypoint tar gateway \
  -xzf - -C / data config < "$archive"
./deploy/deploy.sh
```

After restoring a local archive on a fresh host also run `python3 deploy/fleet.py restore-sites`. For a project that needs its own Compose file, connect only its HTTP frontend to the external shared-edge network with a unique alias. Do not publish its ports. Add a separate file like deploy/sites/notes.caddy containing the following and reload with the command below. These manual projects need their own updates, removal and data backups.

```caddyfile
notes.example.com {
    reverse_proxy notes-site:80
}
```

```sh
docker compose -f deploy/edge.yaml exec gateway caddy reload --config /etc/caddy/Caddyfile
```

**Existing Docker proxy (5–10 min).** If you already have a gateway, create shared-edge once, attach your existing proxy to it in its Compose file and route the hostname to options-site:8080. Overwrite X-Real-IP with a verified client IP. Let that proxy handle TLS. Skip deploy.sh and use `docker compose -f deploy/compose.yaml up -d --build --wait` instead. This manual mode bypasses the release scripts. Manage updates, backups and rollbacks through your existing workflow.

## Reproducing local tests

Run `bash deploy/tests/sites.sh` on a disposable localhost deployment only. It adds and removes two test names while checking the price health path. Run `python3 deploy/smoke.py https://app.example.com` against an origin with a trusted certificate. The tests use the published HTTPS port. See [measured results](TESTS.md) for the separate six-site memory test.
