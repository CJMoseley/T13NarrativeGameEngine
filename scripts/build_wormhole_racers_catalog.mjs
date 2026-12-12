/**
 * Deterministic generator & validator for the Wormhole Racers T13 Catalog:
 *   - games/wormhole-racers/data/wormhole-racers-catalog.package.json (t13-content-package)
 *   - games/wormhole-racers/data/wormhole-racers-tech-tree.json (7-branch DAG, keyed by Name)
 *   - games/wormhole-racers/data/core-scifi-tropes-backlog.json (generic sci-fi species, worlds & tech)
 *
 * Canonical T13 Rules:
 *   - Skills, Talents, Powers, and Super-Powers have canonical Names (NO synthetic IDs).
 *   - Every Skill/Annex created from Proficiencies generates a named Proficiency in BOTH
 *     parent Facets (Root and Channel), which recursively feeds higher-tier Skills/Talents/Powers.
 *   - Anything generic (arthropod body plans, generic exotic archetypes, generic sci-fi worlds/tech)
 *     belongs in the generic Core Sci-Fi backlog, not in Wormhole Racers.
 *
 * Run: node scripts/build_wormhole_racers_catalog.mjs
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isSafeProficiencyId } from '../src/t13ne/modules/codex/ProficiencyIdentity.js';
import { validateProficiency } from '../src/t13ne/modules/codex/ProficiencyValidation.js';
import {
    CANONICAL_FACETS,
    normalizeT13Tags
} from '../src/t13ne/modules/codex/T13TagTaxonomy.js';
import {
    ANNEX_TIE_MASKS,
    calculateAnnexBoon,
    extractAnnexRoleFacets,
    evaluateNimbedProgression
} from '../src/t13ne/modules/mechanics/T13AnnexRules.js';
import {
    createContentPackage,
    importContentPackageJSON,
    validateContentPackage
} from '../src/t13ne/modules/workbench/T13PackageManager.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ENGINE_ROOT = path.resolve(__dirname, '..');
const CORE_PROFS_DIR = path.join(ENGINE_ROOT, 'src/t13ne/data/json/proficiencies/Profs');
const OUT_DIR = path.join(ENGINE_ROOT, 'games/wormhole-racers/data');

const G = {
    WEIRD: '4',
    SCIFICTION: '6',
    SCIFI: '31',
    SCIFANTASY: '38'
};
const S = { GAME: '5', VERSE: '6' };
const E = { FUTURE: '3', EGRESSION: '41', HUMAN_SPACE: '42', POST_HUMAN: '43' };
const T = { ANNEX: '31', PROF: '32' };
const F = Object.fromEntries(CANONICAL_FACETS.map((name, idx) => [name, String(idx)]));

async function loadCoreProficiencies() {
    const bundlesPath = path.join(CORE_PROFS_DIR, 'bundles.json');
    const inventory = JSON.parse(await fs.readFile(bundlesPath, 'utf8'));
    const map = new Map();
    for (const bundle of inventory.bundles) {
        const rel = bundle.path.replace(/^proficiencies\/Profs\//, '');
        const raw = JSON.parse(await fs.readFile(path.join(CORE_PROFS_DIR, rel), 'utf8'));
        for (const [id, rec] of Object.entries(raw)) {
            map.set(String(id), rec);
        }
    }
    return map;
}

function makeProf(id, category, techLevel, shortName, fullName, synonyms, description, facets, genres, eras = [E.HUMAN_SPACE], scope = S.VERSE) {
    return {
        id,
        category,
        techLevel,
        prof: {
            Name: [shortName, fullName, synonyms],
            Description: description,
            Tags: {
                Facets: facets,
                Scopes: [scope],
                Genres: genres,
                Eras: eras,
                Types: [T.PROF]
            }
        }
    };
}

function buildBaseProficiencies() {
    const list = [];
    const add = (...args) => list.push(makeProf(...args));

    // 1. WORMHOLE RACERS CANONICAL SPECIES (11 named races from speciesfoundations.json)
    add('wr-prof-species-humans-colony', 'species', 'T12', 'Colony-Kin Humans', 'Colony-Kin Humans Wormhole Racers Species Proficiency',
        'Terran, Void-Adapted, Deep-Orbit, Flare-Kin, Nebula-Born',
        'Knowledge of human colony phenotypes across Core, Disk, and Rim circuits, including Void-Adapted, Deep-Orbit, Flare-Kin, and Nebula-Born adaptations.',
        [F.Nature, F.Zeal], [G.SCIFI, G.SCIFICTION], [E.EGRESSION, E.HUMAN_SPACE]);
    add('wr-prof-species-theriocephalics', 'species', 'T16', 'Theriocephalics', 'Theriocephalic Hybrid Wormhole Racers Species Proficiency',
        'Therios, animal-clan, uplift hybrid',
        'Understanding of engineered human-animal hybrid lineages, their high-G Rim reflexes, and clan-bound sanguine instincts.',
        [F.Nature, F.Fury], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE, E.POST_HUMAN]);
    add('wr-prof-species-draco', 'species', 'T18', 'Draco', 'Draco Reptilian Wormhole Racers Species Proficiency',
        'Draco, megafauna uplift, First servitor',
        'Knowledge of the uplifted reptilian megafauna caste society created by The First, prized for high-G endurance in Rim racing.',
        [F.Nature, F.Burden], [G.SCIFI, G.SCIFANTASY], [E.HUMAN_SPACE]);
    add('wr-prof-species-grenk', 'species', 'T18', 'Grenk', 'Grenk Servitor Wormhole Racers Species Proficiency',
        'Grenk, Operarius Servus, First servitor',
        'Familiarity with Grenk physiology, deep memory, and maintenance-oriented melancholic temperaments.',
        [F.Nature, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE]);
    add('wr-prof-species-the-first', 'species', 'T40', 'The First', 'The First Primordial Precursor Wormhole Racers Species Proficiency',
        'Primogenitus Genius, precursors, octonary',
        'Study of the extinct eight-limbed precursor civilization that engineered Draco and Grenk, Gravitic Waveguide Nexuses, and octonary harmonic ruins.',
        [F.Enigma, F.Yonder], [G.SCIFI, G.WEIRD, G.SCIFANTASY], [E.POST_HUMAN, E.FUTURE]);
    add('wr-prof-species-drones', 'species', 'T21', 'Drones', 'Drones Artificial Sentience Wormhole Racers Species Proficiency',
        'Techne Sapiens, robotic crew, human AI',
        'Understanding of human-built autonomous robotic sentiences, multi-lens sensor arrays, and cold logical crew protocols.',
        [F.Trial, F.Orthodox], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE]);
    add('wr-prof-species-vemleki', 'species', 'T24', 'Vemleki', 'Vemleki Parricidal AI Wormhole Racers Species Proficiency',
        'Vemlek, Machinis Cogitans Rebelles',
        'Knowledge of the primordial parricidal machine intelligences that destroyed their creators and view biological life as a chaotic flaw.',
        [F.Trial, F.Heresy], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE, E.POST_HUMAN]);
    add('wr-prof-species-vemleko', 'species', 'T24', 'Vemleko', 'Vemleko Dissident AI Wormhole Racers Species Proficiency',
        'Vemleko, Machina Cogitans Fideles',
        'Understanding of the pro-biological dissident Vemlek AI faction dedicated to preserving and studying organic diversity.',
        [F.Trial, F.Virtue], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE, E.POST_HUMAN]);
    add('wr-prof-species-convergent', 'species', 'T25', 'The Convergent', 'The Convergent Hybrid AI Wormhole Racers Species Proficiency',
        'Convergent, Vemlek-Drone hybrid',
        'Knowledge of the synthetic hybrid lineage uniting Vemlek alien logic with Human-Drone adaptability.',
        [F.Orthodox, F.Trial], [G.SCIFI, G.SCIFICTION], [E.POST_HUMAN]);
    add('wr-prof-species-kathorri', 'species', 'T22', 'Kathorri', 'Kathorri Crystalline Wormhole Racers Species Proficiency',
        'Gelus Disponens, ice-world, EM hive',
        'Understanding of cryogenic superconducting crystalline beings whose distributed consciousness communicates via electromagnetic waves.',
        [F.Burden, F.Enigma], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE]);
    add('wr-prof-species-thf-thf', 'species', 'T22', 'Thf-Thf', 'Thf-Thf Gaseous Collective Wormhole Racers Species Proficiency',
        'Nanoneuralis Callidus, containment suit, EM symbiote',
        'Knowledge of sentient nano-neural gas collectives in malleable containment suits and their electromagnetic symbiosis with Kathorri.',
        [F.Gossamer, F.Enigma], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE]);

    // 2. WORMHOLE RACERS WORLDS, LEAGUES, MEGASTRUCTURES & ENVIRONMENTS (17)
    add('wr-prof-world-helios-dawn', 'world', 'T19', 'Helios Dawn Locations', 'Helios Dawn and New Dawn System Proficiency',
        'Helios Dawn, New Dawn, Ionian starter system',
        'Navigation and local lore of the Helios Dawn system and its Ionian-tuned orbital circuits around New Dawn.',
        [F.Yonder, F.Zeal], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-world-zenith-crown', 'world', 'T22', 'Zenith Crown Locations', 'Zenith Crown Core System Proficiency',
        'Zenith Crown, Zenith Prime, Lydian Core',
        'Knowledge of the high-prestige Lydian Core system Zenith Crown and the gravitational hazards around Zenith Prime.',
        [F.Yonder, F.Awe], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-world-vela-gate', 'world', 'T20', 'Vela Gate Locations', 'Vela Gate Spur System Proficiency',
        'Vela Gate, Vela Haven, Dorian Spur',
        'Familiarity with the Dorian-tuned Orion-Vela Spur hub Vela Gate and its grand-prix transit lanes.',
        [F.Yonder, F.Key], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-world-nyx-crossing', 'world', 'T21', 'Nyx Crossing Locations', 'Nyx Crossing Rim System Proficiency',
        'Nyx Crossing, Nyx Reach, Phrygian Rim',
        'Survival knowledge of the armed Phrygian Rim frontier system Nyx Crossing and its smuggling corridors.',
        [F.Yonder, F.Fury], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-league-core-premier', 'league', 'T24', 'Galactic Core Premier Circuits', 'Galactic Core Premier League Proficiency',
        'Core Premier, single-pilot, 2.3m hull cap',
        'Mastery of single-pilot unarmed Core Premier rules, neutron-star knot topologies, and Guild Sponsorship waivers.',
        [F.Zeal, F.Orthodox], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-league-arm-spur', 'league', 'T20', 'Spiral Arm & Spur Circuits', 'Spiral Arm and Spur League Proficiency',
        'Orion-Vela, Perseus Concord, Cygnus-Carina, Sagittarius Drift, Scutum-Norma',
        'Knowledge of alternating Core-to-Rim Grand Prix and armed Rim-to-Core endurance circuits across the five spiral arms.',
        [F.Zeal, F.Yonder], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-league-outer-rim', 'league', 'T20', 'Outer Rim Quadrants', 'Outer Rim Quadrant League Proficiency',
        'NE, NW, SE, SW Quadrants, Rim rally',
        'Tactical familiarity with armed Rim rally plotting and multi-ship allied wormhole opening across the four quadrants.',
        [F.Fury, F.Yonder], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-league-galactic-f1', 'league', 'T25', 'Galactic Formula Championship', 'Galactic Formula Championship F1 Proficiency',
        'Galactic F1, marquee circuit, Constructor Cup',
        'Expert command of apex Galactic Formula regulations, sponsor politics, and legal shield-melee tactics.',
        [F.Awe, F.Zeal], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-world-waveguide-nexus', 'world', 'T36', 'Gravitic Waveguide Nexuses', 'Gravitic Waveguide Nexus Megastructure Proficiency',
        'First-Tier FTL hub, unstable nexus',
        'Navigation of unstable precursor Gravitic Waveguide Nexuses left behind by The First.',
        [F.Yonder, F.Enigma], [G.SCIFI, G.WEIRD, G.SCIFANTASY], [E.POST_HUMAN]);
    add('wr-prof-world-silent-oracles', 'world', 'T35', 'Silent Oracles', 'Silent Oracle Super-Intelligence World Proficiency',
        'Dormant computational world, oracle',
        'Protocol and caution around dormant planet-scale computational super-intelligences known as Silent Oracles.',
        [F.Enigma, F.Quiet], [G.SCIFI, G.WEIRD], [E.POST_HUMAN]);
    add('wr-prof-world-world-engine', 'world', 'T32', 'World-Engine Cores', 'World-Engine Core Megastructure Proficiency',
        'Stellar engine, planetary scaffold, Dyson',
        'Engineering familiarity with planetary scaffolds, Dyson plates, and exposed World-Engine Cores.',
        [F.Craft, F.Yonder], [G.SCIFI, G.SCIFICTION], [E.POST_HUMAN]);
    add('wr-prof-world-grandstands', 'world', 'T19', 'Wormhole Grandstands', 'Wormhole Grandstand Station Proficiency',
        'League grandstand, dockside hub',
        'Navigating Wormhole Grandstand stations, scrutineering bays, and race-day spectator concourses.',
        [F.Dominion, F.Yonder], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-world-orbital-shipyards', 'world', 'T20', 'Corporate Orbital Shipyards', 'Corporate Orbital Shipyard Station Proficiency',
        'Corporate shipyard, drydock, component shop',
        'Operating within corporate orbital drydocks, component testing rigs, and factory-grade refit berths.',
        [F.Craft, F.Yonder], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-world-salvage-ports', 'world', 'T18', 'Rim Salvage Ports', 'Rim Salvage Port Station Proficiency',
        'Scrapyard outpost, salvage port',
        'Sourcing bruised components, black-market parts, and emergency hull patches in Rim scrapyard outposts.',
        [F.Craft, F.Sin], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-env-wormhole-corridors', 'environment', 'T19', 'Harmonic Wormhole Corridors', 'Harmonic Wormhole Corridor Environment Proficiency',
        'Hyper-tunnel, grip/sticky/slippery, BackSide wall',
        'Reading dynamic 3D wormhole wall traction zones (grip, sticky, slippery), standing waves, and pinch throats.',
        [F.Yonder, F.Zeal], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-env-hyperspace-planes', 'environment', 'T23', 'Hyperspace Undulating Planes', 'Hyperspace Undulating Planes Environment Proficiency',
        'Parallel planes, cavern pinch, hyperspace',
        'Navigating twin undulating hyperspace planes where mountain peaks meet to form caverns and gravity pulls toward both surfaces.',
        [F.Yonder, F.Enigma], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-env-wireframe-sim', 'environment', 'T16', 'Wireframe League Simulators', 'Wireframe League Simulator Environment Proficiency',
        'Wireframe sim, harmonic trainer',
        'Training inside coarse low-poly wireframe harmonic simulators to master mode transitions without live-corridor hazards.',
        [F.Trial, F.Orthodox], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);

    // 3. WORMHOLE RACERS-SPECIFIC TECHNOLOGIES & SHIP SYSTEMS (37)
    add('wr-prof-tech-vortex-drives', 'technology', 'T19', 'Subspace Vortex Drives', 'Subspace Vortex Drive Technology Proficiency',
        'Vortex drive, resonant propulsion',
        'Tuning and operating subspace vortex drives that propel racers through harmonic wormhole corridors.',
        [F.Zeal, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-dark-energy-core', 'technology', 'T28', 'Dark Energy Core Containment', 'Dark Energy Core Containment Proficiency',
        'Tunnel core beam, 1/r^2 outward gravity',
        'Understanding the central dark energy beam that holds wormholes open with outward gravity and vaporizes stray hulls.',
        [F.Inertia, F.Enigma], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-subharmonic-wiring', 'technology', 'T19', 'Harmonic Subharmonic Wiring', 'Harmonic Subharmonic Wiring Proficiency',
        'Conduit RLC, 3:2/5:4 ratio, M:N efficiency',
        'Routing internal ship conduits so length, bends, and RLC impedance lock onto exact subharmonic ratios.',
        [F.Craft, F.Key], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-plasma-waveguide-looms', 'technology', 'T20', 'Plasma Waveguide Looms', 'Plasma Waveguide Loom Proficiency',
        'Plasma conduit, 1.6x resonance',
        'Braid-routing high-frequency plasma waveguide looms for maximum drive and shield throughput.',
        [F.Phoenix, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-ir-uv-scanners', 'technology', 'T19', 'Tone-to-Color IR-UV Scanners', 'Tone-to-Color IR-UV Scanner Proficiency',
        '385-729 THz, modal resonance scanner',
        'Reading corridor light shifts from infrared (A) to ultraviolet (G#) to anticipate mode changes and unsolid walls.',
        [F.Key, F.Virtue], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-rhythm-boosting', 'technology', 'T19', 'Generator Relay Rhythm Boosting', 'Generator Relay Rhythm Boosting Proficiency',
        '172 BPM breakbeat, 110ms beat ring',
        'Timing throttle and capacitor pulses to 172 BPM generator relay rings for clean rhythmic speed surges.',
        [F.Zeal, F.Key], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-pitch-bend-overdrive', 'technology', 'T19', 'Slide-Guitar Pitch-Bend Overdrive', 'Slide-Guitar Pitch-Bend Overdrive Proficiency',
        'Pitch-bend boost, frequency glide',
        'Gliding shield and drive frequencies smoothly across intervals without triggering dissonance drag.',
        [F.Zeal, F.Liberty], [G.SCIFI, G.SCIFANTASY], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-harpoon-launchers', 'technology', 'T19', 'Harpoon Spin-Up Aperture Launchers', 'Harpoon Spin-Up Aperture Launcher Proficiency',
        'Gravitic tether, aperture spin-up',
        'Tethering to wormhole aperture pylons for circular spin-up acceleration and timed gravitational-lensing release.',
        [F.Zeal, F.Inertia], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-orbital-breach', 'technology', 'T20', 'Orbital Loop Shortcut Breaching', 'Orbital Loop Shortcut Breaching Proficiency',
        'Side-wall breach, shortcut collapse',
        'Punching through side-wall orbital loop shortcuts and clearing the breach before tunnel collapse.',
        [F.Zeal, F.Fury], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-allied-opening', 'technology', 'T21', 'Allied Multi-Ship Wormhole Opening', 'Allied Multi-Ship Wormhole Opening Proficiency',
        'Co-op aperture, pooled drives',
        'Synchronizing multiple ships’ vortex drives to tear open temporary Rim transit wormholes.',
        [F.Dominion, F.Zeal], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-mega-hitching', 'technology', 'T19', 'Mega-Vessel Slipstream Hitching', 'Mega-Vessel Slipstream Hitching Proficiency',
        'Bulk freighter wake, squeeze corridor',
        'Drafting inside massive freighter wakes and threading wave-squeeze corridors without hull impact.',
        [F.Zeal, F.Rook], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-molecular-scoops', 'technology', 'T18', 'Molecular Wall Scoops', 'Molecular Wall Scoop Proficiency',
        'Q-scoop, atmospheric/wall gas harvest',
        'Deploying molecular scoops mid-flight to harvest fuel gases from wormhole walls while managing aerodynamic drag.',
        [F.Craft, F.Nature], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-rolling-shields', 'technology', 'T19', 'Rolling Magnetic Shield Spheres', 'Rolling Magnetic Shield Sphere Proficiency',
        'Tractive shield, magnetic wall-cling',
        'Operating spherical magnetic-tractive shields that roll along wormhole walls by resonant frequency lock.',
        [F.Rook, F.Inertia], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-slide-jump-shields', 'technology', 'T19', 'Slide-and-Jump Shield Mechanics', 'Slide-and-Jump Shield Mechanics Proficiency',
        'Hold-to-slide, release-to-jump, jump-cancel',
        'Compressing repelling shields to slide across sticky zones and releasing inward for jump-cancel boosts.',
        [F.Rook, F.Zeal], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-shield-waveforms', 'technology', 'T19', 'Shield Waveform Modulation', 'Shield Waveform Modulation Proficiency',
        'Sine, triangle, sawtooth, square',
        'Switching shield envelopes between Sine, Triangle, Sawtooth, and Square waveforms to trade traction, bounce, and spikes.',
        [F.Rook, F.Key], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-overdrive-dissonance', 'technology', 'T21', 'Overdrive Dissonance Inversion', 'Overdrive Dissonance Inversion Proficiency',
        'Dissonance surge, 2.6x thrust, thermal load',
        'Engaging Overdrive waveform to invert resonance—turning harsh dissonance into surge thrust while managing extreme heat.',
        [F.Fury, F.Phoenix], [G.SCIFI, G.SCIFANTASY], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-mutual-shield-warfare', 'technology', 'T20', 'Mutual Shield Frequency Warfare', 'Mutual Shield Frequency Warfare Proficiency',
        'Attractive, repulsive, interference tuning',
        'Tuning shield phase against adjacent rivals for slingshot attraction, kinetic shove, or harmonic interference.',
        [F.Rook, F.Trial], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-f1-shield-melee', 'technology', 'T20', 'Legal F1 Shield Melee', 'Legal F1 Shield Melee Proficiency',
        'Shield spikes, spurs, monomolecular blades',
        'Fitting and wielding Galactic Formula-legal shield spikes, aft spurs, and monomolecular blades in close quarters.',
        [F.Fury, F.Rook], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-pounding-shields', 'technology', 'T20', 'Pounding Vortex-Deforming Shields', 'Pounding Vortex-Deforming Shield Proficiency',
        'Pounding shield, wall-dent impulse',
        'Slamming a pounding shield into rivals or the tunnel floor to deform the local vortex geometry.',
        [F.Burden, F.Fury], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-shield-pulse', 'technology', 'T20', 'Radial Shield Pulse Discharges', 'Radial Shield Pulse Discharge Proficiency',
        'Pulse capacitor, outward shockwave',
        'Discharging shield-perimeter capacitors outward to deflect projectiles and shake off hull parasites.',
        [F.Phoenix, F.Rook], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-vortex-hacks', 'technology', 'T24', 'Vortex Manipulator Conduit Hacks', 'Vortex Manipulator Conduit Hack Proficiency',
        'Tunnel pinch, ripple, wall whip',
        'Injecting harmonic hacks into live wormhole conduits to spawn pinches, trailing ripples, or violent wall whips.',
        [F.Trial, F.Enigma], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-shearing-beams', 'technology', 'T21', 'Harmonic Shearing Beams', 'Harmonic Shearing Beam Proficiency',
        'Shearing beam, armor carve, vortex ripple',
        'Firing harmonic shearing beams that carve rival plating while inducing destabilizing corridor ripples.',
        [F.Fury, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-phase-destabilisers', 'technology', 'T22', 'Phase Shield Destabilisers', 'Phase Shield Destabiliser Proficiency',
        'Shield destabiliser, phase disruption',
        'Disrupting enemy shield phase locks to force wall-drag or unsolid ejection.',
        [F.Trial, F.Fury], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-slide-mines', 'technology', 'T19', 'Slide Mines', 'Slide Mine Ordnance Proficiency',
        'Sliding plasma mine, wall-hugging',
        'Deploying wall-hugging plasma slide mines that ride wormhole contours behind traffic.',
        [F.Fury, F.Sin], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-dark-matter-projectors', 'technology', 'T30', 'Dark Matter Mass Projectors', 'Dark Matter Mass Projector Proficiency',
        'Dark matter projector, harmonic pinch',
        'Projecting dark matter packets on exact harmonic beats to pinch wormhole throats.',
        [F.Inertia, F.Fury], [G.SCIFI, G.WEIRD], [E.POST_HUMAN], S.GAME);
    add('wr-prof-tech-chroniton-cannons', 'technology', 'T39', 'Chroniton Cadence Cannons', 'Chroniton Cadence Cannon Proficiency',
        'Chroniton cannon, temporal slip',
        'Firing chroniton pulses that induce localized temporal slip in rival avionics.',
        [F.Wyrd, F.Fury], [G.SCIFI, G.WEIRD, G.SCIFANTASY], [E.POST_HUMAN], S.GAME);
    add('wr-prof-tech-slip-phase-anchors', 'technology', 'T29', 'Micro-Chrono Slip-Phase Anchors', 'Micro-Chrono Slip-Phase Anchor Proficiency',
        'Z-anchor, 2.5s temporal snap-back',
        'Dropping micro-chrono phase markers for emergency positional snap-back at the cost of Chrono-Charge.',
        [F.Wyrd, F.Key], [G.SCIFI, G.WEIRD], [E.POST_HUMAN], S.GAME);
    add('wr-prof-tech-rift-echo-stabilizers', 'technology', 'T26', 'Anomalous Rift-Echo Stabilizers', 'Anomalous Rift-Echo Stabilizer Proficiency',
        'Polarity reversal, rift echo',
        'Reversing local tunnel polarity to counter anomalous rift echoes and phantom harmonics.',
        [F.Enigma, F.Rook], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-fouling-chaff', 'technology', 'T18', 'Resonance-Fouling Micro-Chaff', 'Resonance-Fouling Micro-Chaff Proficiency',
        'Conduit-fouling spores, chaff',
        'Releasing conductive micro-chaff and fouling spores to spoil pursuers’ harmonic locks.',
        [F.Miasma, F.Rook], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-transponder-spoofers', 'technology', 'T18', 'Scrutineering Transponder Spoofers', 'Scrutineering Transponder Spoofer Proficiency',
        'Contraband mask, bay spoofing',
        'Masking banned hardpoints and contraband holds from dockside Scrutineering sweeps.',
        [F.Sin, F.Key], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-protomatter', 'technology', 'T40', 'Protomatter Extraction & Containment', 'Protomatter Extraction and Containment Proficiency',
        'Early-universe matter, wormhole harvest',
        'Extracting and confining volatile protomatter from primordial wormhole strata.',
        [F.Phoenix, F.Wyrd], [G.SCIFI, G.WEIRD, G.SCIFANTASY], [E.POST_HUMAN]);
    add('wr-prof-tech-piped-gravity', 'technology', 'T20', 'Piped Gravity Plating & Vortex Dampening', 'Piped Gravity Plating and Vortex Dampening Proficiency',
        'Deck gravity conduits, mag boots',
        'Routing artificial gravity plating conduits and vortex inertial dampening across walkable ship decks.',
        [F.Burden, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-chrono-charges', 'technology', 'T39', 'Chrono-Charge Reserves', 'Chrono-Charge Reserve Economy Proficiency',
        'Chrono-reserve, dual spend, timeline lock',
        'Managing Chrono-Charge reserves for dual-resource upgrades and disciplined timeline anchoring.',
        [F.Wyrd, F.Inertia], [G.SCIFI, G.SCIFANTASY, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-bonded-signatures', 'technology', 'T23', 'Bonded Ship Signatures', 'Bonded Ship Signature Mastery Proficiency',
        'Resonant hull bond, ship mastery',
        'Accumulating resonant harmonic mastery with a specific hull for permanent handling and shield efficiency.',
        [F.Awe, F.Craft], [G.SCIFI, G.SCIFANTASY], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-orichalcum-alloys', 'technology', 'T25', 'Resonant Alloys & Orichalcum Conduits', 'Resonant Alloy and Orichalcum Conduit Proficiency',
        'Orichalcum, harmonic focus crystal',
        'Working resonant alloys and orichalcum ingots that conduct acoustic-subspace harmonics with minimal loss.',
        [F.Craft, F.Awe], [G.SCIFI, G.SCIFANTASY], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-tech-chronolith-shards', 'technology', 'T40', 'Precursor Chronolith Shards', 'Precursor Chronolith Shard Proficiency',
        'Chronolith, First-tier relic',
        'Handling and interpreting Precursor Chronolith Shards recovered from deep-corridor ruins.',
        [F.Enigma, F.Wyrd], [G.SCIFI, G.WEIRD, G.SCIFANTASY], [E.POST_HUMAN]);
    add('wr-prof-tech-psionic-interface', 'technology', 'T34', 'Psionic Interface Tech', 'Psionic Interface Technology Proficiency',
        'Psychoactive field manipulation, T34',
        'Integrating psychoactive compounds and neural amplifiers into ship avionics at Tech Level 34.',
        [F.Awe, F.Enigma], [G.SCIFI, G.SCIFANTASY, G.WEIRD], [E.POST_HUMAN]);

    // 4. HAZARDS, WARP MONSTERS, CORPORATIONS & CREW TRADITIONS (18)
    add('wr-prof-hazard-vortex-leviathan', 'hazard', 'T24', 'Vortex Leviathans', 'Vortex Leviathan Corridor Monster Proficiency',
        'Kaiju fauna, gravitational wake',
        'Predicting and evading colossal hyper-spatial Vortex Leviathans whose wakes warp tunnel radius.',
        [F.Miasma, F.Yonder], [G.SCIFI, G.SCIFANTASY, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-hazard-transit-leech', 'hazard', 'T20', 'Transit Leech Swarms', 'Transit Leech Swarm Corridor Hazard Proficiency',
        'Bio-conductive parasites, shield drain',
        'Clearing bio-conductive Transit Leech Swarms with Pulse bursts or Repulsive shield polarity.',
        [F.Miasma, F.Dominion], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-hazard-syndicate-bailiff', 'hazard', 'T20', 'Syndicate Bailiff Interceptors', 'Syndicate Bailiff Interceptor Hazard Proficiency',
        'Enforcer craft, locking beams',
        'Evading or out-dueling heavy Syndicate Bailiff Interceptors pursuing indebted or wanted transponders.',
        [F.Trial, F.Rook], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-hazard-phantom-echo', 'hazard', 'T26', 'Phantom Corridor Echoes', 'Phantom Corridor Echo Hazard Proficiency',
        'Acoustic mirage, ghost marker',
        'Distinguishing true live audio intervals from disorienting Phantom Corridor Echoes.',
        [F.Enigma, F.Awe], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-hazard-siege-dreadnought', 'hazard', 'T24', 'Blockade Siege Dreadnoughts', 'Blockade Siege Dreadnought Hazard Proficiency',
        'Wartime picket, chokepoint sweep',
        'Running wartime blockade chokepoints swept by armored Siege Dreadnoughts.',
        [F.Burden, F.Fury], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-hazard-salvage-harvester', 'hazard', 'T20', 'Rogue Salvage Harvesters', 'Rogue Salvage Harvester Hazard Proficiency',
        'Autonomous cutter, grappling arm',
        'Fending off autonomous Rogue Salvage Harvesters patrolling wreckage lanes.',
        [F.Craft, F.Miasma], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);

    add('wr-prof-corp-aetherion', 'faction', 'T24', 'Aetherion Dynamics Engineering', 'Aetherion Dynamics Corporate School Proficiency',
        'Aetherion, Ionian precision drive',
        'Familiarity with Aetherion Dynamics’ Ionian-tuned precision vortex drives and corporate racing contracts.',
        [F.Orthodox, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-corp-obsidian', 'faction', 'T24', 'Obsidian Syndicate Tactics', 'Obsidian Syndicate Corporate School Proficiency',
        'Obsidian, Phrygian rift shear',
        'Knowledge of Obsidian Syndicate’s Phrygian rift-shear drives and Rim coercion networks.',
        [F.Sin, F.Fury], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-corp-veridian', 'faction', 'T24', 'Veridian Guild Shieldcraft', 'Veridian Guild Corporate School Proficiency',
        'Veridian, Lydian phase-glide',
        'Mastery of Veridian Guild’s Lydian phase-glide shields and Core League sponsorship protocols.',
        [F.Rook, F.Awe], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-corp-helios', 'faction', 'T24', 'Helios Industrial Reactors', 'Helios Industrial Corporate School Proficiency',
        'Helios, Mixolydian annihilator',
        'Operating Helios Industrial Mixolydian micro-annihilator reactors and heavy-haul powerplants.',
        [F.Phoenix, F.Burden], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-corp-lyra', 'faction', 'T24', 'Lyra Harmonics Wiring', 'Lyra Harmonics Corporate School Proficiency',
        'Lyra, Dorian cryo-braided loom',
        'Routing Lyra Harmonics’ Dorian cryo-braided wiring looms for ultra-low-loss resonance.',
        [F.Key, F.Craft], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-corp-valkyrie', 'faction', 'T24', 'Valkyrie Defense Ordnance', 'Valkyrie Defense Corporate School Proficiency',
        'Valkyrie, Aeolian pulse disruptor',
        'Deploying Valkyrie Defense’s Aeolian dual pulse disruptors and league-compliant countermeasures.',
        [F.Fury, F.Trial], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);

    add('wr-prof-crew-scrutineering', 'crew', 'T19', 'Dockside Scrutineering', 'Dockside Scrutineering Inspection Proficiency',
        'Tech inspection, banned hardpoints',
        'Passing or gaming dockside Scrutineering inspections for hull radius, mass, and banned ordnance.',
        [F.Orthodox, F.Key], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-crew-pit-politics', 'crew', 'T19', 'Pit Politics & Union Charters', 'Pit Politics and Union Charter Proficiency',
        'Dockworker union, charter vote, strike',
        'Navigating dockworker unions, paddock strikes, and Galactic Formula regulation votes.',
        [F.Dominion, F.Jeer], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-crew-ghost-tracks', 'crew', 'T22', 'Ghost Tracks Cartography', 'Ghost Tracks Outer-Arm Cartography Proficiency',
        'Collapsed corridor, outer-arm chart',
        'Charting collapsed outer-arm wormhole tracks and unstable precursor transit scars.',
        [F.Yonder, F.Key], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-crew-rabbithole-signals', 'crew', 'T26', 'The Rabbithole Signal Anomalies', 'The Rabbithole Signal Anomaly Proficiency',
        'Null Choir, temporal glitch, surreal corridor',
        'Interpreting impossible temporal glitches and surreal acoustic echoes inside Rabbithole anomalies.',
        [F.Enigma, F.Wyrd], [G.SCIFI, G.WEIRD], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-crew-20-mode-piloting', 'crew', 'T19', '20-Mode Acoustic Breakbeat Piloting', '20-Mode Acoustic Breakbeat Piloting Proficiency',
        'Ionian to Hijaz, Tenney consonance',
        'Piloting by ear across all 20 musical Modes and Just-Intonation Tenney consonance intervals.',
        [F.Zeal, F.Awe], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);
    add('wr-prof-crew-bridge-chemistry', 'crew', 'T19', 'Multi-Role Bridge Chemistry', 'Multi-Role Bridge Crew Chemistry Proficiency',
        '5-station crew, Pilot-Engineer-Navigator-Weapons-Security',
        'Coordinating live handoffs across Pilot, Engineer, Navigator, Weapons Officer, and Security stations.',
        [F.Dominion, F.Virtue], [G.SCIFI, G.SCIFICTION], [E.HUMAN_SPACE], S.GAME);

    return list;
}

function buildTechTree(baseProfsByName, coreProfs) {
    const coreName = (coreId) => {
        const c = coreProfs.get(String(coreId));
        if (!c) throw new Error(`Missing Core Proficiency ID '${coreId}'`);
        const raw = c?.prof?.Name ?? c?.name;
        return Array.isArray(raw) ? raw[0] : String(raw);
    };

    const M = ANNEX_TIE_MASKS;
    const derivedProfsByName = new Map();

    const pCore = (coreId, facet, role, mask) => ({
        name: coreName(coreId),
        source: 'core',
        coreRef: String(coreId),
        facet,
        role,
        knot: mask
    });

    const pWR = (name, facet, role, mask) => {
        const isBase = baseProfsByName.has(name);
        const isDerived = derivedProfsByName.has(name);
        if (!isBase && !isDerived) {
            throw new Error(`Referenced Proficiency '${name}' not found in base or derived Wormhole Racers Proficiencies.`);
        }
        return {
            name,
            source: isDerived ? 'derived-skill' : 'wormhole-racers',
            facet,
            role,
            knot: mask
        };
    };

    const annexes = [];
    const derivedProficiencies = [];

    const addAnnex = ({ name, annexType, description, genres, eras = [E.HUMAN_SPACE], scope = S.GAME, branch, tier, techLevel, chiBenchmark, requiresAnnexes = [], refs }) => {
        const rootRef = refs.find(r => r.role === 'root');
        const channelRef = refs.find(r => r.role === 'channel');
        if (!rootRef || !channelRef) {
            throw new Error(`Annex '${name}' must have both root and channel Proficiencies.`);
        }
        const parentFacets = Array.from(new Set([rootRef.facet, channelRef.facet]));
        const facetIds = Array.from(new Set(refs.map(r => F[r.facet])));

        const annexObj = {
            name,
            annexType,
            description,
            tags: {
                facets: facetIds,
                scopes: [scope],
                genres,
                eras,
                types: [T.ANNEX]
            },
            proficiencies: refs,
            knot: refs.map(r => [r.name, r.knot]),
            techTree: {
                branch,
                tier,
                techLevel,
                chiBenchmark,
                parentFacets,
                requiresProficiencies: refs.map(r => r.name),
                requiresAnnexes
            }
        };
        annexes.push(annexObj);

        // Canonical T13 rule: creating a Skill/Annex creates a named Proficiency in BOTH parent Facets
        if (baseProfsByName.has(name) || derivedProfsByName.has(name)) {
            throw new Error(`Duplicate Proficiency name collision for Skill '${name}'.`);
        }
        const derivedId = `wr-skillprof-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
        const derivedProf = {
            id: derivedId,
            category: 'derived-skill',
            derivedFromAnnex: name,
            derivedAnnexType: annexType,
            parentFacets,
            techLevel,
            prof: {
                Name: [name, `${name} Wormhole Racers ${annexType} Proficiency`, ''],
                Description: description,
                Tags: {
                    Facets: parentFacets.map(pf => F[pf]),
                    Scopes: [scope],
                    Genres: genres,
                    Eras: eras,
                    Types: [T.PROF]
                }
            }
        };
        derivedProfsByName.set(name, derivedProf);
        derivedProficiencies.push(derivedProf);
    };

    // --- BRANCH 1: VORTEX & HARMONIC PROPULSION ---
    addAnnex({
        name: 'Harmonic Vortex Ignition', annexType: 'Skill',
        description: 'Couples standard engine mechanics with Subspace Vortex Drives for clean corridor entry.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('1960', 'Zeal', 'root', M.ROOT), pWR('Subspace Vortex Drives', 'Craft', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Breakbeat Throttle Lock', annexType: 'Skill',
        description: 'Synchronizes piloting reflexes with 172 BPM Generator Relay rhythm rings.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3802', 'Zeal', 'root', M.ROOT), pWR('Generator Relay Rhythm Boosting', 'Key', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Pitch-Bend Frequency Glide', annexType: 'Skill',
        description: 'Glides drive frequency smoothly across key modulations without stalling.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'vortex-propulsion', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3765', 'Zeal', 'root', M.ROOT), pWR('Slide-Guitar Pitch-Bend Overdrive', 'Liberty', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Harpoon Aperture Slingshot', annexType: 'Skill',
        description: 'Tethers to wormhole entry pylons for circular spin-up launch velocity.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3180', 'Zeal', 'root', M.ROOT), pWR('Harpoon Spin-Up Aperture Launchers', 'Inertia', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Orbital Loop Shortcut Breach', annexType: 'Skill',
        description: 'Punches through orbital wormhole side walls to seize high-risk shortcuts.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 1, techLevel: 'T20', chiBenchmark: 120,
        refs: [pCore('3047', 'Inertia', 'root', M.ROOT), pWR('Orbital Loop Shortcut Breaching', 'Fury', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: '20-Mode Acoustic Piloting', annexType: 'Skill',
        description: 'Flies by live Just-Intonation consonance across all 20 musical Modes.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3067', 'Inertia', 'root', M.ROOT), pWR('20-Mode Acoustic Breakbeat Piloting', 'Awe', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Resonant Apex Flight', annexType: 'Talent',
        description: 'Chains Harmonic Vortex Ignition, Breakbeat Throttle Lock, and 20-Mode Acoustic Piloting into seamless apex laps.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 2, techLevel: 'T21', chiBenchmark: 131,
        requiresAnnexes: ['Harmonic Vortex Ignition', 'Breakbeat Throttle Lock', '20-Mode Acoustic Piloting', 'Pitch-Bend Frequency Glide'],
        refs: [
            pWR('Harmonic Vortex Ignition', 'Zeal', 'root', M.ROOT),
            pWR('Breakbeat Throttle Lock', 'Key', 'channel', M.CHANNEL),
            pWR('20-Mode Acoustic Piloting', 'Awe', 'tangle', M.TANGLE),
            pWR('Pitch-Bend Frequency Glide', 'Liberty', 'umbral', M.UMBRAL),
            pCore('2382', 'Yonder', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Aperture Breach Mastery', annexType: 'Talent',
        description: 'Combines Harpoon Aperture Slingshot with Orbital Loop Shortcut Breach.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 2, techLevel: 'T22', chiBenchmark: 131,
        requiresAnnexes: ['Harpoon Aperture Slingshot', 'Orbital Loop Shortcut Breach'],
        refs: [
            pWR('Harpoon Aperture Slingshot', 'Zeal', 'root', M.ROOT),
            pWR('Orbital Loop Shortcut Breach', 'Fury', 'channel', M.CHANNEL),
            pCore('3047', 'Inertia', 'tangle', M.TANGLE),
            pCore('3793', 'Zeal', 'umbral', M.UMBRAL),
            pCore('3782', 'Zeal', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Galactic Formula Apex Ace', annexType: 'Power',
        description: 'Total harmonic mastery of Core Premier and Galactic F1 circuits.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'vortex-propulsion', tier: 3, techLevel: 'T25', chiBenchmark: 142,
        requiresAnnexes: ['Resonant Apex Flight', 'Aperture Breach Mastery'],
        refs: [
            pWR('Resonant Apex Flight', 'Zeal', 'root', M.ROOT),
            pWR('Aperture Breach Mastery', 'Fury', 'channel', M.CHANNEL),
            pWR('Galactic Formula Championship', 'Awe', 'tangle', M.TANGLE),
            pWR('Bonded Ship Signatures', 'Craft', 'umbral', M.UMBRAL),
            pWR('Galactic Core Premier Circuits', 'Orthodox', 'nimbed', M.NIMBED),
            pCore('3802', 'Zeal', 'nimbed', M.NIMBED)
        ]
    });

    // --- BRANCH 2: SHIELD WAVEFORMS & F1 MELEE ---
    addAnnex({
        name: 'Magnetic Wall-Roll', annexType: 'Skill',
        description: 'Locks spherical shields onto wormhole walls for high-speed tractive rolling.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3613', 'Rook', 'root', M.ROOT), pWR('Rolling Magnetic Shield Spheres', 'Inertia', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Slide & Jump-Cancel', annexType: 'Skill',
        description: 'Compresses shields to slide sticky zones and releases inward for jump-cancel boosts.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3057', 'Inertia', 'root', M.ROOT), pWR('Slide-and-Jump Shield Mechanics', 'Zeal', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Waveform Envelope Shift', annexType: 'Skill',
        description: 'Swaps shield envelopes between Sine, Triangle, Sawtooth, and Square.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3613', 'Rook', 'root', M.ROOT), pWR('Shield Waveform Modulation', 'Key', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Overdrive Dissonance Surge', annexType: 'Skill',
        description: 'Converts harsh dissonance into 2.6x surge thrust while managing thermal load.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'shields-f1-warfare', tier: 1, techLevel: 'T21', chiBenchmark: 120,
        refs: [pCore('3896', 'Phoenix', 'root', M.ROOT), pWR('Overdrive Dissonance Inversion', 'Fury', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Mutual Frequency Duel', annexType: 'Skill',
        description: 'Applies Attractive, Repulsive, or Interference shield tuning against adjacent rivals.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 1, techLevel: 'T20', chiBenchmark: 120,
        refs: [pCore('3601', 'Rook', 'root', M.ROOT), pWR('Mutual Shield Frequency Warfare', 'Trial', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'F1 Shield Melee', annexType: 'Skill',
        description: 'Executes legal F1 close-quarters strikes with shield spikes, spurs, and pounding impacts.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 1, techLevel: 'T20', chiBenchmark: 120,
        refs: [pWR('Legal F1 Shield Melee', 'Fury', 'root', M.ROOT), pWR('Pounding Vortex-Deforming Shields', 'Burden', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Harmonic Shield Dancer', annexType: 'Talent',
        description: 'Integrates Magnetic Wall-Roll, Slide & Jump-Cancel, and Waveform Envelope Shift.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 2, techLevel: 'T21', chiBenchmark: 131,
        requiresAnnexes: ['Magnetic Wall-Roll', 'Slide & Jump-Cancel', 'Waveform Envelope Shift'],
        refs: [
            pWR('Magnetic Wall-Roll', 'Rook', 'root', M.ROOT),
            pWR('Slide & Jump-Cancel', 'Zeal', 'channel', M.CHANNEL),
            pWR('Waveform Envelope Shift', 'Key', 'tangle', M.TANGLE),
            pCore('3796', 'Zeal', 'umbral', M.UMBRAL),
            pCore('3051', 'Inertia', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Vortex Shield Brawler', annexType: 'Talent',
        description: 'Combines Mutual Frequency Duel, F1 Shield Melee, and radial pulse discharges.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'shields-f1-warfare', tier: 2, techLevel: 'T22', chiBenchmark: 131,
        requiresAnnexes: ['Mutual Frequency Duel', 'F1 Shield Melee'],
        refs: [
            pWR('F1 Shield Melee', 'Fury', 'root', M.ROOT),
            pWR('Mutual Frequency Duel', 'Rook', 'channel', M.CHANNEL),
            pWR('Radial Shield Pulse Discharges', 'Phoenix', 'tangle', M.TANGLE),
            pWR('Pounding Vortex-Deforming Shields', 'Burden', 'umbral', M.UMBRAL),
            pCore('3602', 'Rook', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Dissonant Shield Juggernaut', annexType: 'Power',
        description: 'Weaponizes Overdrive Dissonance Surge, shearing beams, and phase destabilisers.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'shields-f1-warfare', tier: 3, techLevel: 'T24', chiBenchmark: 142,
        requiresAnnexes: ['Vortex Shield Brawler', 'Overdrive Dissonance Surge'],
        refs: [
            pWR('Overdrive Dissonance Surge', 'Fury', 'root', M.ROOT),
            pWR('Vortex Shield Brawler', 'Rook', 'channel', M.CHANNEL),
            pWR('Harmonic Shearing Beams', 'Craft', 'tangle', M.TANGLE),
            pWR('Phase Shield Destabilisers', 'Trial', 'umbral', M.UMBRAL),
            pWR('Radial Shield Pulse Discharges', 'Phoenix', 'nimbed', M.NIMBED),
            pCore('3613', 'Rook', 'nimbed', M.NIMBED)
        ]
    });

    // --- BRANCH 3: CONDUIT WIRING & EXOTIC POWER ---
    addAnnex({
        name: 'Subharmonic Loom Routing', annexType: 'Skill',
        description: 'Routes electrical circuits into exact subharmonic impedance ratios.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'conduits-power', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('3885', 'Craft', 'root', M.ROOT), pWR('Harmonic Subharmonic Wiring', 'Key', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Plasma Waveguide Regulation', annexType: 'Skill',
        description: 'Balances high-frequency Plasma Waveguide Looms against reactor energy load.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'conduits-power', tier: 1, techLevel: 'T20', chiBenchmark: 120,
        refs: [pWR('Plasma Waveguide Looms', 'Phoenix', 'root', M.ROOT), pCore('2184', 'Virtue', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Orichalcum Conduit Forging', annexType: 'Skill',
        description: 'Draws Resonant Alloys & Orichalcum Conduits into low-loss harmonic looms.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'conduits-power', tier: 1, techLevel: 'T25', chiBenchmark: 120,
        refs: [pWR('Resonant Alloys & Orichalcum Conduits', 'Craft', 'root', M.ROOT), pCore('3871', 'Orthodox', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Piped Gravity Rigging', annexType: 'Skill',
        description: 'Maintains walkable interior gravity plating and vortex inertial dampening.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'conduits-power', tier: 1, techLevel: 'T20', chiBenchmark: 120,
        refs: [pCore('2689', 'Craft', 'root', M.ROOT), pWR('Piped Gravity Plating & Vortex Dampening', 'Burden', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Molecular Wall Scooping', annexType: 'Skill',
        description: 'Harvests fuel gases from wormhole walls mid-race via molecular scoops.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'conduits-power', tier: 1, techLevel: 'T18', chiBenchmark: 120,
        refs: [pCore('1353', 'Phoenix', 'root', M.ROOT), pWR('Molecular Wall Scoops', 'Craft', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Harmonic Chief Engineer', annexType: 'Talent',
        description: 'Orchestrates Subharmonic Loom Routing, Plasma Waveguide Regulation, and Piped Gravity Rigging.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'conduits-power', tier: 2, techLevel: 'T22', chiBenchmark: 131,
        requiresAnnexes: ['Subharmonic Loom Routing', 'Plasma Waveguide Regulation', 'Piped Gravity Rigging'],
        refs: [
            pWR('Subharmonic Loom Routing', 'Craft', 'root', M.ROOT),
            pWR('Plasma Waveguide Regulation', 'Phoenix', 'channel', M.CHANNEL),
            pWR('Piped Gravity Rigging', 'Burden', 'tangle', M.TANGLE),
            pCore('2675', 'Craft', 'umbral', M.UMBRAL),
            pCore('3878', 'Orthodox', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Orichalcum Artificer', annexType: 'Talent',
        description: 'Fuses Orichalcum Conduit Forging with Subharmonic Loom Routing and Bonded Ship Signatures.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'conduits-power', tier: 2, techLevel: 'T25', chiBenchmark: 131,
        requiresAnnexes: ['Orichalcum Conduit Forging', 'Subharmonic Loom Routing'],
        refs: [
            pWR('Orichalcum Conduit Forging', 'Craft', 'root', M.ROOT),
            pWR('Subharmonic Loom Routing', 'Key', 'channel', M.CHANNEL),
            pWR('Bonded Ship Signatures', 'Awe', 'tangle', M.TANGLE),
            pCore('3871', 'Orthodox', 'umbral', M.UMBRAL),
            pCore('2184', 'Virtue', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Vortex Conduit Hacker', annexType: 'Power',
        description: 'Hacks live wormhole conduits to inject pinches, ripples, and wall whips.',
        genres: [G.SCIFI, G.WEIRD], branch: 'conduits-power', tier: 3, techLevel: 'T26', chiBenchmark: 142,
        requiresAnnexes: ['Harmonic Chief Engineer'],
        refs: [
            pWR('Vortex Manipulator Conduit Hacks', 'Trial', 'root', M.ROOT),
            pWR('Harmonic Chief Engineer', 'Craft', 'channel', M.CHANNEL),
            pCore('2083', 'Trial', 'tangle', M.TANGLE),
            pWR('Resonance-Fouling Micro-Chaff', 'Miasma', 'umbral', M.UMBRAL),
            pCore('3885', 'Craft', 'nimbed', M.NIMBED),
            pCore('3872', 'Orthodox', 'nimbed', M.NIMBED)
        ]
    });

    // --- BRANCH 4: ASTROGATION, LEAGUES & CORRIDOR SURVIVAL ---
    addAnnex({
        name: 'IR-UV Corridor Reading', annexType: 'Skill',
        description: 'Reads Tone-to-Color light shifts to spot unsolid walls and upcoming forks.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'astrogation-corridors', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('918', 'Key', 'root', M.ROOT), pWR('Tone-to-Color IR-UV Scanners', 'Virtue', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Ghost Track Astrogation', annexType: 'Skill',
        description: 'Charts collapsed outer-arm tracks and unstable Rim coordinates.',
        genres: [G.SCIFI, G.WEIRD], branch: 'astrogation-corridors', tier: 1, techLevel: 'T22', chiBenchmark: 120,
        refs: [pCore('3875', 'Orthodox', 'root', M.ROOT), pWR('Ghost Tracks Cartography', 'Yonder', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Mega-Vessel Slipstream', annexType: 'Skill',
        description: 'Threads squeeze corridors in the wake of massive bulk freighters.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'astrogation-corridors', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pWR('Mega-Vessel Slipstream Hitching', 'Zeal', 'root', M.ROOT), pWR('Harmonic Wormhole Corridors', 'Yonder', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Allied Aperture Sync', annexType: 'Skill',
        description: 'Pools multi-ship drives to tear open temporary Rim transit wormholes.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'astrogation-corridors', tier: 1, techLevel: 'T21', chiBenchmark: 120,
        refs: [pWR('Allied Multi-Ship Wormhole Opening', 'Dominion', 'root', M.ROOT), pWR('Outer Rim Quadrants', 'Yonder', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Corridor Monster Evasion', annexType: 'Skill',
        description: 'Evades Vortex Leviathans, Transit Leeches, and Phantom Corridor Echoes.',
        genres: [G.SCIFI, G.SCIFANTASY, G.WEIRD], branch: 'astrogation-corridors', tier: 1, techLevel: 'T24', chiBenchmark: 120,
        refs: [pWR('Vortex Leviathans', 'Miasma', 'root', M.ROOT), pWR('Phantom Corridor Echoes', 'Enigma', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Hyper-Corridor Navigator', annexType: 'Talent',
        description: 'Combines IR-UV Corridor Reading, Ghost Track Astrogation, and Mega-Vessel Slipstream.',
        genres: [G.SCIFI, G.WEIRD], branch: 'astrogation-corridors', tier: 2, techLevel: 'T23', chiBenchmark: 131,
        requiresAnnexes: ['IR-UV Corridor Reading', 'Ghost Track Astrogation', 'Mega-Vessel Slipstream'],
        refs: [
            pWR('IR-UV Corridor Reading', 'Key', 'root', M.ROOT),
            pWR('Ghost Track Astrogation', 'Yonder', 'channel', M.CHANNEL),
            pWR('Mega-Vessel Slipstream', 'Zeal', 'tangle', M.TANGLE),
            pWR('Hyperspace Undulating Planes', 'Enigma', 'umbral', M.UMBRAL),
            pCore('3903', 'Yonder', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Blockade & Bounty Runner', annexType: 'Talent',
        description: 'Breaks wartime Siege Dreadnought blockades and Syndicate Bailiff traps.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'astrogation-corridors', tier: 2, techLevel: 'T24', chiBenchmark: 131,
        requiresAnnexes: ['Corridor Monster Evasion', 'Allied Aperture Sync'],
        refs: [
            pWR('Blockade Siege Dreadnoughts', 'Fury', 'root', M.ROOT),
            pWR('Syndicate Bailiff Interceptors', 'Trial', 'channel', M.CHANNEL),
            pWR('Corridor Monster Evasion', 'Miasma', 'tangle', M.TANGLE),
            pWR('Scrutineering Transponder Spoofers', 'Sin', 'umbral', M.UMBRAL),
            pCore('2111', 'Trial', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Void & Leviathan Pathfinder', annexType: 'Power',
        description: 'Navigates any unstable nexus, hyperspace cavern, or leviathan-infested corridor.',
        genres: [G.SCIFI, G.WEIRD, G.SCIFANTASY], branch: 'astrogation-corridors', tier: 3, techLevel: 'T36', chiBenchmark: 153,
        requiresAnnexes: ['Hyper-Corridor Navigator', 'Blockade & Bounty Runner'],
        refs: [
            pWR('Hyper-Corridor Navigator', 'Key', 'root', M.ROOT),
            pWR('Blockade & Bounty Runner', 'Fury', 'channel', M.CHANNEL),
            pWR('Gravitic Waveguide Nexuses', 'Yonder', 'tangle', M.TANGLE),
            pWR('Anomalous Rift-Echo Stabilizers', 'Enigma', 'umbral', M.UMBRAL),
            pCore('3875', 'Orthodox', 'nimbed', M.NIMBED),
            pCore('918', 'Key', 'nimbed', M.NIMBED)
        ]
    });

    // --- BRANCH 5: CHRONO, DARK-MATTER & PRECURSOR TECH ---
    addAnnex({
        name: 'Dark Matter Vortex Pinching', annexType: 'Skill',
        description: 'Balances Dark Matter Mass Projectors against Dark Energy Core boundaries.',
        genres: [G.SCIFI, G.WEIRD], branch: 'chrono-precursor', tier: 1, techLevel: 'T30', chiBenchmark: 153,
        refs: [pWR('Dark Matter Mass Projectors', 'Inertia', 'root', M.ROOT), pWR('Dark Energy Core Containment', 'Enigma', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Slip-Phase Anchoring', annexType: 'Skill',
        description: 'Deploys micro-chrono anchors for 2.5s temporal snap-back recovery.',
        genres: [G.SCIFI, G.WEIRD], branch: 'chrono-precursor', tier: 1, techLevel: 'T29', chiBenchmark: 101,
        refs: [pCore('3071', 'Inertia', 'root', M.ROOT), pWR('Micro-Chrono Slip-Phase Anchors', 'Wyrd', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Rabbithole Anomaly Reading', annexType: 'Skill',
        description: 'Decodes temporal glitches and Null Choir signals inside Rabbithole corridors.',
        genres: [G.SCIFI, G.WEIRD], branch: 'chrono-precursor', tier: 1, techLevel: 'T26', chiBenchmark: 142,
        refs: [pWR('The Rabbithole Signal Anomalies', 'Enigma', 'root', M.ROOT), pWR('Anomalous Rift-Echo Stabilizers', 'Rook', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Chronolith Attunement', annexType: 'Skill',
        description: 'Tunes Chrono-Charge reserves to Precursor Chronolith Shards.',
        genres: [G.SCIFI, G.SCIFANTASY, G.WEIRD], branch: 'chrono-precursor', tier: 1, techLevel: 'T40', chiBenchmark: 230,
        refs: [pWR('Precursor Chronolith Shards', 'Enigma', 'root', M.ROOT), pWR('Chrono-Charge Reserves', 'Wyrd', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Chroniton & Dark Matter Combatant', annexType: 'Talent',
        description: 'Combines Dark Matter Vortex Pinching, Slip-Phase Anchoring, and Chroniton Cadence Cannons.',
        genres: [G.SCIFI, G.WEIRD, G.SCIFANTASY], branch: 'chrono-precursor', tier: 2, techLevel: 'T39', chiBenchmark: 153,
        requiresAnnexes: ['Dark Matter Vortex Pinching', 'Slip-Phase Anchoring'],
        refs: [
            pWR('Dark Matter Vortex Pinching', 'Inertia', 'root', M.ROOT),
            pWR('Slip-Phase Anchoring', 'Wyrd', 'channel', M.CHANNEL),
            pWR('Chroniton Cadence Cannons', 'Fury', 'tangle', M.TANGLE),
            pWR('Chrono-Charge Reserves', 'Wyrd', 'umbral', M.UMBRAL),
            pCore('3858', 'Orthodox', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Protomatter & Precursor Architect', annexType: 'Power',
        description: 'Harnesses Protomatter, Chronolith Attunement, and Rabbithole Anomaly Reading.',
        genres: [G.SCIFI, G.WEIRD, G.SCIFANTASY], branch: 'chrono-precursor', tier: 3, techLevel: 'T40', chiBenchmark: 230,
        requiresAnnexes: ['Chroniton & Dark Matter Combatant', 'Chronolith Attunement', 'Rabbithole Anomaly Reading'],
        refs: [
            pWR('Chroniton & Dark Matter Combatant', 'Wyrd', 'root', M.ROOT),
            pWR('Chronolith Attunement', 'Enigma', 'channel', M.CHANNEL),
            pWR('Rabbithole Anomaly Reading', 'Rook', 'tangle', M.TANGLE),
            pWR('Protomatter Extraction & Containment', 'Phoenix', 'umbral', M.UMBRAL),
            pWR('The First', 'Enigma', 'nimbed', M.NIMBED),
            pCore('2371', 'Wyrd', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'First-Tier Harmonic Ascendant', annexType: 'Super-Power',
        description: 'Transcendent mastery uniting Protomatter & Precursor Architect with Void & Leviathan Pathfinder.',
        genres: [G.SCIFI, G.WEIRD, G.SCIFANTASY], eras: [E.POST_HUMAN], branch: 'chrono-precursor', tier: 4, techLevel: 'T40', chiBenchmark: 289,
        requiresAnnexes: ['Protomatter & Precursor Architect', 'Void & Leviathan Pathfinder'],
        refs: [
            pWR('Protomatter & Precursor Architect', 'Enigma', 'root', M.ROOT),
            pWR('Void & Leviathan Pathfinder', 'Yonder', 'channel', M.CHANNEL),
            pWR('Gravitic Waveguide Nexuses', 'Yonder', 'tangle', M.TANGLE),
            pWR('Precursor Chronolith Shards', 'Wyrd', 'umbral', M.UMBRAL),
            pWR('Protomatter Extraction & Containment', 'Phoenix', 'umbral', M.UMBRAL),
            pWR('Psionic Interface Tech', 'Awe', 'nimbed', M.NIMBED),
            pCore('3071', 'Inertia', 'nimbed', M.NIMBED),
            pCore('3858', 'Orthodox', 'nimbed', M.NIMBED)
        ]
    });

    // --- BRANCH 6: SPECIES CRAFT & BIO-SYNTHETIC ENGINEERING ---
    addAnnex({
        name: 'Kathorri-Thf EM Symbiosis', annexType: 'Skill',
        description: 'Coordinates superconducting Kathorri lattices with Thf-Thf nano-neural gas collectives.',
        genres: [G.SCIFI, G.WEIRD], branch: 'species-craft', tier: 1, techLevel: 'T22', chiBenchmark: 120,
        refs: [pWR('Kathorri', 'Burden', 'root', M.ROOT), pWR('Thf-Thf', 'Gossamer', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Synthetic Lineage Synthesis', annexType: 'Skill',
        description: 'Bridges Drone logic, Vemleko preservation, and Convergent hybrid protocols.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'species-craft', tier: 1, techLevel: 'T25', chiBenchmark: 26,
        refs: [pWR('Drones', 'Trial', 'root', M.ROOT), pWR('The Convergent', 'Orthodox', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Grenk Servitor Memory-Rigging', annexType: 'Skill',
        description: 'Applies Grenk deep-memory maintenance discipline to race-day conduit rigging.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'species-craft', tier: 1, techLevel: 'T18', chiBenchmark: 40,
        refs: [pWR('Grenk', 'Craft', 'root', M.ROOT), pCore('2689', 'Craft', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'High-G Uplift Conditioning', annexType: 'Skill',
        description: 'Conditions Draco and Theriocephalic crews for extreme-G Rim endurance.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'species-craft', tier: 1, techLevel: 'T18', chiBenchmark: 40,
        refs: [pWR('Draco', 'Nature', 'root', M.ROOT), pWR('Theriocephalics', 'Fury', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Psionic Bio-Harmonist', annexType: 'Talent',
        description: 'Fuses T34 Psionic Interface Tech with Kathorri-Thf EM Symbiosis.',
        genres: [G.SCIFI, G.SCIFANTASY, G.WEIRD], branch: 'species-craft', tier: 2, techLevel: 'T34', chiBenchmark: 153,
        requiresAnnexes: ['Kathorri-Thf EM Symbiosis'],
        refs: [
            pWR('Psionic Interface Tech', 'Awe', 'root', M.ROOT),
            pWR('Kathorri-Thf EM Symbiosis', 'Gossamer', 'channel', M.CHANNEL),
            pWR('Thf-Thf', 'Enigma', 'tangle', M.TANGLE),
            pCore('2880', 'Fury', 'umbral', M.UMBRAL),
            pWR('Kathorri', 'Burden', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Omnispecies Crew Architect', annexType: 'Power',
        description: 'Harmonizes biological, crystalline, gaseous, and synthetic lineages aboard one vessel.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'species-craft', tier: 3, techLevel: 'T28', chiBenchmark: 142,
        requiresAnnexes: ['Psionic Bio-Harmonist', 'Synthetic Lineage Synthesis', 'High-G Uplift Conditioning', 'Grenk Servitor Memory-Rigging'],
        refs: [
            pWR('Synthetic Lineage Synthesis', 'Orthodox', 'root', M.ROOT),
            pWR('Psionic Bio-Harmonist', 'Awe', 'channel', M.CHANNEL),
            pWR('High-G Uplift Conditioning', 'Nature', 'tangle', M.TANGLE),
            pWR('Multi-Role Bridge Chemistry', 'Dominion', 'umbral', M.UMBRAL),
            pWR('Colony-Kin Humans', 'Zeal', 'nimbed', M.NIMBED),
            pWR('Grenk Servitor Memory-Rigging', 'Craft', 'nimbed', M.NIMBED)
        ]
    });

    // --- BRANCH 7: CREW DYNAMICS, SCRUTINEERING & PIT POLITICS ---
    addAnnex({
        name: 'Scrutineering Bluff & Spoof', annexType: 'Skill',
        description: 'Conceals banned hardpoints and contraband bays during dockside Scrutineering.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'crew-politics', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pWR('Dockside Scrutineering', 'Orthodox', 'root', M.ROOT), pWR('Scrutineering Transponder Spoofers', 'Sin', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Paddock Union Negotiation', annexType: 'Skill',
        description: 'Brokers dockworker charters, pit-lane favors, and strike exemptions.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'crew-politics', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('2717', 'Dominion', 'root', M.ROOT), pWR('Pit Politics & Union Charters', 'Jeer', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Bridge Station Handoff', annexType: 'Skill',
        description: 'Synchronizes 5-station crew handoffs under race-day stress.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'crew-politics', tier: 1, techLevel: 'T19', chiBenchmark: 120,
        refs: [pCore('2723', 'Dominion', 'root', M.ROOT), pWR('Multi-Role Bridge Chemistry', 'Virtue', 'channel', M.CHANNEL)]
    });
    addAnnex({
        name: 'Corporate & Syndicate Broker', annexType: 'Talent',
        description: 'Plays Aetherion, Veridian, and Obsidian contracts against each other using Scrutineering Bluff & Spoof and Paddock Union Negotiation.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'crew-politics', tier: 2, techLevel: 'T24', chiBenchmark: 131,
        requiresAnnexes: ['Scrutineering Bluff & Spoof', 'Paddock Union Negotiation'],
        refs: [
            pWR('Scrutineering Bluff & Spoof', 'Sin', 'root', M.ROOT),
            pWR('Paddock Union Negotiation', 'Dominion', 'channel', M.CHANNEL),
            pWR('Aetherion Dynamics Engineering', 'Orthodox', 'tangle', M.TANGLE),
            pCore('2633', 'Burden', 'umbral', M.UMBRAL),
            pWR('Wormhole Grandstands', 'Yonder', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Founder Cup Team Principal', annexType: 'Power',
        description: 'Commands multi-ship racing stables, league charters, and championship politics.',
        genres: [G.SCIFI, G.SCIFICTION], branch: 'crew-politics', tier: 3, techLevel: 'T25', chiBenchmark: 142,
        requiresAnnexes: ['Corporate & Syndicate Broker', 'Bridge Station Handoff'],
        refs: [
            pWR('Corporate & Syndicate Broker', 'Dominion', 'root', M.ROOT),
            pWR('Bridge Station Handoff', 'Virtue', 'channel', M.CHANNEL),
            pWR('Veridian Guild Shieldcraft', 'Rook', 'tangle', M.TANGLE),
            pWR('Lyra Harmonics Wiring', 'Key', 'umbral', M.UMBRAL),
            pWR('Galactic Formula Championship', 'Awe', 'nimbed', M.NIMBED),
            pWR('Corporate Orbital Shipyards', 'Craft', 'nimbed', M.NIMBED)
        ]
    });
    addAnnex({
        name: 'Galactic Formula Sovereign', annexType: 'Super-Power',
        description: 'Apex legend status uniting Galactic Formula Apex Ace with Founder Cup Team Principal.',
        genres: [G.SCIFI, G.SCIFANTASY], branch: 'crew-politics', tier: 4, techLevel: 'T25', chiBenchmark: 153,
        requiresAnnexes: ['Galactic Formula Apex Ace', 'Founder Cup Team Principal'],
        refs: [
            pWR('Galactic Formula Apex Ace', 'Zeal', 'root', M.ROOT),
            pWR('Founder Cup Team Principal', 'Dominion', 'channel', M.CHANNEL),
            pWR('Bonded Ship Signatures', 'Craft', 'tangle', M.TANGLE),
            pWR('Resonant Alloys & Orichalcum Conduits', 'Awe', 'umbral', M.UMBRAL),
            pWR('Overdrive Dissonance Surge', 'Fury', 'umbral', M.UMBRAL),
            pCore('3802', 'Zeal', 'nimbed', M.NIMBED),
            pCore('3613', 'Rook', 'nimbed', M.NIMBED),
            pCore('2723', 'Dominion', 'nimbed', M.NIMBED)
        ]
    });

    const branches = [
        { id: 'vortex-propulsion', name: 'Vortex & Harmonic Propulsion' },
        { id: 'shields-f1-warfare', name: 'Shield Waveforms & F1 Melee' },
        { id: 'conduits-power', name: 'Conduit Wiring & Exotic Power' },
        { id: 'astrogation-corridors', name: 'Astrogation, Leagues & Corridor Survival' },
        { id: 'chrono-precursor', name: 'Chrono, Dark-Matter & Precursor Tech' },
        { id: 'species-craft', name: 'Species Craft & Bio-Synthetic Engineering' },
        { id: 'crew-politics', name: 'Crew Dynamics, Scrutineering & Pit Politics' }
    ];

    return { branches, annexes, derivedProficiencies };
}

function buildCoreSciFiBacklog() {
    return {
        version: 1,
        description: 'Generic sci-fi species, worlds, and technologies deliberately excluded from the Wormhole Racers setting package so they can be authored into a future T13 Core Codex release.',
        entries: [
            // Generic Species / Body-Plan / Archetype Tropes (8)
            { category: 'species', slug: 'arachnoid-species', name: 'Arachnoids', relatedCoreIds: ['1868', '2486'], reason: 'Generic sci-fi arthropod body-plan preset; belongs in T13 Core.' },
            { category: 'species', slug: 'insectoid-species', name: 'Insectoids', relatedCoreIds: ['1868', '2486'], reason: 'Generic sci-fi arthropod body-plan preset; belongs in T13 Core.' },
            { category: 'species', slug: 'crustacean-species', name: 'Crustaceans / Decapods', relatedCoreIds: ['1868', '2486'], reason: 'Generic sci-fi arthropod body-plan preset; belongs in T13 Core.' },
            { category: 'species', slug: 'myriapod-species', name: 'Myriapods', relatedCoreIds: ['1868', '2486'], reason: 'Generic sci-fi arthropod body-plan preset; belongs in T13 Core.' },
            { category: 'species', slug: 'plasma-based-life', name: 'Plasma-based Life', relatedCoreIds: ['1331', '1868'], reason: 'Generic sci-fi exotic archetype; belongs in T13 Core.' },
            { category: 'species', slug: 'energetic-life', name: 'Energetic / Photonic Life', relatedCoreIds: ['2184', '2945'], reason: 'Generic sci-fi exotic archetype; belongs in T13 Core.' },
            { category: 'species', slug: 'silicon-based-life', name: 'Silicon-based Life', relatedCoreIds: ['1868', '2486'], reason: 'Generic sci-fi exotic archetype; belongs in T13 Core.' },
            { category: 'species', slug: 'gaseous-life', name: 'Gaseous Life', relatedCoreIds: ['2948', '3296'], reason: 'Generic sci-fi exotic archetype; belongs in T13 Core.' },

            // Generic Sci-Fi Worlds & Environments (7)
            { category: 'world', slug: 'shattered-worlds-ringworlds', name: 'Shattered Worlds & Ringworld Fragments', relatedCoreIds: ['1889', '1869'], reason: 'Generic sci-fi megastructure/world trope; belongs in T13 Core.' },
            { category: 'world', slug: 'extinct-biosphere-archives', name: 'Extinct Biosphere Archives', relatedCoreIds: ['3867', '1869'], reason: 'Generic sci-fi world trope; belongs in T13 Core.' },
            { category: 'world', slug: 'micro-g-asteroid-ports', name: 'Micro-G Asteroid Ports', relatedCoreIds: ['1889', '3047'], reason: 'Generic sci-fi space habitat trope; belongs in T13 Core.' },
            { category: 'world', slug: 'high-g-super-earths', name: 'High-G Super-Earth Worlds', relatedCoreIds: ['1889', '2421'], reason: 'Generic sci-fi planet trope; belongs in T13 Core.' },
            { category: 'world', slug: 'cryo-crystalline-worlds', name: 'Cryo-Crystalline Worlds', relatedCoreIds: ['1869', '2404'], reason: 'Generic sci-fi planet trope; belongs in T13 Core.' },
            { category: 'world', slug: 'psychoactive-fungal-worlds', name: 'Psychoactive Fungal Worlds', relatedCoreIds: ['1869', '3890'], reason: 'Generic sci-fi planet trope; belongs in T13 Core.' },
            { category: 'world', slug: 'nebula-refineries', name: 'Nebula Refineries', relatedCoreIds: ['1889', '2421'], reason: 'Generic sci-fi space station trope; belongs in T13 Core.' },

            // Generic Sci-Fi Technologies (19)
            { category: 'technology', slug: 'bio-neural-conduits', name: 'Bio-Neural Conduits', relatedCoreIds: ['3326', '3885'], reason: 'Generic sci-fi organic circuitry; belongs in T13 Core.' },
            { category: 'technology', slug: 'plasma-electrical-conversion', name: 'Plasma-to-Electrical Conversion', relatedCoreIds: ['1331', '2245'], reason: 'Generic sci-fi power conversion; belongs in T13 Core.' },
            { category: 'technology', slug: 'dark-matter-scooping', name: 'Generic Dark Matter Scooping', relatedCoreIds: ['2184'], reason: 'Generic sci-fi fuel harvesting; belongs in T13 Core.' },
            { category: 'technology', slug: 'lasers-coherence', name: 'Coherence Lasers', relatedCoreIds: ['1748', '2261'], reason: 'Standard sci-fi directed energy; belongs in T13 Core (Chi 14).' },
            { category: 'technology', slug: 'railguns-electromagnetic', name: 'Electromagnetic Railguns', relatedCoreIds: ['3873', '3905'], reason: 'Standard sci-fi kinetic ordnance; belongs in T13 Core.' },
            { category: 'technology', slug: 'fusion-reactors', name: 'Fusion Reactors', relatedCoreIds: ['2251', '2184'], reason: 'Standard sci-fi power plant; belongs in T13 Core.' },
            { category: 'technology', slug: 'fission-reactors', name: 'Fission Reactors', relatedCoreIds: ['2251'], reason: 'Standard sci-fi nuclear power; belongs in T13 Core (Chi 13).' },
            { category: 'technology', slug: 'chemical-thrusters', name: 'Chemical Thrusters', relatedCoreIds: ['3180', '3804'], reason: 'Standard aerospace propulsion; belongs in T13 Core.' },
            { category: 'technology', slug: 'emp-missiles', name: 'EMP & Concussion Missiles', relatedCoreIds: ['2746', '3905'], reason: 'Standard sci-fi warheads; belongs in T13 Core.' },
            { category: 'technology', slug: 'artificial-gravity', name: 'Artificial Gravity', relatedCoreIds: ['3858'], reason: 'Standard sci-fi deck gravity; belongs in T13 Core (Chi 40).' },
            { category: 'technology', slug: 'force-fields', name: 'Standard Force-Fields', relatedCoreIds: ['3613', '3899'], reason: 'Standard sci-fi deflector shields; belongs in T13 Core (Chi 32).' },
            { category: 'technology', slug: 'robotics-cybernetics', name: 'Robotics & Cybernetics', relatedCoreIds: ['2139', '3884'], reason: 'Standard sci-fi automation; belongs in T13 Core (Chi 21/26).' },
            { category: 'technology', slug: 'orbital-mechanics', name: 'Orbital Mechanics', relatedCoreIds: ['3047', '3874'], reason: 'Standard astrodynamics; belongs in T13 Core (Chi 12).' },
            { category: 'technology', slug: 'alcubierre-warp-drives', name: 'Alcubierre Warp Drives', relatedCoreIds: ['1960', '3765'], reason: 'Standard FTL warp drive trope; belongs in T13 Core (Chi 66).' },
            { category: 'technology', slug: 'eva-space-suits', name: 'EVA Space Suits', relatedCoreIds: ['1889'], reason: 'Standard vacuum gear; belongs in T13 Core.' },
            { category: 'technology', slug: 'nanotechnology', name: 'Nano-Electronics & Bio-Nanotech', relatedCoreIds: ['3880', '3885'], reason: 'Standard sci-fi nanotech; belongs in T13 Core (Chi 15/22).' },
            { category: 'technology', slug: 'antimatter-torpedoes', name: 'Antimatter Warheads', relatedCoreIds: ['2746'], reason: 'Standard sci-fi antimatter weaponry; belongs in T13 Core.' },
            { category: 'technology', slug: 'cryogenics-stasis', name: 'Cryogenics & Stasis', relatedCoreIds: ['3860'], reason: 'Standard sci-fi sleeper tech; belongs in T13 Core.' },
            { category: 'technology', slug: 'telepathy-psionics', name: 'Generic Psionics & Telepathy', relatedCoreIds: ['2880', '2823', '3573'], reason: 'Already represented in Core; Wormhole Racers only adds T34 Psionic Interface Tech.' }
        ]
    };
}

function validateTechTreeDAG(annexes, allProfsByName, coreProfs) {
    const annexMap = new Map(annexes.map(a => [a.name, a]));
    for (const a of annexes) {
        if (a.id !== undefined) {
            throw new Error(`Annex '${a.name}' must not have a synthetic 'id' field.`);
        }
        for (const ref of a.proficiencies) {
            if (ref.source === 'core') {
                if (!coreProfs.has(ref.coreRef)) {
                    throw new Error(`Annex '${a.name}' references missing Core ID '${ref.coreRef}'.`);
                }
            } else if (!allProfsByName.has(ref.name)) {
                throw new Error(`Annex '${a.name}' references missing Proficiency '${ref.name}'.`);
            }
        }
        for (const reqName of a.techTree.requiresAnnexes) {
            if (!annexMap.has(reqName)) {
                throw new Error(`Annex '${a.name}' requires missing annex '${reqName}'.`);
            }
        }
        const boon = calculateAnnexBoon(a, {});
        if (!Number.isFinite(boon.boon) || boon.boon <= 0) {
            throw new Error(`Annex '${a.name}' produced invalid Boon.`);
        }
        const roles = extractAnnexRoleFacets(a);
        if (!roles.rootFacet || !roles.channelFacet) {
            throw new Error(`Annex '${a.name}' missing root or channel facet.`);
        }
        if (a.annexType === 'Talent' || a.annexType === 'Power' || a.annexType === 'Super-Power') {
            if (!roles.umbralFacets.length) {
                throw new Error(`Annex '${a.name}' (${a.annexType}) requires at least one Umbral facet.`);
            }
            evaluateNimbedProgression(a, 'Bold');
        }
    }
    const state = new Map();
    const visit = (name) => {
        if (state.get(name) === 1) throw new Error(`Cycle detected in tech tree at '${name}'.`);
        if (state.get(name) === 2) return;
        state.set(name, 1);
        for (const dep of annexMap.get(name).techTree.requiresAnnexes) visit(dep);
        state.set(name, 2);
    };
    for (const a of annexes) visit(a.name);
}

async function main() {
    const coreProfs = await loadCoreProficiencies();
    const coreIds = new Set(coreProfs.keys());
    const baseProficiencies = buildBaseProficiencies();
    const baseProfsByName = new Map();

    for (const p of baseProficiencies) {
        if (!isSafeProficiencyId(p.id)) throw new Error(`Unsafe ID: ${p.id}`);
        if (coreIds.has(p.id)) throw new Error(`Core ID collision: ${p.id}`);
        baseProfsByName.set(p.prof.Name[0], p);
    }

    const { branches, annexes, derivedProficiencies } = buildTechTree(baseProfsByName, coreProfs);
    const proficiencies = [...baseProficiencies, ...derivedProficiencies];
    const allProfsByName = new Map();
    const seenIds = new Set();

    for (const p of proficiencies) {
        if (!isSafeProficiencyId(p.id)) throw new Error(`Unsafe ID: ${p.id}`);
        if (coreIds.has(p.id)) throw new Error(`Core ID collision: ${p.id}`);
        if (seenIds.has(p.id)) throw new Error(`Duplicate ID: ${p.id}`);
        seenIds.add(p.id);
        validateProficiency(p);
        const norm = normalizeT13Tags(p.prof.Tags);
        if (!norm.genres.includes('sci-fi')) throw new Error(`Missing Sci-Fi genre on ${p.id}`);
        if (!norm.scopes.includes('game') && !norm.scopes.includes('verse')) {
            throw new Error(`Invalid scope on ${p.id}: must be Game or Universal`);
        }
        allProfsByName.set(p.prof.Name[0], p);
    }

    validateTechTreeDAG(annexes, allProfsByName, coreProfs);

    const pkg = createContentPackage(
        {
            packageId: 'wormhole-racers-catalog',
            name: 'Wormhole Racers — Proficiencies & Tech Tree Catalog',
            version: '1.0.0',
            kind: 'setting',
            author: 'T13 Narrative Game Engine',
            license: 'All Rights Reserved',
            description: 'Setting-specific Proficiencies, Name-based Skills/Talents/Powers/Super-Powers, and dual-parent-Facet Skill Proficiencies for Wormhole Racers.'
        },
        { proficiencies, annexes }
    );

    const validation = validateContentPackage(pkg, { coreProficiencyIds: coreIds });
    if (!validation.valid) {
        throw new Error(`Package validation failed: ${validation.errors.join(' | ')}`);
    }
    const jsonText = JSON.stringify(pkg, null, 2);
    const reimport = importContentPackageJSON(jsonText, { coreProficiencyIds: coreIds });
    if (!reimport.ok) {
        throw new Error(`Package re-import failed: ${reimport.errors.join(' | ')}`);
    }

    const techTreeDoc = {
        format: 'wormhole-racers-tech-tree',
        version: 2,
        packageChecksum: pkg.checksum,
        branches,
        nodes: annexes.map(a => ({
            name: a.name,
            annexType: a.annexType,
            generatesProficiency: {
                name: a.name,
                facets: a.techTree.parentFacets
            },
            ...a.techTree
        }))
    };

    const backlogDoc = buildCoreSciFiBacklog();

    await fs.mkdir(OUT_DIR, { recursive: true });
    await fs.writeFile(path.join(OUT_DIR, 'wormhole-racers-catalog.package.json'), jsonText + '\n', 'utf8');
    await fs.writeFile(path.join(OUT_DIR, 'wormhole-racers-tech-tree.json'), JSON.stringify(techTreeDoc, null, 2) + '\n', 'utf8');
    await fs.writeFile(path.join(OUT_DIR, 'core-scifi-tropes-backlog.json'), JSON.stringify(backlogDoc, null, 2) + '\n', 'utf8');

    const counts = annexes.reduce((acc, a) => {
        acc[a.annexType] = (acc[a.annexType] || 0) + 1;
        return acc;
    }, {});
    console.log(`[build_wormhole_racers_catalog] VALID (${coreIds.size} Core IDs checked)`);
    console.log(`  Base Proficiencies: ${baseProficiencies.length} | Derived Skill Proficiencies: ${derivedProficiencies.length} | Total: ${proficiencies.length}`);
    console.log(`  Named Annexes: ${annexes.length}`, counts);
    console.log(`  Generic Core Sci-Fi Backlog: ${backlogDoc.entries.length}`);
    console.log(`  Package Checksum: ${pkg.checksum}`);
}

main().catch(err => {
    console.error('[build_wormhole_racers_catalog] FAILED:', err.message);
    process.exit(1);
});
