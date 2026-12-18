# Ghost Chat Relay (Cloudflare Workers Free Plan)

A zero-dependency **Cloudflare Workers + SQLite-backed Durable Objects** implementation of Ghost's Chat Relay server. Runs entirely on the **Cloudflare Workers Free plan** with WebSocket Hibernation and built-in SQLite storage (no R2 bucket or paid add-ons required).

- **Chat relay only:** Stores rooms, invites, messages, small media blobs (up to 2 MB), and public bot handles (`@sia`, `@nova`).
- **Zero AI models or API keys on the server:** Every participant runs their own bots locally in Ghost on their own Mac.
- **100% protocol-compatible** with Ghost's `ChatRelayClient` and Shared Rooms UI.

---

## Deploy in 3 Steps

### 1. Log in to Cloudflare

```bash
cd chat-server-cf
npx wrangler login
```

### 2. Deploy the Worker

```bash
npx wrangler deploy
```

Wrangler prints your live URL (for example, `https://ghost-chat-relay.<your-subdomain>.workers.dev`). Verify it:

```bash
curl https://ghost-chat-relay.<your-subdomain>.workers.dev/health
# {"ok":true,"service":"ghost-chat-server","runtime":"cloudflare-workers"}
```

### 3. (Optional) Protect Bootstrap with `BOOTSTRAP_SECRET`

Before bootstrapping your owner account, you can optionally require a secret header (`X-Bootstrap-Secret`) on `POST /api/bootstrap`:

```bash
npx wrangler secret put BOOTSTRAP_SECRET
```

You can also set `PUBLIC_URL` in `wrangler.toml` under `[vars]` if you bind a custom domain (otherwise invite links automatically use the incoming request origin).

---

## Local Development

```bash
cd chat-server-cf
npx wrangler dev
```

---

## Connect Ghost

1. Open **Ghost** on your Mac and go to **Shared Rooms**.
2. Enter your deployed Worker URL (e.g. `https://ghost-chat-relay.<your-subdomain>.workers.dev`) and bootstrap your owner handle (include `BOOTSTRAP_SECRET` if you set one).
3. Create a room, generate an invite link (`/join/:code`), and share it with friends so they can join with their own local Ghost bots.
