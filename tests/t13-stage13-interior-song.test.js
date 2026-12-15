import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { ShipInteriorController, SHIP_CLASS_LAYOUTS } from '../src/t13ne/games/wormhole-racers/ShipInteriorController.js';
import {
    SONG_TOTAL_BEATS,
    SONG_EXTENDED_BEATS,
    SONG_SECTIONS_416,
    buildSongSectionsForSystems,
    derivePlanetChordFromCoords
} from '../src/t13ne/modules/minigames/adapters/wormhole/wormholeSong.js';

describe('Stage 13: Interior Hazards & 416-Beat Song', () => {
    it('supports multi-deck ship-class floorplan layouts (scout, racer, corvette, freighter)', () => {
        const expectedDecks = { scout: 1, racer: 2, corvette: 3, freighter: 4 };
        for (const [shipClass, deckCount] of Object.entries(expectedDecks)) {
            assert.equal(SHIP_CLASS_LAYOUTS[shipClass].deckCount, deckCount);
            const ctrl = new ShipInteriorController({ components: [] }, { shipClass });
            const layout = ctrl.getDeckLayout();
            assert.equal(layout.shipClass, shipClass);
            assert.equal(layout.deckCount, deckCount);
            assert.equal(layout.decks.length, deckCount);
            const snap = ctrl.getSnapshot();
            assert.equal(snap.shipClass, shipClass);
            assert.equal(snap.deckCount, deckCount);
        }
    });

    it('evaluates G-force and turbulence footing with Mag Boots stabilization', () => {
        const ctrl = new ShipInteriorController({ components: [] }, { shipClass: 'racer' });
        ctrl.crewMembers.set('local-player', {
            crewId: 'local-player',
            currentRoomId: 'interior_helm',
            pos: [0, 0, 0],
            yaw: 0,
            pitch: 0,
            magBoots: false
        });

        const unstabilized = ctrl.evaluateFooting('local-player', { gForce: 4.5, turbulence: 0.9 });
        assert.equal(unstabilized.ok, true);
        assert.equal(unstabilized.magBoots, false);
        assert.equal(unstabilized.stable, false);
        assert.ok(unstabilized.slipRisk >= 0.55);

        ctrl.crewMembers.get('local-player').magBoots = true;
        const stabilized = ctrl.evaluateFooting('local-player', { gForce: 4.5, turbulence: 0.9 });
        assert.equal(stabilized.ok, true);
        assert.equal(stabilized.magBoots, true);
        assert.equal(stabilized.magBootsStabilized, true);
        assert.equal(stabilized.stable, true);
        assert.equal(stabilized.footingState, 'stable');
    });

    it('triggers and contains localized fire, plasma_leak, and hull_decompression hazards', () => {
        const ctrl = new ShipInteriorController({ components: [] }, { shipClass: 'corvette' });
        const roomIds = Array.from(ctrl.rooms.keys());
        const r0 = roomIds[0] || 'interior_engineering';
        const r1 = roomIds[1] || r0;
        const fire = ctrl.triggerHazard({ type: 'fire', roomId: r0, severity: 0.7 });
        const plasma = ctrl.triggerHazard({ type: 'plasma_leak', roomId: r0, severity: 0.8 });
        const decomp = ctrl.triggerHazard({ type: 'hull_decompression', roomId: r1, severity: 0.9 });

        assert.equal(ctrl.getActiveHazards().length, 3);
        if (r0 !== r1) {
            assert.equal(ctrl.getActiveHazards(r0).length, 2);
        }
        assert.equal(fire.type, 'fire');
        assert.equal(plasma.type, 'plasma_leak');
        assert.equal(decomp.type, 'hull_decompression');

        ctrl.containHazard(fire.id, 'local-player', { amount: 0.6 });
        const finished = ctrl.containHazard(fire.id, 'local-player', { amount: 0.6 });
        assert.equal(finished.contained, true);
        assert.equal(finished.active, false);
        assert.equal(ctrl.getActiveHazards().length, 2);
    });

    it('manages airlock boarding encounter state and repelling boarders', () => {
        const ctrl = new ShipInteriorController({ components: [] }, { shipClass: 'freighter' });
        assert.equal(ctrl.getBoardingEncounterState().active, false);

        const started = ctrl.startBoardingEncounter({ airlockId: 'airlock_port', hostiles: 3 });
        assert.equal(started.active, true);
        assert.equal(started.state, 'breaching');
        assert.equal(started.hostiles, 3);

        const mid = ctrl.repelBoarders('local-player', { force: 1 });
        assert.equal(mid.active, true);
        assert.equal(mid.state, 'engaged');
        assert.equal(mid.hostiles, 2);

        const end = ctrl.repelBoarders('local-player', { force: 2 });
        assert.equal(end.active, false);
        assert.equal(end.state, 'repelled');
        assert.equal(end.outcome, 'repelled');
        assert.equal(end.hostiles, 0);
    });

    it('supports 416-beat extended race song arrangement alongside 288-beat default', () => {
        assert.equal(SONG_TOTAL_BEATS, 288);
        assert.equal(SONG_EXTENDED_BEATS, 416);

        const defaultSections = buildSongSectionsForSystems([{ id: 'sol', name: 'Sol', x: 0, y: 0, z: 0 }]);
        const defaultBeats = defaultSections.reduce((sum, s) => sum + s.beats, 0);
        assert.equal(defaultBeats, 288);

        const extendedSections = buildSongSectionsForSystems(
            [{ id: 'sol', name: 'Sol', x: 0, y: 0, z: 0 }, { id: 'vega', name: 'Vega', x: 12, y: -4, z: 25 }],
            { beatCount: 416 }
        );
        const extendedBeats = extendedSections.reduce((sum, s) => sum + s.beats, 0);
        assert.equal(extendedBeats, 416);
        assert.equal(SONG_SECTIONS_416.reduce((sum, s) => sum + s.beats, 0), 416);
    });

    it('derives deterministic 3-note planet chords from 3D galactic coordinates (x, y, z)', () => {
        const c1 = derivePlanetChordFromCoords(12.5, -3.2, 48.0);
        const c1Repeat = derivePlanetChordFromCoords(12.5, -3.2, 48.0);
        const c2 = derivePlanetChordFromCoords(-90.1, 14.7, 2.3);

        assert.deepEqual(c1, c1Repeat);
        assert.equal(c1.notes.length, 3);
        assert.equal(c1.ratios.length, 3);
        assert.equal(typeof c1.quality, 'string');
        assert.equal(c1.rootNote, c1.notes[0]);
        assert.notDeepEqual(c1.coords, c2.coords);
    });
});
