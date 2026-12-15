import test from 'node:test';
import assert from 'node:assert/strict';

import { SpeciesPortraitRenderer } from '../src/t13ne/rendering/SpeciesPortraitRenderer.js';
import {
    SYNC_PACKET_TYPES,
    MultiplayerCrewRaceSync,
    computeStateHash
} from '../src/t13ne/games/wormhole-racers/MultiplayerCrewRaceSync.js';
import { GalacticWarDirector } from '../src/t13ne/games/wormhole-racers/GalacticWarDirector.js';

test('SpeciesPortraitRenderer generates deterministic descriptors, SVG, and Canvas 2D draw calls', () => {
    const renderer = new SpeciesPortraitRenderer({ defaultSize: 128 });

    const d1 = renderer.generateDescriptor({
        species: 'Synthetic',
        formation: 'Duo',
        characterTier: 'Hero',
        roleId: 'engineer',
        seed: 'kora-7'
    });
    const d2 = renderer.generateDescriptor({
        species: 'Synthetic',
        formation: 'Duo',
        characterTier: 'Hero',
        roleId: 'engineer',
        seed: 'kora-7'
    });

    assert.equal(d1.seedHash, d2.seedHash);
    assert.equal(d1.headShape, 'hex');
    assert.equal(d1.aura.badge, 'crown');

    const svg = renderer.renderSVG({ species: 'Reptilian', characterTier: 'Elite', seed: 'dax' });
    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.includes('data-species="Reptilian"'));
    assert.ok(svg.includes('</svg>'));

    const calls = [];
    const mockCtx = {
        save: () => calls.push('save'),
        restore: () => calls.push('restore'),
        fillRect: () => calls.push('fillRect'),
        beginPath: () => calls.push('beginPath'),
        arc: () => calls.push('arc'),
        fill: () => calls.push('fill'),
        stroke: () => calls.push('stroke'),
        moveTo: () => calls.push('moveTo'),
        lineTo: () => calls.push('lineTo')
    };
    const canvasDesc = renderer.renderToCanvas(mockCtx, { species: 'Avian', seed: 'sable' });
    assert.equal(canvasDesc.species, 'Avian');
    assert.ok(calls.includes('save'));
    assert.ok(calls.includes('restore'));
    assert.ok(calls.includes('arc'));
});

test('MultiplayerCrewRaceSync 3-peer P2P consensus reaches 2-of-3 quorum and detects desync', () => {
    const packets = [];
    const sync = new MultiplayerCrewRaceSync({
        localPeerId: 'peer-1',
        isHost: true,
        onBroadcast: (pkt) => packets.push(pkt)
    });

    const stateA = { tick: 42, u: 120.5, scores: { p1: 10, p2: 8 } };
    const stateB = { scores: { p2: 8, p1: 10 }, u: 120.5, tick: 42 }; // same canonical state, different key order
    const hashA = computeStateHash(stateA);
    const hashB = computeStateHash(stateB);
    assert.equal(hashA, hashB);

    const prop = sync.proposeConsensusState(42, stateA);
    assert.equal(prop.ok, true);
    assert.equal(prop.quorumReached, false);
    assert.ok(packets.some(p => p.type === SYNC_PACKET_TYPES.CONSENSUS_PROPOSAL));

    // Peer 2 disagrees (desync)
    const badHash = computeStateHash({ tick: 42, u: 999 });
    const v2 = sync.submitConsensusVote({ peerId: 'peer-2', tick: 42, stateHash: badHash });
    assert.equal(v2.desyncDetected, true);
    assert.equal(v2.quorumReached, false);

    // Peer 3 agrees with Peer 1 -> 2-of-3 quorum reached
    const v3 = sync.submitConsensusVote({ peerId: 'peer-3', tick: 42, stateHash: hashB });
    assert.equal(v3.quorumReached, true);
    assert.equal(v3.consensusHash, hashA);

    const status = sync.getConsensusStatus(42);
    assert.equal(status.quorumReached, true);
    assert.equal(status.desyncDetected, true);
    assert.deepEqual(status.conflictingPeers, ['peer-2']);
    assert.deepEqual(status.resolvedState, stateA);
});

test('GalacticWarDirector manages frontlines, escalation, sector flips, and race hooks', () => {
    const director = new GalacticWarDirector({
        initialEscalation: 20,
        factions: [
            { id: 'solaris', name: 'Solaris Pact', strength: 70 },
            { id: 'voidborn', name: 'Voidborn Syndicate', strength: 65 }
        ],
        sectors: [
            { id: 'sec-alpha', controllerId: 'solaris', controlScore: 30, neighbors: ['sec-beta'] },
            { id: 'sec-beta', controllerId: 'voidborn', controlScore: 80, neighbors: ['sec-alpha'] }
        ]
    });

    assert.equal(director.getWarPhase(), 'cold_war');
    const frontlines = director.getFrontlines();
    assert.equal(frontlines.length, 2);
    assert.equal(frontlines[0].isBorderFrontline, true);

    const outcome = director.applyRaceOutcome({
        sectorId: 'sec-alpha',
        winnerFactionId: 'voidborn',
        loserFactionId: 'solaris',
        margin: 3
    });
    assert.equal(outcome.ok, true);
    assert.equal(outcome.flipped, true);
    assert.equal(outcome.controllerId, 'voidborn');
    assert.equal(director.getWarPhase(), 'skirmish');

    director.escalateWar(60, 'major_offensive');
    assert.equal(director.getWarPhase(), 'total_war');

    const mods = director.getRaceModifiers('sec-alpha');
    assert.equal(mods.warPhase, 'total_war');
    assert.equal(mods.isContested, true);
    assert.equal(mods.hazardMultiplier, 1.5);

    director.deescalateWar(40, 'ceasefire');
    assert.equal(director.getWarPhase(), 'skirmish');
});
