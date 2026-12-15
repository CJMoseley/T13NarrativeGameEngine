import test from 'node:test';
import assert from 'node:assert/strict';

import { Character } from '../src/t13ne/modules/characters/t13ne-chars.js';
import CharacterArcModule, {
    CHARACTER_COMPOSITIONS,
    EXTENDED_INTERVALS,
    BLUES_NOTES,
    TWENTY_FOUR_TONES,
    COMPOSITION_TEMPOS
} from '../src/t13ne/modules/characters/t13ne-CharacterArc.js';
import CatalystsModule, { CharacterCatalyst } from '../src/t13ne/modules/mechanics/t13ne-catalysts.js';
import { Archetype, NARRATIVE_ARCHETYPES } from '../src/t13ne/modules/characters/npcs/t13ne-archetypes.js';

const mockCodex = {
    getData: async () => [],
    createProficiency: async (d) => d?.id || 'prof_1'
};

test('P4.1 t13ne-chars.js: Half-Boon, PC Types, Full Unjoined 2x Chi, Vex/Chorus caps', async () => {
    assert.equal(Character.calculateHalfBoon(13), 6);
    assert.equal(Character.calculateHalfBoon(8), 4);

    const hero = new Character(mockCodex, {
        name: 'Aeliana',
        charType: 'Hero',
        facetweb: { Stats: [{ Facet: 1, Facet_Name: 'Awe', Facet_Boon: 15, Antifacet: 2, Antifacet_Boon: 11 }] }
    });
    assert.equal(hero.getHalfBoon('Awe'), 7);
    assert.equal(hero.getPCTypeRules().heroicResilience, true);

    const fullUnjoined = new Character(mockCodex, { name: 'Twin', charType: 'Full', isJoined: false });
    await fullUnjoined.gainSway('Chi', 5);
    assert.equal(fullUnjoined.swayAccount.getBalance('Chi'), 10);

    const fullJoined = new Character(mockCodex, { name: 'JoinedTwin', charType: 'Full', isJoined: true });
    await fullJoined.gainSway('Chi', 5);
    assert.equal(fullJoined.swayAccount.getBalance('Chi'), 5);

    const vex = new Character(mockCodex, { name: 'VexNPC', charType: 'Vex' });
    assert.deepEqual(vex.getExtraTierCaps(), {
        maxMasterAnnexType: 'Skill',
        maxSubAnnexes: 0,
        maxProficiencies: 2,
        maxScale: 0
    });

    const chorus = new Character(mockCodex, { name: 'ChorusNPC', charType: 'Chorus' });
    assert.equal(chorus.getExtraTierCaps().maxMasterAnnexType, 'Talent');
    assert.equal(chorus.getExtraTierCaps().maxSubAnnexes, 2);
});

test('P4.2 t13ne-CharacterArc.js: 13 Compositions, Extended Intervals 13-19, Blues Notes, 24 Tones, 7 Tempos', () => {
    assert.equal(CHARACTER_COMPOSITIONS.length, 13);
    assert.equal(CharacterArcModule.getAllCompositions().length, 13);
    assert.equal(CharacterArcModule.getCompositionType('Tredecet')?.voices, 13);

    for (let i = 13; i <= 19; i++) {
        assert.ok(EXTENDED_INTERVALS[i], `Interval ${i} should exist`);
        const eff = CharacterArcModule.getEffectForInterval(i);
        assert.equal(eff.Interval, i);
    }

    assert.equal(BLUES_NOTES.length, 3);
    assert.equal(CharacterArcModule.isBluesNote('C', 'D#'), true);
    assert.equal(CharacterArcModule.getBluesNoteEffect('C', 'F#')?.degree, 'b5');
    assert.equal(CharacterArcModule.isBluesNote('C', 'E'), false);

    assert.equal(TWENTY_FOUR_TONES.length, 24);
    assert.equal(CharacterArcModule.get24Tones().length, 24);
    assert.equal(CharacterArcModule.calculateQuarterToneInterval('C', 'C+'), 1);

    assert.equal(COMPOSITION_TEMPOS.length, 7);
    assert.equal(CharacterArcModule.getAllTempos().length, 7);
    assert.equal(CharacterArcModule.getTempo('Presto')?.narrativePace, 'Frenetic');
});

test('P4.3 t13ne-catalysts.js: Self-Preservation Score and Dark/Shadow player consent guards', () => {
    const char = {
        name: 'Kael',
        selfPreservationScore: 5,
        wounds: [{ id: 'w1' }],
        traumas: [{ id: 't1' }]
    };
    const spCat = new CharacterCatalyst({ type: 'Self-Preservation', stickValue: 4 });
    const score = CatalystsModule.calculateSelfPreservationScore(char, spCat);
    assert.equal(score, 5 + 2 + 3 + 4 + 3); // 17

    const darkCat = new CharacterCatalyst({ type: 'Dark Impulses', name: 'Forbidden Urge' });
    const blocked = CatalystsModule.checkDarkShadowConsent(char, darkCat, {});
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.requiresConsent, true);

    const allowed = CatalystsModule.checkDarkShadowConsent(char, darkCat, { playerConsent: true });
    assert.equal(allowed.allowed, true);
    assert.equal(allowed.requiresConsent, true);

    const normalCat = new CharacterCatalyst({ type: 'Quest Spurs' });
    const normalCheck = CatalystsModule.checkDarkShadowConsent(char, normalCat, {});
    assert.equal(normalCheck.allowed, true);
    assert.equal(normalCheck.requiresConsent, false);
});

test('P4.4 t13ne-archetypes.js: 45 Narrative Archetypes and Hook enforcement', () => {
    assert.equal(NARRATIVE_ARCHETYPES.length, 45);
    assert.equal(Archetype.getAllArchetypes().length, 45);

    const mentor = Archetype.getArchetypeByName('The Mentor');
    assert.ok(mentor);
    assert.equal(mentor.id, 2);

    const arch = new Archetype(mockCodex, {
        name: 'Eldrin',
        narrativeArchetype: mentor
    });
    assert.equal(arch.enforceHook({ violatesHook: false }).enforced, true);
    const violation = arch.enforceHook({ violatesHook: true });
    assert.equal(violation.enforced, false);
    assert.ok(violation.consequence.includes('Hook violated'));
});
