import test from 'node:test';
import assert from 'node:assert/strict';

import {
    SONG_TOTAL_BEATS,
    SONG_EXTENDED_BEATS,
    composeSongSectionsForBeatCount,
    buildSongSectionsForSystems,
    derivePlanetChordFromCoords
} from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeSong.js';
import {
    StationEconomyController,
    DEFAULT_RELATIONSHIP_AXES,
    buildStationPOIs
} from '../src/t13ne/games/wormhole-racers/StationEconomyController.js';

test('Flexible wormholeSong composes exact beatCounts across arbitrary race lengths', () => {
    const systems = [
        { id: 'sys-a', name: 'Alpha', x: 1, y: 2, z: 3 },
        { id: 'sys-b', name: 'Beta', x: 4, y: 5, z: 6 },
        { id: 'sys-c', name: 'Gamma', x: 7, y: 8, z: 9 }
    ];

    for (const beatCount of [64, 128, 200, SONG_TOTAL_BEATS, SONG_EXTENDED_BEATS, 600, 1000]) {
        const sections = composeSongSectionsForBeatCount(beatCount);
        const totalBeats = sections.reduce((sum, s) => sum + s.beats, 0);
        assert.equal(totalBeats, beatCount, `composeSongSectionsForBeatCount(${beatCount}) must sum to ${beatCount}`);
        for (const sec of sections) {
            assert.ok(sec.beats >= 1, `Section ${sec.id} must have >= 1 beat`);
            const keySum = sec.keys.reduce((sum, k) => sum + k.beats, 0);
            assert.equal(keySum, sec.beats, `Section ${sec.id} keys must sum to section beats`);
        }

        const systemSong = buildSongSectionsForSystems(systems, { beatCount });
        const sysTotal = systemSong.reduce((sum, s) => sum + s.beats, 0);
        assert.equal(sysTotal, beatCount, `buildSongSectionsForSystems(..., { beatCount: ${beatCount} }) must sum to ${beatCount}`);
    }

    const chord = derivePlanetChordFromCoords(12.5, -3.25, 8.0);
    assert.equal(chord.notes.length, 3);
    assert.equal(chord.ratios.length, 3);
    assert.ok(chord.rootNote);
});

test('Stage 15.1: visitStationPOI resolves T13-driven outcomes, costs, and relationship updates', () => {
    const ctrl = new StationEconomyController({ startingWealth: 50, startingChi: 4 });
    const notDocked = ctrl.visitStationPOI('bar');
    assert.equal(notDocked.ok, false);
    assert.equal(notDocked.error, 'NOT_DOCKED');

    const station = {
        id: 'station-kestrel',
        name: 'Kestrel Free Dock',
        localSeed: 'kestrel-seed-15',
        pois: []
    };
    station.pois = buildStationPOIs(station, { seed: 'sys-15' });
    assert.ok(station.pois.length >= 5);

    ctrl.dockAt(station);

    const missingPoi = ctrl.visitStationPOI('nonexistent-poi');
    assert.equal(missingPoi.ok, false);
    assert.equal(missingPoi.error, 'POI_NOT_FOUND');

    const barVisit = ctrl.visitStationPOI('bar', { action: 'buy_round', wealthCost: 5 });
    assert.equal(barVisit.ok, true);
    assert.equal(barVisit.poi.kind, 'bar');
    assert.equal(barVisit.remainingWealth, 45);
    assert.ok(barVisit.outcome.rumor);
    assert.ok(barVisit.outcome.relationshipUpdate.ok);
    assert.equal(barVisit.outcome.relationshipUpdate.axes.trust, 5);
    assert.equal(barVisit.outcome.relationshipUpdate.axes.respect, 3);

    const contractVisit = ctrl.visitStationPOI(station.pois[0].id, {
        action: 'accept_contract',
        entityId: 'faction-sable-runners'
    });
    assert.equal(contractVisit.ok, true);
    const rel = ctrl.getRelationship('faction-sable-runners');
    assert.equal(rel.axes.debt, 5);
    assert.equal(rel.axes.trust, 2);
});

test('Stage 15.2: 5+ Story-Extensible Relationship Vectors read, update, clamp, and serialize', () => {
    assert.ok(DEFAULT_RELATIONSHIP_AXES.length >= 5);
    for (const axis of ['trust', 'rivalry', 'debt', 'respect', 'fear']) {
        assert.ok(DEFAULT_RELATIONSHIP_AXES.includes(axis));
    }

    const ctrl = new StationEconomyController();
    const initial = ctrl.getRelationship('npc-kael');
    assert.equal(initial.axes.trust, 0);
    assert.equal(initial.axes.rivalry, 0);
    assert.equal(initial.axes.debt, 0);
    assert.equal(initial.axes.respect, 0);
    assert.equal(initial.axes.fear, 0);

    const updated = ctrl.updateRelationship('npc-kael', {
        trust: 25,
        rivalry: 15,
        debt: -10,
        respect: 40,
        fear: 5,
        kinship: 12 // story-extensible custom axis
    }, { entityType: 'racer', reason: 'saved_in_gate_3' });

    assert.equal(updated.ok, true);
    assert.equal(updated.axes.trust, 25);
    assert.equal(updated.axes.kinship, 12);

    // Clamping check
    const clamped = ctrl.updateRelationship('npc-kael', { trust: 200, fear: -200 });
    assert.equal(clamped.axes.trust, 100);
    assert.equal(clamped.axes.fear, -100);

    const listed = ctrl.listRelationships({ entityType: 'racer' });
    assert.equal(listed.length, 1);
    assert.equal(listed[0].entityId, 'npc-kael');

    // Serialization round-trip
    const serialized = ctrl.serializeRelationships();
    const ctrl2 = new StationEconomyController();
    const deser = ctrl2.deserializeRelationships(serialized);
    assert.equal(deser.ok, true);
    assert.equal(deser.count, 1);

    const restored = ctrl2.getRelationship('npc-kael');
    assert.equal(restored.axes.trust, 100);
    assert.equal(restored.axes.kinship, 12);
    assert.equal(restored.entityType, 'racer');
    assert.equal(restored.history.length, 2);
});
