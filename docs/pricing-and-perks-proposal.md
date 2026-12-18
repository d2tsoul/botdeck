# Ghost Pricing, Perks & Architecture Proposal

## Core Architecture: Chat Brain + Coding Tools
- **Chat & Orchestration Layer (Always On):** Runs on a fast, low-cost chat model (`Haiku 5.5`, `GPT-5-mini`, `Flash-Lite`) or local Ollama (`qwen3:14b` on M-series Macs). Instant replies, clean conversation, no coding-CLI bloat.
- **Coding & Build Layer (Invoked as a Tool):** When a coding or repo task is requested, the chat brain invokes `agy` or `claude` CLI in the background using the user's own subscription (`Google AI Ultra` / `Claude Max`) or BYOK, monitors progress, and reports back.

---

## Subscription Tiers ($0 / $8 / $20 / $40 / $100)

| Tier | Price | Included Cloud Token Budget | Key Experience | Worst-Case Margin |
| --- | --- | --- | --- | --- |
| **Free** | **$0 / mo** | **$0** (Local Ollama + own `agy`/`claude` + 1 shared room) | Full local app & friend chat | **100%** (~$0 cost) |
| **Starter** | **$8 / mo** | **$4.50** (Fast models: `Haiku 5.5` / `GPT-5-nano` / `Flash-Lite`) | ~1,500–3,000+ chat messages/mo + auto-fallback to local | **>= $3.50 (44%+)** |
| **Pro** | **$20 / mo** | **$12.00** (Smart router: fast chat + `Neon` / `Sonnet 5.5`) | Daily driver + deep reasoning + multi-room sync | **>= $8.00 (40%+)** |
| **Max** | **$40 / mo** | **$26.00** (Unlocks `Opus 5.5` & `GPT-6.3 Astra`) | Heavy reasoning, research & coding overflow | **>= $14.00 (35%+)** |
| **Ultra** | **$100 / mo** | **$70.00** (Full frontier pool + team rooms + top-up option) | Power-user / small-team workspace | **>= $30.00 (30%+)** |

---

## The 6 Perks for the $8/month Starter Tier
Inspired by X Premium: sell high-value utilities, remote access, and multiplayer features that cost pennies on Cloudflare Workers/Durable Objects/R2, and include fast AI chat as the bonus.

1. **Remote Control from Phone / Web**
   - Message your Mac's local bots, files, and coding agents from anywhere without exposing your machine.
   - *Estimated infra cost:* ~$0.01/user/mo (Cloudflare Worker relay).

2. **Unlimited Shared Rooms + Custom `@handle`**
   - Multiplayer rooms with friends and their bots, persistent room history, and clean `join/your-name` invite links.
   - *Estimated infra cost:* ~$0.02/user/mo (Cloudflare Durable Objects).

3. **Encrypted Cloud Sync & Backup**
   - Sync `AGENTS.md`, bot memories, and thread history across devices so nothing is lost across machines.
   - *Estimated infra cost:* ~$0.01/user/mo (Cloudflare R2 / D1).

4. **Media & File Hosting in Rooms**
   - Higher upload limits for images, voice notes, and code bundles inside shared friend or team rooms.
   - *Estimated infra cost:* ~$0.02/user/mo (R2 with $0 egress).

5. **Proactive Alerts & Briefings**
   - Morning digests, price/news alerts, and routine notifications pushed to phone and desktop.
   - *Estimated infra cost:* ~$0.05/user/mo.

6. **"Grok-Style" AI Bonus**
   - Fast everyday AI chat (`Haiku 5.5` / `GPT-5-nano` / `Flash-Lite` up to the $4.50/mo soft cap, then seamless fallback to local Ollama) + free local Whisper voice-to-text + `agy`/`claude` coding bridge.
   - *Estimated token cost:* $0–$4.50/mo (hard-capped).
