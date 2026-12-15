import { Character, SeededRNG } from "../t13ne-chars.js";
import { PersonalityAnnex, Hitch } from "../../mechanics/t13ne-knots.js";
import T13NE from '../../../T13NE.js';
import Logger from "../../../core/Logger.js";

export const NARRATIVE_ARCHETYPES = [
    { id: 1, name: 'The Hero', hook: 'Must answer the call to protect or overcome' },
    { id: 2, name: 'The Mentor', hook: 'Must guide, test, or sacrifice for the pupil' },
    { id: 3, name: 'The Threshold Guardian', hook: 'Must test worthiness before passage' },
    { id: 4, name: 'The Herald', hook: 'Must deliver the catalyst of change' },
    { id: 5, name: 'The Shapeshifter', hook: 'Must keep allegiance and motives ambiguous' },
    { id: 6, name: 'The Shadow', hook: 'Must embody the repressed or opposing force' },
    { id: 7, name: 'The Ally', hook: 'Must stand beside the protagonist at cost' },
    { id: 8, name: 'The Trickster', hook: 'Must disrupt order and expose folly' },
    { id: 9, name: 'The Innocent', hook: 'Must preserve faith despite corruption' },
    { id: 10, name: 'The Orphan', hook: 'Must seek belonging and survive abandonment' },
    { id: 11, name: 'The Warrior', hook: 'Must confront opposition through discipline' },
    { id: 12, name: 'The Caregiver', hook: 'Must nurture and shield others first' },
    { id: 13, name: 'The Seeker', hook: 'Must pursue truth beyond the known' },
    { id: 14, name: 'The Lover', hook: 'Must pursue devotion, passion, or union' },
    { id: 15, name: 'The Destroyer', hook: 'Must tear down what has grown stagnant' },
    { id: 16, name: 'The Creator', hook: 'Must bring enduring form into being' },
    { id: 17, name: 'The Ruler', hook: 'Must impose order and bear responsibility' },
    { id: 18, name: 'The Magician', hook: 'Must transform reality through hidden law' },
    { id: 19, name: 'The Sage', hook: 'Must seek objective wisdom and clarity' },
    { id: 20, name: 'The Jester', hook: 'Must speak truth through irreverence' },
    { id: 21, name: 'The Rebel', hook: 'Must defy unjust authority or convention' },
    { id: 22, name: 'The Explorer', hook: 'Must chart the unknown and refuse confinement' },
    { id: 23, name: 'The Martyr', hook: 'Must suffer or yield for a higher cause' },
    { id: 24, name: 'The Scapegoat', hook: 'Must bear the blame of the collective' },
    { id: 25, name: 'The Tyrant', hook: 'Must dominate to stave off chaos' },
    { id: 26, name: 'The Tempter', hook: 'Must offer forbidden shortcuts at a price' },
    { id: 27, name: 'The Foil', hook: 'Must mirror and contrast the protagonist' },
    { id: 28, name: 'The Confidant', hook: 'Must hold secrets and counsel' },
    { id: 29, name: 'The Catalyst', hook: 'Must accelerate events by mere presence' },
    { id: 30, name: 'The Nemesis', hook: 'Must pursue reckoning without compromise' },
    { id: 31, name: 'The Outcast', hook: 'Must operate outside accepted society' },
    { id: 32, name: 'The Prodigy', hook: 'Must carry extraordinary gift and burden' },
    { id: 33, name: 'The Veteran', hook: 'Must reckon with the weight of past battles' },
    { id: 34, name: 'The Zealot', hook: 'Must pursue conviction without doubt' },
    { id: 35, name: 'The Pragmatist', hook: 'Must choose what works over what is pure' },
    { id: 36, name: 'The Idealist', hook: 'Must hold the world to an unbroken standard' },
    { id: 37, name: 'The Opportunist', hook: 'Must seize advantage from shifting tides' },
    { id: 38, name: 'The Guardian', hook: 'Must hold the line for what is entrusted' },
    { id: 39, name: 'The Weaver', hook: 'Must connect disparate threads of fate' },
    { id: 40, name: 'The Witness', hook: 'Must observe and record what transpires' },
    { id: 41, name: 'The Heir', hook: 'Must claim or refuse an inherited mantle' },
    { id: 42, name: 'The Exile', hook: 'Must seek return or forge a new home' },
    { id: 43, name: 'The Arbiter', hook: 'Must weigh competing claims impartially' },
    { id: 44, name: 'The Harbinger', hook: 'Must foreshadow imminent upheaval' },
    { id: 45, name: 'The Sovereign', hook: 'Must embody the ultimate stake of the realm' }
];

export class Archetype extends Character {
    constructor(codexLoader, data) {
        super(codexLoader, data);
        this.narrativeArchetype = data.narrativeArchetype || null;
        this.hook = data.hook || data.narrativeArchetype?.hook || null;
    }

    static getAllArchetypes() {
        return NARRATIVE_ARCHETYPES;
    }

    static getArchetypeByName(name) {
        if (!name) return null;
        const q = String(name).toLowerCase();
        return NARRATIVE_ARCHETYPES.find(a => a.name.toLowerCase() === q || a.name.toLowerCase().includes(q)) || null;
    }

    static enforceHook(archetype, actionContext = {}) {
        const hook = archetype?.hook || archetype?.narrativeArchetype?.hook;
        if (!hook) {
            return { enforced: false, hook: null, consequence: 'No Narrative Archetype Hook defined.' };
        }
        if (actionContext.violatesHook === true || actionContext.hookIgnored === true) {
            return {
                enforced: false,
                hook,
                consequence: `Hook violated ('${hook}'): triggers Narrative Stress or Catalyst complication.`
            };
        }
        return { enforced: true, hook, consequence: null };
    }

    enforceHook(actionContext = {}) {
        return Archetype.enforceHook(this, actionContext);
    }

    static async generate(codexLoader, options = {}) {
        const funcName = 'Archetype.generate';
        Logger.start(funcName, options);
        const seed = options.seed !== undefined ? options.seed : Date.now();
        const rng = new SeededRNG(seed);
        const genre = options.genre || 'T13 Core';
        const era = options.era || 'Timeless';

        const NameGenerator = T13NE.getModule('NameGenerator');
        const Tapestry = T13NE.getModule('Tapestry');
        const Facets = T13NE.getModule('Facets');
        const T13Geometry = T13NE.getModule('T13Geometry');
        const PsychosocialSpaces = T13NE.getModule('PsychosocialSpaces');

        if (!NameGenerator || !Tapestry || !Facets) {
            Logger.error("T13NE: Modules not loaded for Archetype generation.");
            return null;
        }

        const facetsArr = await Facets.getFacetsArr();
        const resolveFacet = (input) => {
            if (input) {
                if (typeof input === 'string') {
                    const found = facetsArr.find(f => f.FacetName.toLowerCase() === input.toLowerCase());
                    if (found) return found;
                } else if (typeof input === 'object' && input.FacetName) {
                    return input;
                }
            }
            return rng.pick(facetsArr);
        };

        // Load Age
        let ageData = await codexLoader.getData('characters', 'ageCategories.json');
        let selectedAge = (ageData && options.age) ? ageData.find(a => a.Type.toLowerCase() === options.age.toLowerCase()) : null;
        if (!selectedAge && ageData) selectedAge = rng.pick(ageData);
        if (!selectedAge) selectedAge = { Type: 'Adult', Scale_Modifier: 0, Proficiency_Dice: '1d6' };

        let charData = {
            name: 'Unnamed',
            description: '',
            charType: 'Archetype',
            tags: { genres: [genre], eras: [era], facets: [] },
            knotData: [],
            ageCategory: selectedAge.Type,
            scaleModifier: parseInt(selectedAge.Scale_Modifier, 10) || 0,
            proficiencyDice: selectedAge.Proficiency_Dice
        };

        // Name
        const nameResult = await NameGenerator.generate({ type: 'Alien' }, rng.next()); 
        charData.name = nameResult[0];
        charData.fullName = nameResult[1];
        charData.altName = nameResult[2];
        Logger.message(`${funcName}: Generated Name: ${charData.name}`);

        if (T13Geometry) {
            charData.geometry = T13Geometry.calculateFullGeo(charData.name);
        }

        // Archetype Statblock
        const yangBoon = Math.floor(rng.next() * 11) + 8 + charData.scaleModifier;
        const boons = Array(12).fill(yangBoon);
        const statblock = Tapestry.setStats(0, boons, [0], 0, '%', 'Archetype');
        
        charData.statblock = statblock;
        charData.facetweb = new Tapestry(statblock);
        charData.iching = statblock.Hex;

        // Personality Annex
        Logger.message(`${funcName}: Generating Personality...`);
        const personaFacet = resolveFacet(options.facets?.persona);
        const coreFacet = resolveFacet(options.facets?.core);
        const personaName = (personaFacet.Persona && personaFacet.Persona.Name) ? personaFacet.Persona.Name : personaFacet.FacetName;
        const coreName = (coreFacet.Core) ? coreFacet.Core : coreFacet.FacetName;
        charData.personaDetails = personaFacet.Persona || {};
        
        charData.personalityAnnex = new PersonalityAnnex(codexLoader, {
            name: `${charData.name}'s Personality`,
            description: `Persona: ${personaName}, Core: ${coreName}`,
            tags: { facets: [personaFacet.FacetName, coreFacet.FacetName] },
            personas: [personaName],
            cores: [coreName]
        });

        // Hitches (Archetypes usually have 1)
        Logger.message(`${funcName}: Generating Hitches...`);
        charData.hitches = [];
        const hitchFacet = resolveFacet(options.facets?.hitches?.[0]);
        const hitch = new Hitch(codexLoader, {
            name: `${hitchFacet.FacetName} Hitch`,
            description: `A hitch related to ${hitchFacet.FacetName}`,
            bane: Math.floor(rng.next() * 26),
            tags: { facets: [hitchFacet.FacetName] }
        });
        charData.hitches.push(hitch);

        // Description
        const descriptions = await charData.facetweb.generateDescription('Character', 6);
        charData.description = `An Archetypal ${descriptions[0]} ${charData.charType}. Driven by ${charData.personaDetails.Motivation || 'Unknown'}.`;

        const archetype = new Archetype(codexLoader, charData);

        if (PsychosocialSpaces) {
            if (!archetype.id) archetype.id = `arch_${Date.now()}_${rng.range(0,1000)}`;
            archetype.psychosocialSpace = PsychosocialSpaces.createHexagonalMap(archetype);
        }

        Logger.end(funcName, archetype);
        return archetype;
    }
}
