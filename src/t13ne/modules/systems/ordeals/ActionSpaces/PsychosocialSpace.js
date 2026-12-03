import { ActionSpace } from './ActionSpace.js';

/**
 * Represents a Canonical T13 Psychosocial Action Space.
 * Supports shared multi-occupant tracking, Class 1-4 psychosocial topologies,
 * Empathic Maps of varying complexities, and Role / Mentor Bridge Nodes that
 * connect separate Psychosocial Spaces into a unified character state machine.
 */
export class PsychosocialSpace extends ActionSpace {
    constructor(config = {}) {
        super(config);
        this.id = config.id || `psy_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
        this.name = config.name || 'Psychosocial Space';
        this.type = 'Psychosocial';
        this.subType = config.subType || 'Private'; // Private, Clique, Underworld, Mercurial
        this.spaceClass = config.spaceClass || this.subType;
        this.complexity = config.complexity || 'triangular_basic';
        this.owner = config.owner || null; // Character ID or Species ID (when shared)
        this.sharedSpeciesId = config.sharedSpeciesId || null;
        this.eidolon = config.eidolon || null; // Genius Loci of the space
        this.defaultNodeId = config.defaultNodeId || null;

        // Graph structure for psychosocial states
        this.states = new Map(); // id -> State Object
        this.links = []; // Array of { from, to, type, color, lineStyle, strength, bidirectional }
        this.bridges = new Map(); // bridgeId -> Bridge Node definition connecting spaces
        this.occupants = new Map(); // characterId -> { nodeId, enteredAt, history, momentum }
    }

    /**
     * Adds a psychosocial state (node) to the space.
     * @param {object} state - { id, name, description, facets: [], position: {x,y,z}, isBridgeNode, behavioralBias }
     */
    addState(state) {
        if (!state.id) state.id = state.name.replace(/\s+/g, '_').toLowerCase();
        const normalized = {
            ...state,
            facets: Array.isArray(state.facets) ? [...state.facets] : [],
            isBridgeNode: Boolean(state.isBridgeNode),
            behavioralBias: state.behavioralBias || {}
        };
        this.states.set(normalized.id, normalized);
        if (!this.defaultNodeId && !normalized.isBridgeNode) {
            this.defaultNodeId = normalized.id;
        }

        this.addEntity({
            id: normalized.id,
            name: normalized.name,
            type: normalized.isBridgeNode ? 'PsychosocialBridgeNode' : 'PsychosocialState',
            description: normalized.description,
            facets: normalized.facets
        }, normalized.position || { x: 0, y: 0, z: 0 });
        return normalized;
    }

    /**
     * Connects two states inside this space.
     */
    connectStates(fromId, toId, type = 'Association', strength = 1, {
        bidirectional = true,
        color = 'Yellow',
        lineStyle = 'solid'
    } = {}) {
        const edge = { from: fromId, to: toId, type, strength, bidirectional, color, lineStyle };
        this.links.push(edge);
        return edge;
    }

    /**
     * Registers a Bridge Node in this space linking out to another Psychosocial Space
     * (e.g., linking a shared Species space to a Role or Mentor Psychosocial Space).
     */
    addBridgeNode({
        id,
        name,
        bridgeKind = 'role', // 'role' | 'mentor' | 'pact' | 'custom'
        fromNodeId,
        toSpaceId,
        toNodeId,
        bidirectional = true,
        traversalCost = 1,
        triggerTags = []
    } = {}) {
        const bridgeId = id || `bridge_${bridgeKind}_${this.id}_${toSpaceId}`;
        const bridgeSpec = {
            id: bridgeId,
            name: name || `${bridgeKind.toUpperCase()} Bridge -> ${toSpaceId}`,
            bridgeKind,
            fromSpaceId: this.id,
            fromNodeId: fromNodeId || this.defaultNodeId,
            toSpaceId,
            toNodeId,
            bidirectional: Boolean(bidirectional),
            traversalCost: Math.max(0, Number(traversalCost) || 0),
            triggerTags: Array.isArray(triggerTags) ? [...triggerTags] : []
        };
        this.bridges.set(bridgeId, bridgeSpec);
        if (bridgeSpec.fromNodeId && !this.states.has(bridgeId)) {
            this.addState({
                id: bridgeId,
                name: bridgeSpec.name,
                description: `Bridge node (${bridgeKind}) linking to space ${toSpaceId}`,
                isBridgeNode: true,
                bridgeMeta: bridgeSpec,
                position: { x: 0, y: 0, z: 2 }
            });
            this.connectStates(bridgeSpec.fromNodeId, bridgeId, `Bridge:${bridgeKind}`, 1, {
                bidirectional: true,
                color: 'Blue',
                lineStyle: 'dashed'
            });
        }
        return bridgeSpec;
    }

    getAdjacentNodes(nodeId) {
        const adj = new Set();
        for (const edge of this.links) {
            if (edge.from === nodeId) adj.add(edge.to);
            if (edge.bidirectional !== false && edge.to === nodeId) adj.add(edge.from);
        }
        return Array.from(adj);
    }

    getBridgesFrom(nodeId = null) {
        const list = Array.from(this.bridges.values());
        if (!nodeId) return list;
        return list.filter(b => b.fromNodeId === nodeId || b.id === nodeId);
    }

    /**
     * Moves or places an entity (character or inner self) at a specific state without clobbering other occupants.
     */
    moveToState(entity, stateId) {
        const state = this.states.get(stateId);
        if (!state || !entity) return false;
        const entityId = typeof entity === 'string' ? entity : (entity.id || entity.name);
        const pos = this.getPosition({ id: stateId });
        if (pos && typeof entity === 'object') {
            this.addEntity(entity, pos);
        }
        const prev = this.occupants.get(entityId);
        const history = prev?.history ? [...prev.history.slice(-11), stateId] : [stateId];
        this.occupants.set(entityId, {
            nodeId: stateId,
            enteredAt: Date.now(),
            history,
            momentum: prev?.momentum || 0
        });
        return true;
    }

    getOccupantState(characterId) {
        return this.occupants.get(characterId) || null;
    }
}
