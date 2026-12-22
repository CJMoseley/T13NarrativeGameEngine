import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    CREATION_MODES,
    CHARACTER_MODELS,
    EXTRA_SUBTYPES,
    AGE_CATEGORIES,
    EXPERIENCE_TIERS,
    ARCHETYPE_STAT_SCHEMES,
    INTEGRATION_TYPES,
    createCharacter,
    createGuidedCharacterSession,
    transformIntoMonster,
    generateRoleNPC,
    T13CharacterSpinner
} from '../src/t13ne/modules/characters/T13CharacterCreator.js';

describe('T13CharacterCreator', () => {
    describe('1. Random mode determinism', () => {
        it('produces identical characters for the same seed and includes non-empty cardDraws', () => {
            const charA = createCharacter({
                mode: CREATION_MODES.RANDOM,
                seed: 'deterministic-seed-42',
                genre: 'Sci-Fi',
                era: 'Far Future'
            });
            const charB = createCharacter({
                mode: CREATION_MODES.RANDOM,
                seed: 'deterministic-seed-42',
                genre: 'Sci-Fi',
                era: 'Far Future'
            });

            assert.equal(charA.mode, 'random');
            assert.equal(charA.id, charB.id);
            assert.equal(charA.name, charB.name);
            assert.equal(charA.model, charB.model);
            assert.equal(charA.scale, charB.scale);
            assert.deepEqual(charA.statblock, charB.statblock);
            assert.deepEqual(charA.hitches, charB.hitches);
            assert.deepEqual(charA.cardDraws, charB.cardDraws);
            assert.ok(Array.isArray(charA.cardDraws), 'cardDraws should be an array');
            assert.ok(charA.cardDraws.length > 0, 'cardDraws should be non-empty in random mode');
        });
    });

    describe('2. All 5 character models', () => {
        it('Extra model: Vex, Chorus, Cast, Force-of-Nature have appropriate masterAnnex types', () => {
            const expectedMasterTypes = {
                Vex: 'Skill',
                Chorus: 'Talent',
                Cast: 'Power',
                'Force-of-Nature': 'Super-Annex'
            };

            assert.equal(EXTRA_SUBTYPES.length, 4);
            for (const [subtype, expectedType] of Object.entries(expectedMasterTypes)) {
                const char = createCharacter({
                    mode: CREATION_MODES.SPECIFIED,
                    seed: `extra-${subtype}`,
                    model: 'Extra',
                    subtype
                });
                assert.equal(char.model, 'Extra');
                assert.equal(char.subtype, subtype);
                assert.ok(char.masterAnnex, `Extra(${subtype}) should have a masterAnnex`);
                assert.equal(char.masterAnnex.annexType, expectedType);
                assert.ok(Number.isFinite(char.masterAnnex.boon));
            }
        });

        it('Lite model: populates liteAnnexes from liteBoons', () => {
            const char = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                seed: 'lite-model-seed',
                model: 'Lite'
            });
            assert.equal(char.model, 'Lite');
            assert.ok(Array.isArray(char.liteAnnexes), 'liteAnnexes should be an array');
            assert.ok(char.liteAnnexes.length > 0, 'liteAnnexes should be non-empty');
            for (const annex of char.liteAnnexes) {
                assert.ok(annex.multiplier >= 1);
                assert.ok(typeof annex.type === 'string' && annex.type.length > 0);
                assert.ok(Number.isFinite(annex.boon));
                assert.ok(Number.isFinite(annex.cardDraw));
                assert.ok(Number.isFinite(annex.cardPlay));
            }
        });

        it('Archetype model: supports uniform, yin-yang, suits, and six-stat stat schemes', () => {
            for (const scheme of Object.keys(ARCHETYPE_STAT_SCHEMES)) {
                const char = createCharacter({
                    mode: CREATION_MODES.SPECIFIED,
                    seed: `archetype-${scheme}`,
                    model: 'Archetype',
                    statScheme: scheme
                });
                assert.equal(char.model, 'Archetype');
                assert.equal(char.statScheme, scheme);
                assert.equal(char.statblock.length, 24);
                for (const stat of char.statblock) {
                    assert.ok(Number.isFinite(stat.boon), `${scheme} stat boon should be finite`);
                }
            }
        });

        it('Detailed model: Age Categories (Kid/Adult/Aged) & Experience Tiers (Fresh/Veteran/Maxed) affect scale, proficiencyDice, and Hitch/Resolved counts', () => {
            const kidFresh = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                seed: 'detailed-kid-fresh',
                model: 'Detailed',
                ageCategory: 'Kid',
                experienceTier: 'Fresh'
            });
            const adultVeteran = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                seed: 'detailed-adult-vet',
                model: 'Detailed',
                ageCategory: 'Adult',
                experienceTier: 'Veteran'
            });
            const agedMaxed = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                seed: 'detailed-aged-maxed',
                model: 'Detailed',
                ageCategory: 'Aged',
                experienceTier: 'Maxed'
            });

            const kidAge = AGE_CATEGORIES.find(a => a.type === 'Kid');
            const adultAge = AGE_CATEGORIES.find(a => a.type === 'Adult');
            const agedAge = AGE_CATEGORIES.find(a => a.type === 'Aged');

            assert.equal(kidFresh.scale, kidAge.scaleModifier - 1);
            assert.equal(kidFresh.proficiencyDice, kidAge.proficiencyDice);

            assert.equal(adultVeteran.scale, adultAge.scaleModifier + 1);
            assert.equal(adultVeteran.proficiencyDice, adultAge.proficiencyDice);

            assert.equal(agedMaxed.scale, agedAge.scaleModifier + 2);
            assert.equal(agedMaxed.proficiencyDice, agedAge.proficiencyDice);

            assert.ok(kidFresh.hitches.length >= 1);
            assert.ok(adultVeteran.hitches.length >= 1);
            assert.ok(agedMaxed.hitches.length >= 1);

            // Resolved hitches should scale with experience tier
            const freshResolved = kidFresh.hitches.filter(h => h.resolved).length;
            const maxedResolved = agedMaxed.hitches.filter(h => h.resolved).length;
            assert.ok(maxedResolved >= freshResolved);
        });

        it('Full model: generates alternates.length >= 2, valid integrationTypes, and supports unjoinedFacets: true', () => {
            const validIntegrationTypes = new Set(INTEGRATION_TYPES.map(i => i.Type));
            const char = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                seed: 'full-model-seed',
                model: 'Full',
                unjoinedFacets: true
            });

            assert.equal(char.model, 'Full');
            assert.equal(char.unjoinedFacets, true);
            assert.ok(Array.isArray(char.alternates));
            assert.ok(char.alternates.length >= 2, 'Full character should have at least 2 alternates');
            for (const alt of char.alternates) {
                assert.ok(validIntegrationTypes.has(alt.integrationType), `Unexpected integrationType: ${alt.integrationType}`);
                assert.ok(typeof alt.alternateType === 'string' && alt.alternateType.length > 0);
                assert.ok(typeof alt.similarityType === 'string' && alt.similarityType.length > 0);
            }
        });
    });

    describe('3. Guided mode (createGuidedCharacterSession)', () => {
        it('dynamically adjusts steps by model, provides ruleExplanation on every step, supports randomizeStep, exportPromptContext, and build', () => {
            const session = createGuidedCharacterSession({
                seed: 'guided-session-seed',
                genre: 'Cyberpunk',
                era: '2099'
            });

            // Default model is Detailed
            const initialSteps = session.getSteps();
            assert.ok(initialSteps.length > 0);
            for (const step of initialSteps) {
                assert.ok(typeof step.ruleExplanation === 'string' && step.ruleExplanation.trim().length > 0, `Step ${step.id} missing ruleExplanation`);
            }

            // Switch to Extra -> step list should change dynamically (include subtype, exclude experienceTier/statScheme/alternates)
            session.setChoice('model', 'Extra');
            const extraSteps = session.getSteps().map(s => s.id);
            assert.ok(extraSteps.includes('subtype'), 'Extra model should include subtype step');
            assert.ok(!extraSteps.includes('statScheme'), 'Extra model should not include statScheme step');
            assert.ok(!extraSteps.includes('alternates'), 'Extra model should not include alternates step');

            // Switch to Archetype -> should include statScheme
            session.setChoice('model', 'Archetype');
            const archetypeSteps = session.getSteps().map(s => s.id);
            assert.ok(archetypeSteps.includes('statScheme'), 'Archetype model should include statScheme step');

            // Switch to Full -> should build with alternates
            session.setChoice('model', 'Full');

            // Randomize a step and set explicit name
            session.randomizeStep('personaFacet');
            session.setChoice('name', 'Kaelen Voss');

            const promptCtx = session.exportPromptContext();
            assert.ok(typeof promptCtx === 'string' && promptCtx.length > 0);
            assert.ok(promptCtx.includes('T13'), 'exportPromptContext should contain T13 rules text');
            assert.ok(promptCtx.includes('Cyberpunk'), 'exportPromptContext should include genre');

            const built = session.build();
            assert.equal(built.mode, 'guided');
            assert.equal(built.model, 'Full');
            assert.equal(built.name, 'Kaelen Voss');
            assert.ok(built.alternates.length >= 2);
        });
    });

    describe('4. Specified mode', () => {
        it('preserves authored fields while hydrating geometry, drives, statblock, hitches, and skills', () => {
            const char = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                seed: 'spec-lyra',
                spec: {
                    name: 'Lyra Vance',
                    model: 'Detailed',
                    ageCategory: 'Kid',
                    experienceTier: 'Fresh'
                }
            });

            assert.equal(char.mode, 'specified');
            assert.equal(char.name, 'Lyra Vance');
            assert.equal(char.model, 'Detailed');
            assert.equal(char.ageCategory, 'Kid');
            assert.equal(char.experienceTier, 'Fresh');

            assert.ok(char.geometry && typeof char.geometry.goal === 'string', 'geometry should be hydrated');
            assert.ok(char.drives && Array.isArray(char.drives.chi), 'drives should be hydrated');
            assert.ok(Array.isArray(char.statblock) && char.statblock.length === 24, 'statblock should be hydrated');
            assert.ok(Array.isArray(char.hitches) && char.hitches.length > 0, 'hitches should be hydrated');
            assert.ok(Array.isArray(char.skills) && char.skills.length > 0, 'skills should be hydrated');
        });
    });

    describe('5. T13CharacterSpinner', () => {
        it('performs deterministic weighted spins, unique draws without repeats, and supports mixed authored + random templates', () => {
            const entries = [
                {
                    id: 'authored-lyra',
                    label: 'Lyra Vance',
                    weight: 3,
                    spec: {
                        mode: CREATION_MODES.SPECIFIED,
                        name: 'Lyra Vance',
                        model: 'Detailed',
                        ageCategory: 'Kid'
                    }
                },
                {
                    id: 'random-extra',
                    label: 'Random Extra',
                    weight: 1,
                    spec: {
                        mode: CREATION_MODES.RANDOM,
                        model: 'Extra',
                        subtype: 'Cast'
                    }
                },
                {
                    id: 'random-lite',
                    label: 'Random Lite',
                    weight: 2,
                    spec: {
                        mode: CREATION_MODES.RANDOM,
                        model: 'Lite'
                    }
                }
            ];

            const spinnerA = new T13CharacterSpinner({ entries, seed: 'spinner-seed-99' });
            const spinnerB = new T13CharacterSpinner({ entries, seed: 'spinner-seed-99' });

            const firstA = spinnerA.spinCharacter({ unique: true });
            const firstB = spinnerB.spinCharacter({ unique: true });
            assert.equal(firstA.segment.id, firstB.segment.id);
            assert.equal(firstA.character.name, firstB.character.name);

            const secondA = spinnerA.spinCharacter({ unique: true });
            const thirdA = spinnerA.spinCharacter({ unique: true });

            const drawnIds = new Set([firstA.segment.id, secondA.segment.id, thirdA.segment.id]);
            assert.equal(drawnIds.size, 3, 'unique: true should draw all 3 distinct segments without repeats');
        });
    });

    describe('6. Procedural mode, generateRoleNPC, and Monsters', () => {
        it('supports deterministic procedural mode, role NPC escalation, Plot Embodiments, and Banal human villains', () => {
            const p1 = createCharacter({ mode: CREATION_MODES.PROCEDURAL, seed: 4242, genre: 'Sci-Fi', era: 'Far Future' });
            const p2 = createCharacter({ mode: CREATION_MODES.PROCEDURAL, seed: 4242, genre: 'Sci-Fi', era: 'Far Future' });
            assert.equal(p1.mode, 'procedural');
            assert.equal(p1.name, p2.name);
            assert.equal(p1.geometry.number, p2.geometry.number);

            let sawChorus = false;
            let sawUpgraded = false;
            for (let i = 0; i < 60; i++) {
                const npc = generateRoleNPC({
                    seed: `wr-shop-${i}`,
                    role: 'shopkeeper',
                    genre: 'Sci-Fi',
                    upgradeChances: { Cast: 0.25, Archetype: 0.10 },
                    allowMonster: false
                });
                assert.equal(npc.role, 'shopkeeper');
                if (npc.model === 'Extra' && npc.subtype === 'Chorus') sawChorus = true;
                if (npc.model === 'Archetype' || (npc.model === 'Extra' && npc.subtype === 'Cast')) {
                    sawUpgraded = true;
                    assert.equal(npc.upgradedFrom, 'Extra:Chorus');
                }
            }
            assert.equal(sawChorus, true);
            assert.equal(sawUpgraded, true);

            const embodiment = createCharacter({
                mode: CREATION_MODES.PROCEDURAL,
                seed: 'embodiment-1',
                genre: 'Horror',
                plotConflictFacets: ['Fury', 'Miasma']
            });
            assert.equal(embodiment.isMonster, true);
            assert.ok(embodiment.monster.monsterFacets.includes('Fury'));

            const villain = createCharacter({
                mode: CREATION_MODES.SPECIFIED,
                spec: { name: 'Baron Malakor', model: 'Detailed', pcType: 'Hero' }
            });
            transformIntoMonster(villain, {
                trigger: 'banal_obsession',
                tier: 'Banal',
                monsterFacets: ['Dominion'],
                isHuman: true
            });
            assert.equal(villain.isMonster, true);
            assert.equal(villain.monster.tier, 'Banal');
            assert.equal(villain.monster.isHuman, true);
        });
    });
});
