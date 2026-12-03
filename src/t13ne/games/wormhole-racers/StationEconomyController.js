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
}
