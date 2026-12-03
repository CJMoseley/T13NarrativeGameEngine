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
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'metallic-ring', pitchSemitones: 0, formantShift: 0.15, dryWet: 0.55 }
    },
    SPECIES_FIRST_RELIC: {
        category: 'alien',
        incarna: 'Enigma',
        bodyPlan: 'spider',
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
        bodyPlan: 'humanoid',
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
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'synth-vocoder', pitchSemitones: -1, formantShift: 0.2, dryWet: 0.7 }
    },
    SPECIES_VEMLEKO: {
        category: 'alien',
        incarna: 'Trial',
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'synth-vocoder', pitchSemitones: 1, formantShift: 0.1, dryWet: 0.5 }
    },
    SPECIES_CONVERGENT: {
        category: 'alien',
        incarna: 'Orthodox',
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'synth-vocoder', pitchSemitones: 0, formantShift: 0, dryWet: 0.75 }
    },
    SPECIES_KATHORRI: {
        category: 'alien',
        incarna: 'Burden',
        bodyPlan: 'quadruped',
        voiceProfile: { preset: 'hive-chorus', pitchSemitones: 2, formantShift: 0.25, dryWet: 0.65 }
    },
    SPECIES_THFTHF: {
        category: 'alien',
        incarna: 'Gossamer',
        bodyPlan: 'humanoid',
        voiceProfile: { preset: 'ethereal-shimmer', pitchSemitones: 3, formantShift: 0.3, dryWet: 0.6 }
    },
    SPECIES_ARACHNOID: {
        category: 'alien',
        incarna: 'Nature',
        bodyPlan: 'spider',
        voiceProfile: { preset: 'chitin-click', pitchSemitones: -1, formantShift: -0.15, dryWet: 0.5 }
    },
    SPECIES_INSECTOID: {
        category: 'alien',
        incarna: 'Burden',
        bodyPlan: 'insectoid',
        voiceProfile: { preset: 'chitin-click', pitchSemitones: 2, formantShift: 0.25, dryWet: 0.55 }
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
    SPECIES_ARACHNOID: Object.freeze({ defaultHorizontalFov: 360, minHorizontalFov: 220, maxHorizontalFov: 360, defaultFov: 360, minFov: 220, maxFov: 360, eyeCount: 8, requiresPanoramic: true, eyeHeight: 1.9, opticalType: '360 deg Spider Multi-Eye Array' }),
    SPECIES_INSECTOID: Object.freeze({ defaultHorizontalFov: 270, minHorizontalFov: 160, maxHorizontalFov: 320, defaultFov: 270, minFov: 160, maxFov: 320, eyeCount: 2, requiresPanoramic: true, eyeHeight: 1.5, opticalType: 'Compound Wide-Arc' }),
    SPECIES_FIRST_RELIC: Object.freeze({ defaultHorizontalFov: 360, minHorizontalFov: 220, maxHorizontalFov: 360, defaultFov: 360, minFov: 220, maxFov: 360, eyeCount: 8, requiresPanoramic: true, eyeHeight: 1.9, opticalType: '360 deg Spider Multi-Eye Array' }),
    SPECIES_KATHORRI: Object.freeze({ defaultHorizontalFov: 270, minHorizontalFov: 160, maxHorizontalFov: 320, defaultFov: 270, minFov: 160, maxFov: 320, eyeCount: 2, requiresPanoramic: true, eyeHeight: 1.5, opticalType: 'Compound Wide-Arc' }),
    SPECIES_THERIOS: Object.freeze({ defaultHorizontalFov: 110, minHorizontalFov: 75, maxHorizontalFov: 135, defaultFov: 110, minFov: 75, maxFov: 135, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.72, opticalType: 'Predatory Binocular' }),
    SPECIES_DRACO: Object.freeze({ defaultHorizontalFov: 125, minHorizontalFov: 80, maxHorizontalFov: 145, defaultFov: 125, minFov: 80, maxFov: 145, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.85, opticalType: 'Wide-Aperture Reptilian' }),
    SPECIES_DRONES: Object.freeze({ defaultHorizontalFov: 165, minHorizontalFov: 100, maxHorizontalFov: 220, defaultFov: 165, minFov: 100, maxFov: 220, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.68, opticalType: 'Multi-Lens Sensor Array' }),
    SPECIES_VEMLEK: Object.freeze({ defaultHorizontalFov: 165, minHorizontalFov: 100, maxHorizontalFov: 220, defaultFov: 165, minFov: 100, maxFov: 220, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.68, opticalType: 'Multi-Lens Sensor Array' }),
    SPECIES_CONVERGENT: Object.freeze({ defaultHorizontalFov: 165, minHorizontalFov: 100, maxHorizontalFov: 220, defaultFov: 165, minFov: 100, maxFov: 220, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.68, opticalType: 'Multi-Lens Sensor Array' }),
    SPECIES_THFTHF: Object.freeze({ defaultHorizontalFov: 210, minHorizontalFov: 120, maxHorizontalFov: 270, defaultFov: 210, minFov: 120, maxFov: 270, eyeCount: 4, requiresPanoramic: true, eyeHeight: 1.62, opticalType: 'Radial Light-Sensing' }),
    SPECIES_GRENK: Object.freeze({ defaultHorizontalFov: 100, minHorizontalFov: 70, maxHorizontalFov: 125, defaultFov: 100, minFov: 70, maxFov: 125, eyeCount: 2, requiresPanoramic: false, eyeHeight: 1.55, opticalType: 'Binocular' })
});

export function resolveSpeciesFovProfile(speciesIdOrObj = 'SPECIES_HUMANS') {
    const rawId = typeof speciesIdOrObj === 'string'
        ? speciesIdOrObj.trim()
        : String(speciesIdOrObj?.id || speciesIdOrObj?.speciesId || speciesIdOrObj?.sourceMetadata?.sourceId || '').trim();
    if (rawId && SPECIES_FOV_PROFILES[rawId]) {
        return { speciesId: rawId, ...SPECIES_FOV_PROFILES[rawId] };
    }
    const bodyPlan = typeof speciesIdOrObj === 'object'
        ? String(speciesIdOrObj?.bodyPlan || speciesIdOrObj?.sourceMetadata?.wormholeBodyPlan || '').toLowerCase()
        : rawId.toLowerCase();
    if (bodyPlan.includes('spider') || bodyPlan.includes('arachnid') || bodyPlan.includes('octopod')) {
        return { speciesId: rawId || 'SPECIES_ARACHNOID', ...SPECIES_FOV_PROFILES.SPECIES_ARACHNOID };
    }
    if (bodyPlan.includes('insect') || bodyPlan.includes('hexapod')) {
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
    if (raw.includes('octopod') || raw.includes('spider') || raw.includes('arachnid')) return 'spider';
    if (raw.includes('insect') || raw.includes('hexapod')) return 'insectoid';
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
            traits: Array.isArray(wrSpecies.traits) ? [...wrSpecies.traits] : [],
            color: wrSpecies.color ?? null,
            derivedTraits: wrSpecies.derivedTraits ?? null
        }
    });
}
