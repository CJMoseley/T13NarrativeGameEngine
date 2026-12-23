let codexLoaderInstance = null;

/**
 * Creates a 64-bit FNV-1a hash from a string and returns it as a hex string.
 * This is a non-cryptographic hashing function, suitable for generating unique IDs.
 * It's a lightweight, synchronous alternative to cryptographic hashes like MD5 or SHA.
 * @param {string} str The string to hash.
 * @returns {string} A hexadecimal hash string.
 */
function stringToHash(str) {
    const MASK64 = (1n << 64n) - 1n;
    let hash = 1469598103934665603n; // FNV-1a 64-bit offset basis

    for (let i = 0; i < str.length; i++) {
        hash ^= BigInt(str.charCodeAt(i));
        hash = (hash * 1099511628211n) & MASK64; // FNV-1a 64-bit prime
    }

    return hash.toString(16);
}

let diceDataCache = null;


/**
 * @fileoverview Fired during plugin activation. Boons
 * @version 1.0.0
 * @author CJMoseley <t13@cjmoseley.co.uk>
 * @see {@link http://www.cjmoseley.co.uk}
 * @license GPL-2.0
 * @description This class defines all code necessary to run during the plugin's activation.
 * @namespace T13
 * 
 * 
 */
class T13Boons {
    /**
     * Retrieves the dice string for a given boon value by looking it up in the codex.
     * @param {number} boon The boon value.
     * @param {boolean} asArray This parameter is unused but kept for signature consistency.
     * @returns {Promise<string>} A promise that resolves to the dice string or a placeholder.
     */
    static async getDiceForBoon(boon, asArray = false) {
        if (diceDataCache === null) {
            if (!codexLoaderInstance) {
                const mod = await import('../codex/CodexLoader.js');
                codexLoaderInstance = mod.default;
            }
            diceDataCache = await codexLoaderInstance.getData('dice') || false;
        }

        if (!diceDataCache || diceDataCache.length === 0) {
            console.error("Could not load dice data for boons or data is empty.");
            return `[Dice for Boon ${boon}]`;
        }

        const boonNumber = parseInt(boon, 10);

        let bestMatch = null;
        let maxBoonFound = -1;

        for (const die of diceDataCache) {
            const currentBoon = parseInt(die.Boon, 10);

            if (currentBoon === boonNumber) {
                // Exact match found, this is the best possible result.
                return die.Die;
            }

            if (currentBoon < boonNumber && currentBoon > maxBoonFound) {
                maxBoonFound = currentBoon;
                bestMatch = die;
            }
        }

        if (bestMatch) {
            return bestMatch.Die;
        } else {
            // This happens if the requested boon is smaller than any boon in the dataset.
            // In this case, find the smallest boon available as a fallback.
            let smallestBoonDie = diceDataCache.reduce((prev, curr) => {
                return (parseInt(prev.Boon, 10) < parseInt(curr.Boon, 10)) ? prev : curr;
            });
            return smallestBoonDie.Die;
        }
    }

    /**
     * @description gets the absolute boon value from a boon object or number
     * @param {object|number} boon 
     * @returns {number}
     * @memberof T13Boons
     * @static
     * @method getBoonAbsolute
     * 
     */
    static getBoonAbsolute(boon) {
        if (typeof boon === 'object' && boon !== null && 'Scale' in boon && 'Boon' in boon) {
            return parseInt(boon.Scale, 10) + parseInt(boon.Boon, 10);
        } else {
            return boon;
        }
    }

    /**
     * @description adds boons together
     * @param  {...any} boons 
     * @returns {string|number}
     * @memberof T13Boons
     * @static
     * @method addBoons
     * 
     */
    static addBoons(...boons) {
        let value = 0;
        if (boons.length > 0 && typeof boons[0] === 'string') {
            boons = boons[0].split('+');
        }
        for (const boon of boons) {
            value += this.getBoonValue(boon);
        }
        let nboon = this.getBoonReduced(value);
        if (value > this.getBoonValue(nboon)) {
            nboon += 1;
        }
        return nboon;
    }

    /**
     * Combines cooperative Values with asymptotic coordination caps:
     * - mode: 'adhoc' caps at 1 × Super-Value of the highest anchor Boon
     * - mode: 'horde' caps at 2 × Super-Value (or maxSingleValue if legacyCap is true)
     * Supports numeric Boons and { boon, scale, count } batch entries.
     */
    static _rustWasm = null;

    static attachRustWasm(rulesBridge) {
        this._rustWasm = rulesBridge || null;
    }

    static combineCooperativeValues(entries = [], options = {}) {
        const mode = options.mode || 'adhoc';
        const legacyCap = Boolean(options.legacyCap);
        if (!Array.isArray(entries) || entries.length === 0) return 0;

        if (this._rustWasm && entries.length <= 1024 && typeof this._rustWasm.combineCooperativeBatch === 'function') {
            return this._rustWasm.combineCooperativeBatch(entries, { mode, legacyCap });
        }

        let totalValue = 0;
        let anchorBoon = 0;
        let maxSingleValue = 0;

        for (const entry of entries) {
            let boon = 0;
            let scale = 0;
            let count = 1;
            if (typeof entry === 'number') {
                boon = entry;
            } else if (entry && typeof entry === 'object') {
                boon = Number(entry.boon || 0);
                scale = Number(entry.scale || 0);
                count = Math.max(0, Number(entry.count ?? 1));
            }
            const effectiveBoon = boon + scale;
            const val = this.getBoonValue(effectiveBoon);
            if (effectiveBoon > anchorBoon) anchorBoon = effectiveBoon;
            if (val > maxSingleValue) maxSingleValue = val;
            totalValue += (typeof val === 'number' ? val : 0) * count;
        }

        const superVal = this.getBoonSuperValue(anchorBoon);
        let cap = (mode === 'horde') ? (2 * superVal) : superVal;
        if (mode === 'horde' && legacyCap) {
            cap = Math.min(cap, maxSingleValue);
        }
        const finalValue = Math.min(totalValue, cap);
        let nboon = this.getBoonReduced(finalValue);
        if (finalValue > this.getBoonValue(nboon)) {
            nboon += 1;
        }
        return nboon;
    }

    static calculateReducedBoonSum(boons = []) {
        const totalValue = (Array.isArray(boons) ? boons : []).reduce((sum, b) => sum + this.getBoonValue(b), 0);
        return this.getBoonReduced(totalValue);
    }

    static calculateMonsterFacetValue(baseBoon, activeMonsterFacetCount = 1) {
        const baseValue = this.getBoonValue(baseBoon);
        const scaledValue = baseValue * (1 + Number(activeMonsterFacetCount || 0));
        return { scaledValue, effectiveBoon: this.getBoonReduced(scaledValue) };
    }

    /**
     * @description gets half a boon
     * @param {number} boon 
     * @returns {number}
     * @memberof T13Boons
     * @static
     * @method getHalfBoon
     * 
     */
    static getHalfBoon(boon) {
        return this.getBoonReduced(0.5 * this.getBoonValue(boon));
    }

    /**
     * @description gets the value of a boon
     * @param {number} boon 
     * @returns {number|string}
     * @memberof T13Boons
     * @static
     * @method getBoonValue
     * 
     */
    static getBoonValue(boon) {
        boon = this.getBoonAbsolute(boon);
        let mul = 1;
        if (boon < 0) {
            boon = Math.abs(boon);
            mul = -1;
        }
        if (boon === 0) {
            return 0;
        } else if (boon >= 99850) {
            // In the PHP, this returns a script tag. In JS, check browser globals safely.
            if (typeof window !== 'undefined' && window.T13NE && window.T13NE.Render && window.T13NE.CE) {
                window.T13NE.Render(window.T13NE.CE("span", { className: "t13ne-bignumbers" }, this.getBoonValue(boon)));
            }
            return `[Rendering big number for boon ${boon}]`;

        } else {
            return mul * Math.round(boon * (Math.pow(2, (Math.pow(boon, (1 / 3))))));
        }
    }

    /**
     * Gets the Super-Value of a boon: Value(Value(boon)) per docs/rules/Boons.md.
     * @param {number} boon
     * @returns {number}
     * @memberof T13Boons
     * @static
     * @method getBoonSuperValue
     */
    static getBoonSuperValue(boon) {
        const b = this.getBoonAbsolute(boon);
        if (!Number.isFinite(b) || b === 0) return 0;
        const inner = this.getBoonValue(b);
        return typeof inner === 'number' ? this.getBoonValue(inner) : inner;
    }

    /**
     * @description gets the reduced boon value
     * @param {number} boon 
     * @param {boolean} score 
     * @returns {number|string}
     * @memberof T13Boons
     * @static
     * @method getBoonReduced
     */
    static getBoonReduced(boon, score = false) {
        let mul = 1;
        boon = this.getBoonAbsolute(boon);
        if (!isNaN(boon)) {
            if (boon < 0) {
                boon = Math.abs(boon);
                mul = -1;
            }
            
            if (boon > 1 && boon < 9223372036854775807) {
                // Exact O(log N) binary search over k = 0..200000 (k/2) matching PHP T13Boons::getBoonReduced
                let lo = 0;
                let hi = 200000;
                while (lo < hi) {
                    const mid = Math.ceil((lo + hi) / 2);
                    const val = this.getBoonValue(mid / 2);
                    if (typeof val === 'number' && val <= boon) {
                        lo = mid;
                    } else {
                        hi = mid - 1;
                    }
                }
                const retval = score ? (lo / 2) : Math.floor(lo / 2);
                return retval * mul;
            }
            if (boon <= 2) {
                return mul * boon / 2;
            }
        } else {
            return `Look I don't know how this happened, but that (${boon}) was no Boon.`;
        }
    }

    /**
     * @description gets the boon score
     * @param {number} boon 
     * @returns {number|string}
     * @memberof T13Boons
     * @static
     * @method getBoonScore
     */
    static getBoonScore(boon) {
        return this.getBoonReduced(boon, true);
    }

    /**
     * @description gets the boon draw
     * @param {number} boon 
     * @returns {number|string}
     * @memberof T13Boons
     * @static
     * @method getBoonDraw
     */
    static getBoonDraw(boon) {
        return this.getBoonReduced(this.getBoonReduced(boon));
    }

    /**
     * @description creates a boon table
     * @param {number} min 
     * @param {number} max 
     * @returns {string}
     * @memberof T13Boons
     * @static
     * @method boonTable
     */
    static async boonTable(min = 1, max = 26) {
        let ret = '<div class="t13ne-tablewrap"><table class="t13ne-table"><thead><tr><th class="t13ne-draw">Draw ðŸƒ</th><th class="t13ne-score">Score</th><th><span class="t13ne-boon"><strong>Boon</strong></span></th><th class="t13ne-value">Value</th><th class="t13ne-supervalue">Super-Value</th><th class="t13ne-boon-dice"> ðŸŽ² </th></tr></thead><tbody>';
        if (min < 1) {
            min = 1;
        }
        if (max <= min) {
            max = min + 1;
        }
        for (let i = min; i <= max; i++) {
            ret += `<tr><td class="t13ne-draw">${this.getBoonDraw(i)}</td>`;
            ret += `<td class="t13ne-score">${this.getBoonReduced(i)}</td>`;
            ret += `<td class="t13ne-boon"><strong>${i}</strong></td>`;
            ret += `<td class="t13ne-value">${this.getBoonValue(i)}</td>`;
            ret += `<td class="t13ne-supervalue">${this.getBoonSuperValue(i)}</td>`;
            ret += `<td class="t13ne-boon-dice">${await this.getDiceForBoon(i, false)}</td></tr>`;
        }
        ret += '</tbody><tfoot><tr><td class="t13ne-draw">Draw ðŸƒ</td><td class="t13ne-score">Average Score</td><td class="t13ne-boon"><strong>Boon</strong></td><td class="t13ne-value">Value</td><td class="t13ne-supervalue">Super-Value</td><td class="t13ne-boon-dice"> ðŸŽ² </td></tr></tfoot></table></div>';
        return ret;
    }

    /**
     * @description writes a boon
     * @param {number} boon 
     * @returns {string}
     * @memberof T13Boons
     * @static
     * @method writeBoon
     */
    static writeBoon(boon) {
        return `<span class="t13ne-boon" data-t13ne-boon="${boon}"><strong>${boon}</strong> (Value:${this.getBoonValue(boon).toLocaleString()}) [${this.getBoonReduced(boon).toLocaleString()}/${this.getBoonDraw(boon).toLocaleString()}]</span>`;
    }

    /**
     * @description writes a bane
     * @param {number} boon 
     * @returns {string}
     * @memberof T13Boons
     * @static
     * @method writeBane
     */
    static writeBane(boon) {
        return `<span class="t13ne-bane" data-t13ne-bane="${boon}"><strong>${boon}</strong> (Value:${this.getBoonValue(boon).toLocaleString()}) [${this.getBoonReduced(boon).toLocaleString()}/${this.getBoonDraw(boon).toLocaleString()}]</span>`;
    }

    /**
     * @description writes a full boon
     * @param {number} boon 
     * @param {boolean} t 
     * @param {boolean} bane 
     * @param {boolean} annex 
     * @returns {string}
     * @memberof T13Boons
     * @static
     * @method writeFullBoon
     */
    static async writeFullBoon(boon, t = true, bane = false, annex = false) {
        boon = this.getBoonAbsolute(boon);
        if (!isNaN(parseInt(boon, 10))) {
            let value, val, woon, superVal, score, draw, dice;
            if (annex) { //annex passes in Value not Boon
                value = boon;
                val = value.toLocaleString();
                boon = this.getBoonReduced(value);
                woon = boon.toLocaleString();
                superVal = this.getBoonValue(value).toLocaleString();
                score = this.getBoonReduced(boon).toLocaleString();
                draw = this.getBoonDraw(boon).toLocaleString();
                dice = await this.getDiceForBoon(boon);
            } else {
                woon = boon.toLocaleString();
                val = this.getBoonValue(boon).toLocaleString();
                superVal = this.getBoonValue(this.getBoonValue(boon)).toLocaleString();
                score = this.getBoonReduced(boon).toLocaleString();
                draw = this.getBoonDraw(boon).toLocaleString();
                dice = await this.getDiceForBoon(boon);
            }
            let title = '';
            let scoret = 'Score';
            let drawt = 'Draw ðŸƒ';
            if (t) {
                title = 'Boon: ';
                if (bane) {
                    title = 'Bane: ';
                    scoret = 'Marks';
                    drawt = 'Ruins';
                }
            }

            return `<details class="t13ne-bane" data-t13ne-bane="${boon}"><summary><strong>${title} ${woon}</strong>[${score}/${draw}]</summary><section>
			<div class="t13ne-dice"><strong>Dice ðŸŽ²: </strong>${dice}</div>
			<div class="t13ne-score"><strong title="Average Rolled Score">${scoret}: </strong>[${score}]</div>
			<div class="t13ne-draw"><strong title="Average Card Draws">${drawt} : </strong>${draw}</div>
			<div class="t13ne-value"><strong>Value: </strong>(${val})</div>
			<div class="t13ne-super-value"><strong>Super-Value: </strong> {${superVal}}</div></section>
			</details>`;
        } else {
            return `This '${boon}' is not a boon!`;
        }
    }

    /**
     * @description compares two boons
     * @param {number} boon 
     * @param {number} vsboon 
     * @returns {string}
     * @memberof T13Boons
     * @static
     .method boonvsboon
     */
    static boonvsboon(boon, vsboon) {
        //the original Boon Test from the 1994 version of the game.
        let ret = "<!-- boon vs boon -->";
        const aval = this.getBoonValue(boon);
        const bval = this.getBoonValue(vsboon);
        const pera = Math.round(100 * (aval / (aval + bval)));
        const uniqueId = stringToHash(Date.now() + 'Yeah, make it a unique ID.' + Math.floor(Math.random() * 6001));
        return ret + `<span class="t13ne-boonvsboon"><span class="result">Percentage Chance=${pera}% </span><a href="#" onclick="rolldice('d100');" id="diceroll:${uniqueId}">Roll</a></span> `;
    }
}

export default T13Boons;
