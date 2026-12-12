import { Descendant } from "../characters/t13ne-descendants.js";
import { SizeAnnex } from "../mechanics/t13ne-knots.js";
import { VALID_TERRAIN_TYPES, lookupLocationSizeLabel, normalizeLocationData } from "../mechanics/T13AnnexRules.js";

export { VALID_TERRAIN_TYPES, normalizeLocationData };

/**
 * T13Location
 * A Location is a specialized Descendant (Incarna: Yonder) with a Size Master Annex,
 * Location Facet, Formation Incarna material, Terrain Type (Open/Closed/Confined),
 * Hitches, Wounds, Connections, and VTT scene definition.
 */
export class T13Location extends Descendant {
    constructor(codexLoader, data = {}) {
        const size = Math.max(0, Math.trunc(Number(data.size ?? data.masterAnnex?.size ?? data.masterAnnex?.boon ?? 10) || 10));
        const masterAnnex = data.masterAnnex || new SizeAnnex(codexLoader, {
            name: `${Array.isArray(data.name) ? data.name[0] : (data.name || 'Location')} Size`,
            size,
            tags: data.tags || { facets: ['Yonder'] }
        });

        super(codexLoader, {
            ...data,
            descendantType: 'Location',
            incarna: data.incarna ?? 'Yonder',
            masterAnnex
        });

        this.size = size;
        this.locationFacet = data.locationFacet || data.logicalDefinition?.type || 'Urban';
        this.locationType = data.locationType || (this.locationFacet === 'Zeal' ? 'Vehicle' : null);
        this.formationIncarna = data.formationIncarna || data.materialFacet || 'Burden';
        this.locationTier = data.locationTier || 'Location';
        this.terrainType = VALID_TERRAIN_TYPES.includes(data.terrainType)
            ? data.terrainType
            : (VALID_TERRAIN_TYPES.includes(data.logicalDefinition?.terrainType) ? data.logicalDefinition.terrainType : 'Closed');
        this.edges = Array.isArray(data.edges) ? [...data.edges] : [];
        this.connections = Array.isArray(data.connections) ? [...data.connections] : [];

        // Logical Definition (Specific T13 properties)
        this.logicalDefinition = data.logicalDefinition || {
            type: this.locationFacet,
            terrainType: this.terrainType,
            locationTier: this.locationTier,
            facets: data.tags?.facets || [this.incarna, this.formationIncarna],
            iching: data.iching || null
        };

        // Visual Definition (For T13Scene / VTT)
        this.sceneDefinition = data.sceneDefinition || {
            renderMode: data.renderMode || '3d', // '3d', '2d', 'dual'
            modelPath: data.modelPath || '',
            mapPath: data.mapPath || '',
            background: data.background || '',
            environment: data.environment || null
        };

        // Procedural Scripts
        this.proceduralScripts = data.proceduralScripts || [];
    }

    /**
     * Serializes the location for storage / session state.
     */
    serialize() {
        const base = typeof super.serialize === 'function' ? super.serialize() : {};
        return {
            ...base,
            id: this.id || null,
            name: this.name,
            description: this.description,
            descendantType: 'Location',
            incarna: this.incarna,
            size: this.size,
            sizeLabel: lookupLocationSizeLabel(this.size),
            locationFacet: this.locationFacet,
            locationType: this.locationType,
            formationIncarna: this.formationIncarna,
            locationTier: this.locationTier,
            terrainType: this.terrainType,
            mountSlots: this.mountSlots.map(s => ({ ...s })),
            descendants: this.descendants.map(d => (typeof d?.serialize === 'function' ? d.serialize() : d)),
            edges: this.edges,
            connections: this.connections,
            wounds: this.wounds,
            hitches: this.hitches,
            logicalDefinition: this.logicalDefinition,
            sceneDefinition: this.sceneDefinition,
            proceduralScripts: this.proceduralScripts
        };
    }
}
