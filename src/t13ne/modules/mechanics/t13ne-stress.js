import Logger from '../../core/Logger.js';
import CodexLoader from '../codex/CodexLoader.js';
import T13Boons from './t13ne-boon.js';
import T13Dice from './t13ne-dice.js';
import { rollDiceSpec, defaultDiceForBoon } from './T13TestRules.js';

export const DRAMATIC_STRESS_PROFILES = Object.freeze({
    Normal: Object.freeze({ multiplier: 1.0, bonus: 0 }),
    Emphatic: Object.freeze({ multiplier: 1.5, bonus: 2 }),
    Reserved: Object.freeze({ multiplier: 0.75, bonus: -1 }),
    Histrionic: Object.freeze({ multiplier: 2.0, bonus: 4 })
});

/**
 * Module for handling T13NE Stress, Strain, and Shock systems.
 */
class T13NE_Stress {
    constructor() {
        this.shockResults = [];
        this.initialized = false;
    }

    async initialize(t13ne) {
        if (this.initialized) return;
        this.t13ne = t13ne;

        // Load Shock Dice Results
        this.shockResults = await CodexLoader.getData('ordeals', 'shockDice.json') || [];
        if (!this.shockResults.length) {
            // Fallback defaults if file missing
            this.shockResults = [
                { Roll: 1, Result: 'Stunned' }, { Roll: 2, Result: 'Stunned' },
                { Roll: 3, Result: 'Distress' }, { Roll: 4, Result: 'Distress' },
                { Roll: 5, Result: 'Trauma' }, { Roll: 6, Result: 'Trauma' }
            ];
        }

        this.initialized = true;
        Logger.message('T13NE_Stress: Initialized.');
    }

    /**
     * Helper to parse dice string and get limits.
     * @param {string} diceStr 
     */
    parseDiceLimits(diceStr) {
        // Default fallback
        let max = 6;
        let min = 1;

        if (diceStr) {
            // Match XdY+Z or XdY-Z or XdY
            const match = diceStr.match(/(\d+)d(\d+)(?:([+-])(\d+))?/);
            if (match) {
                const num = parseInt(match[1], 10);
                const sides = parseInt(match[2], 10);
                const op = match[3] || '+';
                const mod = match[4] ? parseInt(match[4], 10) : 0;

                const modifier = op === '-' ? -mod : mod;

                max = (num * sides) + modifier;
                min = num + modifier;
            }
        }

        return {
            maxStress: Math.max(1, max),
            stressStrainLimit: Math.max(1, min + 1)
        };
    }

    /**
     * Ensures the die state exists on the character.
     */
    async _ensureDieState(character, dieId, boon) {
        if (!character.stressState) character.stressState = {};

        if (!character.stressState[dieId]) {
            // Use pre-calculated limits if available, otherwise calculate on the fly
            const diceStr = await T13Boons.getDiceForBoon(boon);
            const limits = character.stressLimits?.dice[dieId] || this.parseDiceLimits(diceStr);

            character.stressState[dieId] = {
                stress: 0,
                strains: 0,
                shocks: 0,
                boon: boon ?? 13,
                diceStr,
                maxStress: limits.maxStress,
                stressStrainLimit: limits.stressStrainLimit
            };
        }
        return character.stressState[dieId];
    }

    /**
     * Adds stress to a character's die.
     * @param {object} character - The character object.
     * @param {string} dieId - The ID of the die (e.g., 'Facet:Awe').
     * @param {number} amount - Amount of stress to add.
     * @param {number} boon - The boon value of the die (needed for limits).
     */
    async addStress(character, dieId, amount, boon) {
        const state = await this._ensureDieState(character, dieId, boon);

        // If already overstressed (full), convert all new stress to shock
        if (state.stress >= state.maxStress) {
            this.addShock(character, dieId, amount);
            return;
        }

        state.stress += amount;

        // Check for overflow
        if (state.stress > state.maxStress) {
            const overflow = state.stress - state.maxStress;
            state.stress = state.maxStress;
            this.addShock(character, dieId, overflow);
        }

        Logger.message(`T13NE_Stress: ${character.name} added ${amount} stress to ${dieId}. (${state.stress}/${state.maxStress})`);
    }

    /**
     * Relieves stress from a character's die.
     */
    async relieveStress(character, dieId, amount) {
        if (!character.stressState || !character.stressState[dieId]) return;

        const state = character.stressState[dieId];
        state.stress = Math.max(0, state.stress - amount);
        Logger.message(`T13NE_Stress: ${character.name} relieved ${amount} stress from ${dieId}. (${state.stress}/${state.maxStress})`);
    }

    /**
     * Adds shock to a character's die.
     */
    addShock(character, dieId, amount) {
        if (!character.stressState) character.stressState = {};
        if (!character.stressState[dieId]) {
            // Should ideally initialize, but for shock we can just track it if we don't have limits yet
            character.stressState[dieId] = { stress: 0, strains: 0, shocks: 0, maxStress: 10, stressStrainLimit: 2 };
        }

        const state = character.stressState[dieId];
        state.shocks += amount;
        Logger.message(`T13NE_Stress: ${character.name} gained ${amount} SHOCK on ${dieId}. Total: ${state.shocks}`);
    }

    /**
     * Relieves shock from a character's die.
     */
    relieveShock(character, dieId, amount) {
        if (!character.stressState || !character.stressState[dieId]) return;
        const state = character.stressState[dieId];
        state.shocks = Math.max(0, state.shocks - amount);
        Logger.message(`T13NE_Stress: ${character.name} relieved ${amount} shock from ${dieId}. Total: ${state.shocks}`);
    }

    /**
     * Returns true if any die on the character has active Shocks (action & resource lockdown).
     * @param {object} character
     * @returns {boolean}
     */
    isShockLocked(character) {
        if (!character?.stressState) return false;
        return Object.values(character.stressState).some(d => (d?.shocks || 0) > 0);
    }

    /**
     * Relieves Shocks on a die by paying the Twist-equivalent Chi cost.
     * On the Sway Table, 1 Shock is directly equivalent to 1 Twist.
     */
    relieveShockWithTwistChi(character, dieId, count = 1, chiCostPerShock = 1) {
        const state = character?.stressState?.[dieId];
        if (!state || state.shocks <= 0) return { ok: false, reason: 'NO_SHOCKS' };
        const toRelieve = Math.min(state.shocks, Math.max(1, Math.trunc(count)));
        const totalChiCost = toRelieve * Math.max(1, Math.trunc(chiCostPerShock));
        const currentChi = Number(character?.sway?.Chi ?? 0);
        if (currentChi < totalChiCost) {
            return { ok: false, reason: 'INSUFFICIENT_CHI', required: totalChiCost, available: currentChi };
        }
        character.sway.Chi = currentChi - totalChiCost;
        state.shocks -= toRelieve;
        return { ok: true, relieved: toRelieve, chiSpent: totalChiCost, remainingShocks: state.shocks };
    }

    /**
     * Relieves all Shocks on a die by taking unconsciousness for an Extend Duration,
     * optionally mitigated by discarding cards from Style Reserves.
     */
    relieveShockViaUnconsciousness(character, dieId, { styleReserveCardsDiscarded = 0 } = {}) {
        const state = character?.stressState?.[dieId];
        if (!state || state.shocks <= 0) return { ok: false, reason: 'NO_SHOCKS' };
        const relieved = state.shocks;
        state.shocks = 0;
        const mitigated = Number(styleReserveCardsDiscarded || 0) > 0;
        if (!mitigated) {
            character.isUnconscious = true;
        }
        return {
            ok: true,
            relieved,
            unconscious: !mitigated,
            mitigatedByStyleReserve: mitigated,
            styleReserveCardsDiscarded: Number(styleReserveCardsDiscarded || 0)
        };
    }

    /**
     * Rolls the Shock Pool for a specific die using the actual Boon Die.
     * @param {object} character 
     * @param {string} dieId 
     * @param {object} [options]
     * @returns {Promise<object>} Results
     */
    async rollShock(character, dieId, options = {}) {
        const state = character.stressState?.[dieId];
        if (!state || state.shocks <= 0) return { success: false, message: "No shocks to roll." };

        const results = [];
        const CardsAPI = this.t13ne?.getModule?.('CardsAPI');

        // Resolve actual Boon Die instead of hardcoding 1d6
        let diceStr = options.diceStr || state.diceStr;
        if (!diceStr || String(diceStr).startsWith('[Dice')) {
            const boon = options.boon ?? state.boon ?? 13;
            const fetched = await T13Boons.getDiceForBoon(boon);
            diceStr = (fetched && !String(fetched).startsWith('[Dice')) ? fetched : defaultDiceForBoon(boon);
        }
        const { maxStress: dieMax, stressStrainLimit } = this.parseDiceLimits(diceStr);
        const dieMin = Math.max(1, stressStrainLimit - 1);

        let clearShocks = true;
        for (let i = 0; i < state.shocks; i++) {
            const rolled = rollDiceSpec(diceStr, (min, max) => T13Dice.RNG(min, max));
            const roll = rolled.score;
            let rollCategory = (roll % 2 === 1) ? 'Odd' : 'Even';
            if (roll > (state.stress || 0)) rollCategory = 'Over Stress';
            else if (roll === dieMin) rollCategory = 'Minimum';
            else if (roll === dieMax) rollCategory = 'Maximum';

            const resultDef = this.shockResults.find(r => r.Roll === rollCategory)
                || this.shockResults.find(r => r.Roll === ((roll % 2 === 1) ? 'Odd' : 'Even'))
                || { Type: 'Stun', Description: 'Stunned (+1 GRT).' };

            const resultType = resultDef.Type || resultDef.Result || 'Stun';
            if (rollCategory === 'Maximum') clearShocks = false;

            let outcome = {
                roll,
                diceStr,
                rollCategory,
                result: resultType,
                description: resultDef.Description || resultType
            };

            // Handle Distress and Trauma results by drawing a card
            if (/distress|trauma/i.test(resultType) && CardsAPI) {
                const drawn = CardsAPI.deck.draw(1);
                if (drawn && drawn.length > 0) {
                    outcome.card = drawn[0];
                    outcome.cardText = CardsAPI.extractCardTextForAI(outcome.card);
                }
            }

            results.push(outcome);
        }

        // Shocks are negated by being rolled, except on Maximum (Overwhelmed offers no relief)
        if (clearShocks) state.shocks = 0;

        Logger.message(`T13NE_Stress: ${character.name} rolled Shock Pool (${diceStr}).`, results);
        return { success: true, diceStr, results };
    }

    /**
     * Returns the maximum number of Trauma/Distress slots for a character.
     * @param {object} character
     * @returns {number}
     */
    getTraumaSlotLimit(character) {
        if (!character) return 1;
        if (Number.isFinite(character.traumaSlotLimit)) {
            return Math.max(1, Math.trunc(character.traumaSlotLimit));
        }
        const annexCount = (character.masterAnnex ? 1 : 0) + (Array.isArray(character.subAnnexes) ? character.subAnnexes.length : 0);
        return Math.max(1, 1 + annexCount);
    }

    /**
     * Applies a Trauma to a character, enforcing Trauma/Distress slot limits.
     * @param {object} character 
     * @param {object} card - The card causing the trauma.
     */
    applyTrauma(character, card) {
        if (!character.traumas) character.traumas = [];

        const limit = this.getTraumaSlotLimit(character);
        const traumaData = card?.data?.Trauma || card?.Trauma || {};
        const trauma = {
            id: `trauma_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            type: 'Trauma',
            card: card,
            name: traumaData.Type || 'Trauma',
            description: traumaData.Description || 'A severe trauma.',
            rules: traumaData.Rules || '',
            date: Date.now()
        };

        if (character.traumas.length >= limit) {
            const distressIdx = character.traumas.findIndex(t => t.type === 'Distress');
            if (distressIdx !== -1) {
                character.traumas.splice(distressIdx, 1, trauma);
                Logger.message(`T13NE_Stress: Replaced Distress with Trauma '${trauma.name}' on ${character.name}.`);
                return trauma;
            }
            trauma.slotOverflow = true;
            character.isBroken = true;
            Logger.message(`T13NE_Stress: Trauma slot overflow on ${character.name} (limit ${limit}).`);
            return trauma;
        }

        character.traumas.push(trauma);
        Logger.message(`T13NE_Stress: Applied Trauma '${trauma.name}' to ${character.name}.`);
        return trauma;
    }

    /**
     * Applies a Distress effect (Stress Effect) to a character, enforcing slot limits.
     * @param {object} character 
     * @param {object} card 
     */
    applyDistress(character, card) {
        if (!character.traumas) character.traumas = [];
        const limit = this.getTraumaSlotLimit(character);
        if (character.traumas.length >= limit) {
            return { ok: false, slotFull: true, limit, type: 'Distress' };
        }
        // Distress cards fill a Trauma slot unless replaced by actual Trauma.
        const distress = this.applyTrauma(character, card);
        const stressData = card?.data?.Stress || card?.Stress || {};
        distress.type = 'Distress';
        distress.name = stressData.Type || 'Distress';
        distress.description = stressData.Description || 'A distress effect.';
        return distress;
    }

    /**
     * Relieves all Stress, Strain, and Shock from a character.
     * @param {object} character 
     */
    async relieveAllStress(character) {
        if (!character.stressState) return;
        for (const dieId in character.stressState) {
            const state = character.stressState[dieId];
            state.stress = 0;
            state.strains = 0;
            state.shocks = 0;
        }
        Logger.message(`T13NE_Stress: ${character.name} relieved all Stress, Strain, and Shock.`);
    }

    /**
     * Applies a Stress Card effect. Character must pay stress or take a Trauma.
     * @param {object} character 
     * @param {object} card 
     * @returns {Promise<object>}
     */
    async applyStressCard(character, card) {
        if (!card || !card.pips) return { success: false, message: "Invalid card for Stress effect." };

        const cost = parseInt(card.pips, 10);
        let canPay = false;

        // Check if character has enough total stress to pay
        let totalStress = 0;
        if (character.stressState) {
            totalStress = Object.values(character.stressState).reduce((sum, die) => sum + die.stress, 0);
        }

        if (totalStress >= cost) {
            canPay = true;
            // Deduct stress. Simple logic: from highest pool first.
            let remainingCost = cost;
            const sortedDice = Object.entries(character.stressState).sort((a, b) => b[1].stress - a[1].stress);

            for (const [dieId, state] of sortedDice) {
                if (remainingCost <= 0) break;
                const toSpend = Math.min(remainingCost, state.stress);
                state.stress -= toSpend;
                remainingCost -= toSpend;
            }
            return { success: true, message: `Paid ${cost} Stress to accept the Stress effect from ${card.name}.` };
        }

        // If can't pay, apply Trauma
        if (!canPay) {
            this.applyTrauma(character, card);
            return { success: true, message: `Could not pay ${cost} Stress. Gained a Trauma from ${card.name}.` };
        }
    }

    /**
     * Calculates the total Stress and Strain limits for a character based on all their Facets and Annexes.
     * @param {object} character - The character object.
     * @returns {Promise<object>} An object with totalMaxStress, totalStressStrainLimit, and a breakdown by die.
     */
    async calculateTotalLimits(character) {
        let totalMaxStress = 0;
        let totalStressStrainLimit = 0;
        const dice = {};

        if (!character) return { totalMaxStress, totalStressStrainLimit, dice };

        // 1. Process Facets from FacetWeb/Tapestry
        if (character.facetweb && character.facetweb.Stats) {
            const Facets = this.t13ne.getModule('Facets');
            for (const statPair of character.facetweb.Stats) {
                // Yang Facet
                const yangFacet = await Facets.getFacet(statPair.Facet);
                if (yangFacet) {
                    const boon = (statPair.Facet_Boon || 0) + (character.scaleModifier || 0);
                    const diceStr = await T13Boons.getDiceForBoon(boon);
                    const limits = this.parseDiceLimits(diceStr);
                    const dieId = `Facet:${yangFacet.FacetName}`;
                    dice[dieId] = { boon, dice: diceStr, ...limits };
                    totalMaxStress += limits.maxStress;
                    totalStressStrainLimit += limits.stressStrainLimit;
                }

                // Yin Facet
                const yinFacet = await Facets.getFacet(statPair.Antifacet);
                if (yinFacet) {
                    const boon = (statPair.Antifacet_Boon || 0) + (character.scaleModifier || 0);
                    const diceStr = await T13Boons.getDiceForBoon(boon);
                    const limits = this.parseDiceLimits(diceStr);
                    const dieId = `Facet:${yinFacet.FacetName}`;
                    dice[dieId] = { boon, dice: diceStr, ...limits };
                    totalMaxStress += limits.maxStress;
                    totalStressStrainLimit += limits.stressStrainLimit;
                }
            }
        }

        // 2. Process Annexes
        const allAnnexes = [character.masterAnnex, ...(character.subAnnexes || [])].filter(Boolean);
        for (const annex of allAnnexes) {
            const boon = await this._getAnnexBoon(annex, character);
            const diceStr = await T13Boons.getDiceForBoon(boon);
            const limits = this.parseDiceLimits(diceStr);
            const dieId = `Annex:${annex.name}`;
            dice[dieId] = { boon, dice: diceStr, ...limits };
            totalMaxStress += limits.maxStress;
            totalStressStrainLimit += limits.stressStrainLimit;
        }

        return { totalMaxStress, totalStressStrainLimit, dice };
    }

    /**
     * Helper to calculate the Boon of an Annex for a given character.
     * This is a complex calculation based on T13 rules.
     * @param {object} annex 
     * @param {object} character 
     * @returns {Promise<number>}
     */
    async _getAnnexBoon(annex, character) {
        if (annex.boon) return annex.boon; // For Lite Chars or pre-calculated

        if (!character.facetweb) return 13; // Fallback if char has no stats

        const T13 = this.t13ne;
        if (!T13) return 13;

        const profs = await annex.getProficiencyDetails();
        const associations = annex.knot.getAssociations();
        const processedProfs = new Set();
        let totalValue = 0;

        const addValueForProf = async (prof) => {
            if (!prof || processedProfs.has(prof.id)) return;
            const facetName = prof.tags?.facets?.[0];
            if (facetName) {
                const facetData = await character.facetweb.getFacetBoon(facetName);
                const boon = (facetData.Boon || 13) + (character.scaleModifier || 0);
                totalValue += T13Boons.getBoonValue(boon);
                processedProfs.add(prof.id);
            }
        };

        await addValueForProf(profs.find(p => associations.get(p.id) & T13.Knots.TIE.ROOT));
        await addValueForProf(profs.find(p => associations.get(p.id) & T13.Knots.TIE.CHANNEL));

        if (totalValue === 0) return 13; // Fallback for annexes without clear root/channel
        return T13Boons.getBoonReduced(totalValue);
    }

    /**
     * Resolves the result of a Strain Die roll.
     * @param {object} character 
     * @param {string} dieId 
     * @param {number} stressSpent 
     * @param {number} rollResult 
     */
    async resolveStrain(character, dieId, stressSpent, rollResult) {
        const state = character.stressState[dieId]; // Assume exists if we strained
        if (!state) return;

        if (rollResult < stressSpent) {
            // Gain 1 Strain (or Shock if fully strained)
            if (state.strains >= state.stressStrainLimit) {
                this.addShock(character, dieId, 1);
            } else {
                state.strains += 1;
                Logger.message(`T13NE_Stress: ${character.name} gained 1 Strain on ${dieId}.`);
            }
            // Relieve all spent stress
            this.relieveStress(character, dieId, stressSpent);
        } else {
            // Relieve stress down to limit
            const targetStress = state.stressStrainLimit;
            if (state.stress > targetStress) {
                state.stress = targetStress;
                Logger.message(`T13NE_Stress: ${character.name} relieved stress on ${dieId} down to limit ${targetStress}.`);
            }
        }
    }
    /**
     * Computes Dramatic Stress Limit for Emphatic, Reserved, Histrionic, or Normal profiles.
     */
    getDramaticStressLimit(character, baseLimit = 6) {
        const style = character?.dramaticStyle || character?.dramaticStressProfile || 'Normal';
        const profile = DRAMATIC_STRESS_PROFILES[style] || DRAMATIC_STRESS_PROFILES.Normal;
        const effectiveLimit = Math.max(1, Math.round(baseLimit * profile.multiplier + profile.bonus));
        return { style: DRAMATIC_STRESS_PROFILES[style] ? style : 'Normal', baseLimit, effectiveLimit };
    }

    /**
     * All-or-nothing Chi stress cancellation: must pay Chi equal to the entire stress on the die.
     */
    cancelStressWithChi(character, dieId, { amount = null } = {}) {
        if (!character) return { ok: false, error: 'CHARACTER_REQUIRED' };
        const state = character.stressState?.[dieId];
        if (!state || state.stress <= 0) {
            return { ok: false, error: 'NO_STRESS_TO_CANCEL' };
        }
        const requiredChi = state.stress;
        if (amount !== null && amount !== undefined && Number(amount) < requiredChi) {
            return { ok: false, error: 'PARTIAL_CANCELLATION_NOT_ALLOWED', requiredChi, attempted: Number(amount) };
        }
        const availableChi = Number(character.chi ?? character.storedChi ?? 0);
        if (availableChi < requiredChi) {
            return { ok: false, error: 'INSUFFICIENT_CHI', availableChi, requiredChi };
        }
        if (character.chi !== undefined) character.chi = availableChi - requiredChi;
        else character.storedChi = availableChi - requiredChi;

        state.stress = 0;
        return {
            ok: true,
            dieId,
            chiSpent: requiredChi,
            chiRemaining: availableChi - requiredChi,
            remainingStress: 0
        };
    }

    /**
     * Spends stress from a Stressed Die to power an action.
     */
    spendStressedDie(character, dieId, amount = 1) {
        if (!character) return { ok: false, error: 'CHARACTER_REQUIRED' };
        const state = character.stressState?.[dieId];
        const spend = Math.max(1, Math.trunc(Number(amount) || 1));
        if (!state || state.stress < spend) {
            return { ok: false, error: 'INSUFFICIENT_DIE_STRESS', availableStress: state?.stress || 0, required: spend };
        }
        state.stress -= spend;
        return { ok: true, dieId, spent: spend, remainingStress: state.stress };
    }

    /**
     * Applies Overstressed social bleed to witnesses when a die is at or above maxStress.
     */
    applyOverstressedSocialBleed(character, dieId, witnesses = []) {
        const state = character?.stressState?.[dieId];
        if (!state || state.stress < state.maxStress) {
            return { ok: true, overstressed: false, bleedAmount: 0, affectedWitnesses: [] };
        }
        const bleedAmount = Math.max(1, Math.floor(state.shocks || 1));
        const affectedWitnesses = [];
        for (const witness of witnesses) {
            if (!witness) continue;
            if (!witness.stressState) witness.stressState = {};
            if (!witness.stressState[dieId]) {
                witness.stressState[dieId] = { stress: 0, strains: 0, shocks: 0, maxStress: 6, stressStrainLimit: 2 };
            }
            const wState = witness.stressState[dieId];
            wState.stress = Math.min(wState.maxStress, wState.stress + bleedAmount);
            affectedWitnesses.push(witness.name || witness.id || 'witness');
        }
        return { ok: true, overstressed: true, bleedAmount, affectedWitnesses };
    }

    /**
     * 54-card Stress/Trauma effect dispatcher (4 suits x 13 ranks + 2 Jokers).
     */
    dispatchStressCardEffect(character, card, { dieId = 'default' } = {}) {
        if (!character || !card) return { ok: false, error: 'CHARACTER_AND_CARD_REQUIRED' };
        const name = String(card.name || card.rank || '');
        const rawSuit = String(card.suit || '').toLowerCase();
        const isJoker = /joker/i.test(name) || /joker/i.test(rawSuit);

        let suit = 'Spades';
        if (isJoker) suit = 'Joker';
        else if (rawSuit.includes('heart') || name.includes('♥')) suit = 'Hearts';
        else if (rawSuit.includes('diamond') || name.includes('♦')) suit = 'Diamonds';
        else if (rawSuit.includes('club') || name.includes('♣')) suit = 'Clubs';
        else if (rawSuit.includes('spade') || name.includes('♠')) suit = 'Spades';

        const pips = isJoker ? 14 : Math.max(1, Math.min(13, parseInt(card.pips ?? card.value ?? 1, 10) || 1));
        const severity = pips >= 11 ? 'severe' : pips >= 6 ? 'moderate' : 'minor';

        let effectType = 'Stun';
        let applied = null;
        if (suit === 'Hearts') {
            effectType = 'Distress:Social';
            applied = this.applyDistress(character, card);
        } else if (suit === 'Diamonds') {
            effectType = 'Strain:Mental';
            this.addShock(character, dieId, severity === 'severe' ? 2 : 1);
            applied = { shockAdded: severity === 'severe' ? 2 : 1 };
        } else if (suit === 'Clubs') {
            effectType = 'Exhaustion:Physical';
            this.addShock(character, dieId, 1);
            applied = { shockAdded: 1 };
        } else if (suit === 'Spades') {
            effectType = pips >= 10 ? 'Trauma:Existential' : 'Distress:Existential';
            applied = pips >= 10 ? this.applyTrauma(character, card) : this.applyDistress(character, card);
        } else {
            effectType = 'Catastrophic:Joker';
            this.addShock(character, dieId, 2);
            applied = this.applyTrauma(character, card);
        }

        return { ok: true, cardName: name || `${pips} ${suit}`, suit, pips, severity, effectType, applied };
    }
}

export default new T13NE_Stress();




