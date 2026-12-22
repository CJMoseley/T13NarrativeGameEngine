/**
 * @module Modules/Systems/Ordeals/T13PsychosocialStateMachine
 * @description Executes Psychosocial Action Spaces as live character behavioral state machines.
 * Supports shared Species spaces with independent per-character occupancy, Role/Mentor separate
 * spaces linked via Bridge Nodes, shortest-path push/pull transitions, and rule-setting gating.
 */

import { isRuleEnabled } from '../../mechanics/T13RuleSettings.js';
import T13Boons from '../../mechanics/t13ne-boon.js';

/**
 * Implements the 9 canonical traversal difficulty formulas from PsychosocialDifficulties.json.
 */
export function calculatePsychosocialMoveDifficulty(mode, stance, spaceStats = {}, ownerStats = {}) {
    const draw = spaceStats.draw || 1;
    const score = spaceStats.score || 4;
    const boon = spaceStats.boon || 13;
    const zeal = ownerStats.zealDraw || 1;
    const rook = ownerStats.rookDraw || 1;
    const wyrd = ownerStats.wyrdBoon || 13;
    const yonder = ownerStats.yonderBoon || 13;
    const incarna = ownerStats.incarnaBoon || 13;

    if (mode === 'Border Crossing') {
        if (stance === 'Assisted') return Math.max(1, draw - zeal);
        if (stance === 'Opposed') return score + rook;
        return score;
    }
    if (mode === 'Line Transit') {
        if (stance === 'Assisted') return Math.max(1, draw);
        if (stance === 'Opposed') return score + T13Boons.getBoonValue(wyrd);
        return score + draw;
    }
    if (mode === 'Space Traversal') {
        if (stance === 'Assisted') return Math.max(1, score - zeal);
        if (stance === 'Opposed') return boon + T13Boons.getBoonValue(incarna);
        return boon + yonder;
    }
    return score;
}

export function evaluateSocialDispositionStress(character = {}, nodeId = '', { ticksInNode = 0 } = {}) {
    const disposition = String(character?.disposition || character?.socialDisposition || '').toLowerCase();
    const node = String(nodeId || '').toLowerCase();
    const ticks = Number(ticksInNode) || 0;
    if (ticks < 2) {
        return { stressDelta: 0, disposition, nodeId: node, ticksInNode: ticks };
    }
    if (disposition === 'extrovert') {
        if (node === 'socializing') return { stressDelta: -1, disposition, nodeId: node, ticksInNode: ticks };
        if (node === 'considering') return { stressDelta: 1, disposition, nodeId: node, ticksInNode: ticks };
    }
    if (disposition === 'introvert') {
        if (node === 'considering') return { stressDelta: -1, disposition, nodeId: node, ticksInNode: ticks };
        if (node === 'socializing') return { stressDelta: 1, disposition, nodeId: node, ticksInNode: ticks };
    }
    return { stressDelta: 0, disposition, nodeId: node, ticksInNode: ticks };
}

export class PsychosocialStateMachine {
    constructor() {
        this.spaces = new Map(); // spaceId -> PsychosocialSpace
        this.bridges = new Map(); // bridgeId -> Bridge spec
        this.characterBindings = new Map(); // characterId -> { homeSpaceId, currentSpaceId, currentNodeId, attachedBridges: [], history: [] }
    }

    registerSpace(space) {
        if (!space || !space.id) {
            throw new TypeError('PsychosocialStateMachine.registerSpace requires a valid PsychosocialSpace with id.');
        }
        this.spaces.set(space.id, space);
        return space;
    }

    connectSpacesViaBridge({
        id = null,
        name = null,
        bridgeKind = 'role', // 'role' | 'mentor' | 'pact' | 'custom'
        fromSpaceId,
        fromNodeId = null,
        toSpaceId,
        toNodeId = null,
        bidirectional = true,
        traversalCost = 1,
        triggerTags = []
    } = {}) {
        const fromSpace = this.spaces.get(fromSpaceId);
        const toSpace = this.spaces.get(toSpaceId);
        if (!fromSpace || !toSpace) {
            return { ok: false, error: 'SPACE_NOT_REGISTERED' };
        }

        const resolvedFromNode = fromNodeId || fromSpace.defaultNodeId || Array.from(fromSpace.states.keys())[0];
        const resolvedToNode = toNodeId || toSpace.defaultNodeId || Array.from(toSpace.states.keys())[0];
        const bridgeId = id || `bridge_${bridgeKind}_${fromSpaceId}_to_${toSpaceId}`;

        const forwardBridge = fromSpace.addBridgeNode({
            id: bridgeId,
            name: name || `${bridgeKind} bridge -> ${toSpace.name}`,
            bridgeKind,
            fromNodeId: resolvedFromNode,
            toSpaceId,
            toNodeId: resolvedToNode,
            bidirectional,
            traversalCost,
            triggerTags
        });

        let reverseBridge = null;
        if (bidirectional) {
            reverseBridge = toSpace.addBridgeNode({
                id: `${bridgeId}_return`,
                name: `${bridgeKind} return -> ${fromSpace.name}`,
                bridgeKind,
                fromNodeId: resolvedToNode,
                toSpaceId: fromSpaceId,
                toNodeId: resolvedFromNode,
                bidirectional: false,
                traversalCost,
                triggerTags: [...(triggerTags || []), 'return_baseline']
            });
        }

        this.bridges.set(bridgeId, forwardBridge);
        if (reverseBridge) this.bridges.set(reverseBridge.id, reverseBridge);

        return { ok: true, bridge: forwardBridge, reverseBridge };
    }

    placeCharacter(characterId, spaceId, initialNodeId = null, { attachedBridges = [] } = {}) {
        const space = this.spaces.get(spaceId);
        if (!space) return { ok: false, error: 'SPACE_NOT_REGISTERED' };
        const nodeId = initialNodeId || space.defaultNodeId || Array.from(space.states.keys())[0];
        if (!nodeId || !space.states.has(nodeId)) {
            return { ok: false, error: 'INVALID_INITIAL_NODE' };
        }

        space.moveToState({ id: characterId, name: characterId }, nodeId);
        const stateObj = space.states.get(nodeId);
        const record = {
            characterId,
            homeSpaceId: spaceId,
            homeNodeId: nodeId,
            currentSpaceId: spaceId,
            currentNodeId: nodeId,
            momentum: 0,
            currentDirection: null,
            isNodeLockedByDefence: false,
            attachedBridges: [...attachedBridges],
            history: [{ spaceId, nodeId, reason: 'placed' }],
            lastBias: stateObj?.behavioralBias || {}
        };
        this.characterBindings.set(characterId, record);
        return { ok: true, state: this.getCharacterState(characterId) };
    }

    attachBridgeToCharacter(characterId, bridgeId) {
        const rec = this.characterBindings.get(characterId);
        if (!rec) return false;
        if (!rec.attachedBridges.includes(bridgeId)) {
            rec.attachedBridges.push(bridgeId);
        }
        return true;
    }

    /**
     * Finds shortest path inside one space from startNodeId to targetNodeId using BFS.
     */
    _findShortestStep(space, startNodeId, targetNodeId) {
        if (startNodeId === targetNodeId) return startNodeId;
        const queue = [[startNodeId]];
        const visited = new Set([startNodeId]);
        while (queue.length > 0) {
            const path = queue.shift();
            const curr = path[path.length - 1];
            for (const next of space.getAdjacentNodes(curr)) {
                if (next === targetNodeId) {
                    return path.length >= 1 ? (path[1] || next) : next;
                }
                if (!visited.has(next)) {
                    visited.add(next);
                    queue.push([...path, next]);
                }
            }
        }
        return null;
    }

    applyStimulus(characterId, {
        type = 'pull',
        targetNodeId = null,
        targetSpaceId = null,
        intensity = 1,
        direction = null,
        tags = [],
        ruleSettings = null,
        propagateContagion = true,
        _isContagion = false
    } = {}) {
        const rec = this.characterBindings.get(characterId);
        if (!rec) return { ok: false, moved: false, error: 'CHARACTER_NOT_PLACED' };

        if (!isRuleEnabled(ruleSettings, 'psychosocialStateMachines')) {
            return {
                ok: true,
                disabled: true,
                moved: false,
                fromSpaceId: rec.currentSpaceId,
                fromNodeId: rec.currentNodeId,
                toSpaceId: rec.currentSpaceId,
                toNodeId: rec.currentNodeId,
                behavioralIntent: { dialogueTone: 'neutral', aggression: 0.5, cooperationBias: 0.5, defensiveBias: 0.5, stressDelta: 0 }
            };
        }

        const fromSpaceId = rec.currentSpaceId;
        const fromNodeId = rec.currentNodeId;
        const currentSpace = this.spaces.get(fromSpaceId);
        let effectiveIntensity = Number(intensity || 1);
        const stimDirection = direction || type;

        if (rec.isNodeLockedByDefence || currentSpace?.states.get(fromNodeId)?.isLockedOut) {
            effectiveIntensity *= 0.5;
        }

        if (rec.momentum > 0 && rec.currentDirection && stimDirection !== rec.currentDirection) {
            if (effectiveIntensity < rec.momentum) {
                rec.momentum -= effectiveIntensity;
                return {
                    ok: true,
                    moved: false,
                    resistedByMomentum: true,
                    momentum: rec.momentum,
                    fromSpaceId,
                    fromNodeId,
                    toSpaceId: rec.currentSpaceId,
                    toNodeId: rec.currentNodeId,
                    crossedBridge: null,
                    behavioralIntent: { ...rec.lastBias }
                };
            }
            effectiveIntensity -= rec.momentum;
            rec.momentum = 0;
        }

        let crossedBridge = null;

        // 1. Check cross-space bridge traversal (if targetSpaceId requested OR triggerTag matches an attached Role/Mentor bridge)
        const bridgesEnabled = isRuleEnabled(ruleSettings, 'psychosocialBridges');
        if (bridgesEnabled) {
            const candidateBridges = [];
            for (const bridge of this.bridges.values()) {
                if (bridge.fromSpaceId !== fromSpaceId) continue;
                const isAttached = rec.attachedBridges.length === 0
                    || rec.attachedBridges.includes(bridge.id)
                    || (bridge.id.endsWith('_return') && rec.attachedBridges.includes(bridge.id.replace(/_return$/, '')));
                if (!isAttached) continue;
                const targetMatch = targetSpaceId && bridge.toSpaceId === targetSpaceId;
                const tagMatch = Array.isArray(tags) && tags.some(t => (bridge.triggerTags || []).includes(t));
                if (targetMatch || tagMatch) {
                    candidateBridges.push(bridge);
                }
            }

            if (candidateBridges.length > 0 && effectiveIntensity >= candidateBridges[0].traversalCost) {
                const chosen = candidateBridges[0];
                const destSpace = this.spaces.get(chosen.toSpaceId);
                const destNodeId = (targetNodeId && destSpace?.states.has(targetNodeId))
                    ? targetNodeId
                    : chosen.toNodeId;
                if (destSpace && destSpace.states.has(destNodeId)) {
                    destSpace.moveToState({ id: characterId, name: characterId }, destNodeId);
                    rec.currentSpaceId = destSpace.id;
                    rec.currentNodeId = destNodeId;
                    crossedBridge = chosen;
                }
            }
        }

        // 2. Intra-space step or push/pull transition if we didn't jump across a bridge
        if (!crossedBridge && currentSpace) {
            let nextNodeId = fromNodeId;
            if (targetNodeId && currentSpace.states.has(targetNodeId)) {
                const stepsAllowed = Math.max(1, Math.trunc(effectiveIntensity || 1));
                let cursor = fromNodeId;
                for (let s = 0; s < stepsAllowed; s++) {
                    const hop = this._findShortestStep(currentSpace, cursor, targetNodeId);
                    if (!hop || hop === cursor) break;
                    // Skip virtual bridge nodes during internal step unless targeting them explicitly
                    if (currentSpace.states.get(hop)?.isBridgeNode && hop !== targetNodeId) {
                        break;
                    }
                    cursor = hop;
                    if (cursor === targetNodeId) break;
                }
                nextNodeId = cursor;
            } else if (type === 'push') {
                const adj = currentSpace.getAdjacentNodes(fromNodeId).filter(id => !currentSpace.states.get(id)?.isBridgeNode);
                if (adj.length > 0) nextNodeId = adj[0];
            }

            if (nextNodeId !== fromNodeId) {
                currentSpace.moveToState({ id: characterId, name: characterId }, nextNodeId);
                rec.currentNodeId = nextNodeId;
            }
        }

        const activeSpace = this.spaces.get(rec.currentSpaceId);
        const activeNode = activeSpace?.states.get(rec.currentNodeId);
        const moved = rec.currentSpaceId !== fromSpaceId || rec.currentNodeId !== fromNodeId;
        if (moved) {
            rec.momentum += 1;
            rec.ticksInNode = 1;
            rec.currentDirection = stimDirection;
            rec.history.push({
                spaceId: rec.currentSpaceId,
                nodeId: rec.currentNodeId,
                reason: type,
                bridgeId: crossedBridge?.id || null
            });
        } else {
            rec.ticksInNode = (rec.ticksInNode || 0) + 1;
        }

        const dispositionEval = evaluateSocialDispositionStress(
            arguments[1]?.character || { disposition: arguments[1]?.disposition },
            rec.currentNodeId,
            { ticksInNode: rec.ticksInNode }
        );
        const baseStressDelta = type === 'stress' || type === 'psych_throw' ? Math.max(1, Math.round(effectiveIntensity)) : 0;

        const bias = activeNode?.behavioralBias || {};
        const behavioralIntent = {
            dialogueTone: bias.dialogueTone || 'steady',
            aggression: bias.aggression ?? 0.5,
            cooperationBias: bias.cooperationBias ?? 0.5,
            defensiveBias: bias.defensiveBias ?? 0.5,
            stressDelta: baseStressDelta + dispositionEval.stressDelta,
            dispositionStressDelta: dispositionEval.stressDelta
        };
        rec.lastBias = behavioralIntent;

        // 3. Co-occupancy emotional contagion
        if (!_isContagion && propagateContagion && effectiveIntensity > 0) {
            const coOccupants = this.getOccupantsInSpace(rec.currentSpaceId);
            for (const occ of coOccupants) {
                if (occ.characterId !== characterId) {
                    this.applyStimulus(occ.characterId, {
                        type,
                        targetNodeId: rec.currentNodeId,
                        intensity: effectiveIntensity * 0.3,
                        direction: stimDirection,
                        ruleSettings,
                        propagateContagion: false,
                        _isContagion: true
                    });
                }
            }
        }

        return {
            ok: true,
            moved,
            momentum: rec.momentum,
            fromSpaceId,
            fromNodeId,
            toSpaceId: rec.currentSpaceId,
            toNodeId: rec.currentNodeId,
            crossedBridge,
            behavioralIntent
        };
    }

    getCharacterState(characterId) {
        const rec = this.characterBindings.get(characterId);
        if (!rec) return null;
        const space = this.spaces.get(rec.currentSpaceId);
        const node = space?.states.get(rec.currentNodeId);
        return {
            characterId: rec.characterId,
            homeSpaceId: rec.homeSpaceId,
            currentSpaceId: rec.currentSpaceId,
            currentSpaceName: space?.name || null,
            currentNodeId: rec.currentNodeId,
            currentNodeName: node?.name || null,
            complexity: space?.complexity || null,
            momentum: rec.momentum || 0,
            currentDirection: rec.currentDirection || null,
            attachedBridges: [...rec.attachedBridges],
            behavioralIntent: { ...rec.lastBias },
            historyLength: rec.history.length
        };
    }

    getOccupantsInSpace(spaceId) {
        const out = [];
        for (const [charId, rec] of this.characterBindings.entries()) {
            if (rec.currentSpaceId === spaceId) {
                out.push({ characterId: charId, nodeId: rec.currentNodeId });
            }
        }
        return out;
    }
}
