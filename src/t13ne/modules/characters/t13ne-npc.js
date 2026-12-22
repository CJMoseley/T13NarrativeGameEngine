import Logger from "../../core/Logger.js";
import T13NE from '../../T13NE.js';
import { characterGuidance } from './t13ne-character-guidance.js';
import {
    normalizeCharacterIChing
} from '../mechanics/T13IChingRuntime.js';

/**
 * Memoized character trait projector for AI prompts across minimal, standard, and referee tiers.
 * Compresses multi-layered T13 personality state into a deterministic 6-field behavioral grammar.
 */
export class CharacterTraitProjector {
    constructor(character) {
        this.character = character;
        this.cache = new Map();
        this.isDirty = true;
    }

    markDirty() {
        this.isDirty = true;
        this.cache.clear();
    }

    projectPrompt(profile = 'standard') {
        if (!this.isDirty && this.cache.has(profile)) {
            return this.cache.get(profile);
        }
        const c = this.character || {};
        const name = Array.isArray(c.name) ? c.name[0] : (c.name || 'Unnamed');
        const persona = c.personaDetails?.Name || c.persona || 'None';
        const archetype = c.archetype || persona || 'Extra';
        const core = c.core || (Array.isArray(c.personalityAnnex?.cores) ? c.personalityAnnex.cores.join(', ') : 'None');
        const hexId = c.hexagramId || c.hexagram?.primary || c.ichingProfile?.hexagramNumber || 'Unset';
        const changingLines = c.changingLines || c.hexagram?.lines || 'None';
        const isShockLocked = Boolean(
            c.isShockLocked ||
            (c.stressState && Object.values(c.stressState).some(d => (d?.shocks || 0) > 0))
        );

        let text = `[Character: ${name}]\n`;
        if (profile === 'minimal') {
            text += `Voice/Mask: ${persona} (${archetype})\n`;
            text += `Seeks/Gain: ${c.topFacetAdjective || c.personaDetails?.Motivation || 'Unspecified'} | Hexagram: ${hexId}\n`;
        } else if (profile === 'standard') {
            text += `Voice/Mask: ${persona} | Core: ${core} | Archetype: ${archetype}\n`;
            text += `Seeks/Gain: ${c.personaDetails?.Motivation || 'Unspecified'} | Hexagram: ${hexId} (Changing Lines: ${JSON.stringify(changingLines)})\n`;
            text += `Pressured By: ${c.personaDetails?.Avoid || 'Unset'} | Facets: ${JSON.stringify(c.facetBoons || {})}\n`;
            text += `Vents Via: ${c.masterAnnex?.name || 'Direct Action'} | Significator: ${c.cardSignificator || 'Unassigned'}\n`;
            text += `Lockdown Posture: ${isShockLocked ? 'Action & Resource Locked (Shocked Die)' : 'Active'}\n`;
            text += `Relational Harmonics: ${c.geometry?.Geo?.Name || 'Unset'}\n`;
        } else if (profile === 'referee') {
            text += `FULL ENGINE PROJECTION:\nPersona: ${persona} | Core: ${core} | Archetype: ${archetype}\n`;
            text += `Gematria Value: ${c.gematriaScore || c.geometry?.geometryNumber || 0} | Harmonics: ${c.musicalKey || 'C Major'}\n`;
            text += `Facets & Annexes: ${JSON.stringify(c.annexes || c.subAnnexes || [])}\n`;
            text += `Shock States: ${JSON.stringify(c.shockedDice || c.stressState || {})} | Twist-Chi Relief Cost: ${c.twistChiReliefCost || 0}\n`;
            text += `Resolved Hitches: ${JSON.stringify(c.resolvedHitches || c.hitches || [])}\n`;
            if (c.expansions) text += `Expansions (Astrology/Hermetic): ${JSON.stringify(c.expansions)}\n`;
        }

        this.cache.set(profile, text);
        if (profile === 'referee') this.isDirty = false;
        return text;
    }
}

/**
 * T13NE NPC Handler
 * Prepares character data for AI consumption, breaking it down into
 * descriptors, capabilities, and motivation triggers (Gains).
 */
export class NPCController {
    constructor(character) {
        this.character = character;
        this.projector = character ? new CharacterTraitProjector(character) : null;
    }

    /**
     * Generates a system-agnostic profile for AI agents.
     * @param {object} [options] - Optional { interlocutor, stateMachine, promptTier }
     * @returns {Promise<object>}
     */
    async getAIProfile(options = {}) {
        const funcName = 'NPCController.getAIProfile';
        Logger.start(funcName, { name: this.character?.name });
        if (!this.character) {
            Logger.warn(`${funcName}: No character attached.`);
            return null;
        }

        const { interlocutor = null, stateMachine = null, promptTier = 'standard' } = options || {};
        if (!this.projector || this.projector.character !== this.character) {
            this.projector = new CharacterTraitProjector(this.character);
        }

        const charId = this.character.id || this.character.name;
        const psychosocialState = (stateMachine && typeof stateMachine.getCharacterState === 'function')
            ? stateMachine.getCharacterState(charId)
            : null;
        const interlocutorId = interlocutor ? (interlocutor.id || interlocutor.name) : null;
        const interlocutorImpression = (interlocutorId && this.character.impressions)
            ? (this.character.impressions[interlocutorId] ?? null)
            : null;

        const profile = {
            identity: this._getIdentity(),
            descriptors: await this._getDescriptors(),
            capabilities: this._getCapabilities(),
            geometry: await this._getGeometryProfile(),
            characterGuidance: characterGuidance(this.character.geometry),
            gains: await this._getGains(), // Gain Chis, Yins, Yangs
            ichingAdvice: await this._getIChingAdvice(),
            shadows: await this._getShadows(),
            catalysts: this._getCatalysts(),
            state: this._getCurrentState(),
            psychosocialState,
            interlocutorImpression,
            promptProjection: this.projector.projectPrompt(promptTier)
        };

        Logger.end(funcName);
        return profile;
    }

    _getIdentity() {
        return {
            name: this.character.name,
            type: this.character.charType,
            archetype: this.character.personaDetails?.Name || 'Unknown'
        };
    }

    async _getDescriptors() {
        const descriptors = [];
        if (this.character.description) descriptors.push(this.character.description);
        const Facets = T13NE.getModule('Facets');
        
        // Persona Details (including Shadow)
        if (this.character.personaDetails) {
            if (this.character.personaDetails.Name) descriptors.push(`Archetype: ${this.character.personaDetails.Name}`);
            if (this.character.personaDetails.Motivation) descriptors.push(`Motivation: ${this.character.personaDetails.Motivation}`);
            if (this.character.personaDetails.Avoid) descriptors.push(`Avoids: ${this.character.personaDetails.Avoid}`);
        }

        // Additional Personas from Personality Annex
        if (this.character.personalityAnnex && this.character.personalityAnnex.personas && Facets) {
             for (const pName of this.character.personalityAnnex.personas) {
                 // Avoid duplicating the primary persona if listed
                 if (pName !== this.character.personaDetails?.Name) {
                     const facet = await Facets.getFacet(pName);
                     const desc = facet && facet.Persona ? ` (Motivation: ${facet.Persona.Motivation})` : '';
                     descriptors.push(`Secondary Persona: ${pName}${desc}`);
                 }
             }
        }

        // Add hitches as descriptors (Flaws/Quirks) with Triggers
        if (this.character.hitches) {
            for (const h of this.character.hitches) {
                let desc = `${h.name}: ${h.description}`;
                // Try to get trigger info from tags or facet if Facets module is available
                if (h.tags && h.tags.facets && h.tags.facets.length > 0 && Facets) {
                     const f = await Facets.getFacet(h.tags.facets[0]);
                     if (f && f.Hitch_Rules) {
                         // Determine tier based on Bane (approximate)
                         let tier = 'Quirk';
                         if (h.bane >= 10) tier = 'Flaw';
                         if (h.bane >= 20) tier = 'Woe';
                         
                         if (f.Hitch_Rules[tier]) {
                             desc += ` (Trigger: ${f.Hitch_Rules[tier]})`;
                         }
                     }
                }
                descriptors.push(desc);
            }
        }

        // Add Facet tags if available
        if (this.character.tags && this.character.tags.facets) {
            descriptors.push(`Thematic Facets: ${this.character.tags.facets.join(', ')}`);
        }

        return descriptors;
    }

    _getCapabilities() {
        const capabilities = [];

        // Master Annex (for Extras)
        if (this.character.masterAnnex) {
            capabilities.push({
                name: this.character.masterAnnex.name,
                description: this.character.masterAnnex.description,
                type: 'Primary Ability'
            });
        }

        // Sub Annexes
        if (this.character.subAnnexes) {
            this.character.subAnnexes.forEach(a => {
                capabilities.push({
                    name: a.name,
                    description: a.description,
                    type: a.annexType || 'Skill'
                });
            });
        }

        return capabilities;
    }

    async _getShadows() {
        const shadows = [];
        const Facets = T13NE.getModule('Facets');

        // Primary Persona Shadow
        if (this.character.personaDetails && this.character.personaDetails.Shadow) {
            shadows.push(`Primary Shadow (${this.character.personaDetails.Name}): ${this.character.personaDetails.Shadow}`);
        }
        
        // Additional Personas
        if (this.character.personalityAnnex && this.character.personalityAnnex.personas && Facets) {
             for (const pName of this.character.personalityAnnex.personas) {
                 if (pName === this.character.personaDetails?.Name) continue;
                 const facet = await Facets.getFacet(pName);
                 if (facet && facet.Persona && facet.Persona.Shadow) {
                     shadows.push(`${pName} Shadow: ${facet.Persona.Shadow}`);
                 }
             }
        }
        return shadows;
    }

    async _getGeometryProfile() {
        if (!this.character.geometry || !this.character.geometry.Geo) return null;
        
        const geo = this.character.geometry.Geo;
        const harmonics = this.character.geometry.GeoHarmonics || {};
        
        return {
            name: geo.Name,
            description: geo.Geometry_Description,
            gift: {
                name: geo.Gift,
                description: geo.Gift_Description
            },
            goal: {
                name: geo.Goal,
                description: geo.Goal_Description
            },
            social: {
                harmonics: harmonics.Harmonic || [],
                dissonants: harmonics.Dissonant || [],
                perfect: harmonics.Perfect, // Soul Number / Perfect Harmony
                nemesis: harmonics.Nemesis,
                wolf: harmonics.Wolf,
                sustained: harmonics.Sustained
            }
        };
    }

    async _getGains() {
        const gains = {
            chi: [],
            yin: [],
            yang: [],
            stress: [],
            storage: []
        };
        const strip = (s) => s ? s.replace(/<[^>]*>?/gm, '') : '';
        const Facets = T13NE.getModule('Facets');
        const T13Geometry = T13NE.getModule('T13Geometry');
        const Resources = T13NE.getModule('Resources');

        // 1. Geometry Gains (Primary Source)
        if (this.character.geometry && this.character.geometry.Geo) {
            const geo = this.character.geometry.Geo;
            if (geo.Chi) gains.chi.push(`Geometry (${geo.Name}): ${strip(geo.Chi)}`);
            if (geo.Yang) gains.yang.push(`Geometry (${geo.Name}): ${strip(geo.Yang)}`);
            if (geo.Yin) gains.yin.push(`Geometry (${geo.Name}): ${strip(geo.Yin)}`);
        }

        // 2. Facade Gains (Chi)
        if (this.character.geometry && T13Geometry) {
             const facadeGeo = T13Geometry.Geometries[this.character.geometry.Facade];
             if (facadeGeo && facadeGeo.Chi) {
                 gains.chi.push(`Facade (${facadeGeo.Name}): ${strip(facadeGeo.Chi)}`);
             }
        }

        // 3. Chi Gains (Persona/Core)
        if (this.character.personaDetails && this.character.personaDetails.Gain_Chi) {
            gains.chi.push(`Persona (${this.character.personaDetails.Name}): ${strip(this.character.personaDetails.Gain_Chi)}`);
        }
        
        // Additional Personas
        if (this.character.personalityAnnex && this.character.personalityAnnex.personas && Facets) {
             for (const pName of this.character.personalityAnnex.personas) {
                 if (pName === this.character.personaDetails?.Name) continue;
                 const facet = await Facets.getFacet(pName);
                 if (facet && facet.Persona && facet.Persona.Gain_Chi) {
                     gains.chi.push(`Persona (${pName}): ${strip(facet.Persona.Gain_Chi)}`);
                 }
             }
        }

        // Core Gains
        if (this.character.personalityAnnex && this.character.personalityAnnex.cores && Facets) {
             for (const cName of this.character.personalityAnnex.cores) {
                 const facet = await Facets.getFacet(cName);
                 if (facet && facet.Core_Text) {
                     gains.chi.push(`Core (${cName}): ${strip(facet.Core_Text)}`);
                 }
             }
        }

        // Hitches (Triggering gains Chi)
        if (this.character.hitches && this.character.hitches.length > 0) {
            gains.chi.push("Hitches: Gain Chi whenever a Hitch is Triggered.");
        }

        // I-Ching Gains (normalized across both [hex1, hex2] and rich objects, including Unchanging & Twisted)
        if (this.character.iching || this.character.ichingProfile) {
            const ic = this.character.ichingProfile || normalizeCharacterIChing(this.character.iching, {
                name: Array.isArray(this.character.name) ? this.character.name[0] : this.character.name,
                geometryNumber: this.geometryData?.geometryNumber || 0
            });
            if (ic.isTwisted) {
                gains.chi.push('I-Ching (Twisted): Gains Twists instead of Chi until untwisted.');
            } else {
                for (const g of ic.gains || []) {
                    const target = String(g.Type || '').toLowerCase();
                    if (gains[target]) {
                        gains[target].push(`I-Ching (${ic.hexagramName}): ${g.Condition}`);
                    }
                }
                for (const lg of ic.changingLines || []) {
                    const target = String(lg.Type || '').toLowerCase();
                    if (gains[target]) {
                        gains[target].push(`I-Ching Line ${lg.Line} (${lg.lineName}): ${lg.Condition}`);
                    }
                }
                if (ic.isUnchanging && ic.unchangingPower) {
                    gains.chi.push(`Unchanging Edge (${ic.hexagramName}): ${ic.unchangingPower}`);
                }
            }
        }

        // Lite Character Specifics - Storage
        if (this.character.charType === 'Lite') {
            if (this.character.hitches) {
                for (const h of this.character.hitches) {
                    gains.storage.push(`Yin Storage: ${h.name} (Capacity based on Bane)`);
                }
            }
            if (this.character.subAnnexes) {
                for (const a of this.character.subAnnexes) {
                    gains.storage.push(`Yang Storage: ${a.name} (Capacity based on Boon)`);
                }
            }
        }

        return gains;
    }

    _getCatalysts() {
        if (!this.character.catalysts) return [];
        return this.character.catalysts.map(c => ({
            type: c.type,
            factor: c.factor,
            incentive: c.carrot,
            consequence: c.stick
        }));
    }

    _getCurrentState() {
        return {
            stress: this.character.stressState || {},
            sway: this.character.swayAccount ? this.character.swayAccount.getAllBalances() : {}
        };
    }

    async _getIChingAdvice() {
        const raw = this.character.ichingProfile || this.character.iching;
        if (!raw) return null;

        const ic = normalizeCharacterIChing(raw, {
            name: Array.isArray(this.character.name) ? this.character.name[0] : this.character.name,
            geometryNumber: this.geometryData?.geometryNumber || 0
        });
        const behaviorBiases = this.character.behaviorBiases || { biases: {} };

        return {
            hexagramNumber: ic.hexagramNumber,
            hexagram: ic.hexagramName,
            relatingHexagramNumber: ic.relatingHexagramNumber,
            relatingHexagram: ic.relatingHexagramName,
            isUnchanging: ic.isUnchanging,
            unchangingPower: ic.unchangingPower,
            isTwisted: ic.isTwisted,
            advice: ic.aiGuidance?.Roleplaying_Guidance || null,
            plotAdvice: ic.aiGuidance?.Plot_Complication_Guidance || null,
            behaviorBiases: behaviorBiases.biases || {},
            changingLines: (ic.changingLines || []).map(cl => ({
                line: cl.Line,
                name: cl.lineName,
                advice: cl.aiAdvice?.Roleplaying || null,
                plotAdvice: cl.aiAdvice?.Plot || null
            }))
        };
    }
}
