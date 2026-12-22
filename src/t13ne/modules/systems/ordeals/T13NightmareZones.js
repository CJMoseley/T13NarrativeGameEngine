/**
 * @module Modules/Systems/Ordeals/T13NightmareZones
 * @description Implements T13NE Nightmare Zones (Levels 0..5: Relieved through Parasomnia Nightmare Star),
 * including geometry, entry/exit Stress gates, Monster Facet caps, 1-3 card Psych effects,
 * Level 4 re-sleep lock (>= 20 min awake & emotional recovery), and Level 5 Parasomnia contagion.
 */

import nightmareZonesData from '../../../data/json/ordeals/socialordeals/nightmareZones.json' with { type: 'json' };

export const NIGHTMARE_ZONE_SPECS = Object.freeze({
    0: Object.freeze({
        level: 0,
        type: 'Relieved',
        geometry: 'normal_dreamspace',
        entryStress: 0,
        exitStress: 0,
        totalStressGate: 0,
        monsterFacetCap: 0,
        allowsMonsterIVAltOrExterior: false,
        psychEffectCards: 0,
        psychEffectSeverity: 'None',
        sleepwalking: false,
        resleepLockMinutes: 0
    }),
    1: Object.freeze({
        level: 1,
        type: 'Disturbing',
        geometry: 'circle',
        entryStress: 1,
        exitStress: 0,
        totalStressGate: 1,
        monsterFacetCap: 0,
        allowsMonsterIVAltOrExterior: false,
        psychEffectCards: 0,
        psychEffectSeverity: 'None',
        sleepwalking: false,
        resleepLockMinutes: 0
    }),
    2: Object.freeze({
        level: 2,
        type: 'Distressing',
        geometry: 'path',
        entryStress: 1,
        exitStress: 1,
        totalStressGate: 2,
        monsterFacetCap: 2,
        allowsMonsterIVAltOrExterior: false,
        psychEffectCards: 1,
        psychEffectSeverity: 'Negative',
        sleepwalking: false,
        resleepLockMinutes: 0
    }),
    3: Object.freeze({
        level: 3,
        type: 'Fitful',
        geometry: 'triangle',
        entryStress: 1,
        exitStress: 2,
        totalStressGate: 3,
        monsterFacetCap: 3,
        allowsMonsterIVAltOrExterior: false,
        psychEffectCards: 2,
        psychEffectSeverity: 'Negative',
        sleepwalking: false,
        resleepLockMinutes: 0
    }),
    4: Object.freeze({
        level: 4,
        type: 'Nightmare',
        geometry: 'plane',
        entryStress: 1,
        exitStress: 3,
        totalStressGate: 4,
        monsterFacetCap: 4,
        allowsMonsterIVAltOrExterior: false,
        psychEffectCards: 3,
        psychEffectSeverity: 'Negative',
        sleepwalking: false,
        resleepLockMinutes: 20
    }),
    5: Object.freeze({
        level: 5,
        type: 'Parasomnia',
        geometry: 'star',
        entryStress: 1,
        exitStress: 4,
        totalStressGate: 5,
        monsterFacetCap: 4,
        allowsMonsterIVAltOrExterior: true,
        psychEffectCards: 3,
        psychEffectSeverity: 'Extreme',
        sleepwalking: true,
        resleepLockMinutes: 0
    })
});

export function clampNightmareLevel(level) {
    const num = Number(level);
    if (!Number.isFinite(num)) return 0;
    return Math.max(0, Math.min(5, Math.floor(num)));
}

export function getNightmareZoneDefinition(level) {
    const clamped = clampNightmareLevel(level);
    const jsonEntry = nightmareZonesData.find(z => Number(z.Nightmare_Points) === clamped) || nightmareZonesData[0];
    const spec = NIGHTMARE_ZONE_SPECS[clamped];
    return {
        ...spec,
        description: jsonEntry?.Description || '',
        rules: jsonEntry?.Rules || ''
    };
}

export function evaluateNightmareResleepLock(zoneLevel, { minutesAwake = 0, emotionalEffectRecovered = false, hasPositiveReplacement = false } = {}) {
    const level = clampNightmareLevel(zoneLevel);
    const spec = NIGHTMARE_ZONE_SPECS[level];
    if (level < 4) {
        return { locked: false, reentersNightmarePlane: false, reason: 'NO_RESLEEP_LOCK' };
    }
    if (level === 4) {
        const enoughTime = Number(minutesAwake) >= spec.resleepLockMinutes;
        const recovered = Boolean(emotionalEffectRecovered || hasPositiveReplacement);
        const locked = !(enoughTime && recovered);
        return {
            locked,
            reentersNightmarePlane: locked,
            requiredMinutesAwake: spec.resleepLockMinutes,
            minutesAwake: Number(minutesAwake),
            emotionalRecovered: recovered,
            reason: locked ? 'LEVEL_4_NIGHTMARE_PLANE_RESLEEP_LOCK' : 'CLEARED'
        };
    }
    return { locked: false, reentersNightmarePlane: false, reason: 'LEVEL_5_PARASOMNIA' };
}

export function propagateParasomniaContagion(sleeper, nearbySleepers = [], { permanentTransfer = false } = {}) {
    if (!sleeper) return { disturbedCount: 0, stressRelieved: 0, transferredPoints: 0, affected: [] };
    const list = Array.isArray(nearbySleepers) ? nearbySleepers : [];
    const affected = [];
    let disturbedCount = 0;
    let transferredPoints = 0;

    for (const target of list) {
        if (!target || target === sleeper) continue;
        disturbedCount += 1;
        target.sleepDisturbed = true;
        target.nightmarePoints = clampNightmareLevel((target.nightmarePoints || 0) + 1);
        const entry = {
            targetId: target.id || target.name || 'sleeper',
            nightmarePoints: target.nightmarePoints,
            permanentTransfer: false
        };
        if (permanentTransfer && (sleeper.nightmarePoints || 0) > 0 && transferredPoints === 0) {
            sleeper.nightmarePoints = clampNightmareLevel((sleeper.nightmarePoints || 0) - 1);
            transferredPoints = 1;
            entry.permanentTransfer = true;
        }
        affected.push(entry);
    }

    const currentStress = Math.max(0, Number(sleeper.stress || 0));
    const stressRelieved = Math.min(currentStress, disturbedCount);
    if (sleeper.stress !== undefined) {
        sleeper.stress = currentStress - stressRelieved;
    }

    return {
        disturbedCount,
        stressRelieved,
        transferredPoints,
        affected
    };
}

export class NightmareZoneEngine {
    constructor() {
        this.zones = new Map();
    }

    createZone(id, level = 1, { traumaSource = null } = {}) {
        const def = getNightmareZoneDefinition(level);
        const zone = {
            id: id || `nightmare_zone_${this.zones.size + 1}`,
            ...def,
            traumaSource,
            monsters: [],
            activeSleeperIds: []
        };
        this.zones.set(zone.id, zone);
        return zone;
    }

    enterZone(zoneId, sleeper) {
        const zone = this.zones.get(zoneId);
        if (!zone || !sleeper) return { ok: false, error: 'INVALID_ZONE_OR_SLEEPER' };
        const id = sleeper.id || sleeper.name || 'sleeper';
        if (!zone.activeSleeperIds.includes(id)) {
            zone.activeSleeperIds.push(id);
        }
        sleeper.stress = Math.max(0, Number(sleeper.stress || 0)) + zone.entryStress;
        return {
            ok: true,
            zoneId: zone.id,
            level: zone.level,
            geometry: zone.geometry,
            stressGained: zone.entryStress,
            totalStressGate: zone.totalStressGate,
            psychEffectCards: zone.psychEffectCards,
            psychEffectSeverity: zone.psychEffectSeverity,
            sleepwalking: zone.sleepwalking
        };
    }

    exitZone(zoneId, sleeper) {
        const zone = this.zones.get(zoneId);
        if (!zone || !sleeper) return { ok: false, error: 'INVALID_ZONE_OR_SLEEPER' };
        const id = sleeper.id || sleeper.name || 'sleeper';
        zone.activeSleeperIds = zone.activeSleeperIds.filter(s => s !== id);
        sleeper.stress = Math.max(0, Number(sleeper.stress || 0)) + zone.exitStress;
        return {
            ok: true,
            zoneId: zone.id,
            level: zone.level,
            stressGainedOnExit: zone.exitStress,
            awakenedScreaming: zone.level >= 4,
            resleepLockMinutes: zone.resleepLockMinutes
        };
    }

    spawnMonster(zoneId, monsterSpec = {}) {
        const zone = this.zones.get(zoneId);
        if (!zone) return { ok: false, error: 'ZONE_NOT_FOUND' };
        const requestedFacets = Array.isArray(monsterSpec.facets) ? monsterSpec.facets : [];
        if (zone.monsterFacetCap === 0) {
            return { ok: false, error: 'MONSTERS_NOT_ALLOWED_AT_LEVEL' };
        }
        const cappedFacets = requestedFacets.slice(0, zone.monsterFacetCap);
        const monster = {
            id: monsterSpec.id || `nm_monster_${zone.monsters.length + 1}`,
            name: monsterSpec.name || 'Nightmare Manifestation',
            facets: cappedFacets,
            facetCap: zone.monsterFacetCap,
            isMonsterIV: zone.level === 5 && Boolean(monsterSpec.isMonsterIV ?? true),
            canBeAltOrExterior: zone.allowsMonsterIVAltOrExterior
        };
        zone.monsters.push(monster);
        return { ok: true, monster };
    }
}

export default NightmareZoneEngine;
