# Ghost Self-Hosted Chat Server

A tiny, zero-dependency Node.js (`>=22.5`) chat relay for **Ghost** shared rooms.

## Privacy & Architecture

- **Chat relay only:** This server stores rooms, invites, messages, media uploads, and public bot handles (`@sia`, `@nova`).
- **Zero AI models or API keys on the server:** Every person connects their own local Ghost app. All model calls, tools, Docker workstations, and API keys stay strictly on each participant's Mac.
- **Zero external npm dependencies:** Runs on Node.js built-in `node:sqlite`, `node:http`, `node:crypto`, and a lightweight RFC 6455 WebSocket implementation.

---

## Run Locally

```bash
cd chat-server
DATA_DIR=./data PORT=8080 node server.mjs
```

Verify health:

```bash
curl http://127.0.0.1:8080/health
# {"ok":true,"service":"ghost-chat-server"}
```

---

## One-Click / Fast Deploy Options

### 1. Docker Compose + Caddy (Automatic HTTPS)

Point a domain (e.g. `chat.yourdomain.com`) to your VPS, then run:

```bash
CHAT_DOMAIN=chat.yourdomain.com \
PUBLIC_URL=https://chat.yourdomain.com \
BOOTSTRAP_SECRET="$(openssl rand -hex 24)" \
docker compose up -d --build
```

Caddy automatically provisions Let's Encrypt TLS certificates and proxies HTTP + WebSockets (`/ws`) to `chat-server:8080`, persisting SQLite data and media in the `chat_data` Docker volume.

### 2. Coolify

1. Create a new **Application** pointing to this repository with Base Directory `/chat-server` and Build Pack **Dockerfile**.
2. Set Port `8080`, mount a persistent volume at `/data`, and set env vars:
   - `DATA_DIR=/data`
   - `PUBLIC_URL=https://chat.yourdomain.com`
   - `BOOTSTRAP_SECRET=<random-secret>`
3. Enable health check on `/health` and click **Deploy**.

### 3. Fly.io

```bash
cd chat-server
fly launch --no-deploy
fly volumes create chat_data --size 5 --region iad
fly secrets set BOOTSTRAP_SECRET="$(openssl rand -hex 24)" PUBLIC_URL="https://ghost-chat-server.fly.dev"
fly deploy
```

### 4. Railway

1. Create a new service from this repo with root directory `/chat-server` (`railway.json` is auto-detected).
2. Attach a persistent volume mounted at `/data`.
3. Set `DATA_DIR=/data`, `BOOTSTRAP_SECRET`, and `PUBLIC_URL`.

### 5. Render

Connect the repo and deploy using `chat-server/render.yaml` (Blueprint). Render provisions a persistent disk at `/data`, sets `BOOTSTRAP_SECRET`, and configures the `/health` check automatically.

---

## Getting Started (Owner & Friends)

1. **Bootstrap the owner account** (only allowed once while the database has 0 users):
   ```bash
   curl -X POST https://chat.yourdomain.com/api/bootstrap \
     -H "Content-Type: application/json" \
     -H "X-Bootstrap-Secret: $BOOTSTRAP_SECRET" \
     -d '{"handle":"alice","displayName":"Alice"}'
   ```
   Save the returned `token` in Ghost.

2. **Create a room and invite link**:
   ```bash
   curl -X POST https://chat.yourdomain.com/api/rooms \
     -H "Authorization: Bearer $OWNER_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"name":"Launch Squad"}'

   curl -X POST https://chat.yourdomain.com/api/rooms/$ROOM_ID/invites \
     -H "Authorization: Bearer $OWNER_TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"maxUses":5}'
   ```

3. **Share the `/join/:code` link with friends**:
   Friends open the link in a browser to copy the Server URL and Invite Code into their own local Ghost app. Ghost calls `POST /api/invites/:code/join` to register their handle, connects via WebSocket (`/ws`), and registers their local bots (`POST /api/rooms/:roomId/bots`) so anyone in the room can `@mention` them while each bot continues running locally on its owner's Mac.

---

## API Overview

| Method & Path | Auth | Description |
| --- | --- | --- |
| `GET /health` | None | Health probe (`{ ok: true, service: "ghost-chat-server" }`) |
| `GET /` | None | Relay status page |
| `GET /join/:code` | None | HTML invite page with copyable URL & invite code |
| `POST /api/bootstrap` | `BOOTSTRAP_SECRET` (if set) | Create first owner user when `users` is empty |
| `GET /api/me` | Bearer | Current authenticated user |
| `POST /api/rooms` | Bearer | Create a shared room |
| `GET /api/rooms` | Bearer | List rooms the user belongs to (with members & bots) |
| `POST /api/rooms/:roomId/invites` | Room Member | Generate an invite code and `/join/:code` URL |
| `POST /api/invites/:code/join` | Optional Bearer | Register new member or join room with existing token |
| `POST /api/rooms/:roomId/bots` | Room Member | Register a local Ghost bot handle in the room |
| `GET /api/rooms/:roomId/messages?afterSeq=0&limit=50` | Room Member | Cursor-based catch-up for offline clients |
| `POST /api/rooms/:roomId/messages` | Room Member | Post human or owned-bot message & broadcast via WS |
| `POST /api/rooms/:roomId/media` | Room Member | Upload binary/base64 media (up to 10 MB) |
| `GET /api/media/:mediaId` | Room Member | Download room media |
| `WS /ws?token=...&roomId=...` | Bearer / Query | Real-time stream (`message`, `typing`, `presence`, `ping`/`pong`) |
