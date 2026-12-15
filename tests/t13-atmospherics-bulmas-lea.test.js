import test from 'node:test';
import assert from 'node:assert/strict';

import {
    T13Atmospherics,
    getToneShiftForTension
} from '../src/t13ne/modules/systems/T13Atmospherics.js';

import {
    ThreeAtmosphericDriver,
    WebAudioStemMixer,
    AnimationTriggerAdapter,
    AtmosphericPackEditorController
} from '../src/t13ne/modules/systems/T13AtmosphericDrivers.js';

import {
    loadBulmasArchetypes,
    getBulmaArchetype,
    createDominionSwarm,
    resolveLeaAction
} from '../src/t13ne/modules/mechanics/T13BulmasLea.js';

test('T13Atmospherics resolves packs, mood layers, sensory channels, and tone shifts', () => {
    const atmos = new T13Atmospherics();
    const { validation } = atmos.registerPack({
        id: 'lea-forest',
        gameId: 't13-core',
        name: 'Lea Forest Pack',
        defaultCue: {
            audio: { musicStem: 'forest-calm', ambientLoop: 'wind-leaves' },
            visuals: { lightingPreset: 'daylight', fogDensity: 0.02, shaderMood: 'verdant' }
        },
        tensionCues: {
            10: {
                audio: { musicStem: 'forest-dread', sfxTriggers: ['twig-snap'] },
                visuals: { lightingPreset: 'night', fogDensity: 0.08 }
            }
        }
    });

    assert.equal(validation.valid, true);

    atmos.pushMoodLayer({
        id: 'vermis-aura',
        priority: 5,
        sensory: {
            tactile: ['damp-earth'],
            olfactory: ['ozone-moss']
        },
        animations: ['lea-shimmer'],
        narrativeTags: ['lea-active']
    });

    const resolved = atmos.resolveSceneAtmosphere({ tensionLevel: 10 });
    assert.equal(resolved.tensionLevel, 10);
    assert.equal(resolved.tensionName, 'Dread');
    assert.equal(resolved.toneShift.tier, 'Suspense');
    assert.equal(resolved.toneShift.stressMultiplier, 1.5);
    assert.equal(resolved.cue.audio.musicStem, 'forest-dread');
    assert.deepEqual(resolved.sensory.tactile, ['damp-earth']);
    assert.deepEqual(resolved.sensory.olfactory, ['ozone-moss']);
    assert.ok(resolved.appliedLayers.includes('mood:vermis-aura'));

    assert.equal(getToneShiftForTension(5).tier, 'Pressure');
    assert.equal(atmos.popMoodLayer('vermis-aura'), true);
});

test('T13AtmosphericDrivers headless drivers and Workbench editor controller work', () => {
    const atmos = new T13Atmospherics({
        packs: [{
            id: 'driver-pack',
            gameId: 't13-core',
            defaultCue: {
                audio: { musicStem: 'stem-a', ambientLoop: 'loop-a', sfxTriggers: ['chime'] },
                visuals: { lightingPreset: 'lea', fogDensity: 0.04, shaderMood: 'ethereal' },
                animations: ['portal-open']
            }
        }]
    });
    const resolved = atmos.resolveSceneAtmosphere({ tensionLevel: 6 });

    const scene = { fog: { density: 0 } };
    const ambientLight = { intensity: 0 };
    const directionalLight = { intensity: 0 };
    const threeDriver = new ThreeAtmosphericDriver({ scene, ambientLight, directionalLight });
    const threeState = threeDriver.apply(resolved);

    assert.equal(threeState.lightingPreset, 'lea');
    assert.equal(scene.fog.density, 0.04);
    assert.equal(threeDriver.shaderUniforms.uTensionLevel.value, 6);

    const sfxLog = [];
    const mixer = new WebAudioStemMixer({ onTriggerSfx: (sfx) => sfxLog.push(sfx) });
    const audioState = mixer.apply(resolved);
    assert.equal(audioState.musicStem, 'stem-a');
    assert.deepEqual(sfxLog, ['chime']);

    const animLog = [];
    const animAdapter = new AnimationTriggerAdapter({ onPlayAnimation: (a) => animLog.push(a) });
    animAdapter.apply(resolved);
    assert.deepEqual(animLog, ['portal-open']);

    const editor = new AtmosphericPackEditorController();
    const editRes = editor.setCue('tensionCues', '8', {
        visuals: { lightingPreset: 'ember' }
    });
    assert.equal(editRes.valid, true);
    assert.equal(editor.dirty, true);
    assert.ok(editor.exportJSON().includes('ember'));
});

test('T13BulmasLea loads archetypes, Dominion swarms, and Lea rules', () => {
    const archetypes = loadBulmasArchetypes();
    assert.ok(Array.isArray(archetypes) && archetypes.length >= 5);

    const ant = getBulmaArchetype('Ant', archetypes);
    assert.ok(ant);
    assert.equal(ant.swarmCapable, true);

    const smallSwarm = createDominionSwarm({ archetype: 'Ant', bodyCount: 4, incarnaScore: 1, dominionControl: 1 });
    assert.equal(smallSwarm.coherent, true);
    assert.equal(smallSwarm.coordinationPenalty, 0);

    const hugeSwarm = createDominionSwarm({ archetype: 'Ant', bodyCount: 15, incarnaScore: 1, dominionControl: 1 });
    assert.equal(hugeSwarm.coherent, false);
    assert.ok(hugeSwarm.coordinationPenalty > 0);

    const cephOk = resolveLeaAction({ archetype: 'Cephalopod', action: 'multi_path', incarnaScore: 3, targetPaths: 3 });
    assert.equal(cephOk.allowed, true);

    const gateButterfly = resolveLeaAction({ archetype: 'Butterfly', action: 'open_gate', incarnaScore: 1 });
    assert.equal(gateButterfly.allowed, true);

    const badgerMagic = resolveLeaAction({ archetype: 'Badger', action: 'lea_magic', scale: 'microscopic' });
    assert.equal(badgerMagic.magicBonus, 2);
    assert.equal(badgerMagic.scale, 'microscopic');
});
