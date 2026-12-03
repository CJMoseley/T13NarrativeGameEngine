/**
 * @module Modules/Systems/Ordeals/T13PsychosocialStateMachine
 * @description Executes Psychosocial Action Spaces as live character behavioral state machines.
 * Supports shared Species spaces with independent per-character occupancy, Role/Mentor separate
 * spaces linked via Bridge Nodes, shortest-path push/pull transitions, and rule-setting gating.
 */

import { isRuleEnabled } from '../../mechanics/T13RuleSettings.js';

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
        tags = [],
        ruleSettings = null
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
                behavioralIntent: { dialogueTone: 'neutral', racingAggression: 0.5, cooperationBias: 0.5, defensiveBias: 0.5, stressDelta: 0 }
            };
        }

        const fromSpaceId = rec.currentSpaceId;
        const fromNodeId = rec.currentNodeId;
        const currentSpace = this.spaces.get(fromSpaceId);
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

            if (candidateBridges.length > 0 && Number(intensity) >= candidateBridges[0].traversalCost) {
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
                const stepsAllowed = Math.max(1, Math.trunc(Number(intensity) || 1));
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
            rec.history.push({
                spaceId: rec.currentSpaceId,
                nodeId: rec.currentNodeId,
                reason: type,
                bridgeId: crossedBridge?.id || null
            });
        }

        const bias = activeNode?.behavioralBias || {};
        const behavioralIntent = {
            dialogueTone: bias.dialogueTone || 'steady',
            racingAggression: bias.racingAggression ?? 0.5,
            cooperationBias: bias.cooperationBias ?? 0.5,
            defensiveBias: bias.defensiveBias ?? 0.5,
            stressDelta: type === 'stress' || type === 'psych_throw' ? Math.max(1, Math.round(intensity)) : 0
        };
        rec.lastBias = behavioralIntent;

        return {
            ok: true,
            moved,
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
