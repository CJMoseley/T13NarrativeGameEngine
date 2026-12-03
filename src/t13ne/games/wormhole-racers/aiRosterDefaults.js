/**
 * @module Games/WormholeRacers/aiRosterDefaults
 * @description Canonical named NPC rival & starter player crew rosters so EVERY
 * station member (Pilot, Engineer, Navigator, Gunner/Weapons Officer, Marines/Security)
 * carries their own Name Geometry, I-Ching Hexagram, Species Psychosocial Space, and
 * inter-crew interaction chemistry.
 */

export const PLAYER_DEFAULT_CREW_ROSTER = Object.freeze({
    engineer: { id: 'player-eng', name: 'Kess Halcyon', species: 'SPECIES_HUMANS', role: 'engineer' },
    navigator: { id: 'player-nav', name: 'Sola Mira', species: 'SPECIES_THERIOS', role: 'navigator' },
    gunner: { id: 'player-gun', name: 'Dax Korrin', species: 'SPECIES_DRACO', role: 'gunner' },
    marine_security: { id: 'player-sec', name: 'Toma Vance', species: 'SPECIES_GRENK', role: 'marine_security' }
});

export const SHIPS_ROSTER_NAMES_DEFAULT = Object.freeze([
    {
        name: 'Kaelen Voss',
        species: 'SPECIES_HUMANS',
        role: 'pilot',
        callsign: 'Voss',
        crewRoster: {
            pilot: { name: 'Kaelen Voss', species: 'SPECIES_HUMANS', role: 'pilot' },
            engineer: { name: 'Mina Sato', species: 'SPECIES_CONVERGENT', role: 'engineer' },
            navigator: { name: 'Orin Kade', species: 'SPECIES_HUMANS', role: 'navigator' },
            gunner: { name: 'Rhea Vex', species: 'SPECIES_DRACO', role: 'gunner' },
            marine_security: { name: 'Bram Holt', species: 'SPECIES_GRENK', role: 'marine_security' }
        }
    },
    {
        name: 'Lyra Chen',
        species: 'SPECIES_HUMANS',
        role: 'pilot',
        callsign: 'Chen',
        crewRoster: {
            pilot: { name: 'Lyra Chen', species: 'SPECIES_HUMANS', role: 'pilot' },
            engineer: { name: 'Tamsin Lin', species: 'SPECIES_HUMANS', role: 'engineer' },
            navigator: { name: 'Caelum Ward', species: 'SPECIES_THERIOS', role: 'navigator' },
            gunner: { name: 'Krag Vorn', species: 'SPECIES_VEMLEK', role: 'gunner' },
            marine_security: { name: 'Hesper Vale', species: 'SPECIES_HUMANS', role: 'marine_security' }
        }
    },
    {
        name: 'Tarek Solis',
        species: 'SPECIES_DRACO',
        role: 'pilot',
        callsign: 'Solis',
        crewRoster: {
            pilot: { name: 'Tarek Solis', species: 'SPECIES_DRACO', role: 'pilot' },
            engineer: { name: 'Gideon Vance', species: 'SPECIES_HUMANS', role: 'engineer' },
            navigator: { name: 'Nia Kestrel', species: 'SPECIES_KATHORRI', role: 'navigator' },
            gunner: { name: 'Zarek Holt', species: 'SPECIES_DRACO', role: 'gunner' },
            marine_security: { name: 'Sera Dax', species: 'SPECIES_GRENK', role: 'marine_security' }
        }
    },
    {
        name: 'Maren Thorne',
        species: 'SPECIES_THERIOS',
        role: 'pilot',
        callsign: 'Thorne',
        crewRoster: {
            pilot: { name: 'Maren Thorne', species: 'SPECIES_THERIOS', role: 'pilot' },
            engineer: { name: 'Fennick Cole', species: 'SPECIES_CONVERGENT', role: 'engineer' },
            navigator: { name: 'Yara Sol', species: 'SPECIES_HUMANS', role: 'navigator' },
            gunner: { name: 'Vesper Nyx', species: 'SPECIES_VEMLEKO', role: 'gunner' },
            marine_security: { name: 'Kael Draven', species: 'SPECIES_DRACO', role: 'marine_security' }
        }
    },
    {
        name: 'Soren Halcyon',
        species: 'SPECIES_CONVERGENT',
        role: 'engineer',
        callsign: 'Halcyon',
        crewRoster: {
            pilot: { name: 'Soren Halcyon', species: 'SPECIES_CONVERGENT', role: 'pilot' },
            engineer: { name: 'Iona Halcyon', species: 'SPECIES_CONVERGENT', role: 'engineer' },
            navigator: { name: 'Lumen Reed', species: 'SPECIES_HUMANS', role: 'navigator' },
            gunner: { name: 'Torque Krell', species: 'SPECIES_VEMLEK', role: 'gunner' },
            marine_security: { name: 'Tarin Gale', species: 'SPECIES_THERIOS', role: 'marine_security' }
        }
    },
    {
        name: 'Vexis Krell',
        species: 'SPECIES_VEMLEK',
        role: 'weapons_officer',
        callsign: 'Krell',
        crewRoster: {
            pilot: { name: 'Vexis Krell', species: 'SPECIES_VEMLEK', role: 'pilot' },
            engineer: { name: 'Skar Dax', species: 'SPECIES_GRENK', role: 'engineer' },
            navigator: { name: 'Echo Nine', species: 'SPECIES_DRONES', role: 'navigator' },
            gunner: { name: 'Mordecai Pike', species: 'SPECIES_DRACO', role: 'gunner' },
            marine_security: { name: 'Rorke Voss', species: 'SPECIES_VEMLEK', role: 'marine_security' }
        }
    },
    {
        name: 'Nadia Okafor',
        species: 'SPECIES_GRENK',
        role: 'navigator',
        callsign: 'Okafor',
        crewRoster: {
            pilot: { name: 'Nadia Okafor', species: 'SPECIES_GRENK', role: 'pilot' },
            engineer: { name: 'Perrin Locke', species: 'SPECIES_HUMANS', role: 'engineer' },
            navigator: { name: 'Aurelia Vane', species: 'SPECIES_HUMANS', role: 'navigator' },
            gunner: { name: 'Jora Finch', species: 'SPECIES_THERIOS', role: 'gunner' },
            marine_security: { name: 'Kova Sterling', species: 'SPECIES_GRENK', role: 'marine_security' }
        }
    },
    {
        name: 'Theron Vance',
        species: 'SPECIES_KATHORRI',
        role: 'smuggler',
        callsign: 'Vance',
        crewRoster: {
            pilot: { name: 'Theron Vance', species: 'SPECIES_KATHORRI', role: 'pilot' },
            engineer: { name: 'Corin Shade', species: 'SPECIES_VEMLEKO', role: 'engineer' },
            navigator: { name: 'Tess Marlowe', species: 'SPECIES_HUMANS', role: 'navigator' },
            gunner: { name: 'Zedrik Thorn', species: 'SPECIES_DRACO', role: 'gunner' },
            marine_security: { name: 'Brin Holloway', species: 'SPECIES_THERIOS', role: 'marine_security' }
        }
    }
]);

export default SHIPS_ROSTER_NAMES_DEFAULT;
