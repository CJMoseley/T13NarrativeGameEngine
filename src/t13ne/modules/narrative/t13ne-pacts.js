import CodexLoader from "../codex/CodexLoader.js";
import Logger from "../../core/Logger.js";
import T13Boons from "../mechanics/t13ne-boon.js";

/**
 * Models a coordinated Crowd or Horde as a single Dominion Pact Descendant
 * with pooled Facet/Annex Boons (capped at 2 × Super-Value) and a Monster Pool.
 */
export class CrowdHordeEntity {
    constructor(id, name, members = [], dominionBoon = 10) {
        this.id = id;
        this.name = name;
        this.incarna = 'Dominion';
        this.members = Array.isArray(members) ? members : [];
        this.dominionBoon = dominionBoon;
        this.monsterPool = [];
        this.isScattered = false;
    }

    getPooledFacetBoon(facetName) {
        if (this.isScattered) return 0;
        const entries = this.members.map(m => ({
            boon: (m.facetBoons && m.facetBoons[facetName]) || 0,
            scale: m.scale || 0,
            count: m.count || 1
        }));
        return T13Boons.combineCooperativeValues(entries, { mode: 'horde' });
    }

    grow(cardsDrawn = []) {
        if (this.isScattered && this.members.length > 1) this.isScattered = false;
        this.monsterPool.push(...cardsDrawn);
        return this.monsterPool.length;
    }

    sufferSplitOrAttack(cardsToPlayCount = 1) {
        if (this.monsterPool.length === 0) {
            this.isScattered = true;
            return [];
        }
        const played = this.monsterPool.splice(0, cardsToPlayCount);
        if (this.monsterPool.length === 0) this.isScattered = true;
        return played;
    }

    getMultiTargetBonus() {
        return this.isScattered ? 0 : this.monsterPool.length;
    }

    getPerceptionBonus() {
        return this.isScattered ? 0 : Math.floor(this.monsterPool.length / 2);
    }
}

/**
 * Module for handling T13NE Pacts, including data loading and membership management.
 */
class T13NE_Pacts {
    constructor() {
        this.pactAnnexTypes = [];
        this.pactMemberships = [];
        this.initialized = false;
    }

    /**
     * Initializes the Pacts module by loading data from the codex.
     */
    async initialize() {
        if (this.initialized) return;
        try {
            this.pactAnnexTypes = await CodexLoader.getData('pactAnnexes');
            this.pactMemberships = await CodexLoader.getData('pactMemberships');
            this.initialized = true;
            Logger.message('T13NE_Pacts: Initialized successfully.');
        } catch (error) {
            Logger.error(`T13NE_Pacts: Initialization failed: ${error}`);
        }
    }

    /**
     * Returns all loaded pact annex types.
     * @returns {Array}
     */
    getPactAnnexTypes() {
        return this.pactAnnexTypes || [];
    }

    /**
     * Returns all loaded pact memberships.
     * @returns {Array}
     */
    getPactMemberships() {
        return this.pactMemberships || [];
    }

    /**
     * Retrieves a specific pact membership type by name.
     * @param {string} type - The membership type name (e.g., 'Belonging').
     * @returns {object|null}
     */
    getPactMembership(type) {
        if (!this.pactMemberships) return null;
        return this.pactMemberships.find(m => m.Type === type) || null;
    }

    /**
     * Retrieves a specific pact annex type by name.
     * @param {string} type - The pact type name (e.g., 'Guild').
     * @returns {object|null}
     */
    getPactType(type) {
        if (!this.pactAnnexTypes) return null;
        return this.pactAnnexTypes.find(p => p.Type === type) || null;
    }

    /**
     * Adds a character to a pact with a specific membership tier.
     * @param {object} character - The character object.
     * @param {object} pact - The pact object (Descendant).
     * @param {string} membershipType - The type of membership (e.g., 'Belonging').
     * @param {number} tier - The tier of membership.
     * @param {string} role - The role of the character in the pact.
     * @returns {boolean} True if successful.
     */
    joinPact(character, pact, membershipType = 'Belonging', tier = 0, role = '') {
        if (!character || !pact) {
            Logger.warn('T13NE_Pacts: Invalid character or pact for joinPact.');
            return false;
        }

        // Ensure character has pacts array
        if (!character.pacts) character.pacts = [];

        // Find membership data for validation or rules
        const membershipData = this.getPactMembership(membershipType);

        // Update character's pact record
        const charPactRecord = {
            pactId: pact.id || pact.name,
            membership: membershipType,
            tier: tier,
            role: role,
            joinedAt: Date.now()
        };

        const existingIdx = character.pacts.findIndex(p => p.pactId === (pact.id || pact.name));
        if (existingIdx !== -1) {
            character.pacts[existingIdx] = charPactRecord;
        } else {
            character.pacts.push(charPactRecord);
        }

        // Update Pact entity's PactAnnex
        if (pact.masterAnnex && pact.masterAnnex.annexType === 'Pact') {
            pact.masterAnnex.addMember(character.id || character.name, membershipType, tier, role);
        }

        Logger.message(`T13NE_Pacts: ${character.name} joined ${pact.name} as ${membershipType} (Tier ${tier}).`);
        return true;
    }
}

export default new T13NE_Pacts();






