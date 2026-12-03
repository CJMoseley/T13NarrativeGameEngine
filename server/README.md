# T13 Session, VTT & Compute Server (`server/`)

Node.js Express + WebSocket backend powering canonical T13 Engine sessions, Referee authentication, P2P/multiplayer coordination, and static file serving.

## Default Ports
- **Main Engine & Session Server**: **`5713`** (`PORT` env override supported). Vite dev proxy also binds port **`5713`** (`vite.config.js`).
- **TTRPG Companion Dev Client**: **`5714`** (`ttrpg-companion/vite.config.js`).

## Key Modules
- `index.js`: Main HTTP + WebSocket server, CORS headers, `/health`, session routing, and lazy-loaded canonical ESM `T13Session` bridge.
- `PermissionService.js`: Role/permission checks enforcing Referee authority (`ES256` JWT / challenge verification).
- `StateStore.js`: In-memory/snapshot state persistence for active sessions.
- `NarrativeWriteFlowHandler.js`: Structured narrative write-flow handlers for plot/chronicle operations.
- `NameGeneratorFactory.js`: Server-side deterministic/procedural naming factory.

## Setup & Local Execution

```powershell
cd T13NarrativeGameEngine/server
npm ci
npm start
```

Health check endpoint: `http://localhost:5713/health`.

## Standalone Game Note
The zipped **Wormhole Racers** distribution (`games/wormhole-racers/`) runs client-side with serverless PeerJS WebRTC P2P lobbies and does **not** require `server/` to be running unless connecting to a hosted T13 Workbench/VTT session.
