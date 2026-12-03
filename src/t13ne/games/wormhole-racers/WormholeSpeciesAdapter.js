/**
 * @module Games/WormholeRacers/WormholeSpeciesAdapter
 * @description Adapts Wormhole Racers' sci-fi species templates and procedural SpeciesGenerator records
 * onto canonical T13 Species Descendant objects.
 *
 * Wormhole Racers species form a setting-specific subset within T13's 'human' and 'alien' categories.
 */

import {
    createHumanSpeciesDescendant,
    createSpeciesDescendant
} from '../../modules/characters/T13SpeciesDescendant.js';

export const ARTHROPOD_SUBGROUPS = Object.freeze(['insectoid', 'arachnoid', 'crustacean', 'decapod', 'myriapod']);

const WORMHOLE_TEMPLATE_PROFILES = Object.freeze({
    SPECIES_HUMANS: {
        category: 'human',
        incarna: 'Nature',
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'neutral', pitchSemitones: 0, formantShift: 0, dryWet: 0 }
    },
    SPECIES_THERIOS: {
        category: 'alien',
        incarna: 'Nature',
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'subharmonic-growl', pitchSemitones: -1.5, formantShift: -0.1, dryWet: 0.35 }
    },
    SPECIES_DRONES: {
        category: 'alien',
        incarna: 'Trial',
        bodyPlan: 'networked',
        voiceProfile: { preset: 'metallic-ring', pitchSemitones: 0, formantShift: 0.15, dryWet: 0.55 }
    },
    SPECIES_FIRST_RELIC: {
        category: 'alien',
        incarna: 'Enigma',
        bodyPlan: 'spider',
        extinct: true,
        symbolicAvatarOnly: true,
        sizeMatrix: {
            mode: 'fixedCm',
            baseHeightCm: 500,
            boonSpanCm: 40,
            adjustments: []
        },
        voiceProfile: { preset: 'deep-resonator', pitchSemitones: -6, formantShift: -0.35, dryWet: 0.65 }
    },
    SPECIES_DRACO: {
        category: 'alien',
        incarna: 'Nature',
        bodyPlan: 'draco',
        voiceProfile: { preset: 'subharmonic-growl', pitchSemitones: -3, formantShift: -0.2, dryWet: 0.45 }
    },
    SPECIES_GRENK: {
        category: 'alien',
        incarna: 'Nature',
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'deep-resonator', pitchSemitones: -2, formantShift: -0.15, dryWet: 0.3 }
    },
    SPECIES_VEMLEK: {
        category: 'alien',
        incarna: 'Trial',
        bodyPlan: 'networked',
        voiceProfile: { preset: 'synth-vocoder', pitchSemitones: -1, formantShift: 0.2, dryWet: 0.7 }
    },
    SPECIES_VEMLEKO: {
        category: 'alien',
        incarna: 'Trial',
        bodyPlan: 'networked',
        voiceProfile: { preset: 'synth-vocoder', pitchSemitones: 1, formantShift: 0.1, dryWet: 0.5 }
    },
    SPECIES_CONVERGENT: {
        category: 'alien',
        incarna: 'Orthodox',
        bodyPlan: 'networked',
        voiceProfile: { preset: 'synth-vocoder', pitchSemitones: 0, formantShift: 0, dryWet: 0.75 }
    },
    SPECIES_KATHORRI: {
        category: 'alien',
        incarna: 'Burden',
        bodyPlan: 'crystalline',
        voiceProfile: { preset: 'hive-chorus', pitchSemitones: 2, formantShift: 0.25, dryWet: 0.65 }
    },
    SPECIES_THFTHF: {
        category: 'alien',
        incarna: 'Gossamer',
        bodyPlan: 'amorphous',
        voiceProfile: { preset: 'ethereal-shimmer', pitchSemitones: 3, formantShift: 0.3, dryWet: 0.6 }
    },
    SPECIES_ARACHNOID: {
        category: 'alien',
        incarna: 'Nature',
        bodyPlan: 'spider',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'arachnoid',
        voiceProfile: { preset: 'chitin-click', pitchSemitones: -1, formantShift: -0.15, dryWet: 0.5 }
    },
    SPECIES_INSECTOID: {
        category: 'alien',
        incarna: 'Burden',
        bodyPlan: 'insectoid',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'insectoid',
        voiceProfile: { preset: 'chitin-click', pitchSemitones: 2, formantShift: 0.25, dryWet: 0.55 }
    },
    SPECIES_CRUSTACEAN: {
        category: 'alien',
        incarna: 'Burden',
        bodyPlan: 'decapod',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'crustacean',
        voiceProfile: { preset: 'chitin-click', pitchSemitones: -2, formantShift: -0.2, dryWet: 0.55 }
    },
    SPECIES_MYRIAPOD: {
        category: 'alien',
        incarna: 'Nature',
        bodyPlan: 'centipede',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'myriapod',
        voiceProfile: { preset: 'chitin-click', pitchSemitones: 1, formantShift: 0.15, dryWet: 0.5 }
    }
});

export function horizontalToVerticalFov(horizontalFovDeg = 95, aspect = 16 / 9) {
    const safeH = Math.min(175, Math.max(10, Number(horizontalFovDeg) || 95));
    const safeAspect = Math.max(0.25, Number(aspect) || (16 / 9));
    const halfHRad = (safeH * Math.PI) / 360;
    const halfVRad = Math.atan(Math.tan(halfHRad) / safeAspect);
    return Number(((halfVRad * 360) / Math.PI).toFixed(2));
}

export function verticalToHorizontalFov(verticalFovDeg = 63, aspect = 16 / 9) {
    const safeV = Math.min(165, Math.max(10, Number(verticalFovDeg) || 63));
    const safeAspect = Math.max(0.25, Number(aspect) || (16 / 9));
    const halfVRad = (safeV * Math.PI) / 360;
    const halfHRad = Math.atan(Math.tan(halfVRad) * safeAspect);
    return Number(((halfHRad * 360) / Math.PI).toFixed(2));
}

export const SPECIES_FOV_PROFILES = Object.freeze({
    SPECIES_HUMANS: Object.freeze({ defaultHorizontalFov: 95, minHorizontalFov: 70, maxHorizontalFov: 120, defaultFov: 95, minFov: 70, maxFov: 120, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.65, opticalType: 'Binocular (70-120 deg H-FOV)' }),
    SPECIES_ARACHNOID: Object.freeze({ defaultHorizontalFov: 360, minHorizontalFov: 220, maxHorizontalFov: 360, defaultFov: 360, minFov: 220, maxFov: 360, eyeCount: 8, requiresPanoramic: true, eyeHeight: 1.9, taxonomicClade: 'arthropod', arthropodSubgroup: 'arachnoid', opticalType: '360 deg Spider Multi-Eye Array' }),
    SPECIES_INSECTOID: Object.freeze({ defaultHorizontalFov: 270, minHorizontalFov: 160, maxHorizontalFov: 320, defaultFov: 270, minFov: 160, maxFov: 320, eyeCount: 2, requiresPanoramic: true, eyeHeight: 1.5, taxonomicClade: 'arthropod', arthropodSubgroup: 'insectoid', opticalType: 'Compound Wide-Arc' }),
    SPECIES_CRUSTACEAN: Object.freeze({ defaultHorizontalFov: 300, minHorizontalFov: 180, maxHorizontalFov: 360, defaultFov: 300, minFov: 180, maxFov: 360, eyeCount: 2, requiresPanoramic: true, eyeHeight: 1.55, taxonomicClade: 'arthropod', arthropodSubgroup: 'crustacean', opticalType: 'Stalked Compound (300 deg)' }),
    SPECIES_MYRIAPOD: Object.freeze({ defaultHorizontalFov: 240, minHorizontalFov: 140, maxHorizontalFov: 300, defaultFov: 240, minFov: 140, maxFov: 300, eyeCount: 6, requiresPanoramic: true, eyeHeight: 1.35, taxonomicClade: 'arthropod', arthropodSubgroup: 'myriapod', opticalType: 'Multi-Ocelli Wide-Arc' }),
    SPECIES_KATHORRI: Object.freeze({ defaultHorizontalFov: 270, minHorizontalFov: 160, maxHorizontalFov: 320, defaultFov: 270, minFov: 160, maxFov: 320, eyeCount: 2, requiresPanoramic: true, eyeHeight: 1.5, opticalType: 'Electromagnetic Crystalline Field' }),
    SPECIES_THERIOS: Object.freeze({ defaultHorizontalFov: 110, minHorizontalFov: 75, maxHorizontalFov: 135, defaultFov: 110, minFov: 75, maxFov: 135, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.72, opticalType: 'Predatory Binocular' }),
    SPECIES_DRACO: Object.freeze({ defaultHorizontalFov: 125, minHorizontalFov: 80, maxHorizontalFov: 145, defaultFov: 125, minFov: 80, maxFov: 145, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.85, opticalType: 'Wide-Aperture Reptilian' }),
    SPECIES_DRONES: Object.freeze({ defaultHorizontalFov: 165, minHorizontalFov: 100, maxHorizontalFov: 220, defaultFov: 165, minFov: 100, maxFov: 220, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.68, opticalType: 'Multi-Lens Sensor Array' }),
    SPECIES_VEMLEK: Object.freeze({ defaultHorizontalFov: 165, minHorizontalFov: 100, maxHorizontalFov: 220, defaultFov: 165, minFov: 100, maxFov: 220, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.68, opticalType: 'Multi-Lens Sensor Array' }),
    SPECIES_CONVERGENT: Object.freeze({ defaultHorizontalFov: 165, minHorizontalFov: 100, maxHorizontalFov: 220, defaultFov: 165, minFov: 100, maxFov: 220, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.68, opticalType: 'Multi-Lens Sensor Array' }),
    SPECIES_THFTHF: Object.freeze({ defaultHorizontalFov: 210, minHorizontalFov: 120, maxHorizontalFov: 270, defaultFov: 210, minFov: 120, maxFov: 270, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.62, opticalType: 'Radial Electromagnetic / Optical Collective' }),
    SPECIES_GRENK: Object.freeze({ defaultHorizontalFov: 100, minHorizontalFov: 70, maxHorizontalFov: 125, defaultFov: 100, minFov: 70, maxFov: 125, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.55, opticalType: 'Binocular' })
});

export function resolveSpeciesFovProfile(speciesIdOrObj = 'SPECIES_HUMANS') {
    const rawId = typeof speciesIdOrObj === 'string'
        ? speciesIdOrObj.trim()
        : String(speciesIdOrObj?.id || speciesIdOrObj?.speciesId || speciesIdOrObj?.sourceMetadata?.sourceId || '').trim();
    // Extinct precursor species do not have a playable optical FOV profile
    if (rawId === 'SPECIES_FIRST_RELIC') {
        return null;
    }
    if (rawId && SPECIES_FOV_PROFILES[rawId]) {
        return { speciesId: rawId, ...SPECIES_FOV_PROFILES[rawId] };
    }
    const bodyPlan = typeof speciesIdOrObj === 'object'
        ? String(speciesIdOrObj?.bodyPlan || speciesIdOrObj?.sourceMetadata?.wormholeBodyPlan || '').toLowerCase()
        : rawId.toLowerCase();
    if (bodyPlan.includes('spider') || bodyPlan.includes('arachn') || bodyPlan.includes('octopod')) {
        return { speciesId: rawId || 'SPECIES_ARACHNOID', ...SPECIES_FOV_PROFILES.SPECIES_ARACHNOID };
    }
    if (bodyPlan.includes('crustacean') || bodyPlan.includes('decapod') || bodyPlan.includes('crab') || bodyPlan.includes('lobster')) {
        return { speciesId: rawId || 'SPECIES_CRUSTACEAN', ...SPECIES_FOV_PROFILES.SPECIES_CRUSTACEAN };
    }
    if (bodyPlan.includes('myriapod') || bodyPlan.includes('centipede') || bodyPlan.includes('millipede')) {
        return { speciesId: rawId || 'SPECIES_MYRIAPOD', ...SPECIES_FOV_PROFILES.SPECIES_MYRIAPOD };
    }
    if (bodyPlan.includes('insect') || bodyPlan.includes('hexapod') || bodyPlan.includes('arthropod')) {
        return { speciesId: rawId || 'SPECIES_INSECTOID', ...SPECIES_FOV_PROFILES.SPECIES_INSECTOID };
    }
    return { speciesId: rawId || 'SPECIES_HUMANS', ...SPECIES_FOV_PROFILES.SPECIES_HUMANS };
}

const ARCHETYPE_TO_INCARNA = Object.freeze({
    ARCHETYPE_PRIMORDIAL: 'Enigma',
    ARCHETYPE_BIOLOGICAL_CARBON: 'Nature',
    BIOLOGICAL_CARBON: 'Nature',
    ARCHETYPE_BIOLOGICAL_CRYSTALLINE: 'Burden',
    ARCHETYPE_SYNTHETIC: 'Orthodox',
    ARCHETYPE_BIOLOGICAL_PLASMA: 'Phoenix',
    ARCHETYPE_BIOLOGICAL_ENERGETIC: 'Virtue',
    ARCHETYPE_BIOLOGICAL_SILICON: 'Burden',
    ARCHETYPE_BIOLOGICAL_GASEOUS: 'Gossamer'
});

function inferBodyPlan(wrSpecies) {
    const raw = String(wrSpecies?.bodyPlan ?? wrSpecies?.baseTraits?.bodyPlan ?? '').toLowerCase();
    if (raw.includes('octopod') || raw.includes('spider') || raw.includes('arachn')) return 'spider';
    if (raw.includes('centipede') || raw.includes('myriapod') || raw.includes('millipede')) return 'centipede';
    if (raw.includes('crustacean') || raw.includes('decapod') || raw.includes('crab') || raw.includes('lobster')) return 'decapod';
    if (raw.includes('insect') || raw.includes('hexapod') || raw.includes('arthropod')) return 'insectoid';
    if (raw.includes('draco') || raw.includes('dino') || raw.includes('saurian')) return 'draco';
    if (raw.includes('crystal') || raw.includes('lattice')) return 'crystalline';
    if (raw.includes('amorphous') || raw.includes('bubble') || raw.includes('gas')) return 'amorphous';
    if (raw.includes('network') || raw.includes('synthetic') || raw.includes('drone') || raw.includes('vemlek')) return 'networked';
    if (raw.includes('quadruped') || wrSpecies?.baseTraits?.locomotiveLimbs === 4) return 'quadruped';
    return 'humanoid';
}

function inferVoiceProfile(incarna, wrSpecies) {
    const bodyText = `${wrSpecies?.bodyPlan ?? ''} ${(wrSpecies?.traits ?? []).join(' ')}`.toLowerCase();
    if (bodyText.includes('insect') || bodyText.includes('hexapod')) {
        return { preset: 'chitin-click', pitchSemitones: 2, formantShift: 0.25, dryWet: 0.55 };
    }
    if (incarna === 'Trial' || incarna === 'Orthodox') {
        return { preset: 'metallic-ring', pitchSemitones: 0, formantShift: 0.15, dryWet: 0.6 };
    }
    if (incarna === 'Gossamer' || incarna === 'Virtue') {
        return { preset: 'ethereal-shimmer', pitchSemitones: 2, formantShift: 0.2, dryWet: 0.55 };
    }
    if (incarna === 'Burden') {
        return { preset: 'deep-resonator', pitchSemitones: -3, formantShift: -0.25, dryWet: 0.5 };
    }
    if (incarna === 'Phoenix') {
        return { preset: 'subharmonic-growl', pitchSemitones: -1, formantShift: 0.1, dryWet: 0.45 };
    }
    return { preset: 'neutral', pitchSemitones: 0, formantShift: 0, dryWet: 0 };
}

/**
 * Adapts a Wormhole Racers species template or procedural species lore object into
 * a canonical T13 Species Descendant.
 * @param {object} wrSpecies
 * @returns {object}
 */
export function adaptWormholeSpeciesToT13Descendant(wrSpecies = {}) {
    const rawId = String(wrSpecies.id ?? wrSpecies.templateId ?? '').trim();
    const rawName = String(wrSpecies.name ?? wrSpecies.commonName ?? '').trim();
    const profile = WORMHOLE_TEMPLATE_PROFILES[rawId]
        || (rawName.toLowerCase() === 'humans' || rawName.toLowerCase() === 'human' ? WORMHOLE_TEMPLATE_PROFILES.SPECIES_HUMANS : null);

    if (rawId === 'SPECIES_HUMANS' || profile?.category === 'human') {
        return createHumanSpeciesDescendant({
            id: rawId || 'wr-species-humans',
            name: 'Humans',
            commonName: wrSpecies.commonName ?? 'Humans',
            scientificName: wrSpecies.scientificNaming?.name ?? wrSpecies.scientificName ?? 'Homo Sapiens Sapiens',
            description: wrSpecies.desc ?? wrSpecies.description ?? 'Wormhole Racers Humans adapted as a T13 Human Species Descendant.',
            avatarSkins: wrSpecies.avatarSkins ?? [],
            sourceMetadata: {
                source: 'wormhole-racers',
                sourceId: rawId || 'SPECIES_HUMANS',
                color: wrSpecies.color ?? null,
                derivedTraits: wrSpecies.derivedTraits ?? null
            }
        });
    }

    const archetypeKey = wrSpecies.derivesFrom ?? wrSpecies.archetype ?? wrSpecies.baseTraits?.archetype;
    const incarna = profile?.incarna ?? ARCHETYPE_TO_INCARNA[archetypeKey] ?? 'Nature';
    const bodyPlan = profile?.bodyPlan ?? inferBodyPlan(wrSpecies);
    const voiceProfile = profile?.voiceProfile ?? inferVoiceProfile(incarna, wrSpecies);
    const name = rawName || rawId || 'Unknown Alien Species';

    return createSpeciesDescendant({
        id: rawId || `wr-species-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
        name,
        commonName: wrSpecies.commonName ?? name,
        scientificName: wrSpecies.scientificNaming?.name ?? wrSpecies.scientificName ?? null,
        description: wrSpecies.desc ?? wrSpecies.description ?? '',
        category: profile?.category ?? 'alien',
        incarna,
        bodyPlan,
        sizeMatrix: profile?.sizeMatrix ?? wrSpecies.sizeMatrix ?? null,
        voiceProfile,
        avatarSkins: wrSpecies.avatarSkins ?? [],
        sourceMetadata: {
            source: 'wormhole-racers',
            sourceId: rawId || name,
            archetype: wrSpecies.archetype ?? wrSpecies.derivesFrom ?? null,
            wormholeBodyPlan: wrSpecies.bodyPlan ?? null,
            taxonomicClade: profile?.taxonomicClade ?? wrSpecies.taxonomicClade ?? null,
            arthropodSubgroup: profile?.arthropodSubgroup ?? wrSpecies.arthropodSubgroup ?? null,
            extinct: Boolean(profile?.extinct ?? wrSpecies.extinct),
            symbolicAvatarOnly: Boolean(profile?.symbolicAvatarOnly ?? wrSpecies.symbolicAvatarOnly),
            traits: Array.isArray(wrSpecies.traits) ? [...wrSpecies.traits] : [],
            color: wrSpecies.color ?? null,
            derivedTraits: wrSpecies.derivedTraits ?? null
        }
    });
}
