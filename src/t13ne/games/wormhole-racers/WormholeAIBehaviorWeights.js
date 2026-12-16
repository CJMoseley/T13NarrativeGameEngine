import { computeCanonicalGeometry } from '../../modules/mechanics/T13GeometryRuntime.js';
import { normalizeCharacterIChing } from '../../modules/mechanics/T13IChingRuntime.js';

/**
 * Derives normalized behavioral weights (0..1) from Geometry for Wormhole Racers AI.
 */
export function deriveGeometryBehaviorWeights(profileOrName) {
    const p = typeof profileOrName === 'object' && profileOrName?.GeoHarmonics
        ? profileOrName
        : computeCanonicalGeometry(profileOrName);
    const g = p.GeometryNumber;

    const base = {
        aggression: 0.5,
        reflexes: 0.5,
        planning: 0.5,
        precision: 0.5,
        defense: 0.5,
        riskTaking: 0.5,
        cooperation: 0.5
    };

    switch (g) {
        case 1: // Circle
            base.aggression = 0.78; base.precision = 0.65; base.cooperation = 0.25; base.riskTaking = 0.7; break;
        case 2: // Half-Moon
            base.cooperation = 0.85; base.defense = 0.7; base.aggression = 0.3; base.planning = 0.65; break;
        case 3: // Triangle
            base.reflexes = 0.82; base.riskTaking = 0.68; base.precision = 0.62; base.planning = 0.45; break;
        case 4: // Square
            base.precision = 0.82; base.defense = 0.78; base.planning = 0.75; base.riskTaking = 0.28; break;
        case 5: // Pentagon
            base.riskTaking = 0.9; base.reflexes = 0.78; base.aggression = 0.72; base.defense = 0.3; break;
        case 6: // Hexagon
            base.planning = 0.8; base.cooperation = 0.76; base.defense = 0.68; base.precision = 0.7; break;
        case 7: // Heptagon
            base.planning = 0.9; base.precision = 0.84; base.aggression = 0.38; base.reflexes = 0.6; break;
        case 8: // Octagon
            base.aggression = 0.84; base.planning = 0.74; base.precision = 0.72; base.cooperation = 0.36; break;
        case 9: // Nonagon
            base.cooperation = 0.82; base.defense = 0.74; base.reflexes = 0.66; base.aggression = 0.52; break;
        case 10: // Decagon (10/1)
            base.aggression = 0.88; base.riskTaking = 0.82; base.precision = 0.72; base.defense = 0.34; break;
        case 11: // Undecagon (11/2)
            base.reflexes = 0.86; base.planning = 0.78; base.cooperation = 0.66; base.aggression = 0.42; break;
        case 12: // Dodecagon (12/3)
            base.cooperation = 0.78; base.reflexes = 0.76; base.precision = 0.74; base.planning = 0.72; break;
        case 13: // Triskaidecagon (13/4)
            base.planning = 0.84; base.riskTaking = 0.78; base.precision = 0.76; base.defense = 0.62; break;
        default: // Void (0)
            base.reflexes = 0.72; base.riskTaking = 0.74; base.planning = 0.55; break;
    }

    if (p.Soul && p.Soul !== g) {
        const soulBonus = (p.Soul % 3 === 0) ? 0.08 : -0.04;
        base.reflexes = Math.max(0.1, Math.min(0.98, base.reflexes + soulBonus));
    }
    return base;
}

/**
 * Maps Upper/Lower Trigrams + Changing-Line count into normalized AI behavior modifiers.
 */
export function deriveIChingBehaviorBiases(ichingInput) {
    const profile = normalizeCharacterIChing(ichingInput);
    const biases = {
        aggression: 0,
        reflexes: 0,
        planning: 0,
        precision: 0,
        defense: 0,
        riskTaking: 0,
        cooperation: 0
    };

    const applyTrigram = (triName = '', weight = 0.08) => {
        const t = String(triName).toLowerCase();
        if (t.includes('heaven')) { biases.aggression += weight; biases.riskTaking += weight * 0.6; }
        else if (t.includes('earth')) { biases.defense += weight; biases.cooperation += weight * 0.8; biases.aggression -= weight * 0.4; }
        else if (t.includes('thunder')) { biases.reflexes += weight * 1.1; biases.aggression += weight * 0.7; biases.riskTaking += weight * 0.8; }
        else if (t.includes('water')) { biases.planning += weight; biases.riskTaking += weight * 0.7; }
        else if (t.includes('mountain')) { biases.precision += weight; biases.defense += weight; biases.riskTaking -= weight * 0.5; }
        else if (t.includes('wind') || t.includes('wood')) { biases.planning += weight * 0.9; biases.precision += weight * 0.8; biases.cooperation += weight * 0.5; }
        else if (t.includes('fire')) { biases.precision += weight * 0.7; biases.aggression += weight * 0.8; biases.reflexes += weight * 0.6; }
        else if (t.includes('lake')) { biases.cooperation += weight; biases.reflexes += weight * 0.6; }
    };

    if (profile.upperTrigram) applyTrigram(profile.upperTrigram.name, 0.09);
    if (profile.lowerTrigram) applyTrigram(profile.lowerTrigram.name, 0.07);

    const lineCount = profile.changingLines.length;
    if (lineCount === 0) {
        biases.precision += 0.08;
        biases.defense += 0.06;
        biases.riskTaking -= 0.05;
    } else if (lineCount >= 4) {
        biases.riskTaking += 0.09;
        biases.reflexes += 0.07;
    } else {
        biases.planning += 0.04;
    }

    return {
        hexagramNumber: profile.hexagramNumber,
        hexagramName: profile.hexagramName,
        relatingHexagramNumber: profile.relatingHexagramNumber,
        changingLineCount: lineCount,
        isUnchanging: profile.isUnchanging,
        isTwisted: profile.isTwisted,
        biases
    };
}

export default {
    deriveGeometryBehaviorWeights,
    deriveIChingBehaviorBiases
};
