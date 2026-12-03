/**
 * @module Games/WormholeRacers/PlayerCharacterGenerator
 * @description Post-"New Game" Player Character Generator allowing the player to choose
 * a Callsign, Species (defaulting to Humanoid / Humans with classic and sci-fi skin colors
 * like green, blue, orange, plus alien species with species-linked FOV profiles),
 * Home Planet from a curated deterministic galaxy shortlist, and Starting Crew Station.
 */

import { LeagueDirectory } from './LeagueDirectory.js';
import { WormholePilotIdentity } from './WormholePilotIdentity.js';
import {
    adaptWormholeSpeciesToT13Descendant,
    resolveSpeciesFovProfile
} from './WormholeSpeciesAdapter.js';
import {
    resolveFormationFacetBoonReduced,
    resolvePrimaryGeometryNodeCount,
    resolveHarmonicToneColors
} from '../../procgen/avatar/AvatarFacetBody.js';

export const HUMANOID_SKIN_TONES = Object.freeze([
    Object.freeze({ id: 'terran_fair', label: 'Terran Fair', colorHex: 0xf1c29b, cssHex: '#f1c29b' }),
    Object.freeze({ id: 'terran_medium', label: 'Terran Medium (Olive / Amber)', colorHex: 0xc8956c, cssHex: '#c8956c' }),
    Object.freeze({ id: 'terran_deep', label: 'Terran Deep', colorHex: 0x6b4228, cssHex: '#6b4228' }),
    Object.freeze({ id: 'verdant_green', label: 'Verdant Green (Void-Adapted)', colorHex: 0x52b86a, cssHex: '#52b86a' }),
    Object.freeze({ id: 'cerulean_blue', label: 'Cerulean Blue (Deep-Orbit)', colorHex: 0x4ca8e8, cssHex: '#4ca8e8' }),
    Object.freeze({ id: 'solar_orange', label: 'Solar Orange (Flare-Kin)', colorHex: 0xe87b35, cssHex: '#e87b35' }),
    Object.freeze({ id: 'astral_violet', label: 'Astral Violet (Nebula-Born)', colorHex: 0x9b6ae8, cssHex: '#9b6ae8' })
]);

export const PLAYABLE_SPECIES_SHORTLIST = Object.freeze([
    Object.freeze({
        id: 'SPECIES_HUMANS',
        label: 'Humanoid (Default — Terran & Multi-Hue Colonies)',
        bodyPlan: 'humanoid',
        supportsHumanoidTones: true,
        summary: 'Balanced crew versatility, binocular 95 deg H-FOV (70-120 deg range), wide suit & cockpit fit.'
    }),
    Object.freeze({
        id: 'SPECIES_THERIOS',
        label: 'Theriocephalic',
        bodyPlan: 'humanoid',
        supportsHumanoidTones: false,
        summary: 'Reflex-sharp beast-headed navigators and daredevil vortex runners (110 deg H-FOV).'
    }),
    Object.freeze({
        id: 'SPECIES_DRACO',
        label: 'Draco',
        bodyPlan: 'draco',
        supportsHumanoidTones: false,
        summary: 'High-G resilient draconic racers with wide-aperture optics (125 deg H-FOV).'
    }),
    Object.freeze({
        id: 'SPECIES_INSECTOID',
        label: 'Insectoid (Arthropod)',
        bodyPlan: 'insectoid',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'insectoid',
        supportsHumanoidTones: false,
        summary: 'Compound wide-arc vision (270 deg H-FOV) ideal for spotting tunnel forks & console faults.'
    }),
    Object.freeze({
        id: 'SPECIES_ARACHNOID',
        label: 'Arachnoid (Arthropod)',
        bodyPlan: 'spider',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'arachnoid',
        supportsHumanoidTones: false,
        summary: 'Full 360 deg Spider Multi-Eye Perceptual Matrix (high-res forward eyes + lower-res flanks/rear).'
    }),
    Object.freeze({
        id: 'SPECIES_CRUSTACEAN',
        label: 'Crustacean / Decapod (Arthropod)',
        bodyPlan: 'decapod',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'crustacean',
        supportsHumanoidTones: false,
        summary: 'Stalked compound optics (300 deg H-FOV) with armored carapace & high-G resilience.'
    }),
    Object.freeze({
        id: 'SPECIES_MYRIAPOD',
        label: 'Myriapod (Arthropod)',
        bodyPlan: 'centipede',
        taxonomicClade: 'arthropod',
        arthropodSubgroup: 'myriapod',
        supportsHumanoidTones: false,
        summary: 'Multi-ocelli wide-arc vision (240 deg H-FOV) built for multi-deck conduit agility.'
    }),
    Object.freeze({
        id: 'SPECIES_DRONES',
        label: 'Synthetic Drone',
        bodyPlan: 'networked',
        supportsHumanoidTones: false,
        summary: 'Multi-lens sensor frame (165 deg H-FOV) built for precision conduit & harmonic calibration.'
    }),
    Object.freeze({
        id: 'SPECIES_THFTHF',
        label: 'Thf-Thf',
        bodyPlan: 'amorphous',
        supportsHumanoidTones: false,
        summary: 'Nano-neural collective in deformable containment suits with radial electromagnetic/optical sensing (210 deg H-FOV).'
    })
]);

const DEFAULT_HOMEWORLD_TEMPLATES = Object.freeze([
    { gravityClass: '1.0G Standard Terran', flavorSummary: 'Bustling orbital slingshot dockyard with crisp atmospheric acoustics.' },
    { gravityClass: '0.7G Low-G Ring', flavorSummary: 'Lightweight composite hull foundry orbiting a binary twilight star.' },
    { gravityClass: '1.3G High-G Super-Earth', flavorSummary: 'Heavy-shield testing ground known for fearless wall-sliding pilots.' },
    { gravityClass: 'Micro-G Asteroid Port', flavorSummary: 'Zero-G salvage labyrinth where mag boots are standard everyday footwear.' },
    { gravityClass: '1.1G Nebula Forge', flavorSummary: 'Rich plasma-conduit refineries & veteran Engine Room tuning guilds.' },
    { gravityClass: '0.9G Frontier Gate', flavorSummary: 'Outer rim relay hub famous for custom-seeded endurance circuits.' }
]);

export function getHomePlanetShortlist(galaxySeed = 'wormhole-galaxy', count = 6) {
    const dir = LeagueDirectory.fromGalaxySeed(galaxySeed, 4);
    const systems = dir.systems || [];
    const list = [];
    const limit = Math.max(1, Math.min(DEFAULT_HOMEWORLD_TEMPLATES.length, Number(count) || 6));
    for (let i = 0; i < limit; i++) {
        const sys = systems[i % Math.max(1, systems.length)] || { id: `sys-${i}`, name: `Sector ${i + 1}`, preferredMode: 'Ionian' };
        const tpl = DEFAULT_HOMEWORLD_TEMPLATES[i % DEFAULT_HOMEWORLD_TEMPLATES.length];
        list.push({
            id: `home-${sys.id || i}`,
            name: `${sys.name} Prime`,
            systemId: sys.id,
            systemName: sys.name,
            primaryMode: sys.preferredMode || sys.musicalKey?.mode || 'Ionian',
            gravityClass: tpl.gravityClass,
            flavorSummary: tpl.flavorSummary
        });
    }
    return list;
}

export class PlayerCharacterGenerator {
    constructor({ galaxySeed = 'wormhole-galaxy' } = {}) {
        this.galaxySeed = String(galaxySeed || 'wormhole-galaxy');
    }

    getOptions(galaxySeed = this.galaxySeed) {
        const cleanSeed = String(galaxySeed || 'wormhole-galaxy');
        this.galaxySeed = cleanSeed;
        return {
            defaultSpeciesId: 'SPECIES_HUMANS',
            defaultSkinToneId: 'terran_medium',
            defaultRoleId: 'pilot',
            speciesList: PLAYABLE_SPECIES_SHORTLIST.map(sp => ({
                ...sp,
                fovProfile: resolveSpeciesFovProfile(sp.id)
            })),
            skinTones: [...HUMANOID_SKIN_TONES],
            homePlanets: getHomePlanetShortlist(cleanSeed, 6)
        };
    }

    createCharacterProfile({
        callsign = 'Rookie Pilot',
        speciesId = 'SPECIES_HUMANS',
        skinToneId = 'terran_medium',
        homePlanetId = null,
        startingRoleId = 'pilot',
        galaxySeed = this.galaxySeed,
        preferReducedDual = false,
        facetBoons = null
    } = {}) {
        const opts = this.getOptions(galaxySeed);
        const speciesEntry = opts.speciesList.find(s => s.id === speciesId) || opts.speciesList[0];
        const skinTone = HUMANOID_SKIN_TONES.find(t => t.id === skinToneId) || HUMANOID_SKIN_TONES[1];
        const homePlanet = opts.homePlanets.find(p => p.id === homePlanetId) || opts.homePlanets[0];
        const validRoles = ['pilot', 'engineer', 'navigator', 'gunner', 'marine_security'];
        const roleId = validRoles.includes(startingRoleId) ? startingRoleId : 'pilot';
        const cleanCallsign = String(callsign || 'Rookie Pilot').trim() || 'Rookie Pilot';

        const fovProfile = resolveSpeciesFovProfile(speciesEntry.id);
        const speciesDescendant = adaptWormholeSpeciesToT13Descendant({
            id: speciesEntry.id,
            name: speciesEntry.label,
            bodyPlan: speciesEntry.bodyPlan,
            color: skinTone.cssHex
        });
        const pilotIdentity = new WormholePilotIdentity({
            pilotName: cleanCallsign,
            preferReducedDual: Boolean(preferReducedDual)
        });
        const crystalCount = resolveFormationFacetBoonReduced({
            facetBoons,
            species: speciesDescendant,
            defaultFormation: 'Burden'
        }).reducedCount;
        const nodeCount = resolvePrimaryGeometryNodeCount({
            geometry: pilotIdentity.geometry,
            pilotIdentity,
            name: cleanCallsign,
            fallbackCount: 4
        });
        const harmonicTonePalette = resolveHarmonicToneColors({
            geometry: pilotIdentity.geometry,
            pilotIdentity,
            name: cleanCallsign
        });

        return {
            callsign: cleanCallsign,
            speciesId: speciesEntry.id,
            speciesLabel: speciesEntry.label,
            bodyPlan: speciesEntry.bodyPlan,
            skinToneId: skinTone.id,
            skinTone,
            homePlanetId: homePlanet.id,
            homePlanet,
            startingRoleId: roleId,
            galaxySeed: opts.homePlanets[0]?.systemId ? String(galaxySeed || this.galaxySeed) : this.galaxySeed,
            fovProfile,
            speciesDescendant,
            pilotIdentity,
            facetBoons,
            crystalCount,
            nodeCount,
            harmonicTonePalette,
            diegeticSummary: `${cleanCallsign} | ${speciesEntry.label} (${skinTone.label}) | Home: ${homePlanet.name} (${homePlanet.primaryMode}) | Optics: ${fovProfile.defaultFov} deg ${fovProfile.opticalType}`
        };
    }
}

export default PlayerCharacterGenerator;
