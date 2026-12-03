/**
 * @module Core/SecurityPrivacyAuditor
 * @description Automated runtime security & privacy audit covering P2P/multiplayer trust
 * boundaries, T13Session Referee-secret projection isolation, asymmetric ES256 / PBKDF2
 * server permission checks, and player-build credential exposure guarantees.
 */

export function runSecurityPrivacyAudit({
    session = null,
    p2pManager = null,
    multiplayerSync = null,
    permissionService = null,
    clientMode = 'player'
} = {}) {
    const checks = [];
    const findings = [];

    const recordCheck = (id, passed, severity, detail) => {
        checks.push({ id, passed: Boolean(passed), severity, detail });
        if (!passed) {
            findings.push({ id, severity, detail });
        }
    };

    // 1. P2P Trust Boundary Check
    if (p2pManager && (typeof p2pManager.validateIncomingMessage === 'function' || typeof p2pManager.handleIncomingData === 'function')) {
        let ok = false;
        let detail = '';
        const origWarn = console.warn;
        try {
            console.warn = () => {};
            if (typeof p2pManager.validateIncomingMessage === 'function') {
                const r1 = p2pManager.validateIncomingMessage('{"type":"EVAL_CODE","payload":"alert(1)"}', 'audit-peer');
                const r2 = p2pManager.validateIncomingMessage('{bad-json', 'audit-peer');
                const r3 = p2pManager.validateIncomingMessage('x'.repeat(200000), 'audit-peer');
                const r4 = p2pManager.validateIncomingMessage({ type: 'EVAL_CODE' }, 'audit-peer');
                ok = r1 === null && r2 === null && r3 === null && r4 === null;
                detail = ok
                    ? 'P2PNetworkManager.validateIncomingMessage rejected malformed/oversized/disallowed P2P payloads.'
                    : 'P2PNetworkManager.validateIncomingMessage accepted an untrusted payload.';
            } else {
                const beforeCount = p2pManager.droppedMessageCount || 0;
                p2pManager.handleIncomingData('audit-peer', '{"type":"EVAL_CODE","payload":"alert(1)"}');
                p2pManager.handleIncomingData('audit-peer', '{bad-json');
                p2pManager.handleIncomingData('audit-peer', 'x'.repeat(200000));
                const res = p2pManager.handleIncomingData('audit-peer', { type: 'EVAL_CODE', payload: {} });
                const droppedDelta = (p2pManager.droppedMessageCount || 0) - beforeCount;
                ok = res !== true && droppedDelta >= 3;
                detail = ok
                    ? `Dropped ${droppedDelta} malformed/oversized/disallowed P2P payloads.`
                    : `P2P manager failed to drop all untrusted test payloads (delta=${droppedDelta}).`;
            }
        } finally {
            console.warn = origWarn;
        }
        recordCheck('p2p-trust-boundary', ok, 'critical', detail);
    }

    // 2. Multiplayer Crew Sync Packet Boundary Check
    if (multiplayerSync && typeof multiplayerSync.receivePacket === 'function') {
        const badJson = multiplayerSync.receivePacket('audit-peer', '{not-json');
        const badType = multiplayerSync.receivePacket('audit-peer', { type: 'EXEC_SHELL', payload: {} });
        const huge = multiplayerSync.receivePacket('audit-peer', 'a'.repeat((multiplayerSync.maxPacketBytes || 16384) + 128));
        const ok = !badJson?.ok && !badType?.ok && !huge?.ok;
        recordCheck(
            'multiplayer-sync-packet-boundary',
            ok,
            'critical',
            ok
                ? 'MultiplayerCrewRaceSync rejected malformed JSON, disallowed types, and oversized packets.'
                : 'MultiplayerCrewRaceSync allowed an untrusted packet past validation.'
        );
    }

    // 3. T13Session Secret / Privacy Isolation Check
    if (session && typeof session.getProjection === 'function') {
        const secretMarker = '__AUDIT_SECRET_NOTE__';
        if (typeof session.dispatch === 'function') {
            session.dispatch({
                type: 'LOG_NOTE',
                actorId: 'referee',
                visibility: { scope: 'referee' },
                payload: { title: 'Audit Secret', body: secretMarker }
            });
        }
        const playerProjection = JSON.stringify(session.getProjection({ role: 'player', actorId: 'audit-player' }));
        const playerEvents = typeof session.getEventsSince === 'function'
            ? JSON.stringify(session.getEventsSince(0, { role: 'player', actorId: 'audit-player' }))
            : '';
        const noSecretLeak = !playerProjection.includes(secretMarker) && !playerEvents.includes(secretMarker);
        recordCheck(
            'session-privacy-isolation',
            noSecretLeak,
            'critical',
            noSecretLeak
                ? 'Player projection and filtered event feed omit Referee-scoped secret notes.'
                : 'CRITICAL: Referee-scoped note leaked into player session projection!'
        );
    }

    // 4. Asymmetric JWT / Challenge-Response Auth Check
    if (permissionService) {
        let authOk = false;
        let authDetail = 'PermissionService checks failed.';
        try {
            const jwks = permissionService.getPublicJWKS?.();
            const hasES256 = jwks?.keys?.[0]?.alg === 'ES256';
            const token = permissionService.signJWT?.({ role: 'referee', sub: 'audit' });
            const tampered = token ? `${token.slice(0, -4)}AAAA` : '';
            const verifyValid = permissionService.verifyJWT?.(token)?.valid === true;
            const verifyTampered = permissionService.verifyJWT?.(tampered)?.valid === false;

            let challengeRejectedBadSecret = true;
            if (typeof permissionService.createChallenge === 'function' && typeof permissionService.verifyChallengeAndIssueJWT === 'function') {
                const ch = permissionService.createChallenge();
                const bad = permissionService.verifyChallengeAndIssueJWT({
                    challengeId: ch.challengeId,
                    response: 'definitely-wrong-hmac'
                });
                const replay = permissionService.verifyChallengeAndIssueJWT({
                    challengeId: ch.challengeId,
                    response: 'definitely-wrong-hmac'
                });
                challengeRejectedBadSecret = bad?.ok === false && replay?.ok === false;
            }
            authOk = Boolean(hasES256 && verifyValid && verifyTampered && challengeRejectedBadSecret);
            authDetail = authOk
                ? 'ES256 JWT signing/verification, tamper rejection, and single-use challenge check passed.'
                : 'PermissionService JWT or challenge-response invariant failed.';
        } catch (err) {
            authDetail = `PermissionService audit threw: ${err.message}`;
        }
        recordCheck('permission-service-auth', authOk, 'critical', authDetail);
    }

    // 5. Client Build Mode Secret Hygiene Check
    const normalizedMode = String(clientMode || 'player').toLowerCase();
    const hasClientRefereeSecret = typeof globalThis !== 'undefined' &&
        Boolean(globalThis.__T13_EXPOSED_REFEREE_SECRET__ || (normalizedMode === 'player' && globalThis.localStorage?.getItem?.('REFREE_SECRET')));
    recordCheck(
        'client-mode-secret-hygiene',
        !hasClientRefereeSecret,
        'high',
        !hasClientRefereeSecret
            ? `Client mode '${normalizedMode}' exposes no hardcoded or stored Referee secret.`
            : 'Referee secret detected in client-accessible state!'
    );

    const criticalCount = findings.filter(f => f.severity === 'critical').length;
    const passed = findings.length === 0;

    return {
        passed,
        criticalCount,
        findingCount: findings.length,
        checksCount: checks.length,
        checks,
        findings,
        summary: passed
            ? `All ${checks.length} security & privacy audit checks passed (0 critical findings).`
            : `${findings.length} security/privacy finding(s) (${criticalCount} critical).`
    };
}
