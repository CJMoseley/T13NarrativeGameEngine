/**
 * @module Games/WormholeRacers/StationEconomyController
 * @description Stage 9.1 Dockable Stations, Space Ports, Corporate Component Shops,
 * Scrapyards, Cargo Markets (Wealth Sway economy), Resident Puppeted NPCs, and League Race Boards.
 */

import ProcGen from '../../procgen/ProcGen.js';
import { costDescendant } from '../../procgen/sway/SwayCosting.js';
import { deriveWorldSupply } from '../../procgen/culture/MaterialCatalog.js';
import { PROP_CATALOG } from '../../procgen/props/PropCatalog.js';
import T13SwayPurse from '../../modules/mechanics/T13SwayPurse.js';
import { createShipComponentDescendant } from '../../procgen/ships/T13ShipBlueprint.js';
import { createComponentBrochure, createScrapyardComponent } from '../../procgen/ships/ComponentBrochureGenerator.js';
import { CORPORATE_COMPONENT_CATALOG } from './ShipDesignerController.js';
import { buildSongSectionsForSystems, MODE_TONICS } from '../../modules/minigames/adapters/wormhole/wormholeSong.js';
import { resolveVoiceFXConfig } from '../../modules/audio/VoiceFXChain.js';
import { adaptWormholeSpeciesToT13Descendant } from './WormholeSpeciesAdapter.js';
import { createT13Pact, drawSocialAge } from '../../modules/mechanics/T13PactSocialAges.js';
import { deriveLocalSeed, regenerateCharacterLife, generateLocationStory } from '../../modules/narrative/T13HistoricalPlots.js';
import { T13WeaverSpinner } from '../../modules/mechanics/T13Spinners.js';
import swayCharacters from '../../data/json/sway/sway_characters.json' with { type: 'json' };

const EXCLUDED_GENERIC_SWAY_TYPES = new Set([
    'Vex', 'Chorus', 'Cast', 'Grunt', 'Force-of-Nature', 'Hero', 'Mercari',
    'Yarn-Tellers', 'Inactive Alternate', 'Prime Anomaly / The Ref'
]);

const VEILED_ENTITY_ROWS = (Array.isArray(swayCharacters) ? swayCharacters : [])
    .filter((entry) => entry?.Type && !EXCLUDED_GENERIC_SWAY_TYPES.has(entry.Type) && !String(entry.Type).startsWith('Monster ('))
    .map((entry, idx) => {
        const cleanType = String(entry.Type).replace(/&aelig;/gi, 'æ').replace(/&eacute;/gi, 'é');
        const chi = Math.max(1, Number(entry.Chi) || 1);
        const weight = Math.max(0.05, Number((12 / chi).toFixed(3)));
        const isBulma = cleanType.toLowerCase().includes('bulm');
        const guise = isBulma ? 'theriocephalic or humanoid alien local' : 'unassuming dockside local';
        return {
            id: `veiled-${idx}`,
            label: cleanType,
            text: `${guise} (veiled: true — ${cleanType})`,
            weight,
            tags: ['veiled', isBulma ? 'bulma' : 'sway-entity']
        };
    });

const STATION_POI_WEAVER_DEF = {
    id: 'wormhole-station-pois',
    name: 'Wormhole Station POI Weaver',
    entryTable: 'poi_type',
    tables: {
        poi_type: {
            rows: [
                { id: 'poi-restaurant', label: 'Restaurant', text: 'Restaurant: {{restaurant_name}} — {{patron_crew}}', weight: 2, tags: ['hospitality', 'restaurant'] },
                { id: 'poi-club', label: 'Club', text: 'Club: {{club_name}} — {{patron_crew}}', weight: 2, tags: ['nightlife', 'club'] },
                { id: 'poi-bar', label: 'Bar', text: 'Bar: {{bar_name}} — {{patron_crew}}', weight: 2, tags: ['tavern', 'bar'] },
                { id: 'poi-factory', label: 'Factory', text: 'Factory: {{factory_name}} — {{patron_crew}}', weight: 2, tags: ['industry', 'factory'] },
                { id: 'poi-scrapyard', label: 'Scrapyard', text: 'Scrapyard: {{scrapyard_name}} — {{patron_crew}}', weight: 2, tags: ['salvage', 'scrapyard'] }
            ]
        },
        restaurant_name: {
            rows: [
                { id: 'rest-1', label: 'The Zero-G Noodleworks', text: 'The Zero-G Noodleworks', weight: 2, tags: ['restaurant'] },
                { id: 'rest-2', label: 'Nebula Spice & Grill', text: 'Nebula Spice & Grill', weight: 2, tags: ['restaurant'] },
                { id: 'rest-3', label: 'Orbital Oyster Bar', text: 'Orbital Oyster Bar', weight: 1, tags: ['restaurant'] }
            ]
        },
        club_name: {
            rows: [
                { id: 'club-1', label: 'Subharmonic Pulse', text: 'Subharmonic Pulse', weight: 2, tags: ['club'] },
                { id: 'club-2', label: 'Neon Slipstream', text: 'Neon Slipstream', weight: 2, tags: ['club'] },
                { id: 'club-3', label: 'Velvet Singularity', text: 'Velvet Singularity', weight: 1, tags: ['club'] }
            ]
        },
        bar_name: {
            rows: [
                { id: 'bar-1', label: 'The Rust & Thruster', text: 'The Rust & Thruster', weight: 2, tags: ['bar'] },
                { id: 'bar-2', label: 'Dockside Deuterium', text: 'Dockside Deuterium', weight: 2, tags: ['bar'] },
                { id: 'bar-3', label: 'Chronolith Taproom', text: 'Chronolith Taproom', weight: 1, tags: ['bar'] }
            ]
        },
        factory_name: {
            rows: [
                { id: 'fac-1', label: 'Vortex Coil Foundry', text: 'Vortex Coil Foundry', weight: 2, tags: ['factory'] },
                { id: 'fac-2', label: 'Aegis Hull Works', text: 'Aegis Hull Works', weight: 2, tags: ['factory'] },
                { id: 'fac-3', label: 'Cryo-Manifold Assembly', text: 'Cryo-Manifold Assembly', weight: 1, tags: ['factory'] }
            ]
        },
        scrapyard_name: {
            rows: [
                { id: 'scrap-1', label: 'Sector 7 Bone-Yard', text: 'Sector 7 Bone-Yard', weight: 2, tags: ['scrapyard'] },
                { id: 'scrap-2', label: 'Kessler Drift Salvage', text: 'Kessler Drift Salvage', weight: 2, tags: ['scrapyard'] },
                { id: 'scrap-3', label: 'Dead-Gate Breakers', text: 'Dead-Gate Breakers', weight: 1, tags: ['scrapyard'] }
            ]
        },
        patron_crew: {
            rows: [
                { id: 'crew-1', label: 'Sable Drift Runners', text: 'Sable Drift Runners (smugglers & gate-divers)', weight: 2, tags: ['crew', 'smuggler'] },
                { id: 'crew-2', label: 'Iron-Lung Riggers', text: 'Iron-Lung Riggers (hull-welders & salvagers)', weight: 2, tags: ['crew', 'salvage'] },
                { id: 'crew-3', label: 'Phrygian Pit Crew', text: 'Phrygian Pit Crew (tuners & slipstream mechanics)', weight: 2, tags: ['crew', 'racing'] },
                { id: 'crew-4', label: 'Guild Auditors', text: 'Guild Auditors (corporate factors & brokers)', weight: 1, tags: ['crew', 'corporate'] },
                { id: 'crew-veiled', label: 'Quiet Outsider', text: 'Quiet Outsider — {{veiled_entity}}', weight: 1, tags: ['crew', 'veiled'] }
            ]
        },
        veiled_entity: {
            rows: VEILED_ENTITY_ROWS.length > 0
                ? VEILED_ENTITY_ROWS
                : [{ id: 'veiled-fallback', label: 'Bulmäs Adult', text: 'theriocephalic or humanoid alien local (veiled: true — Bulmäs Adult)', weight: 1, tags: ['veiled', 'bulma'] }]
        },
        rumor: {
            rows: [
                { id: 'rumor-1', label: 'Uncharted Shortcut', text: 'An uncharted wormhole eddy shaves 14 seconds off the outer loop.', weight: 2, tags: ['rumor', 'racing'] },
                { id: 'rumor-2', label: 'Derelict Freighter', text: 'A pre-collapse freighter drifted into the outer Lagrange shadow.', weight: 2, tags: ['rumor', 'salvage'] },
                { id: 'rumor-3', label: 'Corporate Embargo', text: 'Corporate inspectors are seizing unlicensed vortex coils at Gate 3.', weight: 2, tags: ['rumor', 'corporate'] }
            ]
        },
        black_market_contract: {
            rows: [
                { id: 'bm-1', label: 'Unmarked Coil Run', text: 'Deliver 3 crates of unmarked Vortex Coils past customs (4 Wealth Sway).', weight: 2, tags: ['black-market', 'smuggling'] },
                { id: 'bm-2', label: 'Telemetry Wipe', text: 'Purge a rival crew\'s qualifier telemetry before midnight (3 Wealth Sway).', weight: 2, tags: ['black-market', 'sabotage'] },
                { id: 'bm-3', label: 'Relic Extraction', text: 'Recover a Chronolith Shard from the restricted scrapyard (6 Wealth Sway).', weight: 1, tags: ['black-market', 'relic'] }
            ]
        }
    }
};

export function buildStationPOIs(station, systemData = {}) {
    const seed = station?.localSeed || `${systemData?.seed || 'sys'}:${station?.id || 'station'}:pois`;
    const spinner = new T13WeaverSpinner(STATION_POI_WEAVER_DEF, { seed });
    const poiTypes = ['restaurant', 'club', 'bar', 'factory', 'scrapyard'];
    return poiTypes.map((kind, idx) => {
        const venue = spinner.spin({ table: 'poi_type', includeTags: [kind] });
        const crew = spinner.spin({ table: 'patron_crew' });
        const rumor = spinner.spin({ table: 'rumor' });
        const contract = spinner.spin({ table: 'black_market_contract' });
        return {
            id: `${station?.id || 'station'}-poi-${kind}-${idx}`,
            kind,
            label: venue.row?.label || kind,
            summary: venue.text,
            patronCrew: crew.text,
            rumor: rumor.text,
            blackMarketContract: contract.text,
            tags: Array.from(new Set([...venue.tags, ...crew.tags, ...rumor.tags, ...contract.tags]))
        };
    });
}

const MODE_NAMES = Object.keys(MODE_TONICS);

const CARGO_COMMODITIES = Object.freeze([
    { id: 'cargo_orichalcum_ingots', name: 'Orichalcum Ingots', category: 'metal', baseWealth: 8, supplyTags: ['gold', 'copper'], incarna: 'Trial' },
    { id: 'cargo_focus_crystals', name: 'Harmonic Focus Crystals', category: 'crystal', baseWealth: 10, supplyTags: ['quartz', 'crystal', 'diamond'], incarna: 'Burden' },
    { id: 'cargo_vortex_coils', name: 'Vortex Resonance Coils', category: 'tech', baseWealth: 12, supplyTags: ['titanium', 'tungsten', 'cobalt'], incarna: 'Craft' },
    { id: 'cargo_refined_fuel', name: 'Deuterium Plasma Cells', category: 'fuel', baseWealth: 5, supplyTags: ['hydrogen', 'helium-3', 'hydrocarbons'], incarna: 'Phoenix' },
    { id: 'cargo_precursor_relics', name: 'Precursor Chronolith Shards', category: 'relic', baseWealth: 16, supplyTags: ['artifacts', 'exotic matter'], incarna: 'Wyrd' },
    { id: 'cargo_laser_munitions', name: PROP_CATALOG.laser_gun.name, category: 'arms', baseWealth: 9, supplyTags: ['quartz', 'iron'], incarna: PROP_CATALOG.laser_gun.incarna },
    { id: 'cargo_eva_suits', name: PROP_CATALOG.space_suit.name, category: 'gear', baseWealth: 7, supplyTags: ['hydrocarbons', 'titanium'], incarna: PROP_CATALOG.space_suit.incarna }
]);

const NPC_FIRST_NAMES = Object.freeze(['Kael', 'Vesper', 'Lyra', 'Tark', 'Orin', 'Sable', 'Nyx', 'Dorian', 'Zara', 'Marek']);
const NPC_TITLES = Object.freeze([
    { role: 'station_master', title: 'Station Master', facet: 'Dominion' },
    { role: 'quartermaster', title: 'Corporate Quartermaster', facet: 'Burden' },
    { role: 'league_steward', title: 'League Steward', facet: 'Zeal' },
    { role: 'chief_mechanic', title: 'Chief Mechanic', facet: 'Craft' }
]);

function buildStationNPCs(station, systemData, prng) {
    const speciesKey = systemData?.speciesKey || 'SPECIES_HUMANS';
    const rawSpecies = systemData?.speciesCore || { id: speciesKey, commonName: systemData?.species || 'Humans' };
    const adaptedSpecies = adaptWormholeSpeciesToT13Descendant({ ...rawSpecies, id: rawSpecies.id || speciesKey });
    const warCount = systemData?.warScars?.count || 0;
    const relicCount = systemData?.relicSites?.count || 0;

    return NPC_TITLES.map((tpl, idx) => {
        const firstName = NPC_FIRST_NAMES[Math.floor(prng.nextDouble() * NPC_FIRST_NAMES.length)];
        const npcIncarna = idx === 3 ? 'Craft' : (adaptedSpecies.incarna || tpl.facet);
        const voiceProfile = resolveVoiceFXConfig({
            incarna: npcIncarna,
            speciesDescendant: adaptedSpecies,
            voiceProfile: adaptedSpecies.voiceProfile
        });

        let greeting = `Welcome aboard ${station.name}. We live under the ${station.socialAge?.title || 'current age'}; keep your drive tuned to ${station.preferredMode} Mode (${station.tuningHz} Hz).`;
        if (tpl.role === 'quartermaster') {
            greeting = `${station.corporation?.name || 'Our guild'} carries fresh ${station.preferredMode}-aligned hardware priced in Wealth Sway.`;
        } else if (tpl.role === 'league_steward') {
            const topLeague = station.leagueRaces?.[0];
            greeting = topLeague
                ? `Signups are open for the ${topLeague.name} (${topLeague.prizeWealthSway} Wealth Sway purse).`
                : `Track harmonics are calibrated for ${station.preferredMode} Mode qualifiers.`;
        } else if (tpl.role === 'chief_mechanic') {
            greeting = warCount > 0
                ? `Sector wars left rich scrap fields nearby—bring salvage in or pick up cheap repaired thrusters.`
                : relicCount > 0
                    ? `Precursor relics in this system boost harmonic conduit efficiency.`
                    : `Need wiring subharmonics tightened before entering the tunnel?`;
        }

        const characterTier = tpl.role === 'station_master' ? 'Grunt' : 'Cast';
        const membershipType = tpl.role === 'station_master' ? 'Executive Membership' : 'Paid Membership';
        const lifeSeed = deriveLocalSeed(station.localSeed || station.id, {
            scope: 'npc',
            role: tpl.role,
            name: firstName
        });

        return {
            id: `${station.id}-npc-${tpl.role}`,
            name: `${firstName} (${tpl.title})`,
            role: tpl.role,
            title: tpl.title,
            characterTier,
            membershipType,
            lifeSeed,
            species: adaptedSpecies.commonName,
            speciesDescendant: adaptedSpecies,
            incarna: npcIncarna,
            formation: npcIncarna,
            bodyPlan: adaptedSpecies.bodyPlan || 'humanoid',
            voiceProfile,
            puppetConfig: {
                mode: 'audio',
                enabled: true,
                species: adaptedSpecies.commonName,
                formation: npcIncarna
            },
            greeting
        };
    });
}

function buildStationShopInventory(station, systemData, prng) {
    const corpName = station.corporation?.name || 'Independent Orbital Works';
    const mode = station.preferredMode || 'Ionian';
    const techBoost = Math.floor((systemData?.relicSites?.techBoostChi || 0) / 10);
    const hasWarDiscount = (systemData?.warScars?.count || 0) > 0;

    // Order catalog putting matching Mode or corporation specialization first
    const ordered = [...CORPORATE_COMPONENT_CATALOG].sort((a, b) => {
        const aMatch = a.preferredMode === mode ? 0 : 1;
        const bMatch = b.preferredMode === mode ? 0 : 1;
        return aMatch - bMatch;
    });

    const shopInventory = ordered.map((spec, idx) => {
        const boostedTech = Math.min(10, (spec.techLevel || 4) + (idx === 0 ? techBoost : 0));
        const desc = createShipComponentDescendant({
            ...spec,
            corporation: idx < 3 ? corpName : spec.corporation,
            techLevel: boostedTech,
            preferredMode: idx === 0 ? mode : spec.preferredMode,
            frequencyHz: idx === 0 ? (station.tuningHz || spec.frequencyHz) : spec.frequencyHz
        });
        desc.corporation = idx < 3 ? corpName : spec.corporation;
        desc.preferredMode = idx === 0 ? mode : spec.preferredMode;
        desc.condition = 'factory';
        desc.culture = systemData?.culture || null;
        if (idx < 2 && station.corporation) {
            desc.wealthSway = Math.max(1, Math.round(desc.wealthSway * 0.9)); // Corporate home-station discount
        }
        desc.brochure = createComponentBrochure(desc, { seed: `${station.id}-${desc.id}-${idx}` });
        return desc;
    });

    const scrapCount = hasWarDiscount ? 5 : 3;
    const salvageMult = Math.min(1, 1 / Math.max(1, systemData?.warScars?.salvageBonusMultiplier || 1));
    const scrapyardInventory = Array.from({ length: scrapCount }, (_, idx) => {
        const source = shopInventory[Math.floor(prng.nextDouble() * shopInventory.length)];
        const scrap = createScrapyardComponent(source, { seed: `${station.id}-scrap-${idx}` });
        scrap.wealthSway = Math.max(1, Math.round(scrap.wealthSway * (0.75 + salvageMult * 0.25)));
        scrap.culture = systemData?.culture || null;
        return scrap;
    });

    return { shopInventory, scrapyardInventory };
}

function buildCargoMarket(station, systemData, planets = [], prng) {
    const supply = new Set();
    for (const p of planets) {
        const s = deriveWorldSupply({ type: p.type, biosphere: p.biosphere, resources: p.resources });
        s.forEach(tag => supply.add(tag));
    }
    const warCount = systemData?.warScars?.count || 0;
    const relicCount = systemData?.relicSites?.count || 0;

    return CARGO_COMMODITIES.map((item) => {
        const localAbundant = item.supplyTags.some(tag => supply.has(tag));
        const scarcityMult = localAbundant ? 0.72 : 1.28;
        const warArmsMult = (item.category === 'arms' || item.category === 'fuel') && warCount > 0 ? 1.35 : 1.0;
        const relicMult = item.category === 'relic' && relicCount > 0 ? 0.65 : 1.0;
        const jitter = 0.92 + prng.nextDouble() * 0.16;

        const fairValue = Math.max(2, Math.round(item.baseWealth * scarcityMult * warArmsMult * relicMult * jitter));
        const buyPrice = Math.max(2, Math.round(fairValue * 1.05));
        const sellPrice = Math.max(1, Math.round(fairValue * 0.92));
        const stock = Math.max(2, Math.round((localAbundant ? 12 : 4) * (0.7 + prng.nextDouble() * 0.6)));

        return {
            id: item.id,
            name: item.name,
            category: item.category,
            incarna: item.incarna,
            localAbundant,
            buyPrice,
            sellPrice,
            stock
        };
    });
}

function buildStationLeagueRaces(station, systemData, galaxySystems = [], prng) {
    const leagues = systemData?.leagues || systemData?.systemHistory?.leagues || [];
    const baseLeague = leagues[0] || {
        id: 'frontier-circuit',
        name: `${systemData?.name || 'Sector'} Open`,
        tier: 'Rookie',
        preferredMode: station.preferredMode || 'Ionian',
        entryWealthSway: 4,
        prizeWealthSway: 18,
        stakes: 'Medium'
    };

    const candidates = (galaxySystems || []).filter(s => s && s.name !== systemData?.name);
    const modes = ['wormhole', 'ground', 'hyperspace'];
    const topologies = ['helix', 'loop', 'knot', 'orbital'];

    return leagues.slice(0, 2).concat(leagues.length < 2 ? [baseLeague] : []).slice(0, 2).map((league, idx) => {
        const dest = candidates.length > 0
            ? candidates[(idx + Math.floor(prng.nextDouble() * candidates.length)) % candidates.length]
            : { id: `dest-${idx}`, name: `Outer Beacon ${idx + 1}`, musicalKey: { mode: MODE_NAMES[(idx + 2) % MODE_NAMES.length], tuningHz: 440 } };

        const routeSystems = [
            {
                id: systemData?.id || systemData?.name || 'origin',
                name: systemData?.name || 'Origin System',
                musicalKey: systemData?.musicalKey || { mode: station.preferredMode || 'Ionian', tuningHz: station.tuningHz || 440 }
            },
            {
                id: dest.id || dest.name,
                name: dest.name,
                musicalKey: dest.musicalKey || { mode: league.preferredMode || 'Mixolydian', tuningHz: league.tuningHz || 442 }
            }
        ];

        const songSections = buildSongSectionsForSystems(routeSystems);
        const raceMode = idx === 1 ? modes[Math.floor(prng.nextDouble() * modes.length)] : 'wormhole';

        return {
            id: `${station.id}-race-${idx + 1}`,
            name: `${league.name} — ${routeSystems[0].name} → ${routeSystems[1].name}`,
            leagueId: league.id,
            leagueName: league.name,
            tier: league.tier || 'Rookie',
            sponsorCorporation: league.sponsorCorporation || station.corporation?.name || 'Racing Guild',
            preferredMode: league.preferredMode || station.preferredMode || 'Ionian',
            raceMode,
            topology: topologies[idx % topologies.length],
            stakes: league.stakes || 'Medium',
            entryWealthSway: Math.max(0, Number(league.entryWealthSway) || 4),
            prizeWealthSway: Math.max(10, Number(league.prizeWealthSway) || 18),
            routeSystems,
            songSections,
            length: 1200 + idx * 400
        };
    });
}

/**
 * Generates 1-4 dockable Stations & Space Ports for a stellar system, each modeled as a
 * canonical T13 Location Descendant with corporate shops, scrapyards, cargo markets, NPCs, and races.
 */
export function generateSystemStations(systemData = {}, planets = [], { galaxySystems = [] } = {}) {
    const sysName = systemData?.name || 'Unknown System';
    const seed = `${sysName}:${systemData?.star?.x || 0},${systemData?.star?.y || 0}:stations`;
    const prng = ProcGen.create32PRNG(ProcGen.deriveSeed(seed, 'stations'));

    const corps = systemData?.corporations || systemData?.systemHistory?.corporations || [];
    const primaryCorp = systemData?.corporatePresence || corps[0] || {
        id: 'corp-guild',
        name: 'Independent Starfarers Guild',
        preferredMode: systemData?.musicalKey?.mode || 'Ionian',
        tuningHz: systemData?.musicalKey?.tuningHz || 440
    };

    const portPlanets = (planets || []).filter(p => p.hasSpacePort || p.isHomeworld);
    const anchors = portPlanets.length > 0 ? portPlanets.slice(0, 3) : [{ name: `${sysName} Primary`, isHomeworld: true, orbitRadius: 12 }];

    const stationDefs = [
        { type: 'corporate_shipyard', suffix: 'Orbital Shipyard', hasShipyard: true, hasScrapyard: true, hasLeagueBoard: true },
        { type: 'league_grandstand', suffix: 'Wormhole Grandstand', hasShipyard: true, hasScrapyard: false, hasLeagueBoard: true },
        { type: 'scrapyard_outpost', suffix: 'Salvage Port', hasShipyard: true, hasScrapyard: true, hasLeagueBoard: false }
    ];

    const count = Math.min(3, Math.max(1, anchors.length + ((systemData?.warScars?.count || 0) > 0 ? 1 : 0)));
    const stations = [];

    for (let i = 0; i < count; i++) {
        const anchor = anchors[i % anchors.length];
        const def = stationDefs[i % stationDefs.length];
        const corp = corps[i % Math.max(1, corps.length)] || primaryCorp;
        const preferredMode = corp.preferredMode || systemData?.musicalKey?.mode || 'Ionian';
        const tuningHz = corp.tuningHz || systemData?.musicalKey?.tuningHz || 440;

        const locationCost = costDescendant({
            type: 'Location',
            incarna: 'Yonder',
            culture: systemData?.culture || null,
            annexChi: def.hasShipyard ? 8 : 5,
            commonality: def.type === 'corporate_shipyard' ? 'Uncommon' : 'Common'
        });

        const stationId = `station-${sysName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${i + 1}`;
        const stationSocialAge = drawSocialAge({
            seed: `${anchor.localSeed || systemData?.localSeed || sysName}:${anchor.name}:${def.type}:station-age`,
            prng
        });
        const stationLocalSeed = deriveLocalSeed(anchor.localSeed || systemData?.localSeed || sysName, {
            scope: 'station',
            id: stationId,
            type: def.type,
            mode: preferredMode,
            socialAge: stationSocialAge.cardKey
        });

        const station = {
            id: stationId,
            name: `${anchor.name} ${def.suffix}`,
            descendantType: 'Location',
            incarna: 'Yonder',
            stationType: def.type,
            planetName: anchor.name,
            localSeed: stationLocalSeed,
            orbitRadius: Number((anchor.radius ? anchor.radius * 2.2 : 12 + i * 4).toFixed(2)),
            dockingBays: 6 + i * 4,
            corporation: corp,
            preferredMode,
            tuningHz,
            musicalKey: systemData?.musicalKey || { mode: preferredMode, tuningHz },
            socialAge: stationSocialAge,
            securityLevel: systemData?.warScars?.securityLevel || 'Frontier',
            hasShipyard: def.hasShipyard,
            hasScrapyard: def.hasScrapyard,
            hasLeagueBoard: def.hasLeagueBoard,
            services: [
                ...(def.hasShipyard ? ['shipyard', 'component_shop'] : []),
                ...(def.hasScrapyard ? ['scrapyard'] : []),
                ...(def.hasLeagueBoard ? ['league_board'] : []),
                'cargo_market',
                'lounge'
            ],
            locationCost,
            dockingFeeWealthSway: def.type === 'corporate_shipyard' ? 1 : 0,
            locationStory: generateLocationStory({
                id: stationId,
                name: `${anchor.name} ${def.suffix}`,
                kind: 'station',
                localSeed: stationLocalSeed,
                originHint: `Built above ${anchor.name} under ${corp.name} (${preferredMode} Mode).`
            }, {
                seed: stationLocalSeed,
                mythicTraces: systemData?.mythicTraces || [],
                parentPlot: systemData?.historyPlot || null
            })
        };

        const { shopInventory, scrapyardInventory } = buildStationShopInventory(station, systemData, prng);
        station.shopInventory = shopInventory;
        station.scrapyardInventory = scrapyardInventory;
        station.cargoMarket = buildCargoMarket(station, systemData, planets, prng);
        station.leagueRaces = buildStationLeagueRaces(station, systemData, galaxySystems, prng);
        station.npcs = buildStationNPCs(station, systemData, prng);
        station.pois = buildStationPOIs(station, systemData);
        station.stationPact = createT13Pact({
            id: `pact-${station.id}`,
            name: `${station.name} Station Pact`,
            pactCategory: 'station',
            pactType: def.type === 'corporate_shipyard' ? 'Guild Pact' : 'Society Pact',
            populationCount: 450 + i * 320,
            socialAge: stationSocialAge,
            members: station.npcs.map(n => ({
                id: n.id,
                name: n.name,
                role: n.role,
                characterTier: n.characterTier,
                membershipType: n.membershipType,
                isAI: false
            })),
            prng
        });

        stations.push(station);
    }

    return stations;
}

/**
 * Hydrates a resident NPC's chronological History and 1–2 ongoing personal Plots on demand
 * from their compact `lifeSeed` without mutating stored station records.
 */
export function hydrateNpcNarrative(npc, { localPlot = null, localGroups = [] } = {}) {
    if (!npc) return null;
    return regenerateCharacterLife(npc, {
        seed: npc.lifeSeed || null,
        localPlot,
        localGroups
    });
}

/**
 * Manages docking, Wealth Sway wallet transactions, Corporate Shop & Scrapyard trades,
 * Cargo hold operations, and League Race registration.
 */
export const DEFAULT_RELATIONSHIP_AXES = Object.freeze(['trust', 'rivalry', 'debt', 'respect', 'fear']);

export class StationEconomyController {
    constructor({ walletPurse = null, startingWealth = 60, startingChi = 5, maxCargoCapacity = 20 } = {}) {
        this.walletPurse = walletPurse || new T13SwayPurse({
            Wealth: startingWealth,
            Chi: startingChi
        });
        if (this.walletPurse.get('Chi') === 0 && startingChi > 0 && !walletPurse) {
            this.walletPurse.add('Chi', startingChi);
        }
        this.maxCargoCapacity = Math.max(1, Math.trunc(maxCargoCapacity));
        this.cargoHold = new Map(); // commodityId -> { item, quantity, averageCost }
        this.dockedStation = null;
        this.transactionLog = [];
        this.poiVisitLog = [];
        this.relationships = new Map(); // entityId -> { entityId, entityType, axes, history }
    }

    getWealthBalance() {
        return this.walletPurse.get('Wealth');
    }

    getChiBalance() {
        return this.walletPurse.get('Chi');
    }

    addChi(amount = 1) {
        const delta = Math.max(0, Number(amount) || 0);
        if (delta > 0) this.walletPurse.add('Chi', delta);
        return this.getChiBalance();
    }

    spendChi(amount = 1) {
        const cost = Math.max(0, Number(amount) || 0);
        const cur = this.getChiBalance();
        if (cur < cost) {
            return { ok: false, error: 'INSUFFICIENT_CHI', required: cost, available: cur };
        }
        if (cost > 0) {
            this.walletPurse.add('Chi', -cost);
            this.transactionLog.push({ type: 'chi_spend', cost, remainingChi: this.getChiBalance() });
        }
        return { ok: true, spent: cost, remainingChi: this.getChiBalance() };
    }

    /**
     * Pays a purchase using Credits (`Wealth`) supplemented by Chrono-Charge (`Chi`), where
     * each Chi point covers `wealthPerChi` Credits on top of direct Wealth.
     */
    purchaseWithWealthAndChi(wealthCost, { chiToSpend = 0, wealthPerChi = 2 } = {}) {
        const totalCost = Math.max(0, Math.round(Number(wealthCost) || 0));
        const useChi = Math.max(0, Math.round(Number(chiToSpend) || 0));
        if (useChi > this.getChiBalance()) {
            return { ok: false, error: 'INSUFFICIENT_CHI', required: useChi, available: this.getChiBalance() };
        }
        const chiCreditValue = useChi * Math.max(1, Number(wealthPerChi) || 2);
        const remainingWealthCost = Math.max(0, totalCost - chiCreditValue);
        if (this.getWealthBalance() < remainingWealthCost) {
            return {
                ok: false,
                error: 'INSUFFICIENT_WEALTH',
                requiredWealth: remainingWealthCost,
                availableWealth: this.getWealthBalance()
            };
        }
        if (useChi > 0) this.walletPurse.add('Chi', -useChi);
        if (remainingWealthCost > 0) this.walletPurse.add('Wealth', -remainingWealthCost);
        this.transactionLog.push({
            type: 'dual_purchase',
            wealthSpent: remainingWealthCost,
            chiSpent: useChi,
            totalCovered: totalCost
        });
        return {
            ok: true,
            wealthSpent: remainingWealthCost,
            chiSpent: useChi,
            remainingWealth: this.getWealthBalance(),
            remainingChi: this.getChiBalance()
        };
    }

    /**
     * Converts internal Chi into boosted internal Sway (e.g. Support/Insight/Shield Reserve)
     * at canonical 1 Chi -> +2 Facet Sway boost ratio.
     */
    boostInternalSwayWithChi(targetSway = 'Support', chiAmount = 1) {
        const spendRes = this.spendChi(chiAmount);
        if (!spendRes.ok) return spendRes;
        const gain = Math.max(1, Math.round(Number(chiAmount) || 1)) * 2;
        this.walletPurse.add(targetSway, gain);
        return {
            ok: true,
            targetSway,
            gain,
            newBalance: this.walletPurse.get(targetSway),
            remainingChi: spendRes.remainingChi
        };
    }

    dockAt(station) {
        if (!station || !station.id) {
            return { ok: false, error: 'INVALID_STATION' };
        }
        this.dockedStation = station;
        return { ok: true, station };
    }

    undock() {
        const previous = this.dockedStation;
        this.dockedStation = null;
        return { ok: true, previousStationId: previous?.id || null };
    }

    getShopCatalog(station = this.dockedStation) {
        return station?.shopInventory ? [...station.shopInventory] : [];
    }

    getScrapyardCatalog(station = this.dockedStation) {
        return station?.scrapyardInventory ? [...station.scrapyardInventory] : [];
    }

    getCargoMarket(station = this.dockedStation) {
        return station?.cargoMarket ? [...station.cargoMarket] : [];
    }

    getLeagueRaces(station = this.dockedStation) {
        return station?.leagueRaces ? [...station.leagueRaces] : [];
    }

    getCargoCount() {
        let total = 0;
        for (const entry of this.cargoHold.values()) {
            total += entry.quantity;
        }
        return total;
    }

    /**
     * Purchases a Corporate Shop or Scrapyard component in Wealth Sway and installs it
     * onto the ship via `ShipDesignerController`.
     */
    purchaseComponent(componentId, shipDesigner, { replaceUsage = null, fromScrapyard = false, station = this.dockedStation } = {}) {
        if (!station) return { ok: false, error: 'NOT_DOCKED' };
        if (!shipDesigner) return { ok: false, error: 'MISSING_SHIP_DESIGNER' };

        const pool = fromScrapyard ? station.scrapyardInventory : station.shopInventory;
        const item = (pool || []).find(c => c.id === componentId || c.instanceID === componentId);
        if (!item) return { ok: false, error: 'COMPONENT_NOT_IN_STOCK' };

        let salvageCredit = 0;
        if (replaceUsage) {
            const existing = shipDesigner.ship.components.find(c => c.usage === replaceUsage);
            if (existing) salvageCredit = Math.floor((existing.wealthSway || 0) * 0.5);
        }

        const netCost = Math.max(0, Number(item.wealthSway || 1) - salvageCredit);
        const balance = this.getWealthBalance();
        if (balance < netCost) {
            return {
                ok: false,
                error: 'INSUFFICIENT_WEALTH_SWAY',
                requiredWealth: netCost,
                availableWealth: balance
            };
        }

        const installRes = shipDesigner.installComponent(item, { replaceUsage, chargeWallet: false });
        if (!installRes.ok) return installRes;

        // Preserve station-specific condition/pricing on the installed component
        installRes.component.condition = item.condition || 'factory';
        installRes.component.wealthSway = item.wealthSway;
        installRes.component.corporation = item.corporation || station.corporation?.name;
        installRes.component.preferredMode = item.preferredMode || station.preferredMode;

        if (netCost > 0) {
            this.walletPurse.add('Wealth', -netCost);
        } else if (salvageCredit > item.wealthSway) {
            this.walletPurse.add('Wealth', salvageCredit - item.wealthSway);
        }
        if (shipDesigner.walletPurse !== this.walletPurse) {
            shipDesigner.walletPurse.set?.('Wealth', this.getWealthBalance());
        }

        if (fromScrapyard) {
            const idx = station.scrapyardInventory.indexOf(item);
            if (idx >= 0) station.scrapyardInventory.splice(idx, 1);
        }

        const tx = {
            kind: fromScrapyard ? 'scrapyard_purchase' : 'shop_purchase',
            stationId: station.id,
            componentId: item.id,
            netWealthSway: netCost,
            remainingWealth: this.getWealthBalance()
        };
        this.transactionLog.push(tx);

        return { ok: true, component: installRes.component, replaced: installRes.replaced, transaction: tx };
    }

    sellComponent(instanceID, shipDesigner, { station = this.dockedStation } = {}) {
        if (!station) return { ok: false, error: 'NOT_DOCKED' };
        if (!shipDesigner) return { ok: false, error: 'MISSING_SHIP_DESIGNER' };

        const res = shipDesigner.removeComponent(instanceID, { refundWallet: false });
        if (!res.ok) return res;

        const salvageBonus = station.stationType === 'scrapyard_outpost' ? 0.65 : 0.5;
        const payout = Math.max(1, Math.floor((res.removed.wealthSway || 2) * salvageBonus));
        this.walletPurse.add('Wealth', payout);
        if (shipDesigner.walletPurse !== this.walletPurse) {
            shipDesigner.walletPurse.set?.('Wealth', this.getWealthBalance());
        }

        const tx = { kind: 'component_sale', stationId: station.id, componentId: instanceID, payoutWealthSway: payout };
        this.transactionLog.push(tx);
        return { ok: true, payoutWealthSway: payout, remainingWealth: this.getWealthBalance() };
    }

    buyCargo(commodityId, quantity = 1, { station = this.dockedStation } = {}) {
        if (!station) return { ok: false, error: 'NOT_DOCKED' };
        const qty = Math.max(1, Math.trunc(quantity));
        const listing = (station.cargoMarket || []).find(c => c.id === commodityId);
        if (!listing) return { ok: false, error: 'COMMODITY_NOT_FOUND' };
        if (listing.stock < qty) return { ok: false, error: 'INSUFFICIENT_STOCK', available: listing.stock };
        if (this.getCargoCount() + qty > this.maxCargoCapacity) {
            return { ok: false, error: 'CARGO_HOLD_FULL', capacity: this.maxCargoCapacity, used: this.getCargoCount() };
        }

        const totalCost = listing.buyPrice * qty;
        if (this.getWealthBalance() < totalCost) {
            return { ok: false, error: 'INSUFFICIENT_WEALTH_SWAY', requiredWealth: totalCost, availableWealth: this.getWealthBalance() };
        }

        this.walletPurse.add('Wealth', -totalCost);
        listing.stock -= qty;

        const existing = this.cargoHold.get(commodityId);
        if (existing) {
            const totalUnits = existing.quantity + qty;
            existing.averageCost = (existing.averageCost * existing.quantity + totalCost) / totalUnits;
            existing.quantity = totalUnits;
        } else {
            this.cargoHold.set(commodityId, {
                item: { id: listing.id, name: listing.name, category: listing.category, incarna: listing.incarna },
                quantity: qty,
                averageCost: listing.buyPrice
            });
        }

        const tx = { kind: 'cargo_buy', stationId: station.id, commodityId, quantity: qty, totalCost };
        this.transactionLog.push(tx);
        return { ok: true, quantity: qty, totalCost, remainingWealth: this.getWealthBalance() };
    }

    sellCargo(commodityId, quantity = 1, { station = this.dockedStation } = {}) {
        if (!station) return { ok: false, error: 'NOT_DOCKED' };
        const qty = Math.max(1, Math.trunc(quantity));
        const held = this.cargoHold.get(commodityId);
        if (!held || held.quantity < qty) {
            return { ok: false, error: 'INSUFFICIENT_CARGO', available: held?.quantity || 0 };
        }

        const listing = (station.cargoMarket || []).find(c => c.id === commodityId);
        const unitSellPrice = listing ? listing.sellPrice : Math.max(1, Math.floor(held.averageCost));
        const totalRevenue = unitSellPrice * qty;

        this.walletPurse.add('Wealth', totalRevenue);
        if (listing) listing.stock += qty;
        held.quantity -= qty;
        if (held.quantity <= 0) this.cargoHold.delete(commodityId);

        const tx = { kind: 'cargo_sell', stationId: station.id, commodityId, quantity: qty, totalRevenue };
        this.transactionLog.push(tx);
        return { ok: true, quantity: qty, totalRevenue, remainingWealth: this.getWealthBalance() };
    }

    registerForLeagueRace(raceId, shipDesigner, { station = this.dockedStation } = {}) {
        if (!station) return { ok: false, error: 'NOT_DOCKED' };
        const race = (station.leagueRaces || []).find(r => r.id === raceId) || station.leagueRaces?.[0];
        if (!race) return { ok: false, error: 'RACE_NOT_FOUND' };

        if (shipDesigner && !shipDesigner.getDesignSummary().raceReady) {
            return { ok: false, error: 'SHIP_NOT_RACE_READY' };
        }

        const entryFee = Number(race.entryWealthSway) || 0;
        if (this.getWealthBalance() < entryFee) {
            return { ok: false, error: 'INSUFFICIENT_WEALTH_SWAY', requiredWealth: entryFee, availableWealth: this.getWealthBalance() };
        }

        if (entryFee > 0) this.walletPurse.add('Wealth', -entryFee);
        if (shipDesigner && shipDesigner.walletPurse !== this.walletPurse) {
            shipDesigner.walletPurse.set?.('Wealth', this.getWealthBalance());
        }

        const tx = { kind: 'league_entry', stationId: station.id, raceId: race.id, entryWealthSway: entryFee };
        this.transactionLog.push(tx);

        return { ok: true, race, entryFee, remainingWealth: this.getWealthBalance() };
    }

    /**
     * Stage 15.1: Visit a Living Station POI (restaurant, club, bar, factory, scrapyard, etc.)
     * and resolve T13-driven outcomes, rumors, black-market contracts, or hospitality/service actions.
     */
    visitStationPOI(poiIdOrKind, options = {}) {
        const station = options.station || this.dockedStation;
        if (!station) return { ok: false, error: 'NOT_DOCKED' };

        const pois = Array.isArray(station.pois) ? station.pois : [];
        const poi = pois.find(p => p.id === poiIdOrKind || p.kind === poiIdOrKind);
        if (!poi) return { ok: false, error: 'POI_NOT_FOUND', query: poiIdOrKind };

        const action = String(options.action || 'visit');
        const wealthCost = Math.max(0, Math.round(Number(options.wealthCost) || 0));
        const chiCost = Math.max(0, Math.round(Number(options.chiCost) || 0));

        if (wealthCost > this.getWealthBalance()) {
            return {
                ok: false,
                error: 'INSUFFICIENT_WEALTH_SWAY',
                requiredWealth: wealthCost,
                availableWealth: this.getWealthBalance()
            };
        }
        if (chiCost > this.getChiBalance()) {
            return {
                ok: false,
                error: 'INSUFFICIENT_CHI',
                requiredChi: chiCost,
                availableChi: this.getChiBalance()
            };
        }

        if (wealthCost > 0) this.walletPurse.add('Wealth', -wealthCost);
        if (chiCost > 0) this.walletPurse.add('Chi', -chiCost);

        const entityId = options.entityId || poi.patronCrew || poi.id;
        let relationshipUpdate = null;
        if (options.relationshipDeltas && typeof options.relationshipDeltas === 'object') {
            relationshipUpdate = this.updateRelationship(entityId, options.relationshipDeltas, {
                entityType: options.entityType || 'crew',
                reason: `poi:${poi.kind}:${action}`
            });
        } else if (action === 'buy_round' || action === 'hospitality') {
            relationshipUpdate = this.updateRelationship(entityId, { trust: 5, respect: 3 }, {
                entityType: 'crew',
                reason: `poi:${poi.kind}:${action}`
            });
        } else if (action === 'accept_contract') {
            relationshipUpdate = this.updateRelationship(entityId, { debt: 5, trust: 2 }, {
                entityType: 'crew',
                reason: `poi:${poi.kind}:accept_contract`
            });
        }

        const outcome = {
            kind: poi.kind,
            action,
            summary: poi.summary,
            rumor: poi.rumor || null,
            contract: poi.blackMarketContract || null,
            patronCrew: poi.patronCrew || null,
            wealthSpent: wealthCost,
            chiSpent: chiCost,
            relationshipUpdate
        };

        this.poiVisitLog.push({
            stationId: station.id,
            poiId: poi.id,
            poiKind: poi.kind,
            action,
            wealthCost,
            chiCost
        });

        if (wealthCost > 0 || chiCost > 0) {
            this.transactionLog.push({
                kind: 'poi_service',
                stationId: station.id,
                poiId: poi.id,
                action,
                wealthSpent: wealthCost,
                chiSpent: chiCost
            });
        }

        return {
            ok: true,
            stationId: station.id,
            poi,
            action,
            outcome,
            remainingWealth: this.getWealthBalance(),
            remainingChi: this.getChiBalance()
        };
    }

    /**
     * Stage 15.2: Returns the relationship vector for an NPC, faction, or crew.
     * Initializes the 5 canonical axes (trust, rivalry, debt, respect, fear) at 0 if unseen.
     */
    getRelationship(entityId, { entityType = 'npc' } = {}) {
        const key = String(entityId || '').trim();
        if (!key) return null;
        const existing = this.relationships.get(key);
        if (existing) {
            return {
                entityId: existing.entityId,
                entityType: existing.entityType,
                axes: { ...existing.axes },
                history: existing.history.map(h => ({ ...h, deltas: { ...h.deltas } }))
            };
        }
        const axes = {};
        for (const axis of DEFAULT_RELATIONSHIP_AXES) {
            axes[axis] = 0;
        }
        return {
            entityId: key,
            entityType,
            axes,
            history: []
        };
    }

    /**
     * Stage 15.2: Updates one or more relationship axes (including story-extensible custom axes)
     * for an NPC, faction, or crew, clamping each axis to [clampMin, clampMax].
     */
    updateRelationship(entityId, deltas = {}, { entityType = 'npc', reason = null, clampMin = -100, clampMax = 100 } = {}) {
        const key = String(entityId || '').trim();
        if (!key) return { ok: false, error: 'INVALID_ENTITY_ID' };

        let record = this.relationships.get(key);
        if (!record) {
            const axes = {};
            for (const axis of DEFAULT_RELATIONSHIP_AXES) {
                axes[axis] = 0;
            }
            record = { entityId: key, entityType, axes, history: [] };
            this.relationships.set(key, record);
        } else if (entityType && record.entityType === 'npc' && entityType !== 'npc') {
            record.entityType = entityType;
        }

        const appliedDeltas = {};
        for (const [axis, delta] of Object.entries(deltas || {})) {
            const num = Number(delta);
            if (!Number.isFinite(num)) continue;
            const prev = Number(record.axes[axis]) || 0;
            const next = Math.max(clampMin, Math.min(clampMax, prev + num));
            record.axes[axis] = next;
            appliedDeltas[axis] = num;
        }

        record.history.push({
            deltas: appliedDeltas,
            reason: reason || null
        });

        return {
            ok: true,
            entityId: record.entityId,
            entityType: record.entityType,
            axes: { ...record.axes }
        };
    }

    listRelationships({ entityType = null } = {}) {
        const out = [];
        for (const record of this.relationships.values()) {
            if (entityType && record.entityType !== entityType) continue;
            out.push({
                entityId: record.entityId,
                entityType: record.entityType,
                axes: { ...record.axes },
                history: record.history.map(h => ({ ...h, deltas: { ...h.deltas } }))
            });
        }
        return out;
    }

    serializeRelationships() {
        return this.listRelationships();
    }

    deserializeRelationships(records = []) {
        this.relationships.clear();
        if (!Array.isArray(records)) return { ok: true, count: 0 };
        for (const rec of records) {
            if (!rec || !rec.entityId) continue;
            const axes = {};
            for (const axis of DEFAULT_RELATIONSHIP_AXES) {
                axes[axis] = Number(rec.axes?.[axis]) || 0;
            }
            if (rec.axes && typeof rec.axes === 'object') {
                for (const [k, v] of Object.entries(rec.axes)) {
                    if (!(k in axes)) axes[k] = Number(v) || 0;
                }
            }
            this.relationships.set(String(rec.entityId), {
                entityId: String(rec.entityId),
                entityType: String(rec.entityType || 'npc'),
                axes,
                history: Array.isArray(rec.history)
                    ? rec.history.map(h => ({ deltas: { ...(h?.deltas || {}) }, reason: h?.reason || null }))
                    : []
            });
        }
        return { ok: true, count: this.relationships.size };
    }
}
