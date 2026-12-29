# Parlor

> **Vibecoded notice:** This entire project — the Node.js server, web PWA, and Kotlin Jetpack Compose Android client — was **vibecoded** with AI assistance. Expect rough edges, inspect before exposing anything beyond your local network or Tailnet, and feel free to fork or hack it into whatever fits your setup.

**Parlor** is a standalone, zero-dependency, local-first AI roleplay client designed for general roleplay (sci-fi, fantasy, mystery, slice-of-life, drama, romance, and more) with optional NSFW intensity and style controls. It pairs a single-file Node.js backend + installable web PWA with a native Kotlin Android app.

It works with any OpenAI-compatible inference server (`llama.cpp`, Ollama, LM Studio, vLLM, KoboldCpp, OpenRouter, etc.) and an optional OpenAI-compatible embeddings endpoint for semantic long-term memory recall.

---

## Features

- **Clean messaging-style RP UI:** Separate narration (subtle vertical rule) and dialogue bubbles, or switch to compact mixed bubbles. Includes bespoke geometric Parlor logo/icons, ambient portrait backdrop, Introduction card, reply suggestions, swipes, inline editing, message starring/bookmarking, 1-tap continue, and **Story Recap** ("Previously on…").
- **Chats, Branches & Proper Search:** Create new chats, fork from any message, rename/delete branches, reset current chat, and export transcripts to Markdown (`.md`). Includes tag-filterable character search (`/`) and unified `Ctrl+K` search across chat branches, starred bookmarks, memories, lore, and world posts with instant jump-to-message.
- **One-Turn Scene Director:** Toggleable `Direct` pill with quick beat presets (`Twist`, `Time skip`, `Tension`, `Quiet beat`) plus a custom 1-turn direction input that steers only the next reply and clears automatically.
- **Post-Quantum Hybrid Encryption (`ML-KEM-768` + `X25519` + `AES-256-GCM`):** End-to-end application-layer encryption between server (native OpenSSL 3.5.7 ML-KEM-768 in Node 26), web PWA (zero-dep FIPS 203 `public/pq-crypto.js` with `SubtleCrypto` + pure-JS HTTP fallback), and Android client (BouncyCastle 1.80) — covering JSON requests, responses, and SSE streaming frames. *(Optional `PARLOR_REQUIRE_PQ=true` rejects unencrypted API traffic.)*
- **Inner Thought:** Generates a fresh private thought reflecting the **current situation plus unspoken context** — off-screen worries, subtle observations, hidden motives, and details that weren't explicitly mentioned in the chat.
- **World (Phone / Social / Lore):** Three-tab drawer for each character's world:
  - **Feed:** In-universe social media posts from the character and surrounding NPCs, with likes and interactive replies.
  - **Texts:** Off-screen SMS/DM conversations on the character's phone with friends, coworkers, rivals, or contacts.
  - **Lore:** Editable live scene state (location, time, clothing, mood, present) and sticky/constant lorebook entries with one-click extraction from chat.
- **Memories (CharMemory):** Automatic and manual long-term memory extraction, pinning, merging/consolidation of duplicates, semantic cosine-similarity search testing (falls back to keyword matching when embeddings are offline), and a **Prompt Inspector** showing token breakdown across all layers.
- **Optional NSFW Toggle & Style Controls:** Off by default (SFW fade-to-black). When enabled, choose from 4 intensity levels (`Mild`, `Sensual`, `Explicit`, `Extreme`) and 8 predefined dynamic styles (`Natural`, `Submissive`, `Dominant`, `Teasing`, `Gentle`, `Rough`, `Possessive`, `Slow-burn`) plus a `Custom` free-text direction box. Injected into the volatile prompt tail so toggling never invalidates your static prefix KV cache.
- **Character Card Support:** Create characters directly from scratch, generate structured cards from rough notes, or import/export standard **V2/V3 PNG cards** and JSON files. A starter sci-fi/mystery card is included at [`examples/starter-lyra.json`](examples/starter-lyra.json).
- **Two Clients:**
  - **Web PWA (`public/`):** Mobile- and desktop-friendly Graphite UI with service worker shell.
  - **Android Client (`android/`):** Native Kotlin + Jetpack Compose + Material 3 app connecting directly to your Parlor server over LAN, Tailscale, or HTTPS (supports streaming SSE, World Feed/Texts/Lore, Memories, Prompt Inspector, NSFW sheet, and Settings).

---

## Quickstart — Standalone Server & Web PWA

### Requirements
- **Node.js 20+** (zero npm packages required)
- Any running OpenAI-compatible LLM endpoint (e.g. `llama-server` on `http://127.0.0.1:9931`, Ollama on `http://127.0.0.1:11434`, LM Studio on `http://127.0.0.1:1234`)
- *(Optional)* An OpenAI-compatible embeddings endpoint for semantic memory search

### Run
```bash
git clone https://github.com/danloGIT/Parlor.git
cd Parlor
cp .env.example .env
# Edit .env with your LLM_BASE_URL, optional EMBED_BASE_URL, and optional PARLOR_PASSWORD
npm start
```

Open `http://127.0.0.1:7000`, add a character (or import [`examples/starter-lyra.json`](examples/starter-lyra.json)), and start chatting. You can also change endpoints, model overrides, sampling parameters, and memory settings anytime inside **Settings**.

---

## Environment Variables (`.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PARLOR_HOST` | `0.0.0.0` | Bind interface (`127.0.0.1` for local-only) |
| `PARLOR_PORT` | `7000` | HTTP server port |
| `PARLOR_DATA_DIR` | `./data` | Where characters, chats, memories, world feeds, avatars, and settings live |
| `PARLOR_PASSWORD` | *(empty)* | Optional password for cookie + `Bearer` API auth (leave empty to disable) |
| `PARLOR_SESSION_SECRET` | *(auto)* | HMAC signing secret (auto-persisted in `data/.session_secret` if unset) |
| `PARLOR_REQUIRE_PQ` | `false` | Set `true` to reject API requests without an active Post-Quantum ML-KEM-768 session |
| `LLM_BASE_URL` | `http://127.0.0.1:9931` | Base URL of your OpenAI-compatible LLM server (with or without `/v1`) |
| `LLM_API_KEY` | *(empty)* | Optional Bearer key for the LLM server |
| `LLM_MODEL` | *(auto)* | Optional model ID override (otherwise uses the first model from `/v1/models`) |
| `EMBED_BASE_URL` | `http://127.0.0.1:9932` | Optional OpenAI-compatible embeddings endpoint |
| `EMBED_API_KEY` | *(empty)* | Optional Bearer key for the embeddings server |
| `EMBED_MODEL` | *(auto)* | Optional embedding model override |

---

## Android Client (Kotlin / Jetpack Compose — `org.kardani.parlor`)

The native Android client lives in [`android/`](android/) under package **`org.kardani.parlor`**, connects to any running Parlor server (HTTP or HTTPS — e.g. via Tailscale on your phone) using **Hybrid `X25519 + ML-KEM-768` Post-Quantum encryption** (via BouncyCastle 1.80), and ports **UltraGlass** (AGSL Liquid Glass refraction & progressive frosted bars), **UltraHaptics**, **UltraMotion** (spring physics), **SquircleShape**, and **UltraToast** from [`danloGIT/UltraUntis`](https://github.com/danloGIT/UltraUntis).

### Build Debug APK
1. Install **Android Studio** (or JDK 17/21 + Android SDK Platform 36).
2. Open `android/` in Android Studio, **or** set `sdk.dir` in `android/local.properties` and build with Gradle:
   ```bash
   cd android
   gradle :app:assembleDebug
   ```
   *(Output: `android/app/build/outputs/apk/debug/app-debug.apk`)*
3. Launch **Parlor** on your phone, enter your server URL (e.g. `https://your-pc.tailnet.ts.net` or `http://100.x.y.z:7000`) and password (if enabled).

---

## Project Layout

```text
.
├── server.mjs               # Zero-dependency Node.js backend (API, SSE, CharMemory, World phone)
├── public/                  # Web PWA (HTML/CSS/JS + manifest + service worker)
├── android/                 # Kotlin + Jetpack Compose Android client
├── examples/
│   └── starter-lyra.json    # Sample general-RP character card (sci-fi/mystery)
├── .env.example             # Configuration template
├── package.json
└── LICENSE                  # MIT
```

## Remote Access & Security Notes

- **Never** expose raw unauthenticated LLM endpoints (`:9931`, `:9932`, etc.) directly to the public internet.
- If accessing Parlor remotely from a phone, prefer a private mesh VPN like **Tailscale** (`tailscale serve --bg 7000` for HTTPS) and set `PARLOR_PASSWORD`.
- All personal data (`data/`, `.env`, secrets) is gitignored by default.

## License

MIT — see [LICENSE](LICENSE).
