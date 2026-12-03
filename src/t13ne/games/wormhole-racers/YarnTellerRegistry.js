/**
 * @module Games/WormholeRacers/YarnTellerRegistry
 * @description Installable Story / Plot Module Architecture (internally canonical T13 Yarn-Teller
 * packs with T13 Yarn-Teller Voices, Plot hierarchies, and configurable T13RuleSettings modifiers;
 * strictly masked to diegetic player-facing terminology in UI surfaces). Supports standalone
 * export/install, automatic trigger evaluation, per-module settings mapped cleanly to T13 Engine
 * rules, mature-content opt-in gating, and injection of Mentors, Racing Rivals, Weapons, and Plots.
 */

import { createRuleSettings, mergeRuleSettings } from '../../modules/mechanics/T13RuleSettings.js';

export const RIVAL_ARCHETYPES = Object.freeze([
    'Recurring Rival',
    'Frenemy',
    'Evil Rival',
    'Good Rival',
    'Broken Team'
]);

const SHARED_MODULE_SETTINGS_FIELDS = Object.freeze({
    warpThreatEmbodimentsEnabled: {
        key: 'warpThreatEmbodimentsEnabled',
        type: 'toggle',
        label: 'Corridor Creatures & Interceptors',
        description: 'Allow narrative-driven deep-corridor creatures and interceptor blockades during hazards.',
        mapsToT13Rule: 'monsterFacetsAndPools'
    },
    crewPsychologyDepth: {
        key: 'crewPsychologyDepth',
        type: 'select',
        label: 'Crew & Rival Demeanor Depth',
        description: 'Controls how deeply pilot/crew temperaments and shared species mindsets shift across events.',
        options: [
            { value: 'simple', label: 'Simple (Baseline)' },
            { value: 'balanced', label: 'Balanced (Standard)' },
            { value: 'deep', label: 'Deep (Full Behavioral Simulation)' }
        ],
        mapsToT13Rule: 'psychosocialStateMachines'
    },
    roleMentorBonds: {
        key: 'roleMentorBonds',
        type: 'toggle',
        label: 'Role & Mentor Behavioral Shifts',
        description: 'Switch pilot/crew demeanor dynamically between station duties, mentors, and off-duty baseline.',
        mapsToT13Rule: 'psychosocialBridges'
    },
    bondedShipTuning: {
        key: 'bondedShipTuning',
        type: 'toggle',
        label: 'Bonded Ship Signature Mastery',
        description: 'Long-term ships accumulate specialized performance signatures when flown and tuned repeatedly.',
        mapsToT13Rule: 'trophyEdgeGlowProgression'
    },
    hullLossProtocol: {
        key: 'hullLossProtocol',
        type: 'select',
        label: 'Hull Loss & Emergency Protocol',
        description: 'Determines recovery behavior after critical hull destruction.',
        options: [
            { value: 'chrono_recall', label: 'Chrono Recall / Escape Pod' },
            { value: 'med_pod_backup', label: 'Station Neural / Med-Pod Backup' },
            { value: 'ironman_permadeath', label: 'Strict Ironman Loss' }
        ],
        mapsToT13Rule: 'deathAndImmortality'
    },
    splitSecondEvents: {
        key: 'splitSecondEvents',
        type: 'toggle',
        label: 'High-Speed Split-Second Events',
        description: 'Enable rapid mid-corridor reaction bids and sudden overtaking interruptions.',
        mapsToT13Rule: 'alternateOrdeals'
    }
});

const MODULE_META_BY_ID = Object.freeze({
    'the-rookie': {
        defaultT13RuleOverrides: {
            monsterFacetsAndPools: false,
            deathAndImmortality: false,
            psychosocialStateMachines: true,
            psychosocialBridges: true,
            characterCatalysts: false
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: false,
            crewPsychologyDepth: 'balanced',
            roleMentorBonds: true,
            bondedShipTuning: false,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: false
        }
    },
    leagues: {
        defaultT13RuleOverrides: {
            psychosocialStateMachines: true,
            psychosocialBridges: true,
            cliqueSocialMaps: true,
            characterCatalysts: true,
            styleReserves: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: true
        }
    },
    sports: {
        defaultT13RuleOverrides: {
            psychosocialStateMachines: true,
            psychosocialBridges: true,
            characterArcCompositions: true,
            styleReserves: true,
            alternateOrdeals: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: false,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: true
        }
    },
    criminal: {
        defaultT13RuleOverrides: {
            monsterFacetsAndPools: true,
            cliqueSocialMaps: true,
            characterCatalysts: true,
            alternateOrdeals: true,
            psychosocialBridges: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'med_pod_backup',
            splitSecondEvents: true
        }
    },
    'war-pigs': {
        defaultT13RuleOverrides: {
            monsterFacetsAndPools: true,
            deathAndImmortality: true,
            styleReserves: true,
            alternateOrdeals: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'balanced',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'ironman_permadeath',
            splitSecondEvents: true
        }
    },
    'party-pack': {
        defaultT13RuleOverrides: {
            psychosocialStateMachines: true,
            psychosocialBridges: true,
            cliqueSocialMaps: true,
            characterCatalysts: true,
            characterArcCompositions: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: false,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: false,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: true
        }
    },
    'big-leagues': {
        defaultT13RuleOverrides: {
            cliqueSocialMaps: true,
            characterCatalysts: true,
            styleReserves: true,
            trophyEdgeGlowProgression: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: false,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: true
        }
    },
    'the-rabbithole': {
        defaultT13RuleOverrides: {
            monsterFacetsAndPools: true,
            psychosocialStateMachines: true,
            alternateOrdeals: true,
            embeddedFacetConflicts: true,
            narrativeTricksFull: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'med_pod_backup',
            splitSecondEvents: true
        }
    },
    'better-the-devil': {
        defaultT13RuleOverrides: {
            monsterFacetsAndPools: true,
            deathAndImmortality: true,
            psychosocialStateMachines: true,
            psychosocialBridges: true,
            characterCatalysts: true,
            cliqueSocialMaps: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'ironman_permadeath',
            splitSecondEvents: true
        }
    },
    'grease-and-harmonics': {
        defaultT13RuleOverrides: {
            trophyEdgeGlowProgression: true,
            monsterFacetsAndPools: true,
            psychosocialBridges: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'balanced',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: false
        }
    },
    'ghost-tracks': {
        defaultT13RuleOverrides: {
            monsterFacetsAndPools: true,
            psychosocialStateMachines: true,
            alternateOrdeals: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'balanced',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'med_pod_backup',
            splitSecondEvents: true
        }
    },
    'pit-politics': {
        defaultT13RuleOverrides: {
            cliqueSocialMaps: true,
            characterCatalysts: true,
            psychosocialStateMachines: true,
            psychosocialBridges: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: false,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: false,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: false
        }
    },
    'the-legends': {
        defaultT13RuleOverrides: {
            trophyEdgeGlowProgression: true,
            psychosocialBridges: true,
            characterArcCompositions: true,
            styleReserves: true
        },
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'deep',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: true
        }
    }
});

const RAW_YARN_TELLER_MODULES = [
    {
        id: 'the-rookie',
        playerDisplayName: 'The Rookie',
        category: 'Tutorial & Career Origin',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Watson / The Kid',
        summary: 'Guided Pilot + Engineer tutorial: assemble your first ship, master ground shield-rolling on the surface, train in Orbital Simulation, and qualify through the Planet Orbital League.',
        triggers: { requiresModules: [], minLeagueLevel: 1, alwaysUnlocked: true },
        mentors: [
            { id: 'mentor-kess', name: 'Chief Engineer Kess Halcyon', role: 'Engineering & Tuning Mentor', specialty: 'Conduit resonance & drive stability' },
            { id: 'mentor-orin', name: 'Captain Orin Vale', role: 'Flight & Racing Mentor', specialty: 'Shield-slide braking & jump-cancels' }
        ],
        rivals: [
            { id: 'rival-vexa', name: 'Juno Sterling', archetype: 'Good Rival', shipName: 'Comet S-4', mode: 'Ionian' }
        ],
        unlockedWeapons: ['shield_spikes', 'harmonic_lookahead_array'],
        plots: [{ id: 'plot-rookie-license', name: 'Earliest Circuit Qualification', rank: 'Arc' }]
    },
    {
        id: 'leagues',
        playerDisplayName: 'Leagues',
        category: 'Career & Rivals',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Daredevil / The Journalist',
        summary: 'Pursue System, Core, Arm/Spur, and Rim Championships alongside a living roster of Recurring Rivals, Frenemies, Evil Rivals, Good Rivals, and Broken Teams.',
        triggers: { requiresModules: ['the-rookie'], minLeagueLevel: 2 },
        mentors: [
            { id: 'mentor-sable-vane', name: 'Coach Linnea Vance', role: 'Circuit Tactician', specialty: 'Harmonic Shield Interference & Apex drafting' }
        ],
        rivals: [
            { id: 'rival-recurring-kane', name: 'Maddox Kane', archetype: 'Recurring Rival', shipName: 'Silver Vector', mode: 'Dorian' },
            { id: 'rival-frenemy-tala', name: 'Tala Corwin', archetype: 'Frenemy', shipName: 'Split Horizon', mode: 'Mixolydian' },
            { id: 'rival-evil-dorn', name: 'Kaelen Dorn', archetype: 'Evil Rival', shipName: 'Iron Shear', mode: 'Phrygian' },
            { id: 'rival-good-sera', name: 'Sera Lin', archetype: 'Good Rival', shipName: 'Dawn Runner', mode: 'Lydian' },
            { id: 'rival-broken-duo', name: 'The Ash & Ember Syndicate', archetype: 'Broken Team', shipName: 'Fracture Twin', mode: 'Aeolian' }
        ],
        unlockedWeapons: ['shield_spurs', 'shield_harmonic_interference', 'pounding_shield'],
        plots: [{ id: 'plot-rivalry-circuit', name: 'Quarter-Sector Standings Feud', rank: 'Volume' }]
    },
    {
        id: 'sports',
        playerDisplayName: 'Sports',
        category: 'Athletic Drama & Underdogs',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Blowhard / The Borrowed Bard',
        summary: 'Classic underdog comebacks, veteran mentorship rivalries, last-hour mechanical setbacks, simulator drills, pit-crew chemistry, and photo-finish championships.',
        triggers: { requiresModules: ['the-rookie'], minLeagueLevel: 1 },
        mentors: [
            { id: 'mentor-coach-merritt', name: 'Coach Garrick Merritt', role: 'Retired Star Trainer', specialty: 'Clutch final-lap stamina & clean overtakes' }
        ],
        rivals: [
            { id: 'rival-champion-holt', name: 'Victor Holt', archetype: 'Recurring Rival', shipName: 'Apex Gold', mode: 'Lydian' }
        ],
        unlockedWeapons: ['shield_blades', 'sponsor_overdrive_rig'],
        plots: [{ id: 'plot-underdog-qualifier', name: 'Comeback From Back-Row Grid', rank: 'Arc' }]
    },
    {
        id: 'criminal',
        playerDisplayName: 'Criminal',
        category: 'Underworld & Rim Piracy',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Noire',
        summary: 'Smuggling runs, illicit side bets, Rim underground circuits, boarding freighters mid-transit inside wormholes, and evading patrol cruisers and bounty hunters.',
        triggers: { requiresModules: ['the-rookie'], minLeagueLevel: 2, zoneIn: ['rim', 'arm_spur'] },
        mentors: [
            { id: 'mentor-nyx-locke', name: 'Fence Director Nyx Locke', role: 'Smuggler Fixer', specialty: 'Dockside inspection spoofing & contraband runs' }
        ],
        rivals: [
            { id: 'rival-bounty-reyn', name: 'Bounty Hunter Captain Reyn', archetype: 'Evil Rival', shipName: 'Clamp Hound', mode: 'Phrygian' }
        ],
        unlockedWeapons: ['transponder_spoofer', 'tractor_beam', 'shield_attractive_tuner', 'vortex_manipulator_hack'],
        plots: [{ id: 'plot-wormhole-heist', name: 'Transit Freighter Boarding Operation', rank: 'Arc' }]
    },
    {
        id: 'war-pigs',
        playerDisplayName: 'War Pigs',
        category: 'Galactic Conflict',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Historian / The Grim',
        summary: 'Regional wars spill onto the lanes as stripped racers refit with military missiles, rail guns, and heavy armor for blockade runs and armed convoy clashes.',
        triggers: { requiresModules: ['the-rookie'], requiresActiveGalacticWar: true },
        mentors: [
            { id: 'mentor-col-bren', name: 'Colonel Astrid Bren', role: 'Fleet Ordnance Tactician', specialty: 'Ballistic intercepts & ECM survival' }
        ],
        rivals: [
            { id: 'rival-warlord-kron', name: 'Commodore Vane Voss', archetype: 'Evil Rival', shipName: 'Siege Lance', mode: 'Locrian' }
        ],
        unlockedWeapons: ['rail_gun', 'missile_explosive', 'missile_emp', 'missile_nuclear', 'missile_fusion', 'missile_antimatter'],
        plots: [{ id: 'plot-war-corridor', name: 'Armed Blockade Corridor Breakout', rank: 'Volume' }]
    },
    {
        id: 'party-pack',
        playerDisplayName: 'Party Pack',
        category: 'Social Complications',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Thespian / The Clown',
        summary: 'Living dockside social complications: crewmates borrowing funds, old friends needing urgent transit, diplomatic favors, debts, and passenger errands.',
        triggers: { requiresModules: [], minLeagueLevel: 1 },
        mentors: [
            { id: 'mentor-pip-alder', name: 'Purser Pip Alder', role: 'Quartermaster Broker', specialty: 'Crew morale & debt restructuring' }
        ],
        rivals: [
            { id: 'rival-borrower-dex', name: 'Dash Callahan', archetype: 'Frenemy', shipName: 'IOU Dart', mode: 'Mixolydian' }
        ],
        unlockedWeapons: ['phase_slip_dampener', 'inertial_anchor_lock'],
        plots: [{ id: 'plot-passenger-favor', name: 'Emergency Passenger Charter & Loan Dispute', rank: 'Story' }]
    },
    {
        id: 'big-leagues',
        playerDisplayName: 'Big Leagues',
        category: 'Corporate Sponsorships & F1 Ladder',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Journalist / The Visionary',
        summary: 'Navigate corporate sponsorship contracts, PR crises, strict ship-class rules, dockside inspections, and climb into the Galactic Formula Championship.',
        triggers: { requiresModules: ['leagues'], minLeagueLevel: 3 },
        mentors: [
            { id: 'mentor-exec-cho', name: 'Director Helena Cho', role: 'Principal Team Patron', specialty: 'Sponsor compliance & Galactic F1 strategy' }
        ],
        rivals: [
            { id: 'rival-corp-star', name: 'Aurelius Vance IV', archetype: 'Evil Rival', shipName: 'Gilded Sovereign', mode: 'Lydian' }
        ],
        unlockedWeapons: ['shield_pulse', 'shield_repulsive_tuner', 'thermal_surge_capacitor'],
        plots: [{ id: 'plot-f1-championship', name: 'Corporate Formula Constructor Cup', rank: 'Epic' }]
    },
    {
        id: 'the-rabbithole',
        playerDisplayName: 'The Rabbithole',
        category: 'Deep Precursor Anomaly',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Bedlamite / The Purple Poet',
        summary: 'Ancient precursor echoes surface inside off-chart corridors, bringing impossible phantom tunnels, temporal glitches, and surreal mysteries.',
        triggers: { requiresModules: ['the-rookie'], minMythicTraces: 1 },
        mentors: [
            { id: 'mentor-archivist-voss', name: 'Signal Archivist Orlov', role: 'Anomaly Researcher', specialty: 'Chrono-phase stabilization & deep-history harmonics' }
        ],
        rivals: [
            { id: 'rival-echo-phantom', name: 'Callsign Echo-Zero', archetype: 'Recurring Rival', shipName: 'Null Choir', mode: 'Enigmatic' }
        ],
        unlockedWeapons: ['dark_matter_projector', 'chroniton_cannon', 'chrono_slip_anchor', 'rift_echo_projector'],
        plots: [{ id: 'plot-mythic-echo', name: 'Uncharted Precursor Echo Transit', rank: 'Epic' }]
    },
    {
        id: 'better-the-devil',
        playerDisplayName: 'Better the Devil',
        category: 'Mature Dramatic Chronicles',
        version: '1.0.0',
        contentRating: 'mature',
        requiresExplicitOptIn: true,
        internalYarnTellerVoice: 'The Grim / The Noire',
        summary: 'Darker, high-stakes narrative arcs involving abusive team patrons, coercive debt contracts, indentured dock labor, and breaking free from syndicate bondage.',
        triggers: { requiresModules: ['leagues'], minLeagueLevel: 2, requiresMatureOptIn: true },
        mentors: [
            { id: 'mentor-warden-grimm', name: 'Contractor Silas Reeve', role: 'Antagonistic Patron', specialty: 'Cutthroat efficiency under punitive terms' }
        ],
        rivals: [
            { id: 'rival-enforcer-mora', name: 'Enforcer Mora Kestrel', archetype: 'Evil Rival', shipName: 'Bailiff-IX', mode: 'Locrian' }
        ],
        unlockedWeapons: ['shearing_beam', 'conduit_fouling_spores', 'missile_gravity'],
        plots: [{ id: 'plot-debt-liberation', name: 'Break the Syndicate Bond', rank: 'Volume' }]
    },
    {
        id: 'grease-and-harmonics',
        playerDisplayName: 'Grease & Harmonics',
        category: 'Experimental Engineering',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Builder',
        summary: 'Prototype salvage drives, custom conduit wiring duels, guild patent disputes, and improvised field repairs under heavy mechanical strain.',
        triggers: { requiresModules: ['the-rookie'], minLeagueLevel: 1 },
        mentors: [
            { id: 'mentor-tinker-braxton', name: 'Artificer Braxton Cole', role: 'Experimental Tuner', specialty: 'Custom subharmonic wiring & salvage tuning' }
        ],
        rivals: [
            { id: 'rival-patent-zoe', name: 'Zoe Mercer', archetype: 'Frenemy', shipName: 'Copper Coil', mode: 'Mixolydian' }
        ],
        unlockedWeapons: ['shield_destabiliser', 'missile_plasma'],
        plots: [{ id: 'plot-prototype-patent', name: 'The Prototype Conduit Patent Trial', rank: 'Arc' }]
    },
    {
        id: 'ghost-tracks',
        playerDisplayName: 'Ghost Tracks',
        category: 'Deep Cartography & Lost Lanes',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Visionary',
        summary: 'Chart collapsed transit lanes across uncharted outer arms, pooling multi-ship drive resonance to pry open forgotten wormhole routes.',
        triggers: { requiresModules: ['leagues'], minLeagueLevel: 3, zoneIn: ['rim', 'arm_spur'] },
        mentors: [
            { id: 'mentor-pathfinder-yori', name: 'Pathfinder Yori Tan', role: 'Survey Pilot', specialty: 'Allied wormhole excitation & lost-corridor navigation' }
        ],
        rivals: [
            { id: 'rival-claim-jumper', name: 'Garrett Thorne', archetype: 'Recurring Rival', shipName: 'Beacon Breaker', mode: 'Dorian' }
        ],
        unlockedWeapons: ['repulsor_beam', 'phase_slip_dampener'],
        plots: [{ id: 'plot-lost-spur', name: 'Reopen the Collapsed Meridian', rank: 'Volume' }]
    },
    {
        id: 'pit-politics',
        playerDisplayName: 'Pit Politics',
        category: 'Unions & Governance',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Historian',
        summary: 'Dockworker guild strikes, technical regulation battles, and station charter votes that shift local economies and League rulebooks.',
        triggers: { requiresModules: ['leagues'], minLeagueLevel: 2 },
        mentors: [
            { id: 'mentor-steward-ines', name: 'Union Steward Ines Navarro', role: 'Dock Guild Organizer', specialty: 'Charter negotiations & fuel rationing bypasses' }
        ],
        rivals: [
            { id: 'rival-commissioner-bates', name: 'Commissioner R. Bates', archetype: 'Broken Team', shipName: 'Ordinance One', mode: 'Ionian' }
        ],
        unlockedWeapons: ['autocannon_bullets', 'kinetic_shells'],
        plots: [{ id: 'plot-steward-strike', name: 'Orbital Paddock Charter Standoff', rank: 'Arc' }]
    },
    {
        id: 'the-legends',
        playerDisplayName: 'The Legends',
        category: 'Endgame Legacy',
        version: '1.0.0',
        contentRating: 'standard',
        internalYarnTellerVoice: 'The Practised Genius',
        summary: 'Establish your own racing stable after conquering the Galactic Championship, mentor the next generation of rookies, and defend your crown.',
        triggers: { requiresModules: ['big-leagues'], minLeagueLevel: 4 },
        mentors: [
            { id: 'mentor-protege-kai', name: 'Apprentice Kai Sorrel', role: 'Incoming Protégé', specialty: 'Fresh-reflex drafting under your coaching' }
        ],
        rivals: [
            { id: 'rival-challenger-nova', name: 'Nova Calista', archetype: 'Good Rival', shipName: 'Starlight Zenith', mode: 'Lydian' }
        ],
        unlockedWeapons: ['pounding_shield', 'shield_blades', 'chrono_slip_anchor'],
        plots: [{ id: 'plot-legend-crown', name: 'Defend the Founder Cup', rank: 'Epic' }]
    }
].map((mod) => {
    const meta = MODULE_META_BY_ID[mod.id] || {
        defaultT13RuleOverrides: {},
        defaultSettings: {
            warpThreatEmbodimentsEnabled: true,
            crewPsychologyDepth: 'balanced',
            roleMentorBonds: true,
            bondedShipTuning: true,
            hullLossProtocol: 'chrono_recall',
            splitSecondEvents: false
        }
    };
    const fields = Object.values(SHARED_MODULE_SETTINGS_FIELDS).map(f => Object.freeze({ ...f, default: meta.defaultSettings[f.key] }));
    const modifiesT13Rules = Array.from(new Set([
        ...Object.keys(meta.defaultT13RuleOverrides || {}),
        ...fields.map(f => f.mapsToT13Rule)
    ]));
    return {
        ...mod,
        defaultT13RuleOverrides: Object.freeze({ ...meta.defaultT13RuleOverrides }),
        defaultSettings: Object.freeze({ ...meta.defaultSettings }),
        moduleSettingsSchema: Object.freeze(fields),
        modifiesT13Rules: Object.freeze(modifiesT13Rules)
    };
});

export const YARN_TELLER_MODULES = Object.freeze(
    RAW_YARN_TELLER_MODULES.map(m => Object.freeze({ ...m }))
);

function mapUserModuleSettingsToRuleOverrides(userCfg = {}) {
    const patch = {};
    if (userCfg.warpThreatEmbodimentsEnabled !== undefined) {
        patch.monsterFacetsAndPools = Boolean(userCfg.warpThreatEmbodimentsEnabled);
    }
    if (userCfg.crewPsychologyDepth === 'simple') {
        patch.psychosocialStateMachines = false;
        patch.cliqueSocialMaps = false;
    } else if (userCfg.crewPsychologyDepth === 'balanced') {
        patch.psychosocialStateMachines = true;
    } else if (userCfg.crewPsychologyDepth === 'deep') {
        patch.psychosocialStateMachines = true;
        patch.cliqueSocialMaps = true;
    }
    if (userCfg.roleMentorBonds !== undefined) {
        patch.psychosocialBridges = Boolean(userCfg.roleMentorBonds);
    }
    if (userCfg.bondedShipTuning !== undefined) {
        patch.trophyEdgeGlowProgression = Boolean(userCfg.bondedShipTuning);
    }
    if (userCfg.hullLossProtocol === 'ironman_permadeath') {
        patch.deathAndImmortality = true;
        patch.afterlifeType = 'The End';
    } else if (userCfg.hullLossProtocol === 'med_pod_backup') {
        patch.deathAndImmortality = true;
        patch.afterlifeType = 'Cyberwraith';
    } else if (userCfg.hullLossProtocol === 'chrono_recall') {
        patch.deathAndImmortality = true;
        patch.afterlifeType = 'Quantum Immortality';
    }
    if (userCfg.splitSecondEvents !== undefined) {
        patch.alternateOrdeals = Boolean(userCfg.splitSecondEvents);
    }
    return patch;
}

export class YarnTellerRegistry {
    constructor({ installedModuleIds = null, allowMatureModules = false } = {}) {
        this.installed = new Map();
        this.completed = new Set();
        this.enabled = new Set();
        this.moduleSettings = new Map();
        this.allowMatureModules = Boolean(allowMatureModules);

        const defaultIds = Array.isArray(installedModuleIds)
            ? installedModuleIds
            : YARN_TELLER_MODULES.map(m => m.id);

        for (const mod of YARN_TELLER_MODULES) {
            if (defaultIds.includes(mod.id)) {
                this.installed.set(mod.id, mod);
                this.moduleSettings.set(mod.id, { ...(mod.defaultSettings || {}) });
                if (!mod.requiresExplicitOptIn || this.allowMatureModules) {
                    this.enabled.add(mod.id);
                }
            }
        }
    }

    setMatureOptIn(allowed = false) {
        this.allowMatureModules = Boolean(allowed);
        for (const [id, mod] of this.installed.entries()) {
            if (mod.requiresExplicitOptIn) {
                if (this.allowMatureModules) this.enabled.add(id);
                else this.enabled.delete(id);
            }
        }
        return this.allowMatureModules;
    }

    installModule(modSpec = {}) {
        if (!modSpec || !modSpec.id) {
            return { ok: false, error: 'INVALID_MODULE_MANIFEST' };
        }
        const defaultSettings = { ...(modSpec.defaultSettings || {}) };
        const fields = Array.isArray(modSpec.moduleSettingsSchema)
            ? modSpec.moduleSettingsSchema
            : Object.values(SHARED_MODULE_SETTINGS_FIELDS).map(f => ({ ...f, default: defaultSettings[f.key] ?? (f.type === 'toggle' ? true : 'balanced') }));
        const normalized = {
            version: '1.0.0',
            contentRating: 'standard',
            triggers: {},
            mentors: [],
            rivals: [],
            unlockedWeapons: [],
            plots: [],
            defaultT13RuleOverrides: {},
            defaultSettings,
            moduleSettingsSchema: fields,
            modifiesT13Rules: Array.from(new Set([
                ...Object.keys(modSpec.defaultT13RuleOverrides || {}),
                ...fields.map(f => f.mapsToT13Rule).filter(Boolean)
            ])),
            ...modSpec
        };
        this.installed.set(normalized.id, normalized);
        this.moduleSettings.set(normalized.id, { ...normalized.defaultSettings });
        if (!normalized.requiresExplicitOptIn || this.allowMatureModules) {
            this.enabled.add(normalized.id);
        }
        return { ok: true, id: normalized.id, module: normalized };
    }

    uninstallModule(id) {
        const existed = this.installed.delete(id);
        this.enabled.delete(id);
        this.moduleSettings.delete(id);
        return { ok: existed, id };
    }

    getModuleSettings(moduleId) {
        const mod = this.installed.get(moduleId);
        if (!mod) return null;
        return { ...(mod.defaultSettings || {}), ...(this.moduleSettings.get(moduleId) || {}) };
    }

    updateModuleSettings(moduleId, patch = {}) {
        const mod = this.installed.get(moduleId);
        if (!mod || !patch || typeof patch !== 'object') return null;
        const next = { ...this.getModuleSettings(moduleId), ...patch };
        this.moduleSettings.set(moduleId, next);
        return { ...next };
    }

    resetModuleSettings(moduleId) {
        const mod = this.installed.get(moduleId);
        if (!mod) return null;
        const fresh = { ...(mod.defaultSettings || {}) };
        this.moduleSettings.set(moduleId, fresh);
        return { ...fresh };
    }

    /**
     * Composes canonical T13RuleSettings from a baseline preset/rules object, active modules'
     * defaultT13RuleOverrides, and user-customized module settings toggles.
     */
    resolveEffectiveT13Rules(baseRuleSettings = 'full', gameState = {}) {
        let effective = createRuleSettings(baseRuleSettings);
        const activeModules = this.evaluateTriggers(gameState);
        const appliedOverrides = {};
        const settingBreakdown = [];

        for (const mod of activeModules) {
            const baseModPatch = mod.defaultT13RuleOverrides || {};
            const userModSettings = this.getModuleSettings(mod.id) || {};
            const mappedPatch = mapUserModuleSettingsToRuleOverrides(userModSettings);
            const combinedPatch = { ...baseModPatch, ...mappedPatch };
            effective = mergeRuleSettings(effective, combinedPatch);
            appliedOverrides[mod.id] = combinedPatch;
            settingBreakdown.push({
                moduleId: mod.id,
                playerDisplayName: mod.playerDisplayName,
                userSettings: userModSettings,
                ruleOverrides: combinedPatch
            });
        }

        return {
            effectiveRules: effective,
            activeModuleIds: activeModules.map(m => m.id),
            appliedOverrides,
            settingBreakdown
        };
    }

    /**
     * Returns strictly diegetic module settings metadata for Wormhole Racers player UI.
     * Exposes ZERO raw T13 terminology (no Yin/Yang/Facet/Sway/Yarn/Boon/Monster Pool names).
     */
    getDiegeticSettingsView() {
        return Array.from(this.installed.values()).map((mod) => ({
            id: mod.id,
            playerDisplayName: mod.playerDisplayName,
            category: mod.category,
            enabled: this.enabled.has(mod.id),
            requiresExplicitOptIn: Boolean(mod.requiresExplicitOptIn),
            values: this.getModuleSettings(mod.id),
            fields: (mod.moduleSettingsSchema || []).map((f) => ({
                key: f.key,
                type: f.type,
                label: f.label,
                description: f.description,
                default: f.default,
                options: Array.isArray(f.options) ? f.options.map(o => ({ ...o })) : undefined
            }))
        }));
    }

    markCompleted(moduleId) {
        this.completed.add(moduleId);
        return true;
    }

    listModules({ onlyEnabled = false } = {}) {
        const list = Array.from(this.installed.values()).map(m => ({
            ...m,
            installed: true,
            enabled: this.enabled.has(m.id),
            completed: this.completed.has(m.id),
            currentSettings: this.getModuleSettings(m.id)
        }));
        return onlyEnabled ? list.filter(m => m.enabled) : list;
    }

    evaluateTriggers(gameState = {}) {
        const currentLeagueLevel = Number(gameState.leagueLevel || 1);
        const zone = gameState.zone || null;
        const hasActiveWar = Boolean(gameState.hasActiveWar || (gameState.galacticHistory?.wars?.length > 0));
        const mythicTraces = Number(gameState.mythicTraces ?? gameState.galacticHistory?.mythicTraces?.length ?? 0);

        const triggered = [];
        for (const mod of this.installed.values()) {
            if (!this.enabled.has(mod.id)) continue;
            if (mod.requiresExplicitOptIn && !this.allowMatureModules) continue;

            const t = mod.triggers || {};
            const reqsMet = (t.requiresModules || []).every(reqId => this.completed.has(reqId));
            const levelOk = !t.minLeagueLevel || currentLeagueLevel >= t.minLeagueLevel;
            const zoneOk = !Array.isArray(t.zoneIn) || !zone || t.zoneIn.includes(zone);
            const warOk = !t.requiresActiveGalacticWar || hasActiveWar;
            const mythicOk = !t.minMythicTraces || mythicTraces >= t.minMythicTraces;

            if (reqsMet && levelOk && zoneOk && warOk && mythicOk) {
                triggered.push(mod);
            }
        }
        return triggered;
    }

    getActiveMentors(gameState = {}) {
        return this.evaluateTriggers(gameState).flatMap(m => m.mentors || []);
    }

    getActiveRivals(gameState = {}) {
        return this.evaluateTriggers(gameState).flatMap(m => m.rivals || []);
    }

    getUnlockedModuleWeapons(gameState = {}) {
        const set = new Set();
        for (const mod of this.evaluateTriggers(gameState)) {
            for (const wId of (mod.unlockedWeapons || [])) set.add(wId);
        }
        return Array.from(set);
    }

    exportModulePackage(moduleId) {
        const mod = this.installed.get(moduleId);
        if (!mod) return { ok: false, error: 'MODULE_NOT_FOUND' };
        return {
            ok: true,
            format: 't13-wormhole-story-module-v1',
            json: JSON.stringify(mod, null, 2)
        };
    }

    importModulePackage(rawJson) {
        try {
            const parsed = JSON.parse(rawJson);
            return this.installModule(parsed);
        } catch {
            return { ok: false, error: 'INVALID_MODULE_JSON' };
        }
    }
}
