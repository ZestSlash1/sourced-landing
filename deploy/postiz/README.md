# Self-Hosted Postiz (`zebi-sg-01`)

Runs `ghcr.io/gitroomhq/postiz-app:latest` with Postgres 17, Redis 7.2, and Temporal (`temporalio/auto-setup:1.28.1` using Postgres SQL visibility on the internal `postiz-net` bridge), bound exclusively to `127.0.0.1:4007` so it is never exposed on the public interface directly.

## 1. Boot on `zebi-sg-01`

```bash
cd /home/ubuntu/sourced-nextjs/deploy/postiz
cat <<'EOF' > .env
POSTIZ_JWT_SECRET=$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
EOF
docker compose up -d
```

Open the UI locally via SSH tunnel (or behind Cloudflare Tunnel / Tailscale):

```bash
ssh -L 4007:127.0.0.1:4007 ubuntu@138.2.69.201
# Visit http://127.0.0.1:4007
```

## 2. Connect Integrations & Generate API Key

1. Sign up in the local Postiz UI and connect your X / LinkedIn / Threads / Discord channels.
2. Open **Settings → API** and copy your Public API key.
3. Optional: fetch your integration IDs to pin specific channels:

```bash
curl -s http://127.0.0.1:4007/api/public/v1/integrations \
  -H "Authorization: <YOUR_POSTIZ_API_KEY>"
```

## 3. Configure `sourced-falcon-worker`

Add these variables to `/home/ubuntu/sourced-nextjs/.env.local` on `zebi-sg-01` and restart PM2 (`pm2 restart sourced-falcon-worker`):

```env
POSTIZ_API_URL=http://127.0.0.1:4007/api
POSTIZ_API_KEY=<YOUR_POSTIZ_API_KEY>
# Optional comma-separated list; if omitted, all connected Postiz integrations are targeted
POSTIZ_INTEGRATION_IDS=<id1>,<id2>
```

For direct Bluesky & Dev.to auto-publishing (no Postiz required):

```env
BLUESKY_HANDLE=<your-handle.bsky.social>
BLUESKY_APP_PASSWORD=<app-password>
DEVTO_API_KEY=<your-devto-api-key>
```
