/**
 * @module Games/WormholeRacers/LeagueDirectory
 * @description 4-Level Galactic Racing League Directory + Scrutineering Inspection:
 *   Level 1: Planet Surface & Orbital Leagues (every planet or moon)
 *   Level 2: System Leagues (within a Stellar System; higher prestige in Core)
 *   Level 3 Peers (equal level): Core League | Arm & Spur Leagues | Rim Leagues (by Quadrant)
 *   Level 4 Apex: Galactic League (sponsored F1 random marquee races; weapons limited, Shield Mods & Interference allowed)
 */

import { getWeaponById } from './WormholeWeaponsCatalog.js';

export const LEAGUE_LEVELS = Object.freeze({
    ORBITAL: 1,
    SYSTEM: 2,
    REGIONAL: 3,
    GALACTIC: 4
});

export const GALACTIC_QUADRANTS = Object.freeze(['NE', 'NW', 'SE', 'SW']);

const ARM_FEATURE_NAMES = Object.freeze([
    'Orion-Vela Spur',
    'Perseus Concord Arm',
    'Cygnus-Carina Spine',
    'Sagittarius Drift Arm',
    'Scutum-Norma Reach'
]);

function resolveQuadrant(coords = {}) {
    const x = Number(coords.x) || 0;
    const y = Number(coords.y) || 0;
    if (x >= 0 && y >= 0) return 'NE';
    if (x < 0 && y >= 0) return 'NW';
    if (x < 0 && y < 0) return 'SW';
    return 'SE';
}

function resolveRadialZone(coords = {}, galaxyRadius = 1000) {
    const x = Number(coords.x) || 0;
    const y = Number(coords.y) || 0;
    const dist = Math.hypot(x, y);
    if (dist <= galaxyRadius * 0.34) return 'core';
    if (dist >= galaxyRadius * 0.68) return 'rim';
    return 'arm_spur';
}

/**
 * Checks a racer ship against League ship-class, crew-count, weapon-legality, and shield-mod rules.
 * Equipped Transponder Spoofers (`transponder_spoofer`) can mask illegal gear up to their strength rating.
 */
export function runScrutineeringInspection(ship = {}, leagueSpec = {}, { auditRoll = 0.5 } = {}) {
    const rules = leagueSpec?.rules || {};
    const violations = [];
    const warnings = [];
    const components = Array.isArray(ship?.components) ? ship.components : [];
    const hasSpoofer = components.some(c => c.weaponCatalogId === 'transponder_spoofer' || c.id === 'transponder_spoofer');
    const spooferStrength = hasSpoofer ? 0.72 : 0;

    // 1. Crew Size Cap (e.g., Core League solo crew of 1)
    const activeCrewSlots = Object.values(ship?.crew || {}).filter(slot => slot && !slot.isAI && slot.active !== false).length;
    const crewCount = Math.max(1, activeCrewSlots);
    if (Number.isFinite(rules.maxCrew) && crewCount > rules.maxCrew) {
        violations.push({
            code: 'CREW_CAP_EXCEEDED',
            detail: `League requires <= ${rules.maxCrew} active crew (found ${crewCount}).`
        });
    }

    // 2. Hull Mass / Size Class check (Core solo sprints favor compact hulls)
    const shipRadius = Number(ship?.radius) || 2.2;
    if (Number.isFinite(rules.maxHullRadius) && shipRadius > rules.maxHullRadius) {
        violations.push({
            code: 'HULL_CLASS_OVERSIZED',
            detail: `Hull radius ${shipRadius.toFixed(1)} exceeds class cap ${rules.maxHullRadius}.`
        });
    }

    // 3. Weapon & Shield-Mod Legality
    const disguisedViolations = [];
    for (const comp of components) {
        const wSpec = comp.weaponCatalogId ? getWeaponById(comp.weaponCatalogId) : null;
        const isWeaponComp = comp.usage === 'weapon' || Boolean(wSpec && ['directed_energy', 'hyperkinetic', 'missiles', 'exotic_vortex'].includes(wSpec.category));
        if (!isWeaponComp) continue;

        const leagueCategoryKey = leagueSpec.leagueType || 'orbital';
        const explicitlyBanned = rules.weaponsAllowed === false || (wSpec && !wSpec.legalIn.includes(leagueCategoryKey));
        if (explicitlyBanned) {
            const v = {
                code: 'ILLEGAL_ARMAMENT',
                componentId: comp.id,
                detail: `${comp.name} violates ${leagueSpec.name} armament rules.`
            };
            if (hasSpoofer && auditRoll <= spooferStrength) {
                disguisedViolations.push(v);
                warnings.push(`Spoofer masked ${comp.name} telemetry during dock scan.`);
            } else {
                violations.push(v);
            }
        }
    }

    // 4. Core Origin / Sponsorship Entry Requirement
    if (rules.coreOriginOrWaiverRequired && !leagueSpec._playerFromCore && !ship?.sponsorLicense) {
        warnings.push('Non-Core origin requires a Core Invitational or Guild Sponsorship waiver to register.');
    }

    return {
        passed: violations.length === 0,
        leagueId: leagueSpec.id || null,
        leagueName: leagueSpec.name || 'Sanctioned League',
        spoofedBypassCount: disguisedViolations.length,
        violations,
        warnings
    };
}

export class LeagueDirectory {
    constructor({ galacticHistory = null, systems = [], galaxyRadius = 1000 } = {}) {
        this.galacticHistory = galacticHistory;
        this.systems = Array.isArray(systems) ? systems : [];
        this.galaxyRadius = galaxyRadius;
        this.leagues = [];
        this.rebuild({ galacticHistory, systems });
    }

    rebuild({ galacticHistory = this.galacticHistory, systems = this.systems } = {}) {
        this.galacticHistory = galacticHistory;
        this.systems = Array.isArray(systems) ? systems : [];
        const leagues = [];

        // Level 1 & Level 2: Per-System and Per-Planet/Moon Orbital Leagues
        for (const entry of this.systems) {
            const sys = entry.system || entry;
            const planets = entry.planets || sys.planets || [];
            const coords = sys.star || sys.coords || sys;
            const zone = resolveRadialZone(coords, this.galaxyRadius);
            const quadrant = resolveQuadrant(coords);

            // Every planet (and ringed moon/port) gets an Orbital League (Level 1)
            for (const planet of planets) {
                const pName = planet.name || planet.id || 'World';
                leagues.push({
                    id: `league-orbital-${sys.id || sys.name}-${planet.id || pName}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
                    name: `${pName} Orbital Circuit`,
                    level: LEAGUE_LEVELS.ORBITAL,
                    leagueType: 'orbital',
                    systemId: sys.id,
                    planetName: pName,
                    zone,
                    quadrant,
                    topology: 'orbital',
                    preferredMode: sys.musicalKey?.mode || 'Ionian',
                    rules: {
                        weaponsAllowed: false,
                        shieldModsAllowed: true,
                        harmonicShieldInterferenceAllowed: true,
                        maxCrew: 5,
                        stakes: 'Low'
                    }
                });
            }

            // System League (Level 2) — intra-system; more prestigious in Core
            leagues.push({
                id: `league-system-${sys.id || sys.name}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-'),
                name: `${sys.name || sys.id} System League`,
                level: LEAGUE_LEVELS.SYSTEM,
                leagueType: 'system',
                systemId: sys.id,
                zone,
                quadrant,
                prestige: zone === 'core' ? 'High Prestige' : 'Standard',
                topology: 'helix',
                preferredMode: sys.musicalKey?.mode || 'Ionian',
                rules: {
                    weaponsAllowed: zone === 'rim',
                    shieldModsAllowed: true,
                    harmonicShieldInterferenceAllowed: true,
                    maxCrew: 5,
                    stakes: zone === 'core' ? 'High' : 'Medium'
                }
            });
        }

        // Level 3 Peer A: Rim Leagues broken by Galactic Quadrant
        for (const q of GALACTIC_QUADRANTS) {
            leagues.push({
                id: `league-rim-${q.toLowerCase()}`,
                name: `${q} Quadrant Rim Rally`,
                level: LEAGUE_LEVELS.REGIONAL,
                leagueType: 'rim',
                quadrant: q,
                zone: 'rim',
                raceFormat: 'rally',
                topology: 'compound',
                preferredMode: 'Phrygian',
                rules: {
                    weaponsAllowed: true,
                    rallyRoutePlotting: true,
                    alliedWormholeOpening: true,
                    shieldModsAllowed: true,
                    harmonicShieldInterferenceAllowed: true,
                    maxCrew: 5,
                    stakes: 'High'
                }
            });
        }

        // Level 3 Peer B: Arm & Spur Leagues named after dominant galactic features/societies
        const speciesNames = (this.galacticHistory?.activeSpecies || []).map(s => s.name);
        ARM_FEATURE_NAMES.forEach((featureName, idx) => {
            const society = speciesNames[idx % Math.max(1, speciesNames.length)] || 'Frontier Concord';
            const isGrandPrix = idx % 2 === 0;
            leagues.push({
                id: `league-arm-${idx + 1}`,
                name: `${featureName} League`,
                level: LEAGUE_LEVELS.REGIONAL,
                leagueType: 'arm_spur',
                dominantSociety: society,
                zone: 'arm_spur',
                raceFormat: isGrandPrix ? 'grand_prix' : 'ad_hoc',
                routeDirection: idx % 2 === 0 ? 'core_to_rim' : 'rim_to_core',
                topology: isGrandPrix ? 'loop' : 'compound',
                preferredMode: isGrandPrix ? 'Dorian' : 'Mixolydian',
                rules: {
                    weaponsAllowed: !isGrandPrix,
                    customArmRules: isGrandPrix ? 'Sanctioned Core-to-Rim Grand Prix' : 'Open Ad-Hoc Navigation',
                    shieldModsAllowed: true,
                    harmonicShieldInterferenceAllowed: true,
                    maxCrew: 5,
                    stakes: 'High'
                }
            });
        });

        // Level 3 Peer C: Core League (small, unarmed, very powerful crew-of-1 Star pilots)
        leagues.push({
            id: 'league-core-circuit',
            name: 'Galactic Core Premier League',
            level: LEAGUE_LEVELS.REGIONAL,
            leagueType: 'core',
            zone: 'core',
            pilotStanding: 'Celebrity Star',
            topology: 'knot',
            preferredMode: 'Lydian',
            rules: {
                weaponsAllowed: false,
                shieldModsAllowed: false,
                harmonicShieldInterferenceAllowed: true,
                maxCrew: 1,
                maxHullRadius: 2.3,
                highPowerClass: true,
                coreOriginOrWaiverRequired: true,
                stakes: 'Extreme'
            }
        });

        // Level 4 Apex: Galactic League (random galaxy-wide sponsored F1 marquee events)
        leagues.push({
            id: 'league-galactic-f1',
            name: 'Galactic Formula Championship',
            level: LEAGUE_LEVELS.GALACTIC,
            leagueType: 'galactic',
            zone: 'galaxy_wide',
            raceFormat: 'sponsored_f1',
            topology: 'compound',
            preferredMode: 'Ionian',
            rules: {
                weaponsAllowed: false,
                shieldModsAllowed: true, // Spike shields & shield mods permitted
                harmonicShieldInterferenceAllowed: true, // Tuning shield to interfere with rival shield ALWAYS allowed
                mutualShieldTuningsAllowed: true,
                requiresLevel3Establishment: true,
                maxCrew: 5,
                stakes: 'Extreme'
            }
        });

        this.leagues = leagues;
        return this.leagues;
    }

    listByLevel(level = null) {
        if (level === null || level === undefined) return [...this.leagues];
        return this.leagues.filter(l => l.level === Number(level));
    }

    getLeagueById(id) {
        return this.leagues.find(l => l.id === id) || null;
    }

    getLevel3Peers() {
        return this.listByLevel(LEAGUE_LEVELS.REGIONAL);
    }

    generateRandomGalacticRaceSpec(seedNum = 1) {
        const topologies = ['helix', 'loop', 'knot', 'compound'];
        const modes = ['Ionian', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian'];
        const pick = Math.abs(Math.trunc(seedNum || 1));
        const startSys = this.systems[pick % Math.max(1, this.systems.length)]?.system || { id: 'gal-a', name: 'Aurelia', x: 0, y: 0, z: 0 };
        const endSys = this.systems[(pick + 1) % Math.max(1, this.systems.length)]?.system || { id: 'gal-b', name: 'Cygnus', x: 0, y: 0, z: 4000 };

        return {
            league: this.getLeagueById('league-galactic-f1'),
            raceId: `galactic-gp-${pick}`,
            name: `Galactic Grand Prix: ${startSys.name} → ${endSys.name}`,
            topology: topologies[pick % topologies.length],
            preferredMode: modes[pick % modes.length],
            startSystem: startSys,
            endSystem: endSys
        };
    }

    /**
     * Deterministically generates a full playable LeagueDirectory from any Galactic Seed string
     * (default canonical `'wormhole-galaxy'`, or custom/randomized seeds to explore new galaxies).
     */
    static fromGalaxySeed(galaxySeed = 'wormhole-galaxy', systemCount = 4) {
        const cleanSeed = String(galaxySeed || 'wormhole-galaxy').trim() || 'wormhole-galaxy';
        if (cleanSeed === 'wormhole-galaxy') {
            return new LeagueDirectory({
                galaxySeed: cleanSeed,
                systems: [
                    { system: { id: 'sol-dawn', name: 'Helios Dawn', x: 180, y: 90, z: 0, musicalKey: { mode: 'Ionian' } }, planets: [{ id: 'new-dawn', name: 'New Dawn' }] },
                    { system: { id: 'core-zenith', name: 'Zenith Crown', x: 120, y: 80, z: 0, musicalKey: { mode: 'Lydian' } }, planets: [{ id: 'zenith-prime', name: 'Zenith Prime' }] },
                    { system: { id: 'spur-vela', name: 'Vela Gate', x: 480, y: -220, z: 0, musicalKey: { mode: 'Dorian' } }, planets: [{ id: 'vela-b', name: 'Vela Haven' }] },
                    { system: { id: 'rim-nyx', name: 'Nyx Crossing', x: 820, y: 740, z: 0, musicalKey: { mode: 'Phrygian' } }, planets: [{ id: 'nyx-rock', name: 'Nyx Reach' }] }
                ].slice(0, Math.max(1, systemCount))
            });
        }

        // Seeded deterministic FNV-1a galaxy generation for custom seeds
        let h = 2166136261 >>> 0;
        for (let i = 0; i < cleanSeed.length; i++) {
            h ^= cleanSeed.charCodeAt(i);
            h = Math.imul(h, 16777619) >>> 0;
        }
        const nextUint = () => {
            h = (Math.imul(1664525, h) + 1013904223) >>> 0;
            return h;
        };

        const prefixes = ['Aether', 'Kronos', 'Vesper', 'Talon', 'Cygni', 'Kestrel', 'Hyperion', 'Solstice', 'Astra', 'Draconis'];
        const suffixes = ['Reach', 'Haven', 'Crown', 'Drift', 'Forge', 'Gate', 'Basin', 'Nexus', 'Spire', 'Crossing'];
        const modes = ['Ionian', 'Dorian', 'Phrygian', 'Lydian', 'Mixolydian', 'Aeolian'];
        const systems = [];
        const count = Math.max(2, Math.min(8, Math.trunc(Number(systemCount) || 4)));

        for (let i = 0; i < count; i++) {
            const p = prefixes[nextUint() % prefixes.length];
            const s = suffixes[nextUint() % suffixes.length];
            const sysName = `${p} ${s}`;
            const mode = modes[nextUint() % modes.length];
            const x = ((nextUint() % 1800) - 900);
            const y = ((nextUint() % 1800) - 900);
            const sysId = `sec-${cleanSeed.slice(0, 6).replace(/[^a-z0-9]/gi, '')}-${i + 1}`.toLowerCase();
            systems.push({
                system: { id: sysId, name: sysName, x, y, z: 0, musicalKey: { mode } },
                planets: [{ id: `${sysId}-p1`, name: `${p} Prime` }]
            });
        }

        const dir = new LeagueDirectory({ galaxySeed: cleanSeed, systems });
        dir.galaxySeed = cleanSeed;
        return dir;
    }
}
