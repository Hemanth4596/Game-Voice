# GameVoice

Zero-cost, real-time, **audio-only** browser voice communication platform designed for multiplayer gaming.

> **Status:** Code complete, connected to Supabase (`ovajcahdfibwekjzlwbc`, `eu-west-1`), backend/RLS smoke tests passing (11/11), and production build passing.

## Stack

- **Frontend:** React, Vite, TypeScript, Tailwind CSS v4, Lucide React
- **Backend:** Supabase PostgreSQL (`pgcrypto` bcrypt hashing), Anonymous Auth, Realtime Broadcast & Presence, `SECURITY DEFINER` RPCs
- **Voice:** Native WebRTC (`RTCPeerConnection` mesh with Perfect Negotiation), Web Audio API speaking indicators, public STUN servers
- **Hosting target:** GitHub Free + Vercel Hobby + Supabase Free

## Features

- Audio-only (no video, text chat, file sharing, screen sharing, or game integrations)
- Anonymous guest authentication (no email/password signup)
- Cryptographically generated room IDs (`GV-XXXX-XXXX`) + bcrypt-hashed passwords (shown once on creation)
- Fixed **24-hour** room expiration from creation (UTC)
- Up to **50 participants** per room (configurable internally; atomic `FOR UPDATE` backend enforcement)
- Role-based access control: Owner, Moderator, Member
- Independent microphone states (`selfMuted`, `moderationMuted`, `microphonePermissionGranted`, `pushToTalkActive`, `connectionAvailable`)
- Push-to-Talk with configurable shortcut, conflict detection, and reset on `blur` / `visibilitychange`
- Room administration: rename, lock/unlock, rotate password, capacity slider, kick, ban/unban, promote/demote, ownership transfer, moderation history, delete room

## Local Development

```bash
npm install
npm run dev
```

Build check:

```bash
npm run build
```

## Environment Variables

Copy `.env.example` to `.env.local` and fill in your Supabase project values:

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

Never place service-role keys, database passwords, or private secrets into `VITE_` variables.

## Deployment (GitHub + Vercel Hobby)

1. Ensure [supabase/migrations/0001_initial_schema.sql](supabase/migrations/0001_initial_schema.sql) is applied to your Supabase project and **Anonymous Sign-Ins** are enabled under **Authentication → Providers**.
2. Push this repository to GitHub (`.env.local` is already gitignored).
3. Import the repository into [Vercel](https://vercel.com) (Hobby free plan).
4. Add the frontend environment variables in Vercel Project Settings:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
5. Deploy (`vercel.json` is included for SPA routing and security headers including `Permissions-Policy: microphone=(self)`).
6. Open the production URL in two separate browsers/devices to test live WebRTC audio.

## Known Free-Tier & Architectural Limitations

- **Peer-to-peer WebRTC moderation:** A malicious client modifying its own browser can bypass client-side moderation mute enforcement. Strict server-enforced media muting requires an SFU architecture.
- **STUN-only connectivity:** Without a paid TURN relay, some strict NAT/firewall networks may not establish direct peer-to-peer connections.
- **Mesh scalability:** Supporting up to 50 simultaneous participants in pure WebRTC mesh can strain CPU and upload bandwidth on typical devices. Multi-browser testing is required; an SFU upgrade path should be evaluated if mesh limits are reached.
- **Anonymous identities:** Clearing browser data or starting a new guest session creates a new authenticated user ID, which may affect identity-based room bans.
- **Room expiration cleanup:** Backend checks mark expired rooms inactive and reject joins on access. For automatic background purging on Supabase Free, schedule `select public.cleanup_expired_rooms();` via `pg_cron` if enabled on your project.
