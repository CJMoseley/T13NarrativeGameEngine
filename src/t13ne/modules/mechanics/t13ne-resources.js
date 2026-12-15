import Logger from "../../core/Logger.js";
import T13Boons from './t13ne-boon.js';
import T13Dice from './t13ne-dice.js';

/**
 * Module for handling T13NE Resources, Sway Caches, and Economic Actions.
 * Implements rules for "Modelling Resources".
 */
class T13NE_Resources {
    constructor() {
        this.initialized = false;
    }

    async initialize(t13ne) {
        this.initialized = true;
        this.t13ne = t13ne;

        try {
            const Codex = t13ne.getModule('Codex');
            if (Codex) {
                this.pcTypes = await Codex.getData('characters', 'pcType.json') || [];
                this.chiClasses = await Codex.getData('characters', 'chiClass.json') || [];
            }
        } catch (error) {
            Logger.error(`T13NE_Resources: Failed to load PC types/Chi classes: ${error}`);
        }

        Logger.message('T13NE_Resources: Initialized.');
    }

    /**
     * Resolves a "Standard" gain amount for a character based on their type.
     * @param {object} character
     * @param {string} type - 'Chi', 'Yin', 'Yang', etc.
     * @returns {number|object} The resolved amount or a dice/draw instruction.
     */
    async resolveStandardGain(character, type) {
        if (type !== 'Chi' && type !== 'Yin' && type !== 'Yang') {
            return 1; // Default for others like Stress
        }

        const pcType = character.pcType || character.Type || 'Extra';
        const chiClass = character.chiClass || character.Chi_Class || 'NPC';

        // 1. Check Chi Class first as it's more specific to Chi Gains
        const classData = this.chiClasses.find(c => c.Chi_Class === chiClass);
        if (classData && type === 'Chi') {
            const gain = classData['Chi Gain'];
            if (gain === '1') return 1;
            if (gain === 'Personality Draw') return { action: 'Draw', source: 'Personality' };
            if (gain === 'Rolled Personality Die / Personality Score') return { action: 'Roll', source: 'Personality' };
            if (gain === 'Personality Die as Yarn / Personality Boon') return { action: 'Boon', source: 'Personality' };
        }

        // 2. Fallback to PC Type
        const typeData = this.pcTypes.find(t => t.Type === pcType);
        if (typeData) {
            const gain = typeData.Gain;
            if (gain && gain.includes('Boon Chi')) return { action: 'Boon', source: 'Personality' };
            if (gain === '1 Chi') return 1;
        }

        return 1; // absolute fallback
    }

    /**
     * Creates a Sway Cache object (e.g., "Wallet of Cash").
     * @param {string} proficiencyName - Name of the proficiency (e.g., "Wallet").
     * @param {string} facetName - The Facet (e.g., "Burden").
     * @param {number} score - The amount of Sway stored.
     * @returns {object} The Sway Cache object.
     */
    createSwayCache(proficiencyName, facetName, score) {
        return {
            type: 'SwayCache',
            proficiency: proficiencyName,
            facet: facetName,
            score: score
        };
    }

    /**
     * Merges multiple Sway Caches of the same Facet into one.
     * @param {Array<object>} caches - Array of Sway Cache objects.
     * @param {string} newName - Name for the new combined proficiency.
     * @returns {object|null} The merged Sway Cache or null if invalid.
     */
    mergeSwayCaches(caches, newName) {
        if (!caches || caches.length < 2) return null;
        const firstFacet = caches[0].facet;
        let totalScore = 0;

        for (const cache of caches) {
            if (cache.facet !== firstFacet) {
                Logger.warn('T13NE_Resources: Cannot merge Sway Caches of different Facets.');
                return null;
            }
            totalScore += cache.score;
        }

        return this.createSwayCache(newName, firstFacet, totalScore);
    }

    /**
     * Performs a Harvest action to gather Sway.
     * @param {object} character - The character performing the harvest.
     * @param {string} resourceName - The Facet or Resource name (e.g., 'Burden', 'Chi').
     * @param {string} method - 'Simple', 'Roll', or 'Card'.
     * @param {object} [options] - Options like 'card' for Card method, or 'costFacet' for Roll method.
     * @returns {Promise<number>} The amount of Sway harvested.
     */
    async harvest(character, resourceName, method = 'Simple', options = {}) {
        let amount = 0;

        // Determine the correct key for the SwayAccount
        // If it's a special resource (Chi, Yarn, etc) use as is, otherwise assume it's a Facet and prepend Sway:
        const specialResources = ['Chi', 'Yarn', 'Twists', 'Twist'];
        let accountKey = resourceName;
        if (!specialResources.includes(resourceName) && !resourceName.startsWith('Sway:')) {
            accountKey = `Sway:${resourceName}`;
        }

        if (method === 'Simple') {
            amount = 1;
        } else if (method === 'Roll') {
            // Pay 1 Point of Facet Sway from a suited Facet
            const costFacet = options.costFacet || (accountKey.startsWith('Sway:') ? accountKey.split(':')[1] : 'Burden');
            if (character.swayAccount && character.swayAccount.spend(`Sway:${costFacet}`, 1)) {
                // Roll Facet Die.
                let boon = 13; // Default
                if (character.facetweb && character.facetweb.getFacetBoon) {
                    // If harvesting Chi, we might use the costFacet's boon, or a default
                    const facetToRoll = accountKey.startsWith('Sway:') ? accountKey.split(':')[1] : costFacet;
                    const facetData = await character.facetweb.getFacetBoon(facetToRoll);
                    if (facetData) boon = facetData.Boon;
                }

                // Get dice string from Boon and roll it
                const diceStr = await T13Boons.getDiceForBoon(boon);
                // Simple parser/roller if T13Dice doesn't support string parsing directly
                // Assuming T13Dice has a roll method or we implement basic parsing here
                // For now, simple placeholder logic based on boon:
                amount = Math.floor(boon / 2) + T13Dice.RNG(1, 6);
            } else {
                Logger.warn(`T13NE_Resources: Character cannot afford harvest cost in ${costFacet}.`);
                return 0;
            }
        } else if (method === 'Card') {
            if (options.card && character.swayAccount) {
                // Pay 2, 4, or 5 points of suited Facet Sway
                const costFacet = options.costFacet || (accountKey.startsWith('Sway:') ? accountKey.split(':')[1] : 'Burden');
                const cost = options.cost || 4; // Default Intrepid
                if (character.swayAccount.spend(`Sway:${costFacet}`, cost)) {
                    amount = parseInt(options.card.pips || 0) * 2;
                }
            }
        }

        if (amount > 0 && character.swayAccount) {
            character.swayAccount.add(accountKey, amount);
            Logger.message(`T13NE_Resources: ${character.name} harvested ${amount} ${resourceName} (${accountKey}).`);
        }

        return amount;
    }

    /**
     * Makes a payment from the character's Sway Account.
     * @param {object} character 
     * @param {string} resourceType - e.g., 'Sway:Burden'.
     * @param {number} amount 
     * @returns {boolean}
     */
    makePayment(character, resourceType, amount) {
        if (!character.swayAccount) return false;
        return character.swayAccount.spend(resourceType, amount);
    }

    /**
     * Converts Sway between types based on T13 rules (Mercurial, Færy, Transferable, Fixed).
     * @param {object} character 
     * @param {string} fromType - e.g. 'Sway:Wealth', 'Chi', 'Yang'
     * @param {string} toType - e.g. 'Sway:Health', 'Chi', 'Yin'
     * @param {number} amount - Amount of source sway to convert.
     * @returns {Promise<number>} Amount gained.
     */
    async convertSway(character, fromType, toType, amount) {
        if (!character.swayAccount) return 0;

        const SwayModule = this.t13ne.getModule('Sway');
        const FacetsModule = this.t13ne.getModule('Facets');

        // Helper to get Facet Name from Sway Type (e.g. 'Sway:Wealth' -> 'Burden')
        const getFacetName = (type) => {
            if (type.startsWith('Sway:')) return type.split(':')[1];
            // Check if it's a raw sway name like 'Wealth'
            const facet = SwayModule.getFacetFromSway(type);
            return facet || type;
        };

        const fromFacetName = getFacetName(fromType);
        const toFacetName = getFacetName(toType);

        const fromTao = await FacetsModule.getTao(fromFacetName);
        const toTao = await FacetsModule.getTao(toFacetName);

        // Determine Conversion Mode
        const mode = character.conversionMode || 'Transferable';
        const potency = character.potency || 'Intrepid'; // Banal, Intrepid, Bold

        let resultAmount = 0;
        let cost = 0;

        // Logic based on Mode
        if (mode === 'Mercurial') {
            // Free conversion between everything
            resultAmount = amount;
        } else if (mode === 'Færy' || mode === 'F&aelig;ry') {
            // Same Tao is free
            if (fromTao === toTao && fromTao !== 'Balance') {
                resultAmount = amount;
            } else {
                // Cross Tao requires Chi intermediate (Fixed rules apply effectively)
                if (toType === 'Chi') {
                    // Facet -> Chi
                    resultAmount = this._calculateChiFromSway(amount, potency);
                } else if (fromType === 'Chi') {
                    // Chi -> Facet
                    resultAmount = this._calculateSwayFromChi(amount, potency);
                } else {
                    return 0; // Cannot convert directly
                }
            }
        } else if (mode === 'Transferable') {
            // Facet -> Tao (matching) costs 1
            if (toType === fromTao) { // e.g. Sway:Wealth -> Yin
                resultAmount = Math.max(0, amount - 1);
            } else if (fromType === toType) { // e.g. Yin -> Sway:Wealth
                return 0;
            } else if (toType === 'Chi' || fromType === 'Chi') {
                // Fallback to Fixed rules for Chi interactions if needed
                if (toType === 'Chi') resultAmount = this._calculateChiFromSway(amount, potency);
                else if (fromType === 'Chi') resultAmount = this._calculateSwayFromChi(amount, potency);
            }
        } else { // Fixed
            // Facet <-> Chi only
            if (toType === 'Chi') {
                resultAmount = this._calculateChiFromSway(amount, potency);
            } else if (fromType === 'Chi') {
                resultAmount = this._calculateSwayFromChi(amount, potency);
            } else {
                return 0; // No direct Facet-Facet or Facet-Tao
            }
        }

        if (resultAmount > 0) {
            if (character.swayAccount.spend(fromType, amount)) {
                character.swayAccount.add(toType, resultAmount);
                Logger.message(`T13NE_Resources: Converted ${amount} ${fromType} to ${resultAmount} ${toType} (${mode}/${potency}).`);
                return resultAmount;
            }
        }

        return 0;
    }

    _calculateChiFromSway(amount, potency) {
        if (potency === 'Bold') return amount;
        if (potency === 'Intrepid') return Math.floor(amount / 2);
        if (potency === 'Banal') return T13Boons.getBoonReduced(amount); // Value -> Boon
        return 0;
    }

    _calculateSwayFromChi(amount, potency) {
        if (potency === 'Bold') return amount;
        if (potency === 'Intrepid') return amount * 2;
        if (potency === 'Banal') return T13Boons.getBoonValue(amount); // Boon -> Value
        return 0;
    }

    /**
     * Trades Sway between two characters.
     */
    trade(charA, charB, offerA, offerB) {
        if (!charA.swayAccount || !charB.swayAccount) return false;

        if (charA.swayAccount.getBalance(offerA.type) < offerA.amount) return false;
        if (charB.swayAccount.getBalance(offerB.type) < offerB.amount) return false;

        charA.swayAccount.spend(offerA.type, offerA.amount);
        charB.swayAccount.spend(offerB.type, offerB.amount);

        charA.swayAccount.add(offerB.type, offerB.amount);
        charB.swayAccount.add(offerA.type, offerA.amount);

        Logger.message(`T13NE_Resources: Trade completed between ${charA.name} and ${charB.name}.`);
        return true;
    }

    /**
     * Spends Score from a Sway Cache with the mandatory -2 access fee.
     * @param {object} cache - Sway Cache object.
     * @param {number} amount - Amount of Sway to spend.
     * @returns {object} Result with success, spent, fee, remaining.
     */
    spendFromSwayCache(cache, amount) {
        const fee = 2;
        if (!cache || cache.type !== 'SwayCache' || !Number.isFinite(amount) || amount <= 0) {
            return { success: false, spent: 0, fee, remaining: cache?.score ?? 0, reason: 'Invalid Sway Cache or amount.' };
        }
        const totalCost = amount + fee;
        if (cache.score < totalCost) {
            return { success: false, spent: 0, fee, remaining: cache.score, reason: 'Insufficient Sway Cache score (including -2 access fee).' };
        }
        cache.score -= totalCost;
        return { success: true, spent: amount, fee, remaining: cache.score };
    }

    /**
     * Uses a Sway Cache in either 'proficiency' or 'score' mode, never both.
     * @param {object} cache - Sway Cache object.
     * @param {'proficiency'|'score'} mode - Usage mode.
     * @returns {object}
     */
    useSwayCache(cache, mode = 'score') {
        if (!cache || cache.type !== 'SwayCache') {
            throw new TypeError('Invalid Sway Cache.');
        }
        if (mode === 'proficiency') {
            return { mode: 'proficiency', proficiency: cache.proficiency, facet: cache.facet, scoreBonus: 0 };
        }
        if (mode === 'score') {
            return { mode: 'score', proficiency: null, facet: cache.facet, scoreBonus: cache.score };
        }
        throw new TypeError(`Invalid Sway Cache mode '${mode}'; must be 'proficiency' or 'score'.`);
    }

    /**
     * Resolves a Resource Attack against a target's resource.
     * Suited cards deal 2 Sway per Pip; unsuited cards deal 1 Sway per Pip.
     * @param {object} attacker
     * @param {object} target
     * @param {object} options
     * @returns {object}
     */
    resolveResourceAttack(attacker, target, options = {}) {
        const {
            attackResource = 'Sway:Burden',
            targetResource = 'Sway:Burden',
            cards = [],
            cost = 0,
            suited = false,
            attackSuit = null,
            targetSuit = null
        } = options;

        if (cost > 0 && attacker?.swayAccount) {
            if (!attacker.swayAccount.spend(attackResource, cost)) {
                return { success: false, damage: 0, actualLoss: 0, overflow: 0, reason: 'Insufficient Sway for Resource Attack.' };
            }
        }

        let damage = 0;
        for (const card of cards) {
            const pips = Number(card?.pips) || 0;
            const isSuited = Boolean(
                suited ||
                card?.suited ||
                (attackSuit && card?.suit === attackSuit) ||
                (targetSuit && card?.suit === targetSuit)
            );
            damage += pips * (isSuited ? 2 : 1);
        }

        let actualLoss = damage;
        let remaining = 0;
        if (target?.swayAccount) {
            const available = target.swayAccount.getBalance(targetResource);
            actualLoss = Math.min(available, damage);
            if (actualLoss > 0) {
                target.swayAccount.spend(targetResource, actualLoss);
            }
            remaining = target.swayAccount.getBalance(targetResource);
        }

        return {
            success: true,
            damage,
            actualLoss,
            overflow: Math.max(0, damage - actualLoss),
            targetResource,
            remaining
        };
    }

    /**
     * Applies damage to a character's Incarna Sway (e.g., Health / Sway:Nature).
     * Losing all Incarna Sway triggers an extra Mortal Wound and renders the character unconscious.
     * @param {object} character
     * @param {number} damage
     * @param {object} options
     * @returns {object}
     */
    applyIncarnaDamage(character, damage, options = {}) {
        const incarnaResource = options.incarnaResource || character?.incarnaSwayKey || 'Sway:Nature';
        const dmg = Math.max(0, Number(damage) || 0);
        let lost = 0;
        let remaining = 0;

        if (character?.swayAccount) {
            const current = character.swayAccount.getBalance(incarnaResource);
            lost = Math.min(current, dmg);
            if (lost > 0) character.swayAccount.spend(incarnaResource, lost);
            remaining = character.swayAccount.getBalance(incarnaResource);
        } else {
            const current = Math.max(0, Number(character?.incarnaSway) || 0);
            lost = Math.min(current, dmg);
            remaining = current - lost;
            if (character) character.incarnaSway = remaining;
        }

        const zeroed = remaining === 0;
        return {
            damage: dmg,
            lost,
            remaining,
            unconscious: zeroed,
            extraMortalWoundTriggered: zeroed,
            woundPipsEquivalent: lost
        };
    }

    /**
     * Spends Incarna Sway (as Chi) to heal or accumulate healing on a Wound.
     * @param {object} character
     * @param {object} wound
     * @param {number} amount
     * @param {object} options
     * @returns {object}
     */
    healWoundWithIncarna(character, wound, amount, options = {}) {
        const incarnaResource = options.incarnaResource || character?.incarnaSwayKey || 'Sway:Nature';
        const healAmt = Math.max(0, Number(amount) || 0);
        if (character?.swayAccount && healAmt > 0) {
            if (!character.swayAccount.spend(incarnaResource, healAmt)) {
                return { success: false, healed: 0, storedHealing: wound?.storedHealing || 0, completed: false };
            }
        }
        wound.storedHealing = (wound.storedHealing || 0) + healAmt;
        const required = wound.healCost ?? (wound.severity === 'Mortal' ? 43 : 24);
        return {
            success: true,
            healed: healAmt,
            storedHealing: wound.storedHealing,
            required,
            completed: wound.storedHealing >= required
        };
    }

    /**
     * Replenishes a Resource Sway from Chi.
     * Difficulty equals the amount of Resource Sway needed to reach maxAmount.
     * @param {object} character
     * @param {string} resourceName
     * @param {number} chiSpent
     * @param {object} options
     * @returns {object}
     */
    replenishResource(character, resourceName, chiSpent, options = {}) {
        const maxAmount = options.maxAmount ?? 13;
        const current = character?.swayAccount
            ? character.swayAccount.getBalance(resourceName)
            : (options.current ?? 0);
        const needed = Math.max(0, maxAmount - current);
        const difficulty = options.difficulty ?? needed;
        const rollTotal = options.rollTotal ?? 0;
        const succeeded = rollTotal >= difficulty;

        let gained = 0;
        if (succeeded) {
            const rawGain = options.useBoonValue
                ? T13Boons.getBoonValue(chiSpent)
                : chiSpent * 2;
            gained = options.capAtMax === false ? rawGain : Math.min(needed, rawGain);
        } else if (chiSpent >= 1) {
            const fallbackGain = chiSpent === 1 ? 1 : Math.floor(chiSpent / 2);
            gained = Math.min(needed, fallbackGain);
        }

        if (character?.swayAccount) {
            if (chiSpent > 0) character.swayAccount.spend('Chi', chiSpent);
            if (gained > 0) character.swayAccount.add(resourceName, gained);
        }

        return {
            succeeded,
            difficulty,
            rollTotal,
            chiSpent,
            gained,
            currentAfter: current + gained
        };
    }

    /**
     * Evaluates whether a Payment Action should trigger on the current step/roll.
     * Supports 'random' (digit sum 1 or 10), 'regular' (interval), and 'sequence' (phase list),
     * plus skipping the next payment if an early payment was made.
     * @param {object} schedule
     * @param {object} context
     * @returns {{ trigger: boolean, skippedByEarlyPayment: boolean }}
     */
    shouldTriggerPayment(schedule = {}, context = {}) {
        if (context.earlyPaymentMade) {
            return { trigger: false, skippedByEarlyPayment: true };
        }
        const type = schedule.type || 'regular';
        let trigger = false;
        if (type === 'random') {
            const n = Math.abs(Math.trunc(Number(context.rollResult) || 0));
            const digitSum = String(n).split('').reduce((sum, ch) => sum + Number(ch), 0);
            trigger = digitSum === 1 || digitSum === 10;
        } else if (type === 'regular') {
            const interval = Math.max(1, Number(schedule.interval) || 1);
            const step = Number(context.step) || 0;
            trigger = step > 0 && step % interval === 0;
        } else if (type === 'sequence') {
            const phases = Array.isArray(schedule.phases) ? schedule.phases : [];
            trigger = phases.includes(context.phase);
        }
        return { trigger, skippedByEarlyPayment: false };
    }

    /**
     * Optional Rule 1: Survival Drain of 1 (or specified) Facet Sway.
     */
    applySurvivalDrain(character, resourceName, amount = 1) {
        const drainAmt = Math.max(0, Number(amount) || 0);
        if (!character?.swayAccount) {
            return { drained: 0, remaining: 0 };
        }
        const available = character.swayAccount.getBalance(resourceName);
        const drained = Math.min(available, drainAmt);
        if (drained > 0) character.swayAccount.spend(resourceName, drained);
        return { drained, remaining: character.swayAccount.getBalance(resourceName) };
    }

    /**
     * Optional Rule 2: Spreads resource damage exceeding half of current resource
     * to another Sway resource (2-for-1) or Chi (Super-Value of overflow Boon).
     */
    resolveDamageSpread(currentResource, damage, { payInChi = false } = {}) {
        const half = Math.floor((Number(currentResource) || 0) / 2);
        const dmg = Math.max(0, Number(damage) || 0);
        if (dmg <= half) {
            return { spread: false, primaryLoss: dmg, overflow: 0, secondaryCost: 0, chiCost: 0 };
        }
        const overflow = dmg - half;
        return {
            spread: true,
            primaryLoss: half,
            overflow,
            secondaryCost: payInChi ? 0 : overflow * 2,
            chiCost: payInChi ? overflow * overflow : 0
        };
    }

    /**
     * Optional Rule 3: Checks if a single-blow resource loss exceeds Facet Score, causing Staggered (+1 GRT).
     */
    checkResourceStagger(loss, facetScore) {
        const staggered = (Number(loss) || 0) > (Number(facetScore) || 0);
        return { staggered, grtPenalty: staggered ? 1 : 0 };
    }
}

export default new T13NE_Resources();







