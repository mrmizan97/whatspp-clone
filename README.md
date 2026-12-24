# simple-chating-app

A real-time chat app with direct messages, group chats, voice messages and WebRTC audio/video calls, built with Next.js, Express, Socket.IO and MySQL.

Basic messaging is the easy part. Most of the work in this project happens outside a single request: WebRTC signaling for 1:1 calls, screen sharing and multi-party group calls; voice notes that are delivered right away and transcribed by Whisper afterwards; and a BullMQ worker that builds message exports in the background and deletes old ones on a schedule. The REST API and the socket events are covered by 87 Jest test cases that run against real sockets and a real MySQL database.

![Next.js](https://img.shields.io/badge/Next.js-14-000000?logo=nextdotjs&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3-06B6D4?logo=tailwindcss&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4-010101?logo=socketdotio&logoColor=white)
![WebRTC](https://img.shields.io/badge/WebRTC-calls-333333?logo=webrtc&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8-4479A1?logo=mysql&logoColor=white)
![BullMQ](https://img.shields.io/badge/BullMQ-Redis-DC382D?logo=redis&logoColor=white)
![Jest](https://img.shields.io/badge/Jest-30-C21325?logo=jest&logoColor=white)

## Highlights

- **Background jobs with BullMQ.** `POST /api/exports/messages` queues a job and returns `202` with a job id. A separate worker process ([server/worker.js](server/worker.js)) writes the user's messages to a JSON file, with 3 attempts and exponential backoff. The hourly cleanup job is registered with `upsertJobScheduler`, so restarting the worker never duplicates the schedule. If Redis is down the API answers `503` straight away instead of hanging, and the status endpoint returns `404` for other users' jobs so job ids can't be probed.
- **WebRTC signaling over Socket.IO.** 1:1 audio/video calls (offer, answer, ICE, hang-up), screen sharing that swaps the video track with `replaceTrack` so no renegotiation is needed, and group calls as a full mesh with one `RTCPeerConnection` per peer. The server tracks who is in each group call and ends it when the last person leaves or disconnects ([server/server.js](server/server.js), [app/page.js](app/page.js)).
- **Voice messages with async transcription.** The browser records with `MediaRecorder` ([VoiceRecorder.js](app/components/VoiceRecorder.js)), multer stores the file (extension picked from the mime type, 10 MB cap), and the message is broadcast immediately. Groq Whisper (`whisper-large-v3-turbo`) runs after the HTTP response, and a `transcript_ready` event fills in the bubble. A missing API key or a failed call never blocks delivery ([transcriptionService.js](server/services/transcriptionService.js)).
- **OAuth 2.0 without Passport.** Google and GitHub login written by hand in [oauthService.js](server/services/oauthService.js). Single-use `state` tokens that expire after 5 minutes protect the callback against CSRF, existing accounts are linked by email, and the app's JWT comes back in the URL fragment so it stays out of server logs and `Referer` headers.
- **Scoped real-time events.** Each socket joins a `user_<id>` room and a `group_<id>` room for every group the user is in. Creating a group or adding a member moves the members' live sockets into the new room, so nobody has to reconnect. Typing indicators go only to the open conversation, and the client sends one `typing` event per burst plus a `stop_typing` after 2.5 s idle, not one event per keystroke.
- **Tests against real sockets and a real database.** 87 Jest test cases in [server/tests/](server/tests/) use supertest for REST and socket.io-client for events: auth, users, groups, messages, call signaling, typing scope, voice upload, OAuth state checks and export cleanup. A Playwright spec covers the browser-only flows.

## Architecture

```mermaid
flowchart LR
    Client["Browser<br/>Next.js 14 client (app/)"]
    Peer["Other browser"]
    API["Express API + Socket.IO<br/>server/server.js"]
    Worker["Export worker<br/>server/worker.js"]
    MySQL[("MySQL 8")]
    Redis[("Redis")]
    Files[("server/uploads/<br/>avatars, audio, exports")]
    Groq["Groq Whisper API"]
    OAuth["Google / GitHub OAuth"]

    Client -->|"REST /api/*"| API
    Client <-->|Socket.IO events| API
    Client <-.->|WebRTC media, peer to peer| Peer
    API -->|Sequelize| MySQL
    API -->|multer| Files
    API -->|enqueue export| Redis
    Redis -->|"jobs + cron schedule"| Worker
    Worker -->|read messages| MySQL
    Worker -->|write JSON| Files
    API -->|transcribe voice| Groq
    API -->|code exchange| OAuth
```

The Next.js client talks to one Express server over REST and Socket.IO. The server keeps data in MySQL through Sequelize and stores avatars, voice notes and export files on disk under `server/uploads/`, served at `/uploads`. Call audio and video go straight between browsers over WebRTC (Google STUN servers, no TURN); the server only relays signaling. Exports run in a separate worker process that shares the BullMQ queue through Redis.

## Tech stack

| Layer | Tech |
|---|---|
| Frontend | Next.js 14 (App Router), React 18, Tailwind CSS 3, socket.io-client |
| Real-time | Socket.IO 4, WebRTC (`RTCPeerConnection`, `getDisplayMedia`, `MediaRecorder`) |
| API | Node.js (ES modules), Express 4, Joi validation, multer uploads |
| Data | MySQL 8, Sequelize 6, sequelize-cli migrations |
| Background jobs | BullMQ on Redis, separate worker process |
| Auth | JWT (access + refresh), bcryptjs, OAuth 2.0 for Google and GitHub |
| AI | Groq Whisper (`whisper-large-v3-turbo`) |
| Testing | Jest 30, supertest, socket.io-client, Playwright (one spec) |
| Tooling | Dockerfiles for client and API, docker-compose.yml, self-signed HTTPS dev proxy |

## Features

- Email/password sign-up and login
- Google and GitHub OAuth, with login buttons only for providers the server has credentials for (the client-side hand-off still needs finishing, see below)
- Profile photo upload (JPEG, PNG, GIF or WebP, up to 5 MB)
- Direct messages and group chats with paged history
- Create groups and add or remove members
- Unread counts per conversation and in the browser tab title
- Typing indicators scoped to the open conversation
- Voice messages with an inline player and a collapsible transcript
- 1:1 audio and video calls with screen sharing
- Group calls that members can join after they've started
- Ringtones and message sounds generated with the Web Audio API, so there are no audio files ([app/sounds.js](app/sounds.js))
- Message export to a JSON download (API only for now, no button in the UI yet)
- Responsive layout, plus an HTTPS dev proxy for trying calls from a phone

## Getting started

**Prerequisites**

- Node.js 22 (the version the Dockerfiles use)
- MySQL 8
- Redis, only for message exports. Everything else runs without it.
- Optional: a Groq API key (transcription), Google/GitHub OAuth apps, OpenSSL (HTTPS dev certs)

**1. Install**

```bash
git clone https://github.com/mrmizan97/simple-chating-app.git
cd simple-chating-app
npm install
cd server
npm install
cp .env.example .env
```

**2. Edit `server/.env`**

| Variable | Default in `.env.example` | Used for |
|---|---|---|
| `PORT` | `3001` | API and Socket.IO port |
| `CLIENT_URL` | `http://localhost:3000` | Allowed CORS origin, and where OAuth sends the user back |
| `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | `127.0.0.1`, `whatsapp_clone_db`, `root`, empty | MySQL connection |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | placeholders | Signing tokens. Change them. |
| `REDIS_HOST`, `REDIS_PORT` | `127.0.0.1`, `6379` | Export queue |
| `EXPORT_CLEANUP_CRON` | `0 * * * *` | When the cleanup job runs (hourly) |
| `EXPORT_TTL_HOURS` | `24` | How old an export gets before cleanup deletes it |
| `GROQ_API_KEY` | not in the file | Turns on voice transcription |
| `GOOGLE_` / `GITHUB_` + `CLIENT_ID`, `CLIENT_SECRET`, `REDIRECT_URI` | not in the file | Turns on that provider. Local redirect URI: `http://localhost:3001/api/auth/oauth/<google or github>/callback` |

The client needs no config on localhost: it falls back to `http://localhost:3001`. To point it somewhere else, copy the root `.env.example` to `.env.local` and set `NEXT_PUBLIC_API_URL`.

**3. Create the database and run migrations** (in `server/`)

```bash
mysql -u root -p -e "CREATE DATABASE whatsapp_clone_db"
npm run migrate
```

**4. Run it** (three terminals)

```bash
npm run dev       # terminal 1, in server/: API + Socket.IO on http://localhost:3001
npm run worker    # terminal 2, in server/: export worker (only for exports, needs Redis)
npm run dev       # terminal 3, in the repo root: Next.js on http://localhost:3000
```

Open http://localhost:3000 and register two users. Tokens live in `localStorage`, so use a private window or a second browser for the second user.

**Trying calls from a phone**

Browsers only allow the camera and mic on secure origins. `localhost` counts, a LAN IP doesn't. [https-dev.js](https-dev.js) puts self-signed HTTPS in front of both servers. With the API already running:

```bash
node generate-cert.js      # needs openssl on PATH; writes certs/key.pem and certs/cert.pem
npx next dev -H 0.0.0.0    # client, reachable from the LAN
node https-dev.js          # https://<your-ip>:3443 -> :3000, https://<your-ip>:3444 -> :3001
```

The certificate covers `localhost`, `127.0.0.1` and `192.168.1.28`. Change that IP in `generate-cert.js` to your machine's LAN address. On the phone, open `https://<your-ip>:3444` first and accept the certificate, then open `https://<your-ip>:3443`. The client sees port 3443 and calls the API on 3444 by itself, so leave `NEXT_PUBLIC_API_URL` unset in this mode.

## Tests

```bash
cd server
npm test                            # every Jest suite, one file at a time
npm test -- tests/typing.test.js    # a single suite
```

The suites use the MySQL database from `server/.env`, so run migrations first. Setup deletes **all** messages and groups before it runs, so point `DB_NAME` at a scratch database.

[tests/e2e/chat-features.spec.js](tests/e2e/chat-features.spec.js) covers typing, voice upload and the OAuth buttons in a real browser. It needs both servers running. `@playwright/test` isn't in `package.json`, so install it before running `npx playwright test tests/e2e/chat-features.spec.js`.

<details>
<summary><strong>API and socket events</strong></summary>

Most routes live under `/api/auth/`. Everything except register, login, refresh and the OAuth routes needs `Authorization: Bearer <token>`.

```
POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/refresh
POST   /api/auth/logout
GET    /api/auth/profile
GET    /api/auth/validate
GET    /api/auth/users
POST   /api/auth/avatar                      multipart field "avatar"

POST   /api/auth/groups
GET    /api/auth/groups
GET    /api/auth/groups/:id
POST   /api/auth/groups/:id/members
DELETE /api/auth/groups/:id/members/:userId

POST   /api/auth/messages                    body: content + groupId or receiverId
POST   /api/auth/messages/audio              multipart field "audio"
POST   /api/auth/messages/:userId
GET    /api/auth/messages/:userId            ?page=1&limit=50
GET    /api/auth/groups/:groupId/messages    ?page=1&limit=50

GET    /api/auth/oauth/providers
GET    /api/auth/oauth/google
GET    /api/auth/oauth/google/callback
GET    /api/auth/oauth/github
GET    /api/auth/oauth/github/callback

POST   /api/exports/messages                 202 + jobId
GET    /api/exports/:jobId                   state, then the download path when done
```

| Area | Client to server | Server to client |
|---|---|---|
| Chat | `typing`, `stop_typing` | `direct_message`, `group_message`, `added_to_group`, `typing`, `stop_typing`, `transcript_ready` |
| 1:1 calls | `call_request`, `call_accepted`, `call_rejected`, `ice_candidate`, `call_end` | `incoming_call`, `call_accepted`, `call_rejected`, `ice_candidate`, `call_ended` |
| Screen share | `screen_share_started`, `screen_share_stopped` | same names |
| Group calls | `group_call_start`, `group_call_join`, `group_call_offer`, `group_call_answer`, `group_ice_candidate`, `group_call_leave`, `group_call_check` | `group_call_ring`, `group_call_state`, `group_call_peer_joined`, `group_call_offer`, `group_call_answer`, `group_ice_candidate`, `group_call_peer_left`, `group_call_ended` |

</details>

## Project structure

```
.
├── app/                    Next.js client (App Router)
│   ├── page.js             chat UI, socket handlers, WebRTC calls
│   ├── components/         VoiceRecorder, AudioMessage, OAuthButtons
│   ├── auth/callback/      OAuth landing page
│   └── sounds.js           Web Audio ringtones and message sounds
├── server/                 Express + Socket.IO API
│   ├── server.js           routes and Socket.IO events
│   ├── worker.js           BullMQ worker: exports + scheduled cleanup
│   ├── queues/, jobs/      queue setup and job handlers
│   ├── routes/, controllers/, services/, validators/, middlewares/
│   ├── models/             Sequelize models
│   ├── migrations/         sequelize-cli migrations
│   └── tests/              Jest suites
├── tests/e2e/              Playwright spec
├── https-dev.js            HTTPS proxy for testing calls on a phone
├── generate-cert.js        self-signed certificate generator
├── docker-compose.yml      MySQL + API + client
└── Dockerfile              client image (the API has server/Dockerfile)
```

## Design decisions and trade-offs

- **No Passport for OAuth.** Each provider is three HTTP calls: authorize redirect, code exchange, profile fetch. Passport would bring in `passport`, two strategy packages and `express-session` for that, so the flow is written by hand.
- **Transcription never blocks delivery.** The voice message is saved and broadcast first, and Whisper runs after the response. No key or a failed call just means no transcript.
- **Exports run outside the API process.** A full message history can take a while to build, so the API only enqueues it. The worker can be restarted without touching the API, and BullMQ handles retries.
- **Mesh group calls, STUN only.** There's no media server to run, but each person sends a stream to every other peer, so it suits small groups. Without a TURN server, calls between some strict NATs won't connect.
- **State held in memory.** Active group calls, OAuth `state` tokens and the logout token blacklist live in process memory. That keeps things simple, but a restart clears them and only one API instance can run.
- **Tokens in `localStorage`.** Easy to use for both REST and the socket handshake, but any script on the page can read them. An httpOnly cookie would be safer.
- **Development shortcuts.** Outside `NODE_ENV=production`, sockets without a token connect as a guest. The Jest test app ([tests/setup.js](server/tests/setup.js)) re-declares the socket handlers instead of importing `server.js`, so the two have to be kept in sync.

**What I'd build next**

- Finish OAuth on the client: `/auth/callback` saves the token under different `localStorage` keys than the chat page reads
- A TURN server for calls across strict NATs
- The Socket.IO Redis adapter and Redis-backed state, so more than one API instance can run
- Check the group admin role on member changes (roles are stored, not checked yet)
- Rate limiting on socket events
- Read receipts in the UI (`isRead` is already set when a DM thread is opened)

## Author

Built by [@mrmizan97](https://github.com/mrmizan97). Released under the MIT license.
