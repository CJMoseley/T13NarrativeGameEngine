import Logger from '../../core/Logger.js';

/**
 * TerritoryManager
 * Manages 3D volume territories and layers of influence in the galaxy.
 */
export class TerritoryManager {
    constructor() {
        this.reset();
    }

    /**
     * Resets the territory layers to their default state.
     */
    reset() {
        this.layers = {
            POLITICAL: [],
            CORPORATE: [],
            ECONOMIC: [],
            RACING: []
        };
    }

    /**
     * Adds a territory to a specific layer.
     * @param {string} layer - POLITICAL, CORPORATE, ECONOMIC, RACING
     * @param {object} faction - The faction/corp object
     * @param {object} center - Center of territory {x, y, z}
     * @param {number} radius - Radius of influence
     */
    addTerritory(layer, faction, center, radius) {
        if (!this.layers[layer]) {
            this.layers[layer] = [];
        }
        this.layers[layer].push({
            faction,
            center: { x: Number(center?.x) || 0, y: Number(center?.y) || 0, z: Number(center?.z) || 0 },
            radius: Math.max(1, Number(radius) || 100),
            id: faction?.id || faction?.name
        });
    }

    /**
     * Returns all overlapping territories at a given coordinate per layer, sorted by pressure descending.
     */
    getAllInfluencesAt(x, y, z = 0) {
        const result = {};
        const px = Number(x) || 0;
        const py = Number(y) || 0;
        const pz = Number(z) || 0;

        for (const [layerName, territories] of Object.entries(this.layers)) {
            const hits = [];
            for (const t of territories) {
                const dx = px - t.center.x;
                const dy = py - t.center.y;
                const dz = pz - t.center.z;
                const distSq = dx * dx + dy * dy + dz * dz;
                const radiusSq = t.radius * t.radius;
                if (distSq <= radiusSq) {
                    const pressure = 1 - (Math.sqrt(distSq) / t.radius);
                    hits.push({ faction: t.faction, pressure, distance: Math.sqrt(distSq), radius: t.radius });
                }
            }
            hits.sort((a, b) => b.pressure - a.pressure);
            result[layerName] = hits;
        }
        return result;
    }

    /**
     * Returns the dominant factions at a given coordinate across all layers.
     * @param {number} x
     * @param {number} y
     * @param {number} z
     * @returns {object} Map of layer to faction
     */
    getInfluenceAt(x, y, z = 0) {
        const all = this.getAllInfluencesAt(x, y, z);
        const influence = {};
        for (const [layerName, hits] of Object.entries(all)) {
            influence[layerName] = hits.length > 0 ? hits[0].faction : null;
        }
        return influence;
    }

    /**
     * Spreads a territory based on a "plot" or growth event.
     */
    expandTerritory(layer, factionId, amount) {
        const territory = this.layers[layer]?.find(t => t.id === factionId);
        if (territory) {
            territory.radius += amount;
        }
    }

    /**
     * Serializes layers for storage.
     */
    serialize() {
        return this.layers;
    }

    /**
     * Deserializes layers from storage.
     */
    deserialize(data) {
        if (data) this.layers = data;
    }
}

export default new TerritoryManager();
