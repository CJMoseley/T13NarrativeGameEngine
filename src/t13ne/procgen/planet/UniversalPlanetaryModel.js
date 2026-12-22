/**
 * @module Procgen/Planet/UniversalPlanetaryModel
 * @description Part 1: Universal Planetary Simulation Model.
 * Pure, deterministic planetary synthesis, crustal relief, coupled hydrology/erosion,
 * stellar boundary conditions, and read-only Requirement Vector export (no Three.js).
 */

import ProcGen from '../ProcGen.js';

export const REGIME_TAGS = Object.freeze([
    'terrestrial_hydro',
    'cryo_alkane',
    'molten_silicate',
    'tidally_locked_eyeball',
    'gas_giant_envelope',
    'airless_body',
    'ring_system'
]);

export const CRUSTAL_MODES = Object.freeze([
    'active_plate_tectonics',
    'airless_cratered',
    'stagnant_lid',
    'tidal_icy',
    'molten_silicate_crust',
    'gas_envelope_bands',
    'ring_plane'
]);

export const FLUID_PROPERTIES = Object.freeze({
    H2O: Object.freeze({
        id: 'H2O',
        densityKgM3: 1000,
        viscosityPaS: 0.001,
        freezeTempK: 273.15,
        boilTempK1Atm: 373.15,
        latentHeatJkg: 2260000,
        talusAngleRad: 0.62,
        erosionRate: 0.38,
        evaporationCoeff: 0.35,
        liquidHexColor: 0x1c5680,
        evaporiteTag: 'evaporite_flat'
    }),
    'CH4/C2H6': Object.freeze({
        id: 'CH4/C2H6',
        densityKgM3: 450,
        viscosityPaS: 0.0002,
        freezeTempK: 90.7,
        boilTempK1Atm: 111.7,
        latentHeatJkg: 510000,
        talusAngleRad: 0.54,
        erosionRate: 0.28,
        evaporationCoeff: 0.25,
        liquidHexColor: 0x4b3f2b,
        evaporiteTag: 'tholin_crust'
    }),
    NH3: Object.freeze({
        id: 'NH3',
        densityKgM3: 682,
        viscosityPaS: 0.00025,
        freezeTempK: 195.4,
        boilTempK1Atm: 239.8,
        latentHeatJkg: 1371000,
        talusAngleRad: 0.58,
        erosionRate: 0.32,
        evaporationCoeff: 0.30,
        liquidHexColor: 0x3b6e8c,
        evaporiteTag: 'ammonia_salt_pan'
    }),
    SILICATE_LAVA: Object.freeze({
        id: 'SILICATE_LAVA',
        densityKgM3: 2700,
        viscosityPaS: 100.0,
        freezeTempK: 1100,
        boilTempK1Atm: 3000,
        latentHeatJkg: 400000,
        talusAngleRad: 0.42,
        erosionRate: 0.18,
        evaporationCoeff: 0.08,
        liquidHexColor: 0xff4400,
        evaporiteTag: 'solidified_slag_crust'
    }),
    NONE: Object.freeze({
        id: 'NONE',
        densityKgM3: 0,
        viscosityPaS: 0,
        freezeTempK: 0,
        boilTempK1Atm: 0,
        latentHeatJkg: 0,
        talusAngleRad: 0.66,
        erosionRate: 0,
        evaporationCoeff: 0,
        liquidHexColor: 0x000000,
        evaporiteTag: 'regolith_basin'
    })
});

const SPECTRAL_TABLE = Object.freeze({
    O: { mass: 16.0, luminosity: 30000.0, uvBase: 8.5, defaultAgeGyr: 0.01 },
    B: { mass: 6.0, luminosity: 1000.0, uvBase: 4.5, defaultAgeGyr: 0.08 },
    A: { mass: 2.0, luminosity: 20.0, uvBase: 2.2, defaultAgeGyr: 0.6 },
    F: { mass: 1.4, luminosity: 4.0, uvBase: 1.4, defaultAgeGyr: 2.5 },
    G: { mass: 1.0, luminosity: 1.0, uvBase: 1.0, defaultAgeGyr: 4.6 },
    K: { mass: 0.8, luminosity: 0.4, uvBase: 0.75, defaultAgeGyr: 6.0 },
    M: { mass: 0.45, luminosity: 0.04, uvBase: 1.85, defaultAgeGyr: 7.5 },
    L: { mass: 0.08, luminosity: 0.001, uvBase: 0.3, defaultAgeGyr: 8.0 },
    T: { mass: 0.05, luminosity: 0.0002, uvBase: 0.15, defaultAgeGyr: 9.0 },
    Y: { mass: 0.03, luminosity: 0.00005, uvBase: 0.05, defaultAgeGyr: 10.0 },
    D: { mass: 0.6, luminosity: 0.005, uvBase: 2.8, defaultAgeGyr: 8.5 }
});

function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));
}

function deepFreeze(obj) {
    if (obj === null || typeof obj !== 'object') return obj;
    Object.freeze(obj);
    for (const key of Object.keys(obj)) {
        const val = obj[key];
        if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
            deepFreeze(val);
        }
    }
    return obj;
}

/**
 * Resolves configurable stellar boundary conditions without hardcoding [Fe/H] to galactic radius.
 */
export function resolveStellarBoundaryConditions(starSpec = {}, options = {}) {
    const seed = String(starSpec.seed ?? starSpec.id ?? starSpec.name ?? 'star-0');
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'stellar-boundary'));

    const rawClass = String(starSpec.starClass || starSpec.type || 'G').trim().toUpperCase();
    const spectralLetter = SPECTRAL_TABLE[rawClass.charAt(0)] ? rawClass.charAt(0) : 'G';
    const base = SPECTRAL_TABLE[spectralLetter];

    const massSolar = Number.isFinite(starSpec.massSolar) && starSpec.massSolar > 0
        ? starSpec.massSolar
        : base.mass;
    const luminositySolar = Number.isFinite(starSpec.luminosity) && starSpec.luminosity > 0
        ? starSpec.luminosity
        : (Number.isFinite(starSpec.luminositySolar) && starSpec.luminositySolar > 0
            ? starSpec.luminositySolar
            : base.luminosity);
    const ageGyr = Number.isFinite(starSpec.ageGyr) && starSpec.ageGyr >= 0
        ? starSpec.ageGyr
        : base.defaultAgeGyr * (0.75 + prng.nextDouble() * 0.5);

    const cfg = options.metallicityConfig || {};
    let metallicityFeH;
    if (Number.isFinite(starSpec.metallicityFeH)) {
        metallicityFeH = starSpec.metallicityFeH;
    } else if (Number.isFinite(cfg.overrideFeH)) {
        metallicityFeH = cfg.overrideFeH;
    } else {
        const meanFeH = Number.isFinite(cfg.meanFeH) ? cfg.meanFeH : 0.0;
        const sigmaFeH = Number.isFinite(cfg.sigmaFeH) ? cfg.sigmaFeH : 0.22;
        const radialSlope = Number.isFinite(cfg.radialGradientSlope) ? cfg.radialGradientSlope : 0.0;
        const rNorm = Number.isFinite(starSpec.r) ? starSpec.r : 0.5;
        // Box-Muller-like deterministic sample from two PRNG draws
        const u1 = Math.max(1e-6, prng.nextDouble());
        const u2 = prng.nextDouble();
        const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        metallicityFeH = meanFeH + radialSlope * (rNorm - 0.5) + z0 * sigmaFeH;
    }
    metallicityFeH = Number(clamp(metallicityFeH, -2.5, 1.0).toFixed(4));

    const heavyElementRatio = Number(Math.pow(10, metallicityFeH).toFixed(4));
    const frostLineAU = Number((4.85 * Math.sqrt(luminositySolar)).toFixed(4));
    const silicateSublimationAU = Number((0.07 * Math.sqrt(luminositySolar)).toFixed(4));
    const tidalLockRadiusAU = Number((0.45 * Math.pow(massSolar, 1 / 3) * Math.pow(Math.max(0.1, ageGyr / 4.5), 1 / 6)).toFixed(4));
    const youngBoost = ageGyr < 0.8 ? 1.45 : 1.0;
    const uvFlareFluxIndex = Number((base.uvBase * youngBoost * (0.9 + prng.nextDouble() * 0.2)).toFixed(3));

    return Object.freeze({
        spectralClass: spectralLetter,
        massSolar,
        luminositySolar,
        ageGyr: Number(ageGyr.toFixed(3)),
        metallicityFeH,
        heavyElementRatio,
        frostLineAU,
        silicateSublimationAU,
        tidalLockRadiusAU,
        uvFlareFluxIndex
    });
}

/**
 * Computes interplanetary/interstellar communication and transit delay metrics (tau).
 */
export function calculateTransitAndCommLag({
    distanceAU = 1.0,
    interstellarDistanceParsec = 0,
    wormholeHops = 0,
    propulsionC = 0.002
} = {}) {
    const au = Math.max(0, Number(distanceAU) || 0);
    const pc = Math.max(0, Number(interstellarDistanceParsec) || 0);
    const hops = Math.max(0, Math.trunc(Number(wormholeHops) || 0));
    const speedC = Math.max(1e-5, Number(propulsionC) || 0.002);

    const commLagSeconds = Number((au * 499.00478 + (pc * 1.035e8) / (1 + hops * 50)).toFixed(3));
    const interplanetaryTransitDays = Number(((au * 499.00478 / speedC) / 86400).toFixed(3));
    // Normalized historical/colonial lag tau (>= 0)
    const tau = Number((Math.log1p(au * 0.5) * 0.35 + (pc > 0 ? Math.log1p(pc) / (1 + hops * 0.8) : 0)).toFixed(4));

    return Object.freeze({
        commLagSeconds,
        interplanetaryTransitDays,
        tau
    });
}

/**
 * 2.1 Regime-First Planetary Synthesis.
 */
export function synthesizePlanetaryRegime(spec = {}) {
    const worldSeed = String(spec.seed ?? spec.name ?? 'world');
    const astroSeed = ProcGen.deriveSeed(worldSeed, 'astro');
    const crustSeed = ProcGen.deriveSeed(worldSeed, 'crust');
    const hydroSeed = ProcGen.deriveSeed(worldSeed, 'hydro');
    const epochSeed = ProcGen.deriveSeed(worldSeed, 'epoch');
    const visualSeed = ProcGen.deriveSeed(String(spec.visualSeed ?? worldSeed), 'visual');

    const prng = ProcGen.create32PRNG(astroSeed);
    const stellarBoundary = spec.stellarBoundary || resolveStellarBoundaryConditions(spec.star || {});

    const orbitalDistanceAU = Number.isFinite(spec.orbitalDistanceAU) ? Math.max(0.01, spec.orbitalDistanceAU) : 1.0;
    const typeHint = String(spec.typeHint || spec.type || '').toLowerCase();
    const isRing = Boolean(spec.isRing || typeHint.includes('ring'));
    const hasRings = Boolean(spec.hasRings || isRing);

    let radiusEarth = Number.isFinite(spec.radiusEarth) ? Math.max(0.05, spec.radiusEarth) : (0.5 + prng.nextDouble() * 1.0);
    if (typeHint.includes('gas') || typeHint.includes('giant')) {
        radiusEarth = Math.max(radiusEarth, 3.5 + prng.nextDouble() * 7.5);
    } else if (typeHint.includes('dwarf') || typeHint.includes('moon') || typeHint.includes('airless')) {
        radiusEarth = Math.min(radiusEarth, 0.38);
    }

    const isGasGiant = !isRing && (typeHint.includes('gas') || typeHint.includes('ice giant') || radiusEarth >= 2.8);
    let massEarth = Number.isFinite(spec.massEarth) ? Math.max(0.0001, spec.massEarth) : (
        isGasGiant
            ? (radiusEarth > 6 ? 95 + prng.nextDouble() * 240 : 12 + prng.nextDouble() * 20)
            : Math.pow(radiusEarth, 3.1) * (0.8 + stellarBoundary.heavyElementRatio * 0.25)
    );
    const surfaceGravityG = Number.isFinite(spec.surfaceGravityG)
        ? Math.max(0.01, spec.surfaceGravityG)
        : Number(clamp(massEarth / (radiusEarth * radiusEarth), 0.02, 4.5).toFixed(3));

    const isTidallyLocked = spec.isTidallyLocked !== undefined
        ? Boolean(spec.isTidallyLocked)
        : (!isGasGiant && !isRing && orbitalDistanceAU <= stellarBoundary.tidalLockRadiusAU);

    const rotationPeriodHours = isTidallyLocked
        ? Number((Math.sqrt(Math.pow(orbitalDistanceAU, 3) / stellarBoundary.massSolar) * 8766).toFixed(2))
        : Number((8 + prng.nextDouble() * 40).toFixed(2));
    const axialTiltDeg = isTidallyLocked ? 1.5 : Number((prng.nextDouble() * 32).toFixed(2));

    const insolationSolar = Number((stellarBoundary.luminositySolar / (orbitalDistanceAU * orbitalDistanceAU)).toFixed(4));
    const blackbodyK = 278 * Math.pow(stellarBoundary.luminositySolar, 0.25) / Math.sqrt(orbitalDistanceAU);

    const tidalHeatingWm2 = Number((isTidallyLocked || typeHint.includes('volcanic') || typeHint.includes('molten')
        ? 0.5 + prng.nextDouble() * 8.0
        : prng.nextDouble() * 0.25).toFixed(3));
    const internalHeatFluxWm2 = Number(((0.04 + prng.nextDouble() * 0.14) * Math.pow(radiusEarth, 0.8) + tidalHeatingWm2).toFixed(3));

    // Envelope & pressure
    let surfacePressureAtm;
    if (Number.isFinite(spec.surfacePressureAtm)) {
        surfacePressureAtm = Math.max(0, spec.surfacePressureAtm);
    } else if (isRing) {
        surfacePressureAtm = 0;
    } else if (isGasGiant) {
        surfacePressureAtm = 1000;
    } else if (typeHint.includes('airless') || typeHint.includes('barren') || radiusEarth < 0.3) {
        surfacePressureAtm = prng.nextDouble() < 0.85 ? 0.0001 : 0.02;
    } else if (typeHint.includes('cryo') || typeHint.includes('titan')) {
        surfacePressureAtm = 1.2 + prng.nextDouble() * 0.8;
    } else {
        surfacePressureAtm = 0.25 + prng.nextDouble() * 2.2;
    }

    const greenhouseK = surfacePressureAtm < 0.005 ? 0 : Math.min(260, Math.log1p(surfacePressureAtm) * 28);
    let meanTempK = Number.isFinite(spec.meanTempK) ? spec.meanTempK : (blackbodyK + greenhouseK + internalHeatFluxWm2 * 8);
    if (typeHint.includes('molten') || typeHint.includes('volcanic')) meanTempK = Math.max(meanTempK, 1280);
    if (typeHint.includes('cryo') || typeHint.includes('titan')) meanTempK = clamp(meanTempK, 78, 125);

    const diurnalTempDeltaK = isTidallyLocked
        ? Number((90 + 140 / (1 + surfacePressureAtm)).toFixed(2))
        : Number((8 + 55 / (1 + surfacePressureAtm * 2)).toFixed(2));
    const minTempK = Number(Math.max(3, meanTempK - diurnalTempDeltaK * 0.5).toFixed(2));
    const maxTempK = Number((meanTempK + diurnalTempDeltaK * 0.5).toFixed(2));

    const magneticFieldTesla = Number((
        (isGasGiant ? 4.2e-4 : (radiusEarth >= 0.6 && rotationPeriodHours < 60 ? 3.5e-5 : 1.5e-6))
        * (0.6 + prng.nextDouble() * 0.8)
    ).toExponential(3));

    // Determine regimeTags
    const explicitTags = Array.isArray(spec.regimeTags) ? spec.regimeTags.filter(t => REGIME_TAGS.includes(t)) : null;
    const regimeTags = explicitTags && explicitTags.length > 0 ? [...explicitTags] : [];
    if (regimeTags.length === 0) {
        if (hasRings) regimeTags.push('ring_system');
        if (isGasGiant) {
            regimeTags.push('gas_giant_envelope');
        } else if (!isRing) {
            if (surfacePressureAtm < 0.005) {
                regimeTags.push('airless_body');
            } else if (meanTempK >= 1150 || internalHeatFluxWm2 > 15) {
                regimeTags.push('molten_silicate');
            } else if (meanTempK >= 65 && meanTempK <= 165) {
                regimeTags.push('cryo_alkane');
            } else if (isTidallyLocked && maxTempK >= 250 && minTempK <= 260) {
                regimeTags.push('tidally_locked_eyeball');
                if (surfacePressureAtm >= 0.01) regimeTags.push('terrestrial_hydro');
            } else if (surfacePressureAtm >= 0.01 && maxTempK >= 255 && minTempK <= 395) {
                regimeTags.push('terrestrial_hydro');
            } else if (meanTempK < 255) {
                regimeTags.push('cryo_alkane');
            } else {
                regimeTags.push('molten_silicate');
            }
        }
    }

    // Active solvent & composition
    let activeLiquid = 'NONE';
    let dominantVolatile = 'Vacuum';
    let composition = ['Trace'];
    let oxidizer = 'None';
    let oxidizerFraction = 0;

    if (regimeTags.includes('gas_giant_envelope')) {
        dominantVolatile = 'H2/He';
        composition = ['H2', 'He', 'CH4', 'NH3'];
    } else if (regimeTags.includes('airless_body') || (regimeTags.includes('ring_system') && regimeTags.length === 1)) {
        activeLiquid = 'NONE';
        dominantVolatile = 'Vacuum';
        composition = ['Trace'];
    } else if (regimeTags.includes('molten_silicate')) {
        activeLiquid = 'SILICATE_LAVA';
        dominantVolatile = 'Silicate Vapor / SO2';
        composition = ['CO2', 'SO2', 'SiO'];
    } else if (regimeTags.includes('cryo_alkane')) {
        activeLiquid = meanTempK > 140 ? 'NH3' : 'CH4/C2H6';
        dominantVolatile = activeLiquid;
        composition = ['N2', 'CH4', 'C2H6', 'NH3'];
    } else {
        activeLiquid = 'H2O';
        dominantVolatile = 'H2O';
        oxidizer = 'O2';
        oxidizerFraction = Number((0.15 + prng.nextDouble() * 0.12).toFixed(3));
        composition = ['N2', 'O2', 'H2O', 'Ar'];
    }

    return {
        worldSeed,
        seeds: { astroSeed, crustSeed, hydroSeed, epochSeed, visualSeed },
        stellarBoundary,
        orbitalDistanceAU,
        astrophysics: {
            massEarth: Number(massEarth.toFixed(4)),
            radiusEarth: Number(radiusEarth.toFixed(4)),
            surfaceGravityG,
            rotationPeriodHours,
            axialTiltDeg,
            insolationSolar,
            magneticFieldTesla,
            internalHeatFluxWm2,
            isTidallyLocked,
            tidalHeatingWm2
        },
        envelope: {
            surfacePressureAtm: Number(surfacePressureAtm.toFixed(4)),
            composition,
            oxidizer,
            oxidizerFraction,
            dominantVolatile,
            activeLiquid,
            meanTempK: Number(meanTempK.toFixed(2)),
            minTempK,
            maxTempK,
            diurnalTempDeltaK,
            phaseState: isGasGiant ? 'supercritical_envelope' : (surfacePressureAtm < 0.005 ? 'vacuum' : 'condensed_surface')
        },
        regimeTags
    };
}

function unitSpherePoint(u, v) {
    const lon = (u - 0.5) * Math.PI * 2;
    const lat = (v - 0.5) * Math.PI;
    const cosLat = Math.cos(lat);
    return [cosLat * Math.cos(lon), Math.sin(lat), cosLat * Math.sin(lon)];
}

/**
 * 2.3 Crustal Synthesis, Tectonics & Relief Operators.
 */
export function synthesizeCrustalRelief(macro, options = {}) {
    const prng = ProcGen.create32PRNG(macro.seeds.crustSeed);
    const tags = macro.regimeTags || [];
    const { radiusEarth, internalHeatFluxWm2, tidalHeatingWm2 } = macro.astrophysics;

    let crustalMode;
    if (tags.includes('ring_system') && tags.length === 1) crustalMode = 'ring_plane';
    else if (tags.includes('gas_giant_envelope')) crustalMode = 'gas_envelope_bands';
    else if (tags.includes('airless_body')) crustalMode = 'airless_cratered';
    else if (tags.includes('molten_silicate')) crustalMode = 'molten_silicate_crust';
    else if (tags.includes('cryo_alkane') || tidalHeatingWm2 > 2.0) crustalMode = 'tidal_icy';
    else if (radiusEarth >= 0.75 && internalHeatFluxWm2 >= 0.06 && macro.envelope.activeLiquid === 'H2O') crustalMode = 'active_plate_tectonics';
    else crustalMode = 'stagnant_lid';

    const relief = {
        crustalMode,
        crustSeed: macro.seeds.crustSeed,
        plates: [],
        craters: [],
        hotspots: [],
        lineaments: []
    };

    if (crustalMode === 'active_plate_tectonics' || crustalMode === 'molten_silicate_crust') {
        const plateCount = clamp(Math.trunc(options.plateCount ?? (crustalMode === 'active_plate_tectonics' ? 64 : 36)), 12, 5000);
        const goldenAngle = Math.PI * (3 - Math.sqrt(5));
        for (let i = 0; i < plateCount; i++) {
            const y = 1 - (i / Math.max(1, plateCount - 1)) * 2;
            const r = Math.sqrt(Math.max(0, 1 - y * y));
            const theta = goldenAngle * i;
            relief.plates.push({
                id: i,
                center: [Math.cos(theta) * r, y, Math.sin(theta) * r],
                omega: [(prng.nextDouble() - 0.5) * 2, (prng.nextDouble() - 0.5) * 2, (prng.nextDouble() - 0.5) * 2],
                isContinental: prng.nextDouble() < 0.42,
                baseElevation: prng.nextDouble() < 0.42 ? 0.35 + prng.nextDouble() * 0.25 : -0.45 + prng.nextDouble() * 0.2
            });
        }
    }

    if (crustalMode === 'airless_cratered' || crustalMode === 'stagnant_lid') {
        const craterCount = crustalMode === 'airless_cratered' ? 32 : 12;
        for (let i = 0; i < craterCount; i++) {
            const u = prng.nextDouble();
            const v = prng.nextDouble();
            relief.craters.push({
                center: unitSpherePoint(u, v),
                angularRadius: 0.06 + Math.pow(prng.nextDouble(), 2) * (i < 2 && crustalMode === 'airless_cratered' ? 0.42 : 0.18),
                depth: 0.25 + prng.nextDouble() * 0.55,
                isGiantBasin: i < 2 && crustalMode === 'airless_cratered'
            });
        }
    }

    if (crustalMode === 'stagnant_lid' || crustalMode === 'molten_silicate_crust') {
        for (let i = 0; i < 8; i++) {
            relief.hotspots.push({
                center: unitSpherePoint(prng.nextDouble(), prng.nextDouble()),
                radius: 0.12 + prng.nextDouble() * 0.15,
                height: 0.3 + prng.nextDouble() * 0.45
            });
        }
    }

    if (crustalMode === 'tidal_icy') {
        for (let i = 0; i < 14; i++) {
            const normal = unitSpherePoint(prng.nextDouble(), prng.nextDouble());
            relief.lineaments.push({
                normal,
                width: 0.025 + prng.nextDouble() * 0.03,
                depth: 0.18 + prng.nextDouble() * 0.25
            });
        }
    }

    return relief;
}

/**
 * Evaluates seamless 3D spherical crustal relief at normalized (u, v) in [0, 1]^2.
 */
export function evaluateCrustalReliefAt(relief, u, v) {
    const [nx, ny, nz] = unitSpherePoint(u, v);
    const n1 = ProcGen.simplex3D ? ProcGen.simplex3D(nx * 2.4, ny * 2.4, nz * 2.4) : ProcGen.simplex2D(nx * 2.4 + nz, ny * 2.4);
    const n2 = ProcGen.simplex3D ? ProcGen.simplex3D(nx * 6.2, ny * 6.2, nz * 6.2) : ProcGen.simplex2D(nx * 6.2 - nz, ny * 6.2);
    let h = n1 * 0.25 + n2 * 0.10;

    if (relief.crustalMode === 'active_plate_tectonics' || relief.crustalMode === 'molten_silicate_crust') {
        let best1 = null, d1 = Infinity;
        let best2 = null, d2 = Infinity;
        for (const p of relief.plates) {
            const dot = clamp(nx * p.center[0] + ny * p.center[1] + nz * p.center[2], -1, 1);
            const dist = Math.acos(dot);
            if (dist < d1) {
                d2 = d1; best2 = best1;
                d1 = dist; best1 = p;
            } else if (dist < d2) {
                d2 = dist; best2 = p;
            }
        }
        if (best1 && best2) {
            h += best1.baseElevation;
            const boundaryDist = d2 - d1;
            if (boundaryDist < 0.12) {
                const factor = 1 - boundaryDist / 0.12;
                const vRelX = best1.omega[1] * nz - best1.omega[2] * ny - (best2.omega[1] * nz - best2.omega[2] * ny);
                const vRelY = best1.omega[2] * nx - best1.omega[0] * nz - (best2.omega[2] * nx - best2.omega[0] * nz);
                const vRelZ = best1.omega[0] * ny - best1.omega[1] * nx - (best2.omega[0] * ny - best2.omega[1] * nx);
                const ex = best2.center[0] - best1.center[0];
                const ey = best2.center[1] - best1.center[1];
                const ez = best2.center[2] - best1.center[2];
                const conv = vRelX * ex + vRelY * ey + vRelZ * ez;
                if (relief.crustalMode === 'molten_silicate_crust') {
                    h -= factor * 0.45; // Cooling-crust rift seams
                } else if (conv > 0.05) {
                    h += factor * 0.65; // Convergent mountain uplift
                } else if (conv < -0.05) {
                    h -= factor * 0.38; // Divergent rift
                } else {
                    h += factor * 0.12 * Math.sign(n2); // Transform scarp
                }
            }
        }
    }

    if (relief.crustalMode === 'stagnant_lid') {
        h += ny * 0.28; // Hemispheric crustal dichotomy
    }

    for (const c of relief.craters) {
        const dot = clamp(nx * c.center[0] + ny * c.center[1] + nz * c.center[2], -1, 1);
        const ang = Math.acos(dot);
        if (ang < c.angularRadius) {
            const t = ang / c.angularRadius;
            h += t < 0.78 ? -c.depth * (1 - t / 0.78) : c.depth * 0.35 * (1 - Math.abs(t - 0.88) / 0.12);
        }
        if (c.isGiantBasin && ang > Math.PI - c.angularRadius * 0.8) {
            h += Math.abs(n2) * 0.25; // Antipodal rough terrain
        }
    }

    for (const hs of relief.hotspots) {
        const dot = clamp(nx * hs.center[0] + ny * hs.center[1] + nz * hs.center[2], -1, 1);
        const ang = Math.acos(dot);
        if (ang < hs.radius) h += hs.height * (1 - ang / hs.radius);
    }

    for (const lin of relief.lineaments) {
        const distPlane = Math.abs(nx * lin.normal[0] + ny * lin.normal[1] + nz * lin.normal[2]);
        if (distPlane < lin.width) h -= lin.depth * (1 - distPlane / lin.width);
    }

    return Number(h.toFixed(4));
}

/**
 * 2.4 Coupled Hydrology & Erosion on a spherical grid.
 */
export function runCoupledHydrologyAndErosion(macro, relief, options = {}) {
    const gridWidth = Math.max(12, Math.trunc(options.gridWidth ?? 36));
    const gridHeight = Math.max(8, Math.trunc(options.gridHeight ?? 18));
    const fluid = FLUID_PROPERTIES[macro.envelope.activeLiquid || 'NONE'] || FLUID_PROPERTIES.NONE;
    const total = gridWidth * gridHeight;
    const elevation = new Float32Array(total);
    const flowAccumulation = new Float32Array(total);
    const basinTags = new Array(total).fill('land');

    for (let y = 0; y < gridHeight; y++) {
        const v = (y + 0.5) / gridHeight;
        for (let x = 0; x < gridWidth; x++) {
            const u = (x + 0.5) / gridWidth;
            elevation[y * gridWidth + x] = evaluateCrustalReliefAt(relief, u, v);
        }
    }

    // Thermal erosion (talus-angle slumping)
    const talusThreshold = Math.tan(fluid.talusAngleRad) * 0.25;
    for (let iter = 0; iter < 2; iter++) {
        for (let y = 1; y < gridHeight - 1; y++) {
            for (let x = 0; x < gridWidth; x++) {
                const idx = y * gridWidth + x;
                const h = elevation[idx];
                const nx = (x + 1) % gridWidth;
                const nIdx = y * gridWidth + nx;
                const diff = h - elevation[nIdx];
                if (Math.abs(diff) > talusThreshold) {
                    const transfer = (Math.abs(diff) - talusThreshold) * 0.25 * Math.sign(diff);
                    elevation[idx] -= transfer;
                    elevation[nIdx] += transfer;
                }
            }
        }
    }

    const skipHydraulic = fluid.id === 'NONE'
        || macro.regimeTags.includes('airless_body')
        || macro.regimeTags.includes('gas_giant_envelope')
        || (macro.regimeTags.includes('ring_system') && macro.regimeTags.length === 1);

    let evaporiteBasinCount = 0;
    let riverCellCount = 0;

    if (!skipHydraulic) {
        // Sort cells high -> low for D8 flow routing
        const order = Array.from({ length: total }, (_, i) => i).sort((a, b) => elevation[b] - elevation[a]);
        const inflow = new Float32Array(total);
        for (let i = 0; i < total; i++) inflow[i] = 1.0;

        for (const idx of order) {
            const x = idx % gridWidth;
            const y = Math.floor(idx / gridWidth);
            const h = elevation[idx];
            let bestIdx = -1;
            let bestH = h;
            for (let dy = -1; dy <= 1; dy++) {
                const ny = y + dy;
                if (ny < 0 || ny >= gridHeight) continue;
                for (let dx = -1; dx <= 1; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const nx = (x + dx + gridWidth) % gridWidth;
                    const nIdx = ny * gridWidth + nx;
                    if (elevation[nIdx] < bestH) {
                        bestH = elevation[nIdx];
                        bestIdx = nIdx;
                    }
                }
            }
            flowAccumulation[idx] += inflow[idx];
            if (bestIdx !== -1) {
                inflow[bestIdx] += inflow[idx];
                const carve = Math.min(0.12, fluid.erosionRate * 0.015 * Math.sqrt(flowAccumulation[idx]));
                elevation[idx] -= carve;
                if (flowAccumulation[idx] >= 4) {
                    basinTags[idx] = 'river_channel';
                    riverCellCount++;
                }
            } else {
                // Closed depression: lake vs evaporite/tholin/slag crust
                if (fluid.evaporationCoeff * 6 > flowAccumulation[idx]) {
                    basinTags[idx] = fluid.evaporiteTag;
                    evaporiteBasinCount++;
                } else {
                    basinTags[idx] = 'lake_basin';
                }
            }
        }
    }

    return {
        fluid,
        gridWidth,
        gridHeight,
        skipHydraulic,
        elevation,
        flowAccumulation,
        basinTags,
        summary: {
            fluidId: fluid.id,
            skipHydraulic,
            riverCellCount,
            evaporiteBasinCount
        }
    };
}

/**
 * Evaluates local chunk hydrology delta aligned with the global spherical grid.
 */
export function evaluateChunkHydrologyDelta(hydrology, u, v) {
    if (!hydrology || hydrology.skipHydraulic) return 0;
    const gx = clamp(Math.floor(u * hydrology.gridWidth), 0, hydrology.gridWidth - 1);
    const gy = clamp(Math.floor(v * hydrology.gridHeight), 0, hydrology.gridHeight - 1);
    const idx = gy * hydrology.gridWidth + gx;
    const tag = hydrology.basinTags[idx];
    if (tag === 'river_channel') return -0.35;
    if (tag === 'lake_basin') return -0.5;
    return 0;
}

/**
 * 2.5 Generates geology-tied epochal catastrophe log.
 */
export function generateEpochalCatastropheLog(macro, relief, epochSeed) {
    const prng = ProcGen.create32PRNG(epochSeed);
    const events = [];
    const tags = macro.regimeTags || [];

    const pushEvent = (type, epochMya, severity, selectivePressure, description) => {
        events.push(Object.freeze({
            id: `${macro.worldSeed}-epoch-${events.length + 1}`,
            type,
            epochMya: Number(epochMya.toFixed(1)),
            severity: Number(clamp(severity, 0.1, 1.0).toFixed(2)),
            selectivePressure,
            description
        }));
    };

    if (relief.crustalMode === 'active_plate_tectonics' || relief.crustalMode === 'stagnant_lid' || tags.includes('molten_silicate')) {
        pushEvent('flood_basalt_volcanism', 450 + prng.nextDouble() * 800, 0.65 + prng.nextDouble() * 0.3, 'thermal_anoxia', 'Large igneous province flood-basalt outgassing.');
    }
    if (tags.includes('airless_body') || prng.nextDouble() < 0.75) {
        pushEvent('bolide_winter', 120 + prng.nextDouble() * 600, 0.5 + prng.nextDouble() * 0.45, 'impact_darkening', 'Hypervelocity impactor triggering global ejecta winter.');
    }
    if (tags.includes('ring_system')) {
        pushEvent('ring_gap_shear', 80 + prng.nextDouble() * 350, 0.45 + prng.nextDouble() * 0.4, 'orbital_resonance_shear', 'Resonant moonlet perturbation shearing ring-ice lanes.');
    }
    if (Number(macro.astrophysics.magneticFieldTesla) > 0) {
        pushEvent('magnetic_reversal', 15 + prng.nextDouble() * 200, 0.3 + prng.nextDouble() * 0.4, 'uv_radiation_spike', 'Geomagnetic dipole collapse elevating surface UV/particle flux.');
    }
    if (macro.envelope.surfacePressureAtm < 0.2) {
        pushEvent('volatile_loss', 900 + prng.nextDouble() * 1200, 0.7 + prng.nextDouble() * 0.25, 'desiccation_pressure_drop', 'Solar wind stripping of primordial volatiles.');
    }

    events.sort((a, b) => b.epochMya - a.epochMya);
    return Object.freeze(events);
}

/**
 * 2.5 Exports the read-only Requirement Vector contract consumed by Parts 2, 3, and 4.
 */
export function exportRequirementVector(synthesis) {
    const { macro, relief, hydrology, epochalEvents } = synthesis;
    const magT = Number(macro.astrophysics.magneticFieldTesla) || 0;
    const uv = macro.stellarBoundary.uvFlareFluxIndex;
    const pressure = macro.envelope.surfacePressureAtm;

    const evaporiteBasins = [];
    if (hydrology?.basinTags) {
        for (let i = 0; i < hydrology.basinTags.length; i++) {
            const t = hydrology.basinTags[i];
            if (t !== 'land' && t !== 'river_channel' && t !== 'lake_basin' && !evaporiteBasins.includes(t)) {
                evaporiteBasins.push(t);
            }
        }
    }

    return deepFreeze({
        world_seed: macro.worldSeed,
        surface_gravity_g: macro.astrophysics.surfaceGravityG,
        pressure_and_oxidizer: {
            pressure_atm: pressure,
            oxidizer: macro.envelope.oxidizer,
            oxidizer_fraction: macro.envelope.oxidizerFraction,
            density_kg_m3: Number((pressure * 1.225).toFixed(4)),
            breathability: macro.envelope.oxidizer === 'O2' && pressure >= 0.3 && pressure <= 3.0 ? 'breathable' : 'non_breathable'
        },
        active_solvent: macro.envelope.activeLiquid,
        temp_band: {
            min_k: macro.envelope.minTempK,
            max_k: macro.envelope.maxTempK,
            mean_k: macro.envelope.meanTempK
        },
        active_solvent_and_temp_band: {
            solvent: macro.envelope.activeLiquid,
            min_k: macro.envelope.minTempK,
            max_k: macro.envelope.maxTempK,
            mean_k: macro.envelope.meanTempK
        },
        magnetic_field_and_uv: {
            magnetic_field_t: magT,
            uv_flux_index: uv,
            magnetosphere_shielding: magT >= 1e-5 ? 'strong' : magT >= 1e-6 ? 'weak' : 'none',
            solar_storm_breakdown_risk: pressure < 0.01 && uv > 1.2
        },
        regime_tags: [...macro.regimeTags],
        crustal_mode: relief.crustalMode,
        epochal_events: epochalEvents,
        scarcity_and_resources: {
            metallicity_feh: macro.stellarBoundary.metallicityFeH,
            abundant: macro.stellarBoundary.metallicityFeH >= 0 ? ['iron', 'silicates', 'heavy_metals'] : ['volatiles', 'light_ices'],
            scarce: macro.stellarBoundary.metallicityFeH < -0.5 ? ['rare_earths', 'actinides'] : [],
            evaporite_basins: evaporiteBasins
        }
    });
}

/**
 * End-to-end deterministic planetary simulation orchestrator.
 */
export function simulateUniversalPlanet(spec = {}, options = {}) {
    const macro = synthesizePlanetaryRegime(spec);
    const relief = synthesizeCrustalRelief(macro, options);
    const hydrology = runCoupledHydrologyAndErosion(macro, relief, options);
    const epochalEvents = generateEpochalCatastropheLog(macro, relief, macro.seeds.epochSeed);
    const requirementVector = exportRequirementVector({ macro, relief, hydrology, epochalEvents });

    return {
        macro,
        relief,
        hydrology,
        epochalEvents,
        requirementVector
    };
}

export default {
    REGIME_TAGS,
    CRUSTAL_MODES,
    FLUID_PROPERTIES,
    resolveStellarBoundaryConditions,
    calculateTransitAndCommLag,
    synthesizePlanetaryRegime,
    synthesizeCrustalRelief,
    evaluateCrustalReliefAt,
    runCoupledHydrologyAndErosion,
    evaluateChunkHydrologyDelta,
    generateEpochalCatastropheLog,
    exportRequirementVector,
    simulateUniversalPlanet
};
