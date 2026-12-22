/**
 * @module Procgen/Biosphere/BiosphereSimulation
 * @description Part 2 (§1-2): Exotic Biosphere Regimes & 4-Tier System-Level Biosphere Guarantee.
 * Consumes the read-only Requirement Vector from UniversalPlanetaryModel.
 */

import ProcGen from '../ProcGen.js';

export const EXOTIC_BIOSPHERE_REGIMES = Object.freeze({
    hydro_terrestrial: Object.freeze({
        id: 'hydro_terrestrial',
        name: 'Hydro-Terrestrial',
        tier: 1,
        containmentMedium: 'Liquid H2O / lipid membrane',
        energySources: ['photons', 'redox_gradients'],
        structuralChemistry: 'Carbon polymers',
        kinematicClass: 'articulated_rigid',
        allowedSolvent: ['H2O'],
        tempRangeK: [255, 395],
        pressureRangeAtm: [0.05, 50],
        requiresMagnetosphere: false,
        requiresRingOrVacuum: false,
        morphologyConstraints: ['limbs', 'endoskeletons', 'bipeds', 'vascular_flora'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_CARBON'
    }),
    cryo_methane_ethane: Object.freeze({
        id: 'cryo_methane_ethane',
        name: 'Cryo-Methane / Ethane',
        tier: 1,
        containmentMedium: 'Liquid CH4/C2H6',
        energySources: ['cryo_radiolysis', 'tidal_geothermal_vents'],
        structuralChemistry: 'Low-temp organics / azotosomes',
        kinematicClass: 'soft_body_hydrostatic',
        allowedSolvent: ['CH4/C2H6', 'NH3'],
        tempRangeK: [65, 195],
        pressureRangeAtm: [0.05, 25],
        requiresMagnetosphere: false,
        requiresRingOrVacuum: false,
        morphologyConstraints: ['slow_metabolism', 'thick_insulation', 'antifreeze_lipids', 'low_drag_forms'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_CARBON'
    }),
    magma_silicate: Object.freeze({
        id: 'magma_silicate',
        name: 'Magma / Silicate',
        tier: 2,
        containmentMedium: 'Molten rock / refractory crust',
        energySources: ['thermal_gradients', 'ir_flux', 'em_induction'],
        structuralChemistry: 'Silicate/metal networks',
        kinematicClass: 'articulated_rigid',
        allowedSolvent: ['SILICATE_LAVA'],
        tempRangeK: [900, 2400],
        pressureRangeAtm: [0.01, 500],
        requiresMagnetosphere: false,
        requiresRingOrVacuum: false,
        morphologyConstraints: ['heat_shedding_fins', 'refractory_armor', 'anchored_vents'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_SILICON'
    }),
    plasma_magnetospheric: Object.freeze({
        id: 'plasma_magnetospheric',
        name: 'Plasma / Magnetospheric',
        tier: 2,
        containmentMedium: 'Ionized gas / MHD field',
        energySources: ['lorentz_forces', 'magnetic_reconnection', 'uv_flux'],
        structuralChemistry: 'Magnetic confinement loops',
        kinematicClass: 'field_driven_ring',
        allowedSolvent: ['NONE', 'PLASMA_MHD'],
        tempRangeK: [200, 10000],
        pressureRangeAtm: [0, 2000],
        requiresMagnetosphere: true,
        requiresRingOrVacuum: false,
        morphologyConstraints: ['filamentary', 'toroidal', 'sheet_like', 'drag_driven_drift'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_PLASMA'
    }),
    living_metals_supercritical: Object.freeze({
        id: 'living_metals_supercritical',
        name: 'High-T/P "Living Metals"',
        tier: 2,
        containmentMedium: 'Supercritical fluid / ferrofluid',
        energySources: ['thermal_redox_gradients', 'em_flux'],
        structuralChemistry: 'Dendritic metallic filaments / conductive vortices',
        kinematicClass: 'soft_body_hydrostatic',
        allowedSolvent: ['H2O', 'SILICATE_LAVA', 'SUPERCRITICAL_METAL', 'NONE'],
        tempRangeK: [450, 1800],
        pressureRangeAtm: [20, 5000],
        requiresMagnetosphere: false,
        requiresRingOrVacuum: false,
        morphologyConstraints: ['magnetic_signatures', 'high_conductivity', 'slow_hysteresis'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_SILICON'
    }),
    mineralized_ice_pressure_shells: Object.freeze({
        id: 'mineralized_ice_pressure_shells',
        name: 'Mineralized Ice Pressure-Shells',
        tier: 2,
        containmentMedium: 'Pressurized brine / clathrate-mineral ice dome',
        energySources: ['weak_sunlight_ir', 'radiolysis'],
        structuralChemistry: 'Salt/silicate/clathrate-reinforced ice matrix',
        kinematicClass: 'soft_body_hydrostatic',
        allowedSolvent: ['H2O', 'NH3', 'CH4/C2H6', 'NONE'],
        tempRangeK: [50, 275],
        pressureRangeAtm: [0, 2.0],
        requiresMagnetosphere: false,
        requiresRingOrVacuum: false,
        morphologyConstraints: ['translucent_self_sealing_dome', 'slurry_self_healing', 'low_pressure_adapted'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_CRYSTALLINE'
    }),
    diamond_shell_electrostatic: Object.freeze({
        id: 'diamond_shell_electrostatic',
        name: 'Diamond-Shell Electrostatic Cells',
        tier: 2,
        containmentMedium: 'Near-vacuum / diamondoid cell',
        energySources: ['photoelectric_uv_x', 'triboelectric_dust'],
        structuralChemistry: 'Carbon-allotrope / diamondoid lattice',
        kinematicClass: 'articulated_rigid',
        allowedSolvent: ['NONE'],
        tempRangeK: [30, 650],
        pressureRangeAtm: [0, 0.02],
        requiresMagnetosphere: false,
        requiresRingOrVacuum: true,
        morphologyConstraints: ['electrostatic_hopping', 'dust_tethers', 'capacitance_flocking', 'dielectric_breakdown_risk'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_CRYSTALLINE'
    }),
    piezoelectric_superconducting_ring: Object.freeze({
        id: 'piezoelectric_superconducting_ring',
        name: 'Piezoelectric Superconducting Ring Life',
        tier: 2,
        containmentMedium: 'Planetary ring systems / intense gas-giant magnetospheres',
        energySources: ['piezoelectric_flex', 'orbital_shear', 'magnetic_flux', 'pulsed_charging'],
        structuralChemistry: 'Superconducting ice-dust accretion matrices & piezo-active crystals',
        kinematicClass: 'field_driven_ring',
        allowedSolvent: ['NONE'],
        tempRangeK: [20, 170],
        pressureRangeAtm: [0, 0.01],
        requiresMagnetosphere: true,
        requiresRingOrVacuum: true,
        morphologyConstraints: ['accreted_ice_dust_core', 'articulated_piezo_fins', 'pulsed_charge_ejection'],
        defaultArchetypeId: 'ARCHETYPE_BIOLOGICAL_CRYSTALLINE'
    })
});

export const BIOSPHERE_FALLBACK_TIERS = Object.freeze([
    { tier: 1, id: 'conventional_regime_native', label: 'Conventional / Regime-Native Life' },
    { tier: 2, id: 'exotic_speculative', label: 'Exotic / Speculative Life' },
    { tier: 3, id: 'cryptic_dormant', label: 'Cryptic / Dormant Biospheres' },
    { tier: 4, id: 'paleo_relic', label: 'Paleo / Relic Biospheres' }
]);

/**
 * Evaluates which of the 8 biosphere regimes are compatible with a planet's Requirement Vector.
 */
export function evaluateBiosphereCompatibility(requirementVector) {
    if (!requirementVector) {
        return {
            compatibleRegimes: [EXOTIC_BIOSPHERE_REGIMES.hydro_terrestrial],
            primaryRegime: EXOTIC_BIOSPHERE_REGIMES.hydro_terrestrial,
            anatomicalConstraints: ['standard_terrestrial']
        };
    }

    const g = Number(requirementVector.surface_gravity_g) || 1.0;
    const pressure = Number(requirementVector.pressure_and_oxidizer?.pressure_atm) || 0;
    const solvent = requirementVector.active_solvent || 'NONE';
    const meanK = Number(requirementVector.temp_band?.mean_k) || 288;
    const magT = Number(requirementVector.magnetic_field_and_uv?.magnetic_field_t) || 0;
    const tags = requirementVector.regime_tags || [];

    const scored = [];
    for (const regime of Object.values(EXOTIC_BIOSPHERE_REGIMES)) {
        if (!regime.allowedSolvent.includes(solvent) && !tags.includes('gas_giant_envelope')) continue;
        if (meanK < regime.tempRangeK[0] || meanK > regime.tempRangeK[1]) continue;
        if (pressure < regime.pressureRangeAtm[0] || pressure > regime.pressureRangeAtm[1]) continue;
        if (regime.requiresMagnetosphere && magT < 1e-6 && !tags.includes('gas_giant_envelope')) continue;
        if (regime.id === 'piezoelectric_superconducting_ring' && !tags.includes('ring_system')) continue;
        if (regime.id === 'diamond_shell_electrostatic' && !tags.includes('airless_body') && pressure > 0.01) continue;

        let score = regime.tier === 1 ? 10 : 6;
        if (regime.allowedSolvent.includes(solvent)) score += 4;
        if (tags.includes('ring_system') && regime.id === 'piezoelectric_superconducting_ring') score += 8;
        if (tags.includes('airless_body') && regime.id === 'diamond_shell_electrostatic') score += 7;
        scored.push({ regime, score });
    }

    scored.sort((a, b) => b.score - a.score);
    const compatibleRegimes = scored.map(s => s.regime);
    const primaryRegime = compatibleRegimes[0] || null;

    const anatomicalConstraints = [];
    if (g >= 1.5) anatomicalConstraints.push('thick_load_bearing_limbs', 'low_center_of_mass', 'multi_limbed_or_hydrostatic');
    else if (g <= 0.45) anatomicalConstraints.push('tall_struts', 'ballistic_hopping', 'gliding_membranes');
    if (pressure >= 2.0) anatomicalConstraints.push('streamlined_high_drag', 'internal_or_external_gills');
    else if (pressure < 0.1) anatomicalConstraints.push('pressurized_dome_or_diamondoid_shell');
    if (requirementVector.magnetic_field_and_uv?.solar_storm_breakdown_risk) {
        anatomicalConstraints.push('dielectric_breakdown_shielding');
    }

    return {
        compatibleRegimes,
        primaryRegime,
        anatomicalConstraints
    };
}

/**
 * 4-Tier System-Level Biosphere Guarantee:
 * Ensures no solar system rolls completely sterile.
 */
export function enforceFourTierSystemBiosphereGuarantee(bodies = [], systemSeed = 'system-0') {
    if (!Array.isArray(bodies) || bodies.length === 0) {
        return { guaranteed: false, tierUsed: null, hostName: null, regimeId: null };
    }

    const alreadyAlive = bodies.find(b => b && b.biosphere && !['None', 'Extinct', 'Sterile'].includes(b.biosphere));
    if (alreadyAlive) {
        return {
            guaranteed: true,
            tierUsed: 1,
            hostName: alreadyAlive.name || 'Host',
            regimeId: alreadyAlive.biosphereRegime || 'hydro_terrestrial'
        };
    }

    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(String(systemSeed), 'biosphere-guarantee'));
    const evaluations = bodies.map(body => ({
        body,
        compat: evaluateBiosphereCompatibility(body.requirementVector || null)
    }));

    // Tier 1: Conventional / Regime-Native
    const tier1 = evaluations.filter(e => e.compat.compatibleRegimes.some(r => r.tier === 1));
    if (tier1.length > 0) {
        const pick = tier1[Math.floor(prng.nextDouble() * tier1.length)];
        const regime = pick.compat.compatibleRegimes.find(r => r.tier === 1);
        pick.body.biosphere = regime.name;
        pick.body.biosphereTier = 1;
        pick.body.biosphereRegime = regime.id;
        pick.body.biosphereDescription = `Regime-native ${regime.name} biosphere (${regime.containmentMedium}).`;
        return { guaranteed: true, tierUsed: 1, hostName: pick.body.name || 'Host', regimeId: regime.id };
    }

    // Tier 2: Exotic / Speculative
    const tier2 = evaluations.filter(e => e.compat.compatibleRegimes.some(r => r.tier === 2));
    if (tier2.length > 0) {
        const pick = tier2[Math.floor(prng.nextDouble() * tier2.length)];
        const regime = pick.compat.compatibleRegimes.find(r => r.tier === 2);
        pick.body.biosphere = regime.name;
        pick.body.biosphereTier = 2;
        pick.body.biosphereRegime = regime.id;
        pick.body.biosphereDescription = `Exotic ${regime.name} ecology (${regime.structuralChemistry}).`;
        return { guaranteed: true, tierUsed: 2, hostName: pick.body.name || 'Host', regimeId: regime.id };
    }

    // Tier 3: Cryptic / Dormant
    const tier3Host = bodies[Math.floor(prng.nextDouble() * bodies.length)];
    tier3Host.biosphere = 'Cryptic Dormant Spores';
    tier3Host.biosphereTier = 3;
    tier3Host.biosphereRegime = 'cryptic_dormant';
    tier3Host.biosphereDescription = 'Deep radiolysis mats and extremophile spores awaiting seasonal thaw cycles.';
    return { guaranteed: true, tierUsed: 3, hostName: tier3Host.name || 'Host', regimeId: 'cryptic_dormant' };
}

/**
 * Tier 4 Paleo / Relic fallback helper when explicit sterile/relic override is requested.
 */
export function assignPaleoRelicBiosphere(body) {
    if (!body) return null;
    body.biosphere = 'Paleo / Relic Biosignatures';
    body.biosphereTier = 4;
    body.biosphereRegime = 'paleo_relic';
    body.biosphereDescription = 'Fossilized mineral fabrics and ancient biogenic signatures.';
    return body;
}

export default {
    EXOTIC_BIOSPHERE_REGIMES,
    BIOSPHERE_FALLBACK_TIERS,
    evaluateBiosphereCompatibility,
    enforceFourTierSystemBiosphereGuarantee,
    assignPaleoRelicBiosphere
};
