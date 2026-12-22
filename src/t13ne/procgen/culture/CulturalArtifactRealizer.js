/**
 * @module Procgen/Culture/CulturalArtifactRealizer
 * @description Wave 7: Realizes cultural lexicons (archaic phonology retention,
 * substrate loan-morphemes, trade-lingua prefixes, Dissonant Gematria rebound)
 * and physical architectural affordances with sub-grid snapped sockets.
 */

import ProcGen from '../ProcGen.js';
import { snapSocketToSubGrid } from '../biosphere/AdaptiveRadiationCompiler.js';

const ARCHAIC_ONSETS = ['kh', 'th', 'zh', 'qr', 'mn', 'tl', 'vr', 'sk'];
const MODERN_ONSETS = ['k', 't', 's', 'm', 'n', 'r', 'l', 'v'];
const SUBSTRATE_MORPHEMES = ['aqr', 'uln', 'ezh', 'omr', 'ith', 'yur', 'ash', 'kor'];
const TRADE_PREFIXES = ['ko-', 'va-', 'su-', 'en-', 'ri-', 'ta-'];
const VOWELS = ['a', 'e', 'i', 'o', 'u', 'ae', 'oa'];
const CODAS = ['n', 'r', 'l', 's', 'th', 'k', 'm', ''];

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}

/**
 * Realize a deterministic cultural lexicon from culturalState.
 * @param {object} [culturalState]
 * @param {object} [options]
 */
export function realizeCulturalLexicon(culturalState = {}, options = {}) {
    const seed = ProcGen.deriveSeed(
        options.seed ?? culturalState.seed ?? 't13-culture',
        'cultural-lexicon',
        culturalState.polityId ?? 'default'
    );
    const prng = ProcGen.createPRNG(seed);

    const tau = clamp(culturalState.tau ?? 0.5, 0, 1);
    const alpha = clamp(culturalState.alpha ?? 0.35, 0, 1);
    const gematriaH = Number.isFinite(culturalState.gematriaH) ? culturalState.gematriaH : 0.42;
    const tradeLingua = Boolean(culturalState.tradeLingua ?? (culturalState.tradeIntensity ?? 0) > 0.35);

    const pick = (arr, localPrng = prng) => arr[Math.floor(localPrng.nextDouble() * arr.length) % arr.length];

    const buildWord = (tag, syllables = 2) => {
        const wPrng = ProcGen.createPRNG(ProcGen.deriveSeed(seed, 'word', tag));
        const parts = [];

        if (tradeLingua && wPrng.nextDouble() < 0.65) {
            parts.push(pick(TRADE_PREFIXES, wPrng));
        }

        for (let i = 0; i < syllables; i++) {
            const useArchaic = wPrng.nextDouble() < tau;
            const onset = useArchaic ? pick(ARCHAIC_ONSETS, wPrng) : pick(MODERN_ONSETS, wPrng);
            const vowel = pick(VOWELS, wPrng);
            const coda = pick(CODAS, wPrng);
            parts.push(`${onset}${vowel}${coda}`);
        }

        if (wPrng.nextDouble() < alpha) {
            parts.push(pick(SUBSTRATE_MORPHEMES, wPrng));
        }

        let word = parts.join('');
        // Dissonant Gematria rebound: high dissonance doubles medial consonant or shifts stress
        if (Math.abs(gematriaH) > 0.6 && word.length > 3) {
            const mid = Math.floor(word.length / 2);
            word = word.slice(0, mid) + word[mid] + word.slice(mid);
        }
        return word.charAt(0).toUpperCase() + word.slice(1);
    };

    return {
        seed,
        tau,
        alpha,
        tradeLingua,
        gematriaH,
        generatePlaceName: (tag = 'settlement') => buildWord(`place:${tag}`, 2),
        generatePolityTerm: (tag = 'polity') => buildWord(`polity:${tag}`, 3),
        generateLegalIdiom: (tag = 'compact') => `${buildWord(`lawA:${tag}`, 2)}-${buildWord(`lawB:${tag}`, 2).toLowerCase()}`
    };
}

/**
 * Realize physical architectural affordances from culturalState & buildingSpec.
 * @param {object} [culturalState]
 * @param {object} [buildingSpec]
 * @param {object} [options]
 */
export function realizeArchitecturalAffordances(culturalState = {}, buildingSpec = {}, options = {}) {
    const seed = ProcGen.deriveSeed(
        options.seed ?? culturalState.seed ?? buildingSpec.seed ?? 't13-arch',
        'architectural-affordances',
        buildingSpec.id ?? buildingSpec.type ?? 'structure'
    );
    const prng = ProcGen.createPRNG(seed);

    const gravityG = clamp(culturalState.gravityG ?? options.gravityG ?? 1.0, 0.1, 4.0);
    const pressureAtm = clamp(culturalState.pressureAtm ?? options.pressureAtm ?? 1.0, 0.0, 10.0);
    const gematriaH = Number.isFinite(culturalState.gematriaH) ? culturalState.gematriaH : 0.42;
    const voxelScale = clamp(options.voxelScale ?? culturalState.voxelScale ?? 0.05, 0.01, 0.1);

    // Gravity wall taper: higher gravity requires wider base-to-crown taper
    const wallTaper = {
        gravityG,
        taperRatio: Number(clamp(0.03 + gravityG * 0.06, 0.02, 0.35).toFixed(4))
    };

    // Pressure-dome airlocks for low/high pressure environments
    const airlockRequired = pressureAtm < 0.45 || pressureAtm > 2.8 || Boolean(culturalState.vacuumSealed);
    const airlock = {
        required: airlockRequired,
        type: airlockRequired ? 'pressure_dome' : 'open_portal',
        sealStages: airlockRequired ? (pressureAtm < 0.15 ? 2 : 1) : 0
    };

    // Gematria H(t) symmetry order in [3..13]
    const symmetryOrder = 3 + (Math.floor((Math.abs(gematriaH) * 100 + prng.nextDouble() * 11)) % 11);

    // Species locomotion ingress
    const loco = String(culturalState.speciesLocomotion ?? options.speciesLocomotion ?? 'bipedal').toLowerCase();
    let ingress = 'stepped_portals';
    if (loco.includes('wheel') || loco.includes('slither') || loco.includes('crawler') || loco.includes('quadruped')) {
        ingress = 'ramps';
    } else if (loco.includes('avian') || loco.includes('flight') || loco.includes('arboreal')) {
        ingress = 'perches';
    } else if (loco.includes('aquatic') || loco.includes('amphib') || loco.includes('submerged')) {
        ingress = 'submerged_locks';
    }

    // Non-visual EM / piezo beacons
    const modalities = Array.isArray(culturalState.sensoryModalities) ? culturalState.sensoryModalities : ['em', 'piezo'];
    const beacons = [];
    if (modalities.includes('em') || modalities.includes('electromagnetic')) {
        beacons.push({ kind: 'em_beacon', frequencyHz: 1420 + Math.floor(prng.nextDouble() * 800) });
    }
    if (modalities.includes('piezo') || modalities.includes('seismic') || modalities.includes('acoustic')) {
        beacons.push({ kind: 'piezo_beacon', frequencyHz: 38 + Math.floor(prng.nextDouble() * 180) });
    }

    const size = buildingSpec.size || { x: 8, y: 6, z: 8 };
    const halfX = (size.x || 8) * 0.5;
    const halfZ = (size.z || 8) * 0.5;

    const sockets = [
        {
            role: 'primary_ingress',
            ingress,
            position: snapSocketToSubGrid([0, 0, halfZ], voxelScale)
        },
        {
            role: 'beacon_mount',
            position: snapSocketToSubGrid([halfX * 0.5, size.y || 6, 0], voxelScale)
        }
    ];
    if (airlockRequired) {
        sockets.push({
            role: 'pressure_dome_airlock',
            position: snapSocketToSubGrid([0, 0, halfZ + 1.2], voxelScale)
        });
    }

    return {
        seed,
        voxelScale,
        wallTaper,
        airlock,
        symmetryOrder,
        ingress,
        beacons,
        sockets
    };
}

export default {
    realizeCulturalLexicon,
    realizeArchitecturalAffordances
};
