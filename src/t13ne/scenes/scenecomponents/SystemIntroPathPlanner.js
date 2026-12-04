/**
 * @module Scenes/Components/SystemIntroPathPlanner
 * @description Computes a collision-free LocalSpaceScene intro spline from an outer-system
 * injection vector (optionally aligned with GalaxyMapScene's approach heading), around a
 * selected foreground flyby body, and smoothly onto the homeworld without intersecting any
 * star, planet, or moon volume.
 */
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const ALT_UP = new THREE.Vector3(1, 0, 0);

export function getBodySafeClearanceRadius(body) {
    if (!body) return 250;
    const baseR = Number(body.baseRadius) || 0;
    if (body.type === 'star') {
        return Math.max(baseR * 3.2, 2400);
    }
    if (body.type === 'moon') {
        return Math.max(baseR * 2.5, 80);
    }
    return Math.max(baseR * 2.8, 250);
}

/**
 * Picks a compelling foreground flyby body favoring planets on the approach hemisphere
 * so the camera does not plunge across the star before beginning the flyby.
 */
export function selectApproachFlybyBody({ objects = [], homeWorldObj = null, introStartPos = null, prng = null } = {}) {
    const validBodies = objects.filter((o) =>
        o && o !== homeWorldObj && o.realPosition &&
        (o.type === 'planet' || o.type === 'moon')
    );
    if (validBodies.length === 0) {
        return objects.find((o) => o && o.type === 'star' && o !== homeWorldObj && o.realPosition) || null;
    }

    const startDir = introStartPos && introStartPos.lengthSq() > 0.001
        ? introStartPos.clone().normalize()
        : null;

    // Prefer independent planets (not parent/child of homeworld) first
    const independent = validBodies.filter((o) =>
        o !== homeWorldObj?.parent && o.parent !== homeWorldObj
    );
    const pool = independent.length > 0 ? independent : validBodies;

    const planetsOnly = pool.filter((o) => o.type === 'planet');
    const typedPool = planetsOnly.length > 0 ? planetsOnly : pool;

    if (startDir) {
        const approachHemisphere = typedPool.filter((o) => {
            const lenSq = o.realPosition.lengthSq();
            if (lenSq < 1) return false;
            const dir = o.realPosition.clone().normalize();
            return dir.dot(startDir) > -0.15;
        });
        if (approachHemisphere.length > 0) {
            let best = approachHemisphere[0];
            let bestScore = -Infinity;
            for (const cand of approachHemisphere) {
                const dir = cand.realPosition.clone().normalize();
                const align = dir.dot(startDir);
                const radiusScore = Math.min(1, (cand.baseRadius || 200) / 1500) * 0.25;
                const score = align + radiusScore;
                if (score > bestScore) {
                    bestScore = score;
                    best = cand;
                }
            }
            return best;
        }
    }

    if (prng && typeof prng.nextDouble === 'function') {
        return typedPool[Math.floor(prng.nextDouble() * typedPool.length)] || typedPool[0];
    }
    return typedPool[0];
}

function computeAvoidancePoint(center, p1, p2, safeR, margin = 1.52) {
    const segDir = new THREE.Vector3().subVectors(p2, p1);
    const segLen = segDir.length();
    if (segLen < 1e-5) {
        return center.clone().addScaledVector(UP, safeR * margin);
    }
    segDir.multiplyScalar(1 / segLen);

    const tProj = THREE.MathUtils.clamp(new THREE.Vector3().subVectors(center, p1).dot(segDir), 0, segLen);
    const closest = p1.clone().addScaledVector(segDir, tProj);

    const radial = new THREE.Vector3().subVectors(closest, center);
    radial.addScaledVector(segDir, -radial.dot(segDir));
    if (radial.lengthSq() < 1e-4) {
        radial.crossVectors(segDir, Math.abs(segDir.dot(UP)) > 0.9 ? ALT_UP : UP);
    }
    radial.normalize();

    // Gently bias clearance arch upward (+Y) out of the ecliptic disk
    radial.addScaledVector(UP, 0.55);
    radial.addScaledVector(segDir, -radial.dot(segDir));
    if (radial.lengthSq() < 1e-4) {
        radial.copy(UP);
    }
    radial.normalize();

    return center.clone().addScaledVector(radial, safeR * margin);
}

function findSegmentIndexForT(waypoints, tNorm) {
    const segLens = [];
    let total = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
        const d = waypoints[i].distanceTo(waypoints[i + 1]);
        segLens.push(d);
        total += d;
    }
    if (total <= 1e-5) return 0;
    const target = THREE.MathUtils.clamp(tNorm, 0, 1) * total;
    let acc = 0;
    for (let i = 0; i < segLens.length; i++) {
        acc += segLens[i];
        if (target <= acc || i === segLens.length - 1) return i;
    }
    return 0;
}

/**
 * Generates an oblique outer-system injection start point, flyby waypoint, and final
 * homeworld approach vector guaranteed clear of all stars, planets, and moons.
 */
export function buildSafeSystemIntroPath({
    objects = [],
    homeWorldObj = null,
    flybyObj = null,
    handoffDirGalactic = null,
    startDist = 120000,
    prng = null
} = {}) {
    if (!homeWorldObj || !homeWorldObj.realPosition) {
        return null;
    }

    const dist = Math.max(10000, Number(startDist) || 120000);
    const introStartPos = new THREE.Vector3();

    if (handoffDirGalactic &&
        Number.isFinite(handoffDirGalactic.x) &&
        Number.isFinite(handoffDirGalactic.y) &&
        Number.isFinite(handoffDirGalactic.z)) {
        // Convert Galactic Z-up (x, y, z) -> System Y-up (x, z, -y)
        const incomingSys = new THREE.Vector3(handoffDirGalactic.x, handoffDirGalactic.z, -handoffDirGalactic.y);
        if (incomingSys.lengthSq() > 0.0001) {
            incomingSys.normalize();
            introStartPos.copy(incomingSys).multiplyScalar(-dist);
            if (Math.abs(introStartPos.y) < dist * 0.22) {
                introStartPos.y = Math.sign(introStartPos.y || 1) * dist * 0.22;
                introStartPos.normalize().multiplyScalar(dist);
            }
        }
    }

    if (introStartPos.lengthSq() < 1) {
        const homeAngle = Math.atan2(homeWorldObj.realPosition.z, homeWorldObj.realPosition.x);
        const randShift = prng && typeof prng.nextDouble === 'function'
            ? (prng.nextDouble() - 0.5) * 1.4
            : 0.6;
        const angle = homeAngle + randShift;
        introStartPos.set(
            Math.cos(angle) * dist,
            dist * 0.35,
            Math.sin(angle) * dist
        );
        introStartPos.normalize().multiplyScalar(dist);
    }

    const chosenFlyby = flybyObj || selectApproachFlybyBody({
        objects,
        homeWorldObj,
        introStartPos,
        prng
    });

    const obstacles = objects
        .filter((o) => o && o.realPosition && (o.type === 'star' || o.type === 'planet' || o.type === 'moon'))
        .map((body) => ({ body, safeR: getBodySafeClearanceRadius(body) }));

    const waypoints = [introStartPos.clone()];
    let flybyWaypoint = null;

    if (chosenFlyby && chosenFlyby.realPosition) {
        const flybyPos = chosenFlyby.realPosition.clone();
        const flybyClearance = chosenFlyby.type === 'star'
            ? Math.max((chosenFlyby.baseRadius || 500) * 4.5, 4000)
            : Math.max((chosenFlyby.baseRadius || 100) * 3.8, 350);

        const toIncoming = new THREE.Vector3().subVectors(introStartPos, flybyPos).setY(0);
        if (toIncoming.lengthSq() < 1e-4) toIncoming.set(1, 0, 0);
        toIncoming.normalize();

        const outwardStar = flybyPos.clone().setY(0);
        if (outwardStar.lengthSq() < 1e-4) outwardStar.copy(toIncoming);
        outwardStar.normalize();

        // Lateral tangent on the sunlit incoming limb so flyby arcs gracefully outside the body
        const lateral = new THREE.Vector3(-toIncoming.z, 0, toIncoming.x);
        if (lateral.dot(outwardStar) < 0) lateral.negate();

        const safeDir = new THREE.Vector3()
            .addScaledVector(outwardStar, 0.55)
            .addScaledVector(lateral, 0.7)
            .addScaledVector(UP, 0.55)
            .normalize();

        flybyWaypoint = flybyPos.clone().addScaledVector(safeDir, flybyClearance);
        waypoints.push(flybyWaypoint);
    }

    // 3. Final homeworld approach point (favoring sunlit 3/4 terminator so end-of-system matches PlanetaryOrbitScene)
    const homePos = homeWorldObj.realPosition.clone();
    const homeRadius = Number(homeWorldObj.baseRadius) || 1000;
    const prevPoint = waypoints[waypoints.length - 1];
    const camFromHome = new THREE.Vector3().subVectors(prevPoint, homePos);
    if (camFromHome.lengthSq() < 1e-5) camFromHome.set(0, 0.25, 1);
    camFromHome.normalize();

    if (homeWorldObj.type === 'moon' && homeWorldObj.parent?.realPosition) {
        const parentToMoon = new THREE.Vector3().subVectors(homePos, homeWorldObj.parent.realPosition).normalize();
        const sideDir = new THREE.Vector3().crossVectors(parentToMoon, UP).normalize();
        if (sideDir.lengthSq() > 0.1) {
            camFromHome.lerp(sideDir, 0.4).normalize();
        }
    }

    const primaryStar = objects.find((o) => o && o.type === 'star' && o.realPosition);
    const toStar = primaryStar
        ? primaryStar.realPosition.clone().sub(homePos)
        : homePos.clone().negate();
    if (toStar.lengthSq() < 1e-5) toStar.set(0.6, 0.35, 0.7);
    toStar.normalize();

    // If incoming tangent puts final camera on pitch-dark night side, swing gently to the sunlit 3/4 terminator
    if (camFromHome.dot(toStar) < 0.18) {
        const lateral = new THREE.Vector3().crossVectors(UP, toStar);
        if (lateral.lengthSq() < 1e-4) lateral.set(1, 0, 0);
        lateral.normalize();
        if (lateral.dot(camFromHome) < 0) lateral.negate();

        const litThreeQuarter = new THREE.Vector3()
            .addScaledVector(toStar, 0.55)
            .addScaledVector(lateral, 0.8)
            .addScaledVector(UP, 0.22)
            .normalize();
        const blendT = THREE.MathUtils.clamp((0.28 - camFromHome.dot(toStar)) / 1.25, 0.35, 0.92);
        camFromHome.lerp(litThreeQuarter, blendT).normalize();
    }

    const approachDist = Math.max(homeRadius * 5.0, 500);
    const finalWaypoint = homePos.clone().addScaledVector(camFromHome, approachDist);
    finalWaypoint.y += Math.max(homeRadius * 1.5, 180);

    // Ensure finalWaypoint stays clear of every other body
    for (const obs of obstacles) {
        if (obs.body === homeWorldObj) continue;
        const delta = new THREE.Vector3().subVectors(finalWaypoint, obs.body.realPosition);
        const d = delta.length();
        if (d < obs.safeR * 1.15) {
            if (d < 1e-4) delta.copy(UP);
            delta.normalize();
            finalWaypoint.copy(obs.body.realPosition).addScaledVector(delta, obs.safeR * 1.25);
        }
    }
    waypoints.push(finalWaypoint);

    // Push intermediate flyby point outside non-target bodies before segment checks
    if (flybyWaypoint) {
        for (const obs of obstacles) {
            const delta = new THREE.Vector3().subVectors(flybyWaypoint, obs.body.realPosition);
            const d = delta.length();
            if (d < obs.safeR * 1.15) {
                if (d < 1e-4) delta.copy(UP);
                delta.normalize();
                flybyWaypoint.copy(obs.body.realPosition).addScaledVector(delta, obs.safeR * 1.25);
            }
        }
    }

    // 4a. Pass 1: Straight-chord collision avoidance against ALL stars, planets & moons
    const MAX_INSERTIONS = 48;
    let insertions = 0;
    const line = new THREE.Line3();
    const closest = new THREE.Vector3();

    for (let i = 0; i < waypoints.length - 1 && insertions < MAX_INSERTIONS; i++) {
        const p1 = waypoints[i];
        const p2 = waypoints[i + 1];
        line.set(p1, p2);

        let worstObs = null;
        let worstPenetration = 0;
        for (const obs of obstacles) {
            line.closestPointToPoint(obs.body.realPosition, true, closest);
            const d = closest.distanceTo(obs.body.realPosition);
            const pen = (obs.safeR * 1.06) - d;
            if (pen > worstPenetration) {
                worstPenetration = pen;
                worstObs = obs;
            }
        }

        if (worstObs) {
            const divert = computeAvoidancePoint(worstObs.body.realPosition, p1, p2, worstObs.safeR, 1.52);
            if (divert.distanceTo(p1) > 100 && divert.distanceTo(p2) > 100) {
                waypoints.splice(i + 1, 0, divert);
                insertions++;
                i--; // Re-check newly formed [p1, divert] segment
            }
        }
    }

    // 4b. Pass 2: Iterative Centripetal Catmull-Rom Spline Clearance Refinement
    let spline = new THREE.CatmullRomCurve3(waypoints, false, 'centripetal');
    const SAMPLES = 240;

    for (let iter = 0; iter < 14; iter++) {
        spline = new THREE.CatmullRomCurve3(waypoints, false, 'centripetal');
        let worstT = -1;
        let worstPt = null;
        let worstObs = null;
        let worstPen = 0;

        for (let s = 0; s <= SAMPLES; s++) {
            const t = s / SAMPLES;
            const pt = spline.getPointAt(t);
            for (const obs of obstacles) {
                const d = pt.distanceTo(obs.body.realPosition);
                const pen = obs.safeR - d;
                if (pen > worstPen) {
                    worstPen = pen;
                    worstT = t;
                    worstPt = pt.clone();
                    worstObs = obs;
                }
            }
        }

        if (!worstObs || !worstPt) break;

        const segIdx = findSegmentIndexForT(waypoints, worstT);
        const pushDir = new THREE.Vector3().subVectors(worstPt, worstObs.body.realPosition);
        if (pushDir.lengthSq() < 1e-4) {
            const pA = waypoints[segIdx];
            const pB = waypoints[Math.min(segIdx + 1, waypoints.length - 1)];
            const fallbackDivert = computeAvoidancePoint(worstObs.body.realPosition, pA, pB, worstObs.safeR, 1.58);
            pushDir.subVectors(fallbackDivert, worstObs.body.realPosition);
        }
        pushDir.normalize().addScaledVector(UP, 0.35).normalize();
        const avoidPt = worstObs.body.realPosition.clone().addScaledVector(pushDir, worstObs.safeR * 1.58);

        // Nudge conflicting interior waypoint if the violation occurred right on top of one
        let fixedExisting = false;
        for (let k = 1; k < waypoints.length - 1; k++) {
            if (waypoints[k] !== flybyWaypoint && waypoints[k].distanceTo(worstObs.body.realPosition) < worstObs.safeR * 1.2) {
                waypoints[k].copy(avoidPt);
                fixedExisting = true;
            }
        }
        if (!fixedExisting) {
            waypoints.splice(segIdx + 1, 0, avoidPt);
        }
    }

    spline = new THREE.CatmullRomCurve3(waypoints, false, 'centripetal');
    const points = spline.getPoints(240);

    let flybyProgress = 0.5;
    if (flybyWaypoint) {
        let currentLen = 0;
        let totalLen = 0;
        let found = false;
        for (let i = 0; i < waypoints.length - 1; i++) {
            const segDist = waypoints[i].distanceTo(waypoints[i + 1]);
            if (!found) {
                currentLen += segDist;
                if (waypoints[i + 1] === flybyWaypoint) found = true;
            }
            totalLen += segDist;
        }
        flybyProgress = totalLen > 0 ? currentLen / totalLen : 0.5;
    }

    return {
        introStartPos,
        flybyObj: chosenFlyby,
        flybyWaypoint,
        waypoints,
        spline,
        points,
        flybyProgress
    };
}

export default {
    getBodySafeClearanceRadius,
    selectApproachFlybyBody,
    buildSafeSystemIntroPath
};
