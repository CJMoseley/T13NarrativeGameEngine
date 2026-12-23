/**
 * wormhole_rules.js
 * Minimal game-specific rule layer for Wormhole Racers (Author 2.0 Game Package).
 * Heavy physics/ECS/audio/UI/AI/net live in `crates/t13-*`.
 * Status: Pre-playtest WIP (piloting functional, repair & gunner mini-games stubbed).
 */

export const DANGER_CLASSES = Object.freeze({
  STANDARD: 'standard',
  HAZARDOUS: 'hazardous',
  EXTREME: 'extreme',
});

/**
 * Determines whether a zero-shared-note Mode mismatch should eject the ship.
 * Standard raceways warn + apply drag/heat instead of instant ejection.
 */
export function canEjectOnModeMismatch({ dangerClass = 'standard', instability = 0, sharedNotes = 0, forceBreach = false } = {}) {
  if (forceBreach) return true;
  if (sharedNotes > 0) return false;
  return dangerClass === DANGER_CLASSES.EXTREME || Number(instability) >= 0.82;
}

export function computeHarmonicBoost(consonance = 1.0, onBeat = false) {
  const base = Math.max(0.5, Math.min(1.5, 0.75 + consonance * 0.5));
  return onBeat ? base * 1.25 : base;
}

export function computeLeaguePoints(placement = 1, finisherCount = 8) {
  if (placement < 1) return 0;
  return Math.max(0, (finisherCount + 1 - placement) * 3);
}

// WIP Mini-game stubs (not yet implemented/playtested)
export function createEngineerRepairStub() {
  return { status: 'wip_stub', minigame: 'engineer_repair', implemented: false };
}

export function createGunnerTargetingStub() {
  return { status: 'wip_stub', minigame: 'gunner_targeting', implemented: false };
}
