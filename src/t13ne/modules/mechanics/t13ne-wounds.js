import Logger from "../../core/Logger.js";
import CodexLoader from "../codex/CodexLoader.js";
import { WOUND_LEVELS } from "../systems/T13SessionRules.js";
export {
	HEALING_MODES,
	HEALING_MODE_NAMES,
	calculateHealingDifficulty,
	calculateNaturalRegenDurationPips,
	resolveHealingAttempt,
	applyHealingToCompositeTarget
} from "./T13HealingRules.js";

/**
 * T13NE Wounds Module
 * Manages the generation and description of physical and psychological wounds.
 */
class T13NE_Wounds {
	constructor() {
		this.initialized = false;
	}

	async initialize() {
		if (this.initialized) return;
		this.initialized = true;
		Logger.message("T13NE_Wounds: Initialized.");
	}

	/**
	 * Generates a wound description.
	 * @param {string} lvl - The wound level index.
	 * @param {string} mode - The display mode ('svg', 'jsvg', or default).
	 * @returns {string} HTML description of the wound.
	 */
	getWound(lvl, mode) {
		const idx = Number(lvl);
		const canonLevel = Number.isInteger(idx) ? WOUND_LEVELS[idx] : null;
		const level = canonLevel ? {
			Name: canonLevel.name,
			Base_Pips: canonLevel.basePips,
			Min_Pips: canonLevel.minPips ?? canonLevel.basePips,
			Description: canonLevel.description || `Wound level ${canonLevel.name}`,
			Wound_Roll: '',
			Wound_Ordeal: '',
			Negative_Normal: '',
			Negative_Extreme: '',
			Positive_Normal: '',
			Positive_Extreme: ''
		} : null;
		if (!level) {
			Logger.warn(`T13NE_Wounds: Wound level '${lvl}' not found.`);
			return "Unknown Wound";
		}

		if (mode === 'svg' || mode === 'jsvg') {
			return `<div><strong class="t13ne-woundname">${level['Name']}</strong><details><summary></summary><p class="t13ne-base-pips">Base Pips to summon: ${level['Base_Pips']}</p><p class="t13ne-min-pips">Limit Card Pips: ${level['Min_Pips']}</p><p class="t13ne-desc">${level['Description']}</p><details class="t13ne-roll"><summary>Rules</summary>${level['Wound_Roll']}</details><details class="t13ne-ordeal"><summary>Ordeal Rules</summary>${level['Wound_Ordeal']}</details><details class="t13ne-psych"><summary>Psych Wounds</summary><details class="t13ne-negative"><summary>Negative Psych</summary><p class="t13ne-normal"><strong>Normal</strong>${level['Negative_Normal']}</p><p class="t13ne-extreme"><strong>Extreme</strong>${level['Negative_Extreme']}</p></details><details class="t13ne-positive"><summary>Positive Psych</summary><p class="t13ne-normal"><strong>Normal</strong>${level['Positive_Normal']}</p><p class="t13ne-extreme"><strong>Extreme</strong>${level['Positive_Extreme']}</p></details></details></details></div>`;
		} else {
			return `<div><details><summary><strong>Wound: </strong><span class="t13ne-woundname">${level['Name']}</span></summary><p class="t13ne-base-pips">Base Pips to summon: ${level['Base_Pips']}</p><p class="t13ne-min-pips">Limit Card Pips: ${level['Min_Pips']}</p><p class="t13ne-desc">${level['Description']}</p><details class="t13ne-roll"><summary>Rules: </summary>${level['Wound_Roll']}</details><details class="t13ne-ordeal"><summary>Ordeal Rules: </summary>${level['Wound_Ordeal']}</details><details class="t13ne-psych"><summary>Psych Wounds</summary><details class="t13ne-negative"><summary>Negative Psych</summary><p class="t13ne-normal"><strong>Normal: </strong>${level['Negative_Normal']}</p><p class="t13ne-extreme"><strong>Extreme: </strong>${level['Negative_Extreme']}</p></details><details class="t13ne-positive"><summary>Positive Psych</summary><p class="t13ne-normal"><strong>Normal: </strong>${level['Positive_Normal']}</p><p class="t13ne-extreme"><strong>Extreme: </strong>${level['Positive_Extreme']}</p></details></details></details></div>`;
		}
	}

	resolveSoakLayers(options) {
		return resolveSoakLayers(options);
	}

	triggerFreshnessOnAction(wounds, actionContext) {
		return triggerFreshnessOnAction(wounds, actionContext);
	}

	applySizeShiftToCards(cards, sizeShift, options) {
		return applySizeShiftToCards(cards, sizeShift, options);
	}

	createPsychWound(options) {
		return createPsychWound(options);
	}
}

export const DEFAULT_SOAK_LAYER_ORDER = Object.freeze([
	'cover',
	'barrier',
	'ward',
	'armor',
	'natural'
]);

export const WOUND_FRESHNESS_STATES = Object.freeze([
	'Fresh',
	'Treated',
	'Stabilized',
	'Re-opened',
	'Festering'
]);

export const PSYCH_POLARITIES = Object.freeze(['Negative', 'Positive']);
export const PSYCH_INTENSITIES = Object.freeze(['Normal', 'Extreme']);

function levelFromPips(pips) {
	const p = Math.max(0, Number(pips) || 0);
	if (p <= 0) return 0;
	for (let lvl = 6; lvl >= 1; lvl--) {
		const base = Number(WOUND_LEVELS[lvl]?.basePips ?? lvl * 2);
		if (p >= base) return lvl;
	}
	return 1;
}

/**
 * Resolves incoming damage pips against an ordered stack of Soak layers.
 * Each layer may specify { id, type, soakPips, durability, maxDurability, piercingResistance }.
 */
export function resolveSoakLayers({
	incomingPips = 0,
	layers = [],
	layerOrder = DEFAULT_SOAK_LAYER_ORDER,
	armorPiercing = 0,
	stakes = null,
	maxSoakLevels = null
} = {}) {
	let remainingPips = Math.max(0, Number(incomingPips) || 0);
	const ap = Math.max(0, Number(armorPiercing) || 0);
	const orderIndex = (type) => {
		const idx = layerOrder.indexOf(String(type || '').toLowerCase());
		return idx === -1 ? layerOrder.length : idx;
	};

	const sortedLayers = [...(Array.isArray(layers) ? layers : [])]
		.map(l => ({ ...l }))
		.sort((a, b) => orderIndex(a.type) - orderIndex(b.type));

	const layerResults = [];
	for (const layer of sortedLayers) {
		if (remainingPips <= 0) {
			layerResults.push({
				id: layer.id || layer.type,
				type: layer.type || 'armor',
				absorbedPips: 0,
				remainingDurability: layer.durability ?? null,
				broken: false
			});
			continue;
		}
		const baseSoak = Math.max(0, Number(layer.soakPips) || 0);
		const effectiveSoak = Math.max(0, baseSoak - ap);
		const absorbed = Math.min(remainingPips, effectiveSoak);
		remainingPips -= absorbed;

		let remainingDurability = layer.durability ?? null;
		let broken = false;
		if (remainingDurability !== null && absorbed > 0) {
			remainingDurability = Math.max(0, Number(remainingDurability) - 1);
			if (remainingDurability === 0) broken = true;
		}

		layerResults.push({
			id: layer.id || layer.type,
			type: layer.type || 'armor',
			absorbedPips: absorbed,
			remainingDurability,
			broken
		});
	}

	const initialWoundLevel = levelFromPips(incomingPips);
	let resultingWoundLevel = levelFromPips(remainingPips);
	const STAKE_SOAK_CAPS = { low: 3, medium: 2, high: 3, extreme: 4, soul: 1, paradoxical: 2, honour: 1, seelie: 2, unseelie: 3 };
	const soakCap = maxSoakLevels !== null && maxSoakLevels !== undefined
		? Math.max(0, Number(maxSoakLevels))
		: (stakes ? STAKE_SOAK_CAPS[String(stakes).trim().toLowerCase()] ?? null : null);
	if (soakCap !== null) {
		resultingWoundLevel = Math.max(resultingWoundLevel, Math.max(0, initialWoundLevel - soakCap));
	}

	return {
		incomingPips: Math.max(0, Number(incomingPips) || 0),
		remainingPips,
		totalAbsorbed: Math.max(0, Number(incomingPips) || 0) - remainingPips,
		initialWoundLevel,
		maxSoakLevelsApplied: soakCap,
		resultingWoundLevel,
		layers: layerResults
	};
}

/**
 * Evaluates and updates wound freshness states when a character takes an action.
 * - Strenuous/combat actions can Re-open Fresh or Treated wounds, or Fester Re-opened wounds.
 * - Stabilized wounds resist normal actions, only Re-opening on extreme exertion.
 */
export function triggerFreshnessOnAction(wounds = [], {
	actionType = 'standard',
	strenuous = false,
	extreme = false,
	ageIncrement = 1
} = {}) {
	const list = Array.isArray(wounds) ? wounds : [];
	const triggers = [];
	const updatedWounds = list.map((w) => {
		const wound = { ...w };
		const prev = wound.freshness || 'Fresh';
		let next = prev;
		let penaltyPips = 0;

		if (strenuous || extreme || actionType === 'combat' || actionType === 'exertion') {
			if (prev === 'Fresh') {
				next = 'Re-opened';
				penaltyPips = Math.max(1, Number(wound.level) || 1);
			} else if (prev === 'Treated') {
				next = 'Re-opened';
				penaltyPips = 1;
			} else if (prev === 'Re-opened') {
				next = 'Festering';
				penaltyPips = Math.max(2, (Number(wound.level) || 1) + 1);
			} else if (prev === 'Stabilized' && extreme) {
				next = 'Re-opened';
				penaltyPips = 1;
			}
		}

		wound.freshness = next;
		wound.age = (Number(wound.age) || 0) + Math.max(0, Number(ageIncrement) || 0);

		if (next !== prev || penaltyPips > 0) {
			triggers.push({
				woundId: wound.id || null,
				previousFreshness: prev,
				newFreshness: next,
				penaltyPips
			});
		}
		return wound;
	});

	return {
		updatedWounds,
		triggers,
		totalPenaltyPips: triggers.reduce((sum, t) => sum + t.penaltyPips, 0)
	};
}

/**
 * Applies per-card Size Shift to incoming damage cards and generates collateral cards
 * when positive Size Shift overflows or scales beyond single-target capacity.
 */
export function applySizeShiftToCards(cards = [], sizeShift = 0, {
	pipsPerShift = 2,
	collateralThreshold = 13
} = {}) {
	const shift = Math.trunc(Number(sizeShift) || 0);
	const step = Math.max(1, Number(pipsPerShift) || 2);
	const threshold = Math.max(1, Number(collateralThreshold) || 13);

	const shiftedCards = [];
	const collateralCards = [];

	for (const card of (Array.isArray(cards) ? cards : [])) {
		const basePips = Math.max(0, Number(card?.pips) || 0);
		const rawShifted = Math.max(0, basePips + shift * step);
		const primaryPips = shift > 0 ? Math.min(threshold, rawShifted) : rawShifted;

		shiftedCards.push({
			...card,
			originalPips: basePips,
			pips: primaryPips,
			sizeShift: shift,
			woundLevel: levelFromPips(primaryPips)
		});

		if (shift > 0 && rawShifted > threshold) {
			let overflow = rawShifted - threshold;
			while (overflow > 0) {
				const colPips = Math.min(threshold, overflow);
				collateralCards.push({
					suit: card?.suit || 'Spades',
					pips: colPips,
					isCollateral: true,
					sourceSizeShift: shift,
					woundLevel: levelFromPips(colPips)
				});
				overflow -= colPips;
			}
		}
	}

	return {
		sizeShift: shift,
		shiftedCards,
		collateralCards,
		totalCollateralCards: collateralCards.length
	};
}

/**
 * Creates a canonical Psych Wound record with polarity (Negative/Positive) and intensity (Normal/Extreme).
 */
export function createPsychWound({
	id = null,
	level = 1,
	polarity = 'Negative',
	intensity = 'Normal',
	description = ''
} = {}) {
	const lvl = Math.max(1, Math.min(6, Math.trunc(Number(level) || 1)));
	const pol = PSYCH_POLARITIES.includes(polarity) ? polarity : 'Negative';
	const inten = PSYCH_INTENSITIES.includes(intensity) ? intensity : 'Normal';
	const canon = WOUND_LEVELS[lvl] || { name: 'Distracting', basePips: 2 };

	return {
		id: id || `psych-${lvl}-${pol.toLowerCase()}-${inten.toLowerCase()}`,
		kind: 'Psych',
		level: lvl,
		name: canon.name,
		pips: Number(canon.basePips ?? lvl * 2),
		polarity: pol,
		intensity: inten,
		freshness: 'Fresh',
		description: description || `${pol} (${inten}) ${canon.name} Psych Wound`
	};
}

export default new T13NE_Wounds();






