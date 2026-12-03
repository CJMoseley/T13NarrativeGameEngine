/**
 * @module Games/WormholeRacers/WormholeWarpMonsters
 * @description Canonical T13 Plot/Yarn Warp Monster Embodiments for Wormhole Racers.
 * Monsters NEVER spawn from random encounter tables; they ONLY manifest as Embodiments when
 * driven by a Plot Warp Spread (Fray + Snag like "A New Star Rises"), a Yarn-Teller Yarn
 * spend, or a Location Descendant bearing a Monstrous Edge/Glow, followed by Weft Recoil.
 * Player-facing outputs are strictly diegetic (no T13 jargon exposed).
 */

import { MonsterPoolManager } from '../../modules/mechanics/T13MonsterSystem.js';
import { isRuleEnabled } from '../../modules/mechanics/T13RuleSettings.js';

const WORMHOLE_WARP_MONSTER_ARCHETYPES = Object.freeze([
    {
        id: 'vortex_leviathan',
        playerName: 'Vortex Leviathan',
        category: 'Deep-Space Fauna',
        sizeClass: 'Colossal',
        internalClass: 'Kaiju',
        monsterTier: 'Monstrous',
        internalFacets: ['Yonder', 'Inertia'],
        sizeScale: 20,
        warpTriggers: ['Anomaly', 'A New Star Rises', 'Obstacle', 'Monster'],
        modules: ['the-rabbithole', 'ghost-tracks'],
        sensorReadout: 'Massive gravitationally dense wake shifting tunnel radius ahead.',
        tacticalHint: 'Hold slide or drop a Vortex Disruptor hack to slip past its tidal crest.'
    },
    {
        id: 'transit_leech_swarm',
        playerName: 'Transit Leech Swarm',
        category: 'Corridor Parasite Swarm',
        sizeClass: 'Swarm',
        internalClass: 'Horde',
        monsterTier: 'Bold',
        internalFacets: ['Dominion', 'Miasma'],
        sizeScale: 2,
        warpTriggers: ['Boarding', 'Ambush', 'Requirements', 'Ordeal'],
        modules: ['criminal', 'ghost-tracks', 'party-pack'],
        sensorReadout: 'Clustered bio-conductive parasites clamping onto outer shield frequencies.',
        tacticalHint: 'Pulse shields or cycle repulsive shield tuning to shake swarm attachments.'
    },
    {
        id: 'syndicate_bailiff_interceptor',
        playerName: 'Syndicate Bailiff Interceptor',
        category: 'Armed Enforcer Rig',
        sizeClass: 'Heavy Cruiser',
        internalClass: 'Killer',
        monsterTier: 'Intrepid',
        internalFacets: ['Trial', 'Rook'],
        sizeScale: 6,
        warpTriggers: ['Pursuit', 'Combat', 'A New Star Rises', 'Debt Call'],
        modules: ['criminal', 'better-the-devil'],
        sensorReadout: 'High-thrust pursuit hull locking tracking beams on overdue registry transponders.',
        tacticalHint: 'Retune harmonics into off-beat slipstreams or deploy countermeasures.'
    },
    {
        id: 'phantom_corridor_echo',
        playerName: 'Phantom Corridor Echo',
        category: 'Acoustic-Mirage Anomaly',
        sizeClass: 'Uncertain',
        internalClass: 'Spirit',
        monsterTier: 'Twisted',
        internalFacets: ['Awe', 'Enigma', 'Liberty'],
        sizeScale: 4,
        warpTriggers: ['Phantasm', 'Anomaly', 'Quest', 'Supernatural'],
        modules: ['the-rabbithole'],
        sensorReadout: 'Ghost signatures echoing across active lanes with false harmonic overtones.',
        tacticalHint: 'Trust audio cues rather than HUD mirage signatures; stay locked to main chord.'
    },
    {
        id: 'blockade_siege_dreadnought',
        playerName: 'Blockade Siege Dreadnought',
        category: 'Heavy Warship Construct',
        sizeClass: 'Capital',
        internalClass: 'Tyrant',
        monsterTier: 'Bold',
        internalFacets: ['Burden', 'Orthodox'],
        sizeScale: 14,
        warpTriggers: ['Blockade', 'Combat', 'Conflict', 'Ordeal'],
        modules: ['war-pigs'],
        sensorReadout: 'Armored corridor picket sweeping heavy rails across lane chokepoints.',
        tacticalHint: 'Punch above the dorsal arc with a jump release or saturate ordnance.'
    },
    {
        id: 'rogue_harvester_drone',
        playerName: 'Rogue Salvage Harvester',
        category: 'Autonomous Industrial Rig',
        sizeClass: 'Medium',
        internalClass: 'Maker',
        monsterTier: 'Intrepid',
        internalFacets: ['Craft', 'Key'],
        sizeScale: 5,
        warpTriggers: ['Requirements', 'Salvage', 'Mechanical', 'Ordeal'],
        modules: ['grease-and-harmonics', 'criminal'],
        sensorReadout: 'Unchained orbital cutter trawling loose hull plates and reactive conduit scrap.',
        tacticalHint: 'Steer opposite its grapple arc and preserve shield harmonic stability.'
    }
]);

const ALLOWED_WARP_CONFLICT_SIDES = new Set(['Dominant', 'External', 'Shadows', 'DeeperShadows', 'Pressed', 'Above', 'Below']);

export class WormholeWarpMonsterController {
    constructor({ poolManager = null } = {}) {
        this.poolManager = poolManager || new MonsterPoolManager();
    }

    listArchetypes({ diegetic = true } = {}) {
        return WORMHOLE_WARP_MONSTER_ARCHETYPES.map((a) => {
            if (!diegetic) return { ...a, internalFacets: [...a.internalFacets], warpTriggers: [...a.warpTriggers] };
            return {
                id: a.id,
                name: a.playerName,
                category: a.category,
                sizeClass: a.sizeClass,
                sensorReadout: a.sensorReadout,
                tacticalHint: a.tacticalHint
            };
        });
    }

    /**
     * Manifests a Monster Embodiment strictly from one of the three canonical T13 narrative triggers:
     * 1. `warpEvent`: Active Plot Warp Spread (`{ plotId, conflictSide, frayType, snagType, activeFacet, yarnCard }`)
     * 2. `yarnSpend`: Explicit Yarn-Teller Yarn Spend (`{ moduleId, yarnCost >= 1, yarnCard, facet }`)
     * 3. `locationMonstrousEdge`: Location Descendant with Monstrous Edge/Glow (`{ locationId, edgeFacet, isGlow }`)
     */
    manifestFromWarpEvent({
        ruleSettings = null,
        activeModules = [],
        moduleSettingsById = {},
        warpEvent = null,
        yarnSpend = null,
        locationMonstrousEdge = null,
        instability = 0.45
    } = {}) {
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return { manifested: false, reason: 'RULE_DISABLED_monsterFacetsAndPools' };
        }

        const hasWarp = Boolean(warpEvent && (warpEvent.plotId || warpEvent.frayType || warpEvent.snagType));
        const hasYarn = Boolean(yarnSpend && Number(yarnSpend.yarnCost || 0) >= 1);
        const hasMonstrousLoc = Boolean(locationMonstrousEdge && (locationMonstrousEdge.locationId || locationMonstrousEdge.edgeFacet));

        if (!hasWarp && !hasYarn && !hasMonstrousLoc) {
            return { manifested: false, reason: 'NO_PLOT_WARP_OR_YARN_TRIGGER' };
        }

        const activeIds = new Set((activeModules || []).map(m => (typeof m === 'string' ? m : m?.id)).filter(Boolean));
        if (yarnSpend?.moduleId) activeIds.add(yarnSpend.moduleId);
        if (warpEvent?.moduleId) activeIds.add(warpEvent.moduleId);

        const enabledByModule = Array.from(activeIds).every((id) => {
            const cfg = moduleSettingsById?.[id];
            return cfg?.warpThreatEmbodimentsEnabled !== false && cfg?.corridorThreatsEnabled !== false;
        });
        if (!enabledByModule && activeIds.size > 0) {
            return { manifested: false, reason: 'MODULE_SETTING_DISABLED' };
        }

        const triggerSource = hasWarp ? 'plot_warp' : hasYarn ? 'yarn_spend' : 'monstrous_location';
        const requestedFacet = warpEvent?.activeFacet || yarnSpend?.facet || locationMonstrousEdge?.edgeFacet || null;
        const fraySnagTokens = [warpEvent?.frayType, warpEvent?.snagType].filter(Boolean);

        // Select matching canonical Embodiment based on Facet, Fray/Snag, or active Story Module
        let candidates = WORMHOLE_WARP_MONSTER_ARCHETYPES.filter((a) => {
            const modOk = activeIds.size === 0 || a.modules.some(m => activeIds.has(m));
            const facetOk = !requestedFacet || a.internalFacets.includes(requestedFacet);
            const warpOk = fraySnagTokens.length === 0 || fraySnagTokens.some(tok => a.warpTriggers.includes(tok));
            return modOk && (facetOk || warpOk);
        });
        if (candidates.length === 0) {
            candidates = WORMHOLE_WARP_MONSTER_ARCHETYPES.filter(a => !requestedFacet || a.internalFacets.includes(requestedFacet));
        }
        if (candidates.length === 0) {
            candidates = activeIds.size > 0
                ? WORMHOLE_WARP_MONSTER_ARCHETYPES.filter(a => a.modules.some(m => activeIds.has(m)))
                : WORMHOLE_WARP_MONSTER_ARCHETYPES;
        }
        if (candidates.length === 0) candidates = WORMHOLE_WARP_MONSTER_ARCHETYPES;

        const conflictSide = ALLOWED_WARP_CONFLICT_SIDES.has(warpEvent?.conflictSide)
            ? warpEvent.conflictSide
            : 'External';
        const archetype = candidates[0];
        const refTag = warpEvent?.plotId || yarnSpend?.moduleId || locationMonstrousEdge?.locationId || 'corridor';

        const entity = {
            id: `${archetype.id}:${triggerSource}:${refTag}`,
            name: archetype.playerName,
            sizeScale: archetype.sizeScale,
            instability: Number(instability || 0.45),
            conflictSide,
            triggerSource
        };

        const cap = locationMonstrousEdge && !locationMonstrousEdge.isGlow ? 2 : null;
        for (const facet of archetype.internalFacets) {
            this.poolManager.attachMonsterFacet(entity, facet, {
                monsterTier: archetype.monsterTier || 'Intrepid',
                restrictedCap: cap,
                ruleSettings
            });
        }

        const cardPips = Number(warpEvent?.yarnCard?.pips || yarnSpend?.yarnCard?.pips || 8);
        const yarnSpent = Number(yarnSpend?.yarnCost || 1);
        const initialCards = [
            { name: warpEvent?.yarnCard?.name || 'Warp Surge', pips: Math.max(4, cardPips) },
            ...(yarnSpent > 1 || locationMonstrousEdge?.isGlow
                ? [{ name: 'Escalate', pips: Math.max(6, Math.round(cardPips * 1.1)) }]
                : [])
        ];
        this.poolManager.triggerPoolDraw(entity, triggerSource, initialCards, { ruleSettings });
        const bonus = this.poolManager.getMonsterPoolBonus(entity, null, { ruleSettings });
        const effectiveThreatBoost = (bonus.bonusScore * 0.025) + ((bonus.bonusSuccessLevels || 0) * 0.09);

        // Diegetic return envelope (safe for HUD/Comms) + internal trigger audit metadata
        return {
            manifested: true,
            manifestationId: entity.id,
            archetypeId: archetype.id,
            playerName: archetype.playerName,
            category: archetype.category,
            sizeClass: archetype.sizeClass,
            sensorReadout: archetype.sensorReadout,
            tacticalHint: archetype.tacticalHint,
            threatLevel: Number(Math.min(1, 0.35 + instability * 0.4 + effectiveThreatBoost).toFixed(2)),
            reserveCharges: bonus.poolSize,
            triggerAudit: Object.freeze({
                source: triggerSource,
                plotId: warpEvent?.plotId || null,
                conflictSide,
                frayType: warpEvent?.frayType || null,
                snagType: warpEvent?.snagType || null,
                yarnCost: yarnSpend?.yarnCost || 0,
                locationId: locationMonstrousEdge?.locationId || null,
                isGlow: Boolean(locationMonstrousEdge?.isGlow)
            }),
            entityRef: entity
        };
    }

    /**
     * Resolves a single conflict exchange with the manifested threat and produces a Weft Recoil
     * stimulus suitable for driving character demeanor in WormholePsychosocialAdapter.
     */
    resolveWarpStep(manifestation, {
        ruleSettings = null,
        playerAction = 'evade',
        shieldTuning = 'neutral',
        speedRatio = 0.7,
        harmonyFactor = 0.8
    } = {}) {
        if (!manifestation || !manifestation.manifested || !manifestation.entityRef) {
            return {
                resolved: true,
                evaded: true,
                hullRisk: 0,
                vortexDisturbance: 0,
                commsWarning: null,
                weftRecoil: { intensity: 0, targetStateTag: 'return_baseline' }
            };
        }
        if (!isRuleEnabled(ruleSettings, 'monsterFacetsAndPools')) {
            return {
                resolved: true,
                evaded: true,
                hullRisk: 0,
                vortexDisturbance: 0,
                commsWarning: null,
                weftRecoil: { intensity: 0, targetStateTag: 'return_baseline' }
            };
        }

        const bonus = this.poolManager.getMonsterPoolBonus(manifestation.entityRef, null, { ruleSettings });
        const playerMitigation = (harmonyFactor * 10) + (speedRatio * 6)
            + (playerAction === 'evade' ? 4 : playerAction === 'vortex_hack' ? 5 : playerAction === 'weapon_fire' ? 3 : 2)
            + (shieldTuning === 'repulsive' ? 2 : 0);

        const spend = this.poolManager.spendMonsterPool(manifestation.entityRef, 1, playerAction, { ruleSettings });
        const monsterStrength = bonus.bonusScore + ((bonus.bonusSuccessLevels || 0) * 4) + 4;
        const pressure = Math.max(0, monsterStrength - playerMitigation);
        const evaded = pressure <= 2.5 || harmonyFactor >= 0.85;
        const hullRisk = evaded ? 0 : Number(Math.min(1, pressure * 0.08).toFixed(2));
        const vortexDisturbance = manifestation.archetypeId === 'vortex_leviathan'
            ? Number((0.28 + pressure * 0.04).toFixed(2))
            : Number((0.08 + pressure * 0.02).toFixed(2));

        const commsWarning = evaded
            ? `Cleared ${manifestation.playerName} intercept vector cleanly.`
            : `${manifestation.playerName} closing! ${manifestation.tacticalHint}`;

        const weftRecoil = {
            intensity: evaded ? 1 : Math.min(3, Math.ceil(pressure)),
            targetStateTag: evaded ? 'race_event' : 'hazard_shock'
        };

        return {
            resolved: true,
            manifestationId: manifestation.manifestationId,
            playerName: manifestation.playerName,
            evaded,
            hullRisk,
            vortexDisturbance,
            reserveChargesRemaining: spend.remaining,
            commsWarning,
            weftRecoil
        };
    }
}
