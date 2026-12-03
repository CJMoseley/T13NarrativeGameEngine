# Security and Bug Fixes

## Review scope

This review focused on exploitable security issues and correctness bugs in the server's
session authentication and authorization paths.

All three findings have been fixed. The implemented safeguards use the JWT subject
and session claim as authoritative identity, reject mismatched session/actor values
for HTTP and WebSocket traffic, and restrict player-token issuance to an authenticated
referee for the same session.

## HIGH: User-controlled actor identity

**Affected code**

- `server/index.js`: `/api/v1/auth/player-token`
- `server/index.js`: `/api/v1/sessions/:sessionId/command`
- `server/index.js`: WebSocket registration
- `server/PermissionService.js`: `issuePlayerJWT`

**Problem**

The player-token endpoint signs a JWT for any `actorId` supplied by the caller.
The command endpoint also accepts anonymous commands and treats the command's
`actorId` as the caller's identity. A client can therefore impersonate an existing
player and mutate resources owned by that player. WebSocket clients can likewise
register using identity values supplied by the client.

**Required fix**

1. Require authenticated, non-anonymous access to session commands and player
   projections.
2. Stop issuing player JWTs for arbitrary identities. Bind issuance to an
   authenticated invitation, session membership, or other server-verified identity.
3. Derive `actorId` exclusively from the verified token subject. Do not accept it
   as an override from a command body or WebSocket registration message.
4. Reject `invalid-token` and `anonymous` authentication contexts on protected
   endpoints; do not downgrade them to the player role.
5. Return `401` for missing/invalid authentication and `403` for an authenticated
   caller attempting to act as a different actor.

**Suggested checks**

- Add a test proving an unauthenticated command cannot update another actor's
  character or session-owned resource.
- Add a test proving a request with `command.actorId` different from the token
  subject is rejected.
- Add a test proving `/api/v1/auth/player-token` cannot issue a token for an
  existing arbitrary actor without server-verified membership.
- Add WebSocket tests for spoofed and changed actor identities.

## HIGH: Private projections accept an arbitrary actor

**Affected code**

- `server/index.js`: `GET /api/v1/sessions/:sessionId/projection`

**Problem**

The `actorId` query parameter takes precedence over the authenticated identity.
An unauthenticated caller can ask for any actor's projection and receive that
actor's private hand and other actor-specific state.

**Required fix**

1. Remove the `actorId` query override.
2. Require a valid token and derive the projection viewer from its verified
   `sub` claim and role.
3. Verify that the actor belongs to the requested session before building the
   projection.
4. If a referee needs another actor's projection for an explicit administrative
   workflow, expose a separate referee-only endpoint and authorize it explicitly.

**Suggested checks**

- Add a test proving a player can read only their own private hand.
- Add a test proving `?actorId=<victim>` cannot reveal the victim's private data.
- Add tests for anonymous, invalid, and authenticated non-member callers.

## HIGH: JWT session scope is not enforced

**Affected code**

- `server/PermissionService.js`: `resolveTokenAuth`
- `server/PermissionService.js`: `refereeMiddleware`
- `server/index.js`: projection, command, snapshot, and restore routes
- `server/index.js`: WebSocket registration

**Problem**

Player and referee JWTs contain a `sid` claim, but protected operations verify
only the signature. A token issued for one session can be reused against another
session. WebSocket registration additionally trusts client-supplied `sessionId`
and `actorId` values instead of the token's claims.

**Required fix**

1. Pass an expected session ID into token authentication, or perform a centralized
   comparison immediately after verification.
2. Require `claims.sid === requestedSessionId` for all session-scoped HTTP and
   WebSocket operations.
3. Derive the WebSocket session and actor from the verified JWT and reject a
   registration message that attempts to override either value.
4. For referee routes, ensure the token is a valid referee token for the exact
   route session before running the handler.
5. If a trusted bearer secret remains supported, scope it deliberately and avoid
   assigning it a different session through request parameters.
6. When restoring a snapshot, require the snapshot session ID to match the route
   session ID; do not replace another session using a body-controlled ID.

**Suggested checks**

- Add a test proving a token for `session-a` receives `401` or `403` on
  `session-b` for projection, command, snapshot, and restore requests.
- Add a WebSocket registration test for a mismatched token session and a
  client-supplied actor mismatch.
- Add a restore test proving a snapshot for one session cannot be loaded through a
  different session route.

## Verification plan

Verification completed:

1. Added HTTP and WebSocket regression coverage for anonymous access, actor spoofing,
   private projection leakage, cross-session token use, and session-mismatched restores.
2. The focused transport/auth suite passes: 5 tests.
3. The full Node suite passes: 255 tests.
4. The production Vite build completes successfully.
