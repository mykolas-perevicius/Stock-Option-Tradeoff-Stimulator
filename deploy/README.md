# Run the simulator on a shared Linux server

This is an optional installation. The current Vercel and Render services can stay online throughout testing. Start on a spare hostname. All commands below run from the repository root unless a step changes directories. Times are estimates for a small VPS.

## First installation

1. **Prepare the server (15–30 min).** Use a supported Linux distribution with 2 GB RAM, a few GB free disk, Git, Bash, flock (util-linux), curl, Python 3 and tar. Follow [Docker Engine installation](https://docs.docker.com/engine/install/) for your distribution including the Compose v2 plugin. Use a trusted account that can run Docker (effectively root). Check with `docker info` and `docker compose version`. Use current Compose with `up --wait` and cgroups with memory accounting. Allow SSH from your admin network and inbound TCP 80 and 443. Check `sudo ss -ltnp` first. If another proxy owns those ports, use the existing proxy instructions below. Leave room for builds with swap or build during quiet hours.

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

- **Backup (under 1 min plus off-site transfer).** Run `./deploy/backup.sh` after installation and before updates. It creates a private compressed archive in deploy/backups with .env, gateway config, site snippets, both Caddy volumes (including private keys for every site) and release metadata. This is a live file copy. Avoid concurrent certificate or config changes. Encrypt before transferring off-server, verify with `tar -tzf ARCHIVE` and rotate copies manually. Keep separate backups of Supabase, other apps, DNS settings and any user browser data. Git source and Docker images are excluded.
- **Update (1–10 min).** Run `./deploy/update.sh` then repeat the smoke check. It fast-forwards from the configured upstream, builds locally and waits for health. Expect brief downtime during replacement. A failed build leaves running containers intact. A failed startup attempts to restart the recorded current release. A pull stays in the checkout even on failure. The gateway is separate so other projects keep running. Review gateway or script changes manually and rerun deploy.sh when gateway settings change.
- **Roll back the app (about 1 min).** Run `./deploy/rollback.sh` and smoke test. It swaps the two latest successful release records using the retained Compose files and tagged images without rebuilding. A second run swaps back. It leaves Git, runtime .env, gateway, DNS and external data alone. Restore changed runtime values by hand first. Check `cat deploy/state/active` for current and previous tags. Remove older image tags and stale release folders manually as disk fills. Avoid broad Docker prune commands.
- **Restore on a fresh server (15–30 min plus DNS).** Install prerequisites and check out the desired commit using the Git prefix in the saved active tag. From the new checkout use the commands below with a trusted archive. Review archived gateway files against Git before applying any customizations. The new checkout rebuilds images and starts fresh rollback history. Restore shared certificates only onto the intended gateway. Never use `down -v` on a shared gateway.

```sh
archive=/absolute/path/to/backup.tar.gz
tar -xzf "$archive" -C deploy --strip-components=1 kit/.env kit/sites
chmod 600 deploy/.env
docker network inspect shared-edge >/dev/null 2>&1 || docker network create shared-edge
docker compose -f deploy/edge.yaml run --rm -T --no-deps --entrypoint tar gateway \
  -xzf - -C / data config < "$archive"
./deploy/deploy.sh
```

## Add another site (5–15 min plus DNS)

Point another hostname at the same server. In a separate project directory create this compose.yaml and run `docker compose up -d` there. Only attach trusted web frontends to shared-edge. Keep their databases and internal APIs on project-specific networks.

```yaml
name: notes
services:
  notes-site:
    image: nginx:alpine
    restart: unless-stopped
    mem_limit: 64m
    logging:
      driver: json-file
      options: {max-size: "5m", max-file: "3"}
networks:
  default:
    external: true
    name: shared-edge
```

Back in the simulator checkout add the hostname and reload without restarting the gateway.

```sh
cat > deploy/sites/notes.caddy <<'SITE'
notes.example.com {
    reverse_proxy notes-site:80
}
SITE
docker compose -f deploy/edge.yaml exec gateway caddy validate --config /etc/caddy/Caddyfile
docker compose -f deploy/edge.yaml exec gateway caddy reload --config /etc/caddy/Caddyfile
```

**Existing Docker proxy (5–10 min).** If you already have a gateway, create shared-edge once, attach your existing proxy to it in its Compose file and route the hostname to options-site:8080. Overwrite X-Real-IP with a verified client IP. Let that proxy handle TLS. Skip deploy.sh and use `docker compose -f deploy/compose.yaml up -d --build --wait` instead. This manual mode bypasses the release scripts. Manage updates, backups and rollbacks through your existing workflow.
