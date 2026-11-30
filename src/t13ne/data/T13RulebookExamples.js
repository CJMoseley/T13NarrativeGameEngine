/**
 * @module Data/T13RulebookExamples
 * @description Canonical rulebook Characters, Descendants, and Location Descendants
 * transcribed from docs/rules/ and wordpress_legacy/ (Desi, Josephine Bloggs,
 * Darren the Demon-Hunter, Nigel the Necromancer, Jim & Kerry, Skunkape, Zeitgeist,
 * Stone Axe, Sports Car, Two-Handed Longsword, Skunkape's Bayou Nest,
 * Vampire Lord's Castle, Orichalcum Bridge, Rented Apartment).
 */

import { calculateValue, crunch } from '../modules/world/t13ne-gematria.js';
import { computeNominativeGeometry } from '../modules/codex/T13TagTaxonomy.js';
import { lookupLocationSizeLabel } from '../modules/mechanics/T13AnnexRules.js';
import { createHumanSpeciesDescendant } from '../modules/characters/T13SpeciesDescendant.js';

function buildCanonicalGeometry(name, overrides = {}) {
    const clean = String(name || 'Desi').trim();
    const vowels = clean.toLowerCase().replace(/[^aeiouy]/g, '');
    const consonants = clean.toLowerCase().replace(/[aeiouy\s]/g, '');
    const fullGeo = overrides.geoNumber ?? (calculateValue(clean) || 7);
    const soul = overrides.soul ?? (calculateValue(vowels) || 6);
    const facade = overrides.facade ?? (calculateValue(consonants) || 4);
    const nascent = overrides.nascent ?? (calculateValue(clean[0] || 'd') || 4);
    const perfect = overrides.perfect ?? soul;
    const nemesis = overrides.nemesis ?? (crunch(fullGeo + facade + 5) || 2);
    const harmonics = overrides.harmonics || Array.from(new Set([fullGeo, soul, perfect, crunch(fullGeo + 2)]));
    const dissonants = overrides.dissonants || Array.from(new Set([nemesis, crunch(nemesis + 3)]));

    return {
        Name: clean,
        GeometryNumber: fullGeo,
        Soul: soul,
        Facade: facade,
        Nascent: nascent,
        Geo: {
            Name: overrides.geoName || `Geometry ${fullGeo}`,
            Number: fullGeo,
            Geometry: fullGeo
        },
        GeoHarmonics: {
            Perfect: perfect,
            Nemesis: nemesis,
            Harmonic: harmonics,
            Dissonant: dissonants,
            Sustained: dissonants[0]
        }
    };
}

const HUMAN_SPECIES = createHumanSpeciesDescendant();

export const RULEBOOK_DESCENDANTS = Object.freeze([
    {
        id: 'desc_stone_axe',
        name: 'Stone Axe',
        description: "One of humankind's first tools: a sharpened flint stone bound to a wooden stave with dried leather/sinew (class-t13-ne-chars.php).",
        descendantType: 'Item',
        incarna: 'Trial',
        ownerId: 'char_josephine_bloggs',
        size: 1,
        masterAnnex: {
            id: 'annex_chopping',
            name: 'Chopping',
            type: 'Talent',
            rootFacet: 'Craft',
            channelFacet: 'Trial',
            boon: 16,
            description: 'A primitive Hack attack against armour and timber.',
            proficiencies: [
                { name: 'Knapping', facet: 'Craft', role: 'root', knot: 16, ProfInAnnex: 0 },
                { name: 'Prehistoric Weapons', facet: 'Trial', role: 'channel', knot: 32, ProfInAnnex: 1 },
                { name: 'Stave', facet: 'Quiet', role: 'extra', ProfInAnnex: 5 },
                { name: 'Flint Tool', facet: 'Burden', role: 'umbral', knot: 2048, ProfInAnnex: 3 },
                { name: 'Leather Bindings', facet: 'Nature', role: 'umbral', knot: 2048, ProfInAnnex: 3 }
            ]
        },
        hitches: [
            { id: 'hitch_stone_axe_upkeep', facet: 'Craft', name: 'Stone Axe Upkeep', bane: 6, tier: 'Quirk', triggered: false }
        ],
        tags: {
            genres: ['core', 'adventure'],
            eras: ['stone-age', 'pre-history'],
            scopes: ['multi'],
            types: ['desc'],
            facets: ['Trial', 'Craft', 'Burden', 'Nature'],
            geometry: computeNominativeGeometry('Stone Axe'),
            data: ['weapon', 'item', 'primitive']
        }
    },
    {
        id: 'desc_society',
        name: 'Society',
        description: 'A Local Pact binding citizens into mutual contact networks and shared civic obligations (class-t13-ne-chars.php).',
        descendantType: 'Pact',
        incarna: 'Dominion',
        ownerId: 'char_josephine_bloggs',
        size: 1,
        masterAnnex: {
            id: 'annex_contacts',
            name: 'Contacts',
            type: 'Power',
            rootFacet: 'Orthodox',
            channelFacet: 'Dominion',
            boon: 15,
            description: 'Social connections, favours, and guild information within Society.',
            proficiencies: [
                { name: 'Memory', facet: 'Orthodox', role: 'root', knot: 16, ProfInAnnex: 0 },
                { name: 'Societies', facet: 'Dominion', role: 'channel', knot: 32, ProfInAnnex: 1 },
                { name: 'Recall', facet: 'Key', role: 'umbral', knot: 2048, ProfInAnnex: 3 },
                { name: 'Addresses', facet: 'Yonder', role: 'nimbed', knot: 4096, ProfInAnnex: 4 }
            ]
        },
        hitches: [],
        tags: {
            genres: ['core'],
            eras: ['timeless'],
            scopes: ['multi'],
            types: ['pacts', 'desc'],
            facets: ['Dominion', 'Orthodox', 'Key', 'Yonder'],
            geometry: computeNominativeGeometry('Society'),
            data: ['pact', 'social']
        }
    },
    {
        id: 'desc_zeitgeist',
        name: 'Zeitgeist',
        description: 'The Spirit of the Age: collective mores, culture, art, fashion, and technology bubbling through society (class-t13-ne-descendants.php).',
        descendantType: 'Phenomenon',
        incarna: 'Awe',
        ownerId: 'char_darren',
        size: 1,
        masterAnnex: {
            id: 'annex_spirit_of_the_age',
            name: 'Spirit of the Age',
            type: 'Power',
            rootFacet: 'Inertia',
            channelFacet: 'Awe',
            boon: 18,
            description: 'Governs the mores, cultural currents, fashions, and ideas of an Era.',
            proficiencies: [
                { name: 'Time', facet: 'Inertia', role: 'root', knot: 16, ProfInAnnex: 0 },
                { name: 'Spiritual', facet: 'Awe', role: 'channel', knot: 32, ProfInAnnex: 1 },
                { name: 'Society', facet: 'Dominion', role: 'nimbed', knot: 4096, ProfInAnnex: 4 },
                { name: 'Fashion', facet: 'Awe', role: 'umbral', knot: 2048, ProfInAnnex: 3 },
                { name: 'Fate', facet: 'Wyrd', role: 'nimbed', knot: 4096, ProfInAnnex: 4 }
            ]
        },
        hitches: [
            {
                id: 'hitch_zeitgeist_continuity',
                facet: 'Key',
                name: 'Restricted (Continuity)',
                bane: 11,
                tier: 'Quirk',
                triggered: false
            }
        ],
        tags: {
            genres: ['core', 'weird'],
            eras: ['timeless'],
            scopes: ['verse'],
            types: ['desc'],
            facets: ['Awe', 'Inertia', 'Dominion', 'Wyrd'],
            geometry: computeNominativeGeometry('Zeitgeist'),
            data: ['phenomenon', 'culture']
        }
    },
    {
        id: 'desc_sports_car',
        name: 'Sports Car',
        description: "Jim's Size 3 high-performance sports car (docs/rules/Wounds.md & Action-Spaces.md).",
        descendantType: 'Vehicle',
        incarna: 'Zeal',
        ownerId: 'char_jim',
        size: 3,
        sizeCategory: 'Large',
        masterAnnex: {
            id: 'annex_car_size',
            name: 'Sports Car Size',
            type: 'Size',
            size: 3,
            boon: 3
        },
        subAnnexes: [
            {
                id: 'annex_high_speed_drive',
                name: 'High-Speed Pursuit',
                type: 'Talent',
                rootFacet: 'Zeal',
                channelFacet: 'Inertia',
                boon: 18,
                proficiencies: [
                    { name: 'Acceleration', facet: 'Zeal', role: 'root', knot: 16 },
                    { name: 'Momentum', facet: 'Inertia', role: 'channel', knot: 32 },
                    { name: 'Precision Steering', facet: 'Craft', role: 'nimbed', knot: 4096 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_car_fuel', facet: 'Craft', name: 'High-Octane Upkeep', bane: 7, tier: 'Quirk', triggered: false }
        ],
        tags: {
            genres: ['contemporary', 'adventure'],
            eras: ['modern'],
            scopes: ['multi'],
            types: ['desc'],
            facets: ['Zeal', 'Inertia', 'Craft'],
            geometry: computeNominativeGeometry('Sports Car'),
            data: ['vehicle', 'urban']
        }
    },
    {
        id: 'desc_longsword',
        name: 'Two-Handed Longsword',
        description: 'Classic Two-Handed prop (Reach 3m; reduces to 1m via Halving in Confined melee per Action-Spaces.md).',
        descendantType: 'Weapon',
        incarna: 'Trial',
        ownerId: 'char_darren',
        size: 2,
        sizeCategory: 'Two-handed',
        reach: 3,
        masterAnnex: {
            id: 'annex_longsword',
            name: 'Two-Handed Swordsmanship',
            type: 'Talent',
            rootFacet: 'Trial',
            channelFacet: 'Zeal',
            boon: 16,
            reach: 3,
            proficiencies: [
                { name: 'Blade Edge', facet: 'Trial', role: 'root', knot: 16 },
                { name: 'Two-Handed Strike', facet: 'Zeal', role: 'channel', knot: 32 },
                { name: 'Half-Swording', facet: 'Craft', role: 'umbral', knot: 2048 }
            ]
        },
        hitches: [],
        tags: {
            genres: ['fantasy', 'swords-sorcery', 'historical'],
            eras: ['medieval'],
            scopes: ['multi'],
            types: ['desc'],
            facets: ['Trial', 'Zeal', 'Craft'],
            geometry: computeNominativeGeometry('Two-Handed Longsword'),
            data: ['weapon', 'medieval', 'metal']
        }
    },
    {
        id: 'desc_nerves_of_steel',
        name: 'Nerves of Steel',
        description: 'Psychological Defence Annex allowing calm precision on high ledges and impossible odds (class-t13-ne-annexes.php).',
        descendantType: 'Trait',
        incarna: 'Rook',
        ownerId: 'char_darren',
        size: 1,
        masterAnnex: {
            id: 'annex_nerves_of_steel',
            name: 'Nerves of Steel',
            type: 'Talent',
            rootFacet: 'Inertia',
            channelFacet: 'Rook',
            boon: 15,
            proficiencies: [
                { name: 'Steadfast', facet: 'Inertia', role: 'root', knot: 16 },
                { name: 'Emotional Ward', facet: 'Rook', role: 'channel', knot: 32 },
                { name: 'Bravado', facet: 'Jeer', role: 'umbral', knot: 2048 }
            ]
        },
        hitches: [],
        tags: {
            genres: ['core', 'thriller'],
            eras: ['timeless'],
            scopes: ['omni'],
            types: ['desc'],
            facets: ['Rook', 'Inertia', 'Jeer'],
            geometry: computeNominativeGeometry('Nerves of Steel'),
            data: ['trait', 'defence']
        }
    }
]);

export const RULEBOOK_LOCATIONS = Object.freeze([
    {
        id: 'loc_bayou_nest',
        name: "Skunkape's Bayou Nest",
        description: 'Steam-heavy Louisiana bayou hideout tangled with Spanish moss, cypress knees, and biting fire-ant mounds (Success-and-Failure-Levels.md).',
        descendantType: 'Location',
        incarna: 'Yonder',
        locationFacet: 'Rustic',
        formationIncarna: 'Nature',
        locationTier: 'Location',
        terrainType: 'Closed',
        size: 12,
        sizeLabel: lookupLocationSizeLabel(12),
        ownerId: 'char_skunkape',
        masterAnnex: { id: 'annex_bayou_size', name: 'Bayou Nest Size', type: 'Size', size: 12, boon: 12 },
        subAnnexes: [
            {
                id: 'annex_bayou_vegetation',
                name: 'Dense Bayou Canopy',
                type: 'Talent',
                rootFacet: 'Nature',
                channelFacet: 'Enigma',
                boon: 15,
                proficiencies: [
                    { name: 'Swamp Flora', facet: 'Nature', role: 'root', knot: 16 },
                    { name: 'Camouflage', facet: 'Enigma', role: 'channel', knot: 32 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_ant_nest', facet: 'Nature', name: 'Ant Nest Swarm', bane: 8, tier: 'Quirk', gnarls: ['Sin'], triggered: false }
        ],
        wounds: [],
        connections: [
            { targetLocationId: 'loc_orichalcum_bridge', name: 'Sunken Marsh Causeway', distanceMetres: 180, terrainType: 'Closed' }
        ],
        tags: {
            genres: ['weird', 'horror', 'contemporary'],
            eras: ['modern'],
            scopes: ['location'],
            types: ['locations'],
            facets: ['Nature', 'Yonder', 'Enigma', 'Miasma'],
            geometry: computeNominativeGeometry("Skunkape's Bayou Nest"),
            data: ['flora', 'wilderness', 'rustic']
        },
        sceneDefinition: {
            renderMode: '3d',
            boardConfig: { width: 20, height: 20, gridType: 'hex', actionSpaceType: 'Action Space', terrainType: 'Closed' },
            zones: [
                { id: 'zone_bayou_undergrowth', name: 'Cypress Undergrowth', kind: 'Closed', color: 0x166534, bounds: { x: 0, z: 0, width: 10, depth: 10 } },
                { id: 'zone_ant_nest', name: 'Fire-Ant Mound', kind: 'Hazard', color: 0xf59e0b, bounds: { x: 3, z: -3, width: 4, depth: 4 } }
            ]
        }
    },
    {
        id: 'loc_vampire_castle',
        name: "Vampire Lord's Castle",
        description: 'Ancient gothic fortress of grim stonework and shrouded battlements rising out of midnight mist (docs/rules/Test-Dice.md).',
        descendantType: 'Location',
        incarna: 'Yonder',
        locationFacet: 'Historical',
        formationIncarna: 'Burden',
        locationTier: 'Province',
        terrainType: 'Confined',
        size: 15,
        sizeLabel: lookupLocationSizeLabel(15),
        ownerId: null,
        masterAnnex: { id: 'annex_castle_size', name: 'Castle Size', type: 'Size', size: 15, boon: 15 },
        subAnnexes: [
            {
                id: 'annex_castle_stonework',
                name: 'Fortified Keep',
                type: 'Power',
                rootFacet: 'Burden',
                channelFacet: 'Rook',
                boon: 18,
                proficiencies: [
                    { name: 'Stonecraft', facet: 'Burden', role: 'root', knot: 16 },
                    { name: 'Battlements', facet: 'Rook', role: 'channel', knot: 32 },
                    { name: 'Gloom', facet: 'Enigma', role: 'umbral', knot: 2048 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_castle_curse', facet: 'Miasma', name: 'Cursed Threshold', bane: 14, tier: 'Flaw', gnarls: ['Enigma'], triggered: false }
        ],
        wounds: [],
        connections: [
            { targetLocationId: 'loc_orichalcum_bridge', name: 'Moated Gatehouse Span', distanceMetres: 45, terrainType: 'Confined' }
        ],
        tags: {
            genres: ['gothic-horror', 'dark-fantasy', 'fantasy'],
            eras: ['medieval', 'victorian'],
            scopes: ['location'],
            types: ['locations'],
            facets: ['Burden', 'Yonder', 'Rook', 'Miasma'],
            geometry: computeNominativeGeometry("Vampire Lord's Castle"),
            data: ['fortress', 'structure', 'stone']
        },
        sceneDefinition: {
            renderMode: '3d',
            boardConfig: { width: 24, height: 24, gridType: 'square', actionSpaceType: 'Battle-board', terrainType: 'Confined' },
            zones: [
                { id: 'zone_castle_nave', name: 'Grand Stairwell', kind: 'Confined', color: 0xef4444, bounds: { x: 0, z: 0, width: 8, depth: 12 } }
            ]
        }
    },
    {
        id: 'loc_orichalcum_bridge',
        name: 'Orichalcum Bridge',
        description: 'Historic first-of-its-kind glowing alloy arch spanning a wide chasm — exposed to crosswinds and temporal echoes (inertia.js).',
        descendantType: 'Location',
        incarna: 'Yonder',
        locationFacet: 'Historical',
        formationIncarna: 'Trial',
        locationTier: 'Seat',
        terrainType: 'Open',
        size: 10,
        sizeLabel: lookupLocationSizeLabel(10),
        ownerId: null,
        masterAnnex: { id: 'annex_bridge_size', name: 'Bridge Size', type: 'Size', size: 10, boon: 10 },
        subAnnexes: [
            {
                id: 'annex_resonant_span',
                name: 'Resonant Orichalcum Arch',
                type: 'Talent',
                rootFacet: 'Inertia',
                channelFacet: 'Trial',
                boon: 16,
                proficiencies: [
                    { name: 'Monument', facet: 'Inertia', role: 'root', knot: 16 },
                    { name: 'Forged Alloy', facet: 'Trial', role: 'channel', knot: 32 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_bridge_drop', facet: 'Yonder', name: 'Vertiginous Span', bane: 9, tier: 'Quirk', gnarls: ['Yonder'], triggered: false }
        ],
        wounds: [],
        connections: [
            { targetLocationId: 'loc_bayou_nest', name: 'Marsh Approach', distanceMetres: 180, terrainType: 'Open' },
            { targetLocationId: 'loc_vampire_castle', name: 'Castle Causeway', distanceMetres: 45, terrainType: 'Open' }
        ],
        tags: {
            genres: ['sci-fantasy', 'fantasy', 'weird'],
            eras: ['timeless'],
            scopes: ['location'],
            types: ['locations'],
            facets: ['Trial', 'Inertia', 'Yonder'],
            geometry: computeNominativeGeometry('Orichalcum Bridge'),
            data: ['structure', 'monument', 'metal']
        },
        sceneDefinition: {
            renderMode: '3d',
            boardConfig: { width: 22, height: 14, gridType: 'square', actionSpaceType: 'Action Space', terrainType: 'Open' },
            zones: [
                { id: 'zone_bridge_deck', name: 'Orichalcum Deck', kind: 'Open', color: 0x10b981, bounds: { x: 0, z: 0, width: 18, depth: 4 } }
            ]
        }
    },
    {
        id: 'loc_rented_apartment',
        name: 'Rented Apartment',
        description: "Jo Bloggs's compact furnished urban apartment — kitchenette, bath, wi-fi, and looming Friday rent (class-t13-ne-chars.php).",
        descendantType: 'Location',
        incarna: 'Yonder',
        locationFacet: 'Urban',
        formationIncarna: 'Craft',
        locationTier: 'Location',
        terrainType: 'Confined',
        size: 7,
        sizeLabel: lookupLocationSizeLabel(7),
        ownerId: 'char_josephine_bloggs',
        masterAnnex: { id: 'annex_apartment_size', name: 'Apartment Size', type: 'Size', size: 7, boon: 7 },
        subAnnexes: [
            {
                id: 'annex_small_apt',
                name: 'Small Modern Apartment',
                type: 'Skill',
                rootFacet: 'Craft',
                channelFacet: 'Yonder',
                boon: 13,
                proficiencies: [
                    { name: 'Modern Technology', facet: 'Craft', role: 'root', knot: 16 },
                    { name: 'Housing', facet: 'Yonder', role: 'channel', knot: 32 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_weekly_rent', facet: 'Craft', name: 'Weekly Rent', bane: 9, tier: 'Quirk', gnarls: ['Burden'], triggered: false }
        ],
        wounds: [],
        connections: [],
        tags: {
            genres: ['contemporary', 'urban-fantasy'],
            eras: ['modern'],
            scopes: ['location'],
            types: ['locations'],
            facets: ['Craft', 'Yonder', 'Burden'],
            geometry: computeNominativeGeometry('Rented Apartment'),
            data: ['interior', 'furniture', 'urban']
        },
        sceneDefinition: {
            renderMode: '3d',
            boardConfig: { width: 12, height: 10, gridType: 'square', actionSpaceType: 'Battle-board', terrainType: 'Confined' },
            zones: [
                { id: 'zone_apt_living', name: 'Living / Kitchenette', kind: 'Confined', color: 0xef4444, bounds: { x: 0, z: 0, width: 8, depth: 6 } }
            ]
        }
    }
]);

export const RULEBOOK_CHARACTERS = Object.freeze([
    {
        id: 'char_josephine_bloggs',
        name: 'Josephine Bloggs',
        altName: 'Jo',
        charType: 'Hero',
        creationModel: 'Detailed',
        speciesDescendantId: HUMAN_SPECIES.id,
        species: HUMAN_SPECIES,
        incarna: 'Nature',
        scaleModifier: 0,
        size: 1,
        description: 'Standard example Detailed Character from wordpress_legacy (class-t13-ne-chars.php): Hallow Persona, Prevailer Core, Working Hard & Networking.',
        geometry: buildCanonicalGeometry('Josephine Bloggs'),
        boons: {
            Awe: 13, Burden: 13, Craft: 15, Dominion: 14, Enigma: 12, Fury: 11,
            Gossamer: 12, Heresy: 13, Inertia: 14, Jeer: 12, Key: 13, Liberty: 13,
            Miasma: 11, Nature: 13, Orthodox: 14, Phoenix: 13, Quiet: 12, Rook: 14,
            Sin: 11, Trial: 13, Virtue: 14, Wyrd: 12, Yonder: 13, Zeal: 13
        },
        sway: { Chi: 6, 'Tao:Yin': 2, 'Tao:Yang': 2, Twists: 0, Karma: 0, Renown: 1 },
        hexagram: { number: 1, name: 'The Creative' },
        significator: { name: 'Hallow / Prevailer', suit: 'Diamonds', pips: 'VII' },
        annexes: [
            {
                id: 'annex_jo_working_hard',
                name: 'Working Hard',
                type: 'Power',
                rootFacet: 'Craft',
                channelFacet: 'Rook',
                boon: 18,
                proficiencies: [
                    { name: 'Work', facet: 'Craft', role: 'root', knot: 16, ProfInAnnex: 0 },
                    { name: 'Hard', facet: 'Rook', role: 'channel', knot: 32, ProfInAnnex: 1 },
                    { name: 'Progress', facet: 'Inertia', role: 'umbral', knot: 2048, ProfInAnnex: 3 },
                    { name: 'Deception', facet: 'Heresy', role: 'nimbed', knot: 4096, ProfInAnnex: 4 },
                    { name: 'Talking', facet: 'Yonder', role: 'umbral', knot: 2048, ProfInAnnex: 3 }
                ]
            },
            {
                id: 'annex_jo_sensing',
                name: 'Sensing Stuff',
                type: 'Skill',
                rootFacet: 'Burden',
                channelFacet: 'Key',
                boon: 15,
                proficiencies: [
                    { name: 'Stuff', facet: 'Burden', role: 'root', knot: 16, ProfInAnnex: 0 },
                    { name: 'Senses', facet: 'Key', role: 'channel', knot: 32, ProfInAnnex: 1 }
                ]
            },
            {
                id: 'annex_jo_networking',
                name: 'Networking',
                type: 'Talent',
                rootFacet: 'Dominion',
                channelFacet: 'Yonder',
                boon: 16,
                proficiencies: [
                    { name: 'People', facet: 'Dominion', role: 'root', knot: 16, ProfInAnnex: 0 },
                    { name: 'Communications', facet: 'Yonder', role: 'channel', knot: 32, ProfInAnnex: 1 },
                    { name: 'Networks', facet: 'Dominion', role: 'nimbed', knot: 4096, ProfInAnnex: 4 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_jo_nervous', facet: 'Awe', name: 'Nervous', bane: 11, tier: 'Flaw', gnarls: ['Awe'], triggered: false },
            { id: 'hitch_jo_tender', facet: 'Burden', name: 'Tender Hearted', bane: 8, tier: 'Flaw', gnarls: ['Orthodox'], triggered: false },
            { id: 'hitch_jo_superstitious', facet: 'Heresy', name: 'Superstitious', bane: 10, tier: 'Flaw', gnarls: ['Wyrd'], triggered: false }
        ],
        descendants: [
            { id: 'desc_stone_axe', name: 'Stone Axe', descendantType: 'Item', incarna: 'Trial', size: 1 },
            { id: 'desc_society', name: 'Society', descendantType: 'Pact', incarna: 'Dominion', size: 1 },
            { id: 'loc_rented_apartment', name: 'Rented Apartment', descendantType: 'Location', incarna: 'Yonder', size: 7 }
        ],
        proficiencies: [
            { name: 'Goals', facet: 'Yonder' },
            { name: 'Senses', facet: 'Key' }
        ],
        wounds: [],
        stressState: {}
    },
    {
        id: 'char_desi',
        name: 'Desi',
        charType: 'Hero',
        creationModel: 'Detailed',
        speciesDescendantId: HUMAN_SPECIES.id,
        species: HUMAN_SPECIES,
        incarna: 'Key',
        scaleModifier: 0,
        size: 1,
        description: 'Gematria rulebook archetype (Heptagon Geometry 7; D=4, E=5, S=6, I=1 -> 16 -> 7; Nascent 4, Soul 6, Facade 10).',
        geometry: buildCanonicalGeometry('Desi', {
            geoNumber: 7,
            geoName: 'Heptagon',
            soul: 6,
            facade: 10,
            nascent: 4,
            perfect: 6,
            nemesis: 2
        }),
        boons: { Key: 16, Enigma: 15, Craft: 13, Awe: 14, Wyrd: 15, Rook: 12, Trial: 12 },
        sway: { Chi: 7, 'Tao:Yin': 2, 'Tao:Yang': 1, Twists: 0 },
        hexagram: { number: 7, name: 'The Army' },
        annexes: [
            {
                id: 'annex_desi_insight',
                name: 'Heptagon Deduction',
                type: 'Talent',
                rootFacet: 'Key',
                channelFacet: 'Orthodox',
                boon: 17,
                proficiencies: [
                    { name: 'Numerology', facet: 'Key', role: 'root', knot: 16 },
                    { name: 'Logic', facet: 'Orthodox', role: 'channel', knot: 32 },
                    { name: 'Intuition', facet: 'Wyrd', role: 'nimbed', knot: 4096 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_desi_overthink', facet: 'Orthodox', name: 'Over-Thinker', bane: 7, tier: 'Quirk', gnarls: ['Inertia'], triggered: false }
        ],
        descendants: [],
        proficiencies: [{ name: 'Gematria Analysis', facet: 'Key' }],
        wounds: [],
        stressState: {}
    },
    {
        id: 'char_darren',
        name: 'Darren the Demon-Hunter',
        charType: 'Hero',
        creationModel: 'Detailed',
        speciesDescendantId: HUMAN_SPECIES.id,
        species: HUMAN_SPECIES,
        incarna: 'Trial',
        scaleModifier: 0,
        size: 1,
        description: 'Mercari Hero who tracked Skunkape through the bayou and stormed the Vampire Castle (Success-and-Failure-Levels.md & Test-Dice.md).',
        geometry: buildCanonicalGeometry('Darren'),
        boons: {
            Trial: 16, Key: 15, Nature: 13, Enigma: 12, Rook: 15, Zeal: 15, Craft: 13, Inertia: 14
        },
        sway: { Chi: 9, 'Tao:Yin': 1, 'Tao:Yang': 3, Twists: 1 },
        hexagram: { number: 21, name: 'Biting Through' },
        annexes: [
            {
                id: 'annex_darren_tracking',
                name: 'Bayou Tracking',
                type: 'Talent',
                rootFacet: 'Key',
                channelFacet: 'Nature',
                boon: 16,
                proficiencies: [
                    { name: 'Tracking', facet: 'Key', role: 'root', knot: 16 },
                    { name: 'Wilderness', facet: 'Nature', role: 'channel', knot: 32 },
                    { name: 'Demonology', facet: 'Orthodox', role: 'nimbed', knot: 4096 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_darren_oath', facet: 'Virtue', name: 'Hunter Oath', bane: 10, tier: 'Flaw', gnarls: ['Zeal'], triggered: false }
        ],
        descendants: [
            { id: 'desc_longsword', name: 'Two-Handed Longsword', descendantType: 'Weapon', incarna: 'Trial', size: 2 },
            { id: 'desc_nerves_of_steel', name: 'Nerves of Steel', descendantType: 'Trait', incarna: 'Rook', size: 1 }
        ],
        proficiencies: [{ name: 'Tracking', facet: 'Key' }, { name: 'Demon Hunting', facet: 'Trial' }],
        wounds: [],
        stressState: {}
    },
    {
        id: 'char_nigel',
        name: 'Nigel the Necromancer',
        charType: 'Yarn-Teller',
        creationModel: 'Detailed',
        speciesDescendantId: HUMAN_SPECIES.id,
        species: HUMAN_SPECIES,
        incarna: 'Miasma',
        scaleModifier: 0,
        size: 1,
        description: 'Necromancer delving into Dark Magic Ordeals against time-consuming Phases (Ordeal-Rounds.md).',
        geometry: buildCanonicalGeometry('Nigel'),
        boons: { Enigma: 17, Miasma: 18, Wyrd: 15, Orthodox: 14, Key: 13, Virtue: 8 },
        sway: { Chi: 10, Yarn: 2, 'Tao:Yin': 4, 'Tao:Yang': 0, Twists: 1 },
        hexagram: { number: 36, name: 'Darkening of the Light' },
        annexes: [
            {
                id: 'annex_nigel_necromancy',
                name: 'Dark Magic',
                type: 'Power',
                rootFacet: 'Enigma',
                channelFacet: 'Miasma',
                boon: 21,
                proficiencies: [
                    { name: 'Occultism', facet: 'Enigma', role: 'root', knot: 16 },
                    { name: 'Necromancy', facet: 'Miasma', role: 'channel', knot: 32 },
                    { name: 'Hexes', facet: 'Wyrd', role: 'nimbed', knot: 4096 },
                    { name: 'Bonecraft', facet: 'Craft', role: 'umbral', knot: 2048 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_nigel_aura', facet: 'Miasma', name: 'Grave-Chill Aura', bane: 12, tier: 'Flaw', gnarls: ['Miasma'], triggered: false }
        ],
        descendants: [],
        proficiencies: [{ name: 'Dark Magic', facet: 'Miasma' }, { name: 'Rituals', facet: 'Enigma' }],
        wounds: [],
        stressState: {}
    },
    {
        id: 'char_jim',
        name: 'Jim',
        charType: 'Grunt',
        creationModel: 'Detailed',
        speciesDescendantId: HUMAN_SPECIES.id,
        species: HUMAN_SPECIES,
        incarna: 'Zeal',
        scaleModifier: 0,
        size: 1,
        description: 'Driver of the Size 3 Sports Car facing Frank the Psycho (docs/rules/Wounds.md).',
        geometry: buildCanonicalGeometry('Jim'),
        boons: { Zeal: 13, Trial: 12, Craft: 13, Rook: 12, Inertia: 13 },
        sway: { Chi: 4, 'Tao:Yin': 1, 'Tao:Yang': 2 },
        annexes: [
            {
                id: 'annex_jim_driving',
                name: 'Street Driving',
                type: 'Skill',
                rootFacet: 'Zeal',
                channelFacet: 'Craft',
                boon: 15,
                proficiencies: [
                    { name: 'Drive', facet: 'Zeal', role: 'root', knot: 16 },
                    { name: 'Mechanics', facet: 'Craft', role: 'channel', knot: 32 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_jim_reckless', facet: 'Zeal', name: 'Lead Foot', bane: 6, tier: 'Quirk', gnarls: ['Zeal'], triggered: false }
        ],
        descendants: [
            { id: 'desc_sports_car', name: 'Sports Car', descendantType: 'Vehicle', incarna: 'Zeal', size: 3 }
        ],
        proficiencies: [{ name: 'Driving', facet: 'Zeal' }],
        wounds: [],
        stressState: {}
    },
    {
        id: 'char_skunkape',
        name: 'Skunkape',
        charType: 'Cast',
        creationModel: 'Archetype',
        speciesDescendantId: HUMAN_SPECIES.id,
        species: { ...HUMAN_SPECIES, name: 'Cryptid Beast', incarna: 'Nature', scaleModifier: 1 },
        incarna: 'Nature',
        scaleModifier: 1,
        size: 2,
        description: 'Notorious swamp cryptid lurking inside the Bayou Nest (Success-and-Failure-Levels.md).',
        geometry: buildCanonicalGeometry('Skunkape'),
        boons: { Nature: 17, Fury: 16, Miasma: 15, Enigma: 14, Trial: 15, Burden: 16 },
        sway: { Chi: 5, 'Tao:Yin': 1, 'Tao:Yang': 3, Twists: 2 },
        annexes: [
            {
                id: 'annex_skunkape_ambush',
                name: 'Bayou Stalker',
                type: 'Talent',
                rootFacet: 'Nature',
                channelFacet: 'Fury',
                boon: 19,
                proficiencies: [
                    { name: 'Swamp Stealth', facet: 'Nature', role: 'root', knot: 16 },
                    { name: 'Mauling', facet: 'Fury', role: 'channel', knot: 32 },
                    { name: 'Musk Cloud', facet: 'Miasma', role: 'nimbed', knot: 4096 }
                ]
            }
        ],
        hitches: [
            { id: 'hitch_skunkape_stench', facet: 'Miasma', name: 'Overpowering Musk', bane: 10, tier: 'Flaw', gnarls: ['Key'], triggered: false }
        ],
        descendants: [
            { id: 'loc_bayou_nest', name: "Skunkape's Bayou Nest", descendantType: 'Location', incarna: 'Yonder', size: 12 }
        ],
        proficiencies: [{ name: 'Bayou Prowl', facet: 'Nature' }],
        wounds: [],
        stressState: {}
    }
]);

/**
 * Seeds canonical rulebook characters, descendants, and locations into a T13Session.
 * Handles authority role differences cleanly: skips referee-only commands when client role lacks authority.
 */
export function seedRulebookExamplesIntoSession(sessionOrClient, {
    sessionId = null,
    actorId = 'system',
    includeCharacters = true,
    includeDescendants = true,
    includeLocations = true,
    activeLocationId = 'loc_bayou_nest',
    overwrite = false
} = {}) {
    if (!sessionOrClient) return { seeded: [] };
    const isDirectSession = typeof sessionOrClient.dispatch === 'function';
    const isClient = !isDirectSession && typeof sessionOrClient.sendCommand === 'function';
    const targetSessionId = sessionId || sessionOrClient.sessionId || 'session-1';
    const proj = isDirectSession
        ? sessionOrClient.getProjection({ role: 'referee', actorId })
        : (sessionOrClient.projection || {});

    let cmdSeq = 0;
    const seeded = { characters: [], descendants: [], locations: [] };
    const exec = (type, payload) => {
        cmdSeq += 1;
        if (isDirectSession) {
            return sessionOrClient.dispatch({
                id: `seed-${Date.now().toString(36)}-${cmdSeq}`,
                sessionId: targetSessionId,
                actorId,
                type,
                payload
            });
        }
        if (isClient) {
            return sessionOrClient.sendCommand(type, payload);
        }
        return null;
    };

    if (includeCharacters) {
        for (const char of RULEBOOK_CHARACTERS) {
            if (!overwrite && proj.characters?.[char.id]) continue;
            exec('Character:Register', { character: { ...char, ownerActorId: char.ownerActorId || actorId } });
            seeded.characters.push(char.id);
        }
    }
    if (includeDescendants) {
        for (const desc of RULEBOOK_DESCENDANTS) {
            if (!overwrite && proj.descendants?.[desc.id]) continue;
            exec('Descendant:Register', { descendant: { ...desc } });
            seeded.descendants.push(desc.id);
        }
    }
    if (includeLocations) {
        for (const loc of RULEBOOK_LOCATIONS) {
            if (!overwrite && proj.locations?.[loc.id]) continue;
            exec('Location:Register', { location: { ...loc } });
            seeded.locations.push(loc.id);
        }
        if (activeLocationId && (overwrite || !proj.table?.activeLocationId)) {
            exec('Location:SetActive', { locationId: activeLocationId });
        }
    }

    return seeded;
}

export default {
    RULEBOOK_CHARACTERS,
    RULEBOOK_DESCENDANTS,
    RULEBOOK_LOCATIONS,
    seedRulebookExamplesIntoSession
};
