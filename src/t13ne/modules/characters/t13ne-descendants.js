import { SuperKnot } from "../mechanics/t13ne-knots.js";
import cardsCatalogData from "../../data/cards/cards.json" with { type: 'json' };
import T13SwayAccount from '../mechanics/T13SwayAccount.js';
import T13NE from '../../T13NE.js';
import T13Dice from '../mechanics/t13ne-dice.js';
import Logger from "../../core/Logger.js";

let _cachedCardsCatalog = null;

function loadCardsCatalog() {
    if (_cachedCardsCatalog) return _cachedCardsCatalog;
    _cachedCardsCatalog = Array.isArray(cardsCatalogData) ? cardsCatalogData : (cardsCatalogData?.cards || []);
    return _cachedCardsCatalog;
}

function findCardInCatalog(name) {
    if (typeof name !== 'string' || !name.trim()) return null;
    const needle = name.trim().toLowerCase();
    const cards = loadCardsCatalog();
    return cards.find(c => {
        if (!c) return false;
        if (c.Yarn?.Yarn_Name && c.Yarn.Yarn_Name.toLowerCase() === needle) return true;
        if (c.Card && String(c.Card).toLowerCase() === needle) return true;
        if (c.Card_Corner && String(c.Card_Corner).toLowerCase() === needle) return true;
        return false;
    }) || null;
}

function cloneSignificator(sig) {
    if (!sig || typeof sig !== 'object') return null;
    return {
        ...sig,
        significator: sig.significator && typeof sig.significator === 'object'
            ? { ...sig.significator }
            : null
    };
}

function normalizeSignificator(cardOrSpec) {
    if (cardOrSpec === null || cardOrSpec === undefined) return null;

    if (typeof cardOrSpec === 'string') {
        const card = findCardInCatalog(cardOrSpec);
        if (!card) {
            return {
                card: null,
                suit: null,
                iconSuit: null,
                cardCorner: null,
                yarnName: cardOrSpec.trim(),
                significator: {}
            };
        }
        return normalizeSignificator(card);
    }

    if (typeof cardOrSpec === 'object') {
        if (cardOrSpec.Yarn && cardOrSpec.Yarn.Significator) {
            return {
                card: cardOrSpec.Card ?? null,
                suit: cardOrSpec.Suit ?? null,
                iconSuit: cardOrSpec.IconSuit ?? null,
                cardCorner: cardOrSpec.Card_Corner ?? null,
                yarnName: cardOrSpec.Yarn.Yarn_Name ?? null,
                significator: { ...cardOrSpec.Yarn.Significator }
            };
        }

        if ('significator' in cardOrSpec && typeof cardOrSpec.significator === 'object') {
            return cloneSignificator(cardOrSpec);
        }

        return {
            card: cardOrSpec.card ?? null,
            suit: cardOrSpec.suit ?? null,
            iconSuit: cardOrSpec.iconSuit ?? null,
            cardCorner: cardOrSpec.cardCorner ?? null,
            yarnName: cardOrSpec.yarnName ?? null,
            significator: { ...cardOrSpec }
        };
    }

    return null;
}

/**
 * Represents a Descendant in the T13NE system (Items, Locations, Connections, etc.).
 * Extends SuperKnot to allow for complex knotwork associations.
 */
export class Descendant extends SuperKnot {
    constructor(codexLoader, data) {
        super(codexLoader, data);
        this.descendantType = data.descendantType || 'Item'; // Item, Location, Connection, etc.
        this.incarna = data.incarna ?? null;
        this.locationType = data.locationType || null; // Specifics for Location descendants
        this.wounds = data.wounds || []; // Ensure wounds are loaded or initialized
        this.traumas = data.traumas || []; // Ensure traumas are loaded or initialized

        // Descendants can hold Sway (e.g. Wallets, Batteries, Places of Power)
        this.swayAccount = new T13SwayAccount(data.sway || {});

        // Ownership and State
        this.equipped = data.equipped || false;
        this.wielder = data.wielder || null; // The Character or Entity wielding this

        // Composite / Nested Descendant State
        this.parentDescendantId = data.parentDescendantId ?? null;
        this.mountedSlotId = data.mountedSlotId ?? null;
        this.mountedZone = data.mountedZone ?? null;
        this.mountSlots = Array.isArray(data.mountSlots) ? data.mountSlots.map(s => ({ ...s })) : [];
        this.significator = data.significator ? normalizeSignificator(data.significator) : null;
    }

    setSignificator(cardOrSpec) {
        this.significator = normalizeSignificator(cardOrSpec);
        return this.getSignificator();
    }

    getSignificator() {
        return cloneSignificator(this.significator);
    }

    clearSignificator() {
        this.significator = null;
        return null;
    }

    mountDescendant(child, { slotId = null, zone = null } = {}) {
        if (!child) throw new Error('Descendant.mountDescendant: child is required.');
        if (child === this || (child.id && this.id && String(child.id) === String(this.id))) {
            throw new Error('Descendant.mountDescendant: cannot mount a Descendant into itself.');
        }
        if (slotId !== null && slotId !== undefined) {
            const occupied = this.descendants.find(d => String(d.mountedSlotId) === String(slotId));
            if (occupied) {
                throw new Error(`Descendant.mountDescendant: slot '${slotId}' is already occupied.`);
            }
            child.mountedSlotId = String(slotId);
        }
        if (zone !== null && zone !== undefined) {
            child.mountedZone = String(zone);
        }
        this.addDescendant(child);
        return child;
    }

    unmountDescendant(childIdOrSlotId) {
        return this.removeDescendant(childIdOrSlotId);
    }

    replaceDescendant(slotId, newChild, options = {}) {
        const previousChild = this.removeDescendant(slotId);
        const mountedChild = this.mountDescendant(newChild, { ...options, slotId });
        return { previousChild, mountedChild };
    }

    getMountedDescendants() {
        return [...this.descendants];
    }

    serialize() {
        return {
            id: this.id || null,
            name: this.name,
            description: this.description,
            descendantType: this.descendantType,
            incarna: this.incarna,
            locationType: this.locationType,
            parentDescendantId: this.parentDescendantId,
            mountedSlotId: this.mountedSlotId,
            mountedZone: this.mountedZone,
            mountSlots: this.mountSlots.map(s => ({ ...s })),
            wounds: Array.isArray(this.wounds) ? [...this.wounds] : [],
            traumas: Array.isArray(this.traumas) ? [...this.traumas] : [],
            hitches: Array.isArray(this.hitches) ? [...this.hitches] : [],
            equipped: this.equipped,
            wielder: this.wielder,
            significator: this.getSignificator(),
            descendants: this.descendants.map(d => (typeof d?.serialize === 'function' ? d.serialize() : d))
        };
    }

    /**
     * Checks if the descendant is a Location.
     * @returns {boolean}
     */
    isLocation() {
        return this.descendantType === 'Location' || (this.masterAnnex && this.masterAnnex.annexType === 'Size');
    }

    /**
     * Checks if the descendant is a Pact (Group).
     * @returns {boolean}
     */
    isPact() {
        return this.descendantType === 'Pact' || (this.masterAnnex && this.masterAnnex.annexType === 'Pact');
    }

    /**
     * Factory method to generate a random Descendant.
     * @param {CodexLoader} codexLoader 
     * @param {object} options 
     */
    static async generate(codexLoader, options = {}) {
        const funcName = 'Descendant.generate';
        Logger.start(funcName, options);
        const type = options.descendantType || 'Item';
        const Facets = T13NE.getModule('Facets');
        if (!Facets) throw new Error('Descendant.generate: Facets module is required.');
        let facet;
        if (options.incarna !== undefined && options.incarna !== null) {
            let identifier = options.incarna;
            if (typeof identifier === 'string' && /^\d+$/.test(identifier)) identifier = Number(identifier);
            if (typeof identifier !== 'string' && typeof identifier !== 'number') {
                throw new Error('Descendant.generate: Incarna must identify a Facet.');
            }
            facet = await Facets.getFacet(identifier);
            if (!facet) throw new Error(`Descendant.generate: Unknown Incarna Facet '${options.incarna}'.`);
        } else {
            const facetsArr = await Facets.getFacetsArr();
            if (!facetsArr.length) throw new Error('Descendant.generate: No Facets are available.');
            facet = facetsArr[T13Dice.RNG(0, facetsArr.length - 1)];
        }
        const NameGenerator = T13NE.getModule('NameGenerator');
        const AnnexFactory = T13NE.getModule('AnnexFactory');

        let nameInput = options.name;
        if (!nameInput && NameGenerator) {
            nameInput = await NameGenerator.generate({ type: 'Descendant', subtype: type, facet: facet.FacetName }, Date.now());
        }

        if (!nameInput) nameInput = [`Random ${facet.FacetName} ${type}`, `Random ${facet.FacetName} ${type}`, ''];
        const displayName = Array.isArray(nameInput) ? nameInput[0] : nameInput;
        Logger.message(`${funcName}: Generated Name: ${displayName}`);

        const data = {
            name: nameInput,
            description: `A procedurally generated ${type} related to ${facet.FacetName}.`,
            descendantType: type,
            tags: { facets: [facet.FacetName] },
            ...options,
            incarna: facet.FacetName
        };

        Logger.message(`${funcName}: Creating Master Annex for ${type}...`);
        if (options.masterAnnex) {
            data.masterAnnex = options.masterAnnex;
        } else if (type === 'Pact') {
            const { PactAnnex } = await import("../mechanics/t13ne-knots.js");
            data.masterAnnex = new PactAnnex(codexLoader, {
                name: `${displayName} Pact`,
                description: `A collective pact of ${facet.FacetName}.`,
                tags: { facets: [facet.FacetName] }
            });
        } else if (type === 'Location') {
            const { SizeAnnex } = await import("../mechanics/t13ne-knots.js");
            data.masterAnnex = new SizeAnnex(codexLoader, {
                name: `${displayName} Size`,
                size: options.size || 0,
                tags: { facets: [facet.FacetName] }
            });
        } else {
            if (AnnexFactory) {
                data.masterAnnex = await AnnexFactory.create({
                    name: `${facet.FacetName} Function`,
                    description: 'Generated functionality.',
                    tags: { facets: [facet.FacetName] },
                    proficiencies: [{ facet: facet.FacetName }, { facet: facet.FacetName }]
                });
            } else {
                const { Annex } = await import("../mechanics/t13ne-knots.js");
                data.masterAnnex = new Annex(codexLoader, {
                    name: `${facet.FacetName} Function`,
                    description: 'Generated functionality.',
                    tags: { facets: [facet.FacetName] }
                });
            }
        }

        const descendant = new Descendant(codexLoader, data);
        Logger.end(funcName, descendant);
        return descendant;
    }
}
