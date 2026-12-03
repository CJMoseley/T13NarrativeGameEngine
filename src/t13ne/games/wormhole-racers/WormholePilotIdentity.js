/**
 * @module Games/WormholeRacers/WormholePilotIdentity
 * @description Diegetic Pilot Identity & Hidden Affinity Director for Wormhole Racers.
 * Internally extracts full canonical T13 Geometry + I-Ching from the player's entered
 * Pilot Name / Callsign, subtly steers the player with immersive cockpit instincts &
 * mentor cues, awards Chrono-Charges (backed by T13 Chi) when player actions align with
 * their underlying drives, activates Flow Surges (backed by Geometry/Soul Gifts), and
 * computes unspoken rival chemistry (backed by canonical Zeroth Impressions).
 *
 * STRICT DIEGETIC MASKING: Never exposes raw T13 terms in any player-facing property or text.
 */

import {
    computeCanonicalGeometry,
    resolveGeometryGift,
    evaluateGeometryChiGain,
    calculateCanonicalImpression
} from '../../modules/mechanics/T13GeometryRuntime.js';
import {
    deriveIChingFromFacets,
    evaluateIChingGains
} from '../../modules/mechanics/T13IChingRuntime.js';

const DIEGETIC_INSTINCT_BY_GEOMETRY = Object.freeze({
    0: {
        signature: 'Open-Channel Resonator',
        instinct: 'Keep your options wide; bringing wings together or speaking up over comms charges your Chrono-Buffer.',
        nudge: 'Crew relays respond strongly when you invite allies onto the line.',
        surgeLabel: 'Boundless Momentum Surge'
    },
    1: {
        signature: 'Solo Apex Vanguard',
        instinct: 'Trust your own line and push decisive solo overtakes; following pack orders drains your edge.',
        nudge: 'Bold independent maneuvers charge your Chrono-Buffer.',
        surgeLabel: 'Iron Resolve Push'
    },
    2: {
        signature: 'Slipstream Diplomat',
        instinct: 'Read rival slipstreams patiently and lock coordinated drafts; needless collisions shake your rhythm.',
        nudge: 'Cooperating with wingmates or league marshals charges your Chrono-Buffer.',
        surgeLabel: 'Synchronized Draft Surge'
    },
    3: {
        signature: 'Velocity Improviser',
        instinct: 'Keep comms lively and react at split-second speed; silence in the cockpit dulls your sharpness.',
        nudge: 'Creative hail exchanges and agile transitions charge your Chrono-Buffer.',
        surgeLabel: 'Razor Reflex Snap'
    },
    4: {
        signature: 'Locked-Rail Technician',
        instinct: 'Hold steady structural lines and keep hull tolerances disciplined; sloppy missed checkpoints sting hardest.',
        nudge: 'Clean, constructive engineering checks and steady pacing charge your Chrono-Buffer.',
        surgeLabel: 'Structural Lock Stabilizer'
    },
    5: {
        signature: 'Edge-Line Daredevil',
        instinct: 'Attack high-speed outer walls and risky jump-cancels; playing it overly conservative cramps your drive.',
        nudge: 'Bold overtakes and fearless stunt entries charge your Chrono-Buffer.',
        surgeLabel: 'Reckless Overboost'
    },
    6: {
        signature: 'Wing Commander',
        instinct: 'Watch the whole sector board and back up threatened allies; standing idle while a wingmate takes hits wears you down.',
        nudge: 'Backing up crewmates and wide tactical calls charge your Chrono-Buffer.',
        surgeLabel: 'Tactical Foresight Pulse'
    },
    7: {
        signature: 'Telemetry Analyst',
        instinct: 'Trust calculated frequency reads and test bold sector hypotheses; bluffing on the radio costs composure.',
        nudge: 'Diagnostic scans, tuned retunes, and clean predictions charge your Chrono-Buffer.',
        surgeLabel: 'Precision harmonic Lock'
    },
    8: {
        signature: 'High-Stakes Magnate',
        instinct: 'Pursue podium hardware and decisive sponsor objectives with iron discipline; stalled runs burn patience fast.',
        nudge: 'Disciplined prize runs and ambitious overtakes charge your Chrono-Buffer.',
        surgeLabel: 'Overdrive Manifest'
    },
    9: {
        signature: 'Convoy Protector',
        instinct: 'Shield embattled runners and stand against dirty wreckers; watching innocent haulers hit rattles your focus.',
        nudge: 'Generous intercepts and clean defensive shields charge your Chrono-Buffer.',
        surgeLabel: 'Guardian Barrier Surge'
    },
    10: {
        signature: 'Unbreakable Contender',
        instinct: 'Commit everything to impossible gaps — even if the hull takes a knock to clear them.',
        nudge: 'Solo determination and selfless rescues both charge your Chrono-Buffer.',
        surgeLabel: 'All-Out Hullburn Surge'
    },
    11: {
        signature: 'Ghost-Freq Intuitive',
        instinct: 'Feel the tunnel pulse before instruments confirm it and keep your true tactic veiled.',
        nudge: 'Patient anticipation and cryptic teamwork charge your Chrono-Buffer.',
        surgeLabel: 'Phantom Pre-Cognition'
    },
    12: {
        signature: 'Cross-Fleet Envoy',
        instinct: 'Bridge rival dialects and synchronize mixed crews with rapid creative improvisation.',
        nudge: 'Cooperative relay chains and inventive maneuvers charge your Chrono-Buffer.',
        surgeLabel: 'Wideband Sync Burst'
    },
    13: {
        signature: 'Contingency Tactician',
        instinct: 'Layer fallback routes for when luck swings sideways and stay laser-focused under chaos.',
        nudge: 'Disciplined contingency pivots charge your Chrono-Buffer.',
        surgeLabel: 'Fortune Gamble Roll'
    }
});

const DIEGETIC_RAPPORT_TIERS = Object.freeze([
    { min: 7, label: 'Kindred Spirit' },
    { min: 4, label: 'Fast Ally' },
    { min: 1, label: 'Easy Rapport' },
    { min: 0, label: 'Neutral Gridmate' },
    { min: -3, label: 'Wary Respect' },
    { min: -6, label: 'Sparks & Friction' },
    { min: -99, label: 'Bitter Rival' }
]);

function rapportLabelForScore(val) {
    for (const tier of DIEGETIC_RAPPORT_TIERS) {
        if (val >= tier.min) return tier.label;
    }
    return 'Neutral Gridmate';
}

export class WormholePilotIdentity {
    #geometryProfile;
    #ichingProfile;

    constructor({
        pilotName = 'Rookie Pilot',
        aliases = [],
        preferReducedDual = false,
        initialChronoCharges = 3
    } = {}) {
        const cleanName = String(pilotName || 'Rookie Pilot').trim() || 'Rookie Pilot';
        this.callsign = cleanName;
        this.preferReducedDual = Boolean(preferReducedDual);
        this.chronoCharges = Math.max(0, Math.trunc(Number(initialChronoCharges) || 0));
        this.composureStrain = 0;
        this.actionLog = [];

        this.#geometryProfile = computeCanonicalGeometry(
            aliases.length ? [cleanName, cleanName, aliases] : cleanName,
            { aliases, preferReducedDual: this.preferReducedDual }
        );
        this.#ichingProfile = deriveIChingFromFacets({
            name: cleanName,
            geometryNumber: this.#geometryProfile.GeometryNumber,
            seed: this.#geometryProfile.GeoHarmonics?.key || 1
        });
    }

    /**
     * Engine-only accessor for internal systems (RacingAI, T13GainTriggers, T13Session).
     * Never printed into player UI directly.
     */
    getInternalEngineState() {
        return {
            geometry: this.#geometryProfile,
            iching: this.#ichingProfile
        };
    }

    /**
     * Strictly diegetic player-facing summary. Contains ZERO leaked T13 terms.
     */
    getDiegeticSummary({ stressed = false } = {}) {
        const gNum = this.#geometryProfile.GeometryNumber;
        const cue = DIEGETIC_INSTINCT_BY_GEOMETRY[gNum] || DIEGETIC_INSTINCT_BY_GEOMETRY[0];
        const tone = this.#geometryProfile.GeoHarmonics?.Mode?.tonename || 'Ionian';
        return {
            callsign: this.callsign,
            driveSignature: cue.signature,
            resonantScaleName: tone,
            chronoCharges: this.chronoCharges,
            composureStrain: this.composureStrain,
            instinctCue: stressed
                ? `Under heavy pressure: ${cue.nudge}`
                : cue.instinct,
            mentorTip: cue.nudge,
            surgeName: cue.surgeLabel,
            deepReserveAvailable: this.chronoCharges >= 1
        };
    }

    /**
     * Diegetic direction hints subtly nudging player behavior toward hidden Chi Gains & Hexagram alignment.
     */
    getDiegeticDirectionHints({ raceMode = 'wormhole', stressed = false } = {}) {
        const summary = this.getDiegeticSummary({ stressed });
        const hints = [summary.instinctCue];
        if (raceMode === 'wormhole') {
            hints.push(`Drive harmonics favor ${summary.resonantScaleName} pacing along clean apexes.`);
        } else if (raceMode === 'ground') {
            hints.push('Hold <SPACE> to slide cleanly around tight bends; release to spring off the banking.');
        }
        if (this.#ichingProfile.changingLines.length === 0 && !this.#ichingProfile.isTwisted) {
            hints.push('Unwavering telemetry: holding steady discipline unlocks peak overdrive consistency.');
        } else if (this.#ichingProfile.changingLines.length >= 3) {
            hints.push('Dynamic telemetry: adapt fast as rival shields and sector beats shift.');
        }
        return hints;
    }

    /**
     * Evaluates an in-game racing/narrative action against hidden Geometry + Facade + Nascent + Soul + I-Ching Gains,
     * silently rewarding Chrono-Charges (Chi) & syncing to a wallet purse if supplied.
     */
    recordPilotAction(actionTag, { stressed = false, shadowActive = false, walletPurse = null } = {}) {
        const tags = Array.isArray(actionTag) ? actionTag : [actionTag];
        const geoRes = evaluateGeometryChiGain(this.#geometryProfile, tags, { stressed, shadowActive });
        const icRes = evaluateIChingGains(this.#ichingProfile, tags);

        let totalChronoEarned = geoRes.chiGained;
        for (const award of icRes.awards) {
            if (award.currency === 'Chi' || award.currency === 'Twists') {
                totalChronoEarned += 1;
            }
        }

        if (totalChronoEarned > 0) {
            this.chronoCharges += totalChronoEarned;
            if (walletPurse && typeof walletPurse.add === 'function') {
                walletPurse.add('Chi', totalChronoEarned);
            }
        }
        if (geoRes.stressGained > 0) {
            this.composureStrain += geoRes.stressGained;
        }

        const entry = {
            tags,
            chronoEarned: totalChronoEarned,
            strainAdded: geoRes.stressGained,
            remainingChronoCharges: this.chronoCharges,
            notice: totalChronoEarned > 0
                ? `Instinct resonance (+${totalChronoEarned} Chrono-Charge${totalChronoEarned > 1 ? 's' : ''})`
                : null
        };
        this.actionLog.push(entry);
        return entry;
    }

    /**
     * Executes a diegetic Flow Surge (Geometry Gift or 1-Chrono-Charge Soul Gift).
     */
    triggerFlowSurge({ useDeepReserve = false, domainMatched = true, sharedLanguage = true, walletPurse = null, roll1d6 = null, rng = Math.random } = {}) {
        const avail = walletPurse && typeof walletPurse.get === 'function'
            ? walletPurse.get('Chi')
            : this.chronoCharges;

        const res = resolveGeometryGift(this.#geometryProfile, {
            useSoulGift: Boolean(useDeepReserve),
            chiAvailable: avail,
            domainMatched,
            sharedLanguage,
            roll1d6,
            rng
        });

        if (!res.activated) {
            return { ok: false, reason: 'CHRONO_BUFFER_EMPTY', requiredCharges: res.chiCost, availableCharges: avail };
        }

        if (res.chiCost > 0) {
            this.chronoCharges = Math.max(0, this.chronoCharges - res.chiCost);
            if (walletPurse && typeof walletPurse.add === 'function') {
                walletPurse.add('Chi', -res.chiCost);
            }
        }

        const gNum = this.#geometryProfile.GeometryNumber;
        const cue = DIEGETIC_INSTINCT_BY_GEOMETRY[gNum] || DIEGETIC_INSTINCT_BY_GEOMETRY[0];

        return {
            ok: true,
            surgeName: cue.surgeLabel,
            performanceBoost: res.successLevelDelta,
            setbackRisk: res.failureLevelDelta,
            hullFeedbackDamage: res.selfWound ? 1 : 0,
            fortuneRoll: res.luckRoll,
            chargesSpent: res.chiCost,
            remainingCharges: walletPurse && typeof walletPurse.get === 'function' ? walletPurse.get('Chi') : this.chronoCharges
        };
    }

    /**
     * Evaluates initial cockpit/paddock chemistry against an NPC pilot by name
     * (internally Zeroth Impression, returned strictly diegetically).
     */
    computeRivalChemistry(otherPilotName) {
        const imp = calculateCanonicalImpression(this.#geometryProfile, String(otherPilotName || 'Rival'));
        return {
            targetCallsign: String(otherPilotName || 'Rival'),
            pilotAttitudeToTarget: imp.aToB,
            targetAttitudeToPilot: imp.bToA,
            rapportLabel: rapportLabelForScore(imp.bToA),
            mutualHarmonyScore: Number(((imp.aToB + imp.bToA) / 2).toFixed(1))
        };
    }

    /**
     * Evaluates strictly diegetic compatibility between the Pilot and every assigned station crewmate
     * (Engineer, Navigator, Gunner, Security), highlighting strong bonds and cockpit friction points.
     */
    evaluateCrewCompatibility(crewRoster = {}) {
        const entries = Object.entries(crewRoster || {}).filter(([, val]) => val && (val.name || typeof val === 'string'));
        if (entries.length === 0) {
            return {
                pilotCallsign: this.callsign,
                overallRapport: 'Solo Flight',
                stations: [],
                cockpitWarnings: []
            };
        }

        const stations = [];
        const cockpitWarnings = [];
        let sumScore = 0;

        for (const [role, entry] of entries) {
            if (role === 'pilot') continue;
            const mateName = typeof entry === 'string' ? entry : entry.name;
            const chem = this.computeRivalChemistry(mateName);
            sumScore += chem.mutualHarmonyScore;
            if (chem.mutualHarmonyScore <= -2) {
                cockpitWarnings.push(`Tension expected between Pilot ${this.callsign} and ${role} ${mateName}.`);
            }
            stations.push({
                role,
                callsign: mateName,
                species: typeof entry === 'object' ? (entry.species || 'SPECIES_HUMANS') : 'SPECIES_HUMANS',
                rapportLabel: chem.rapportLabel,
                harmonyScore: chem.mutualHarmonyScore
            });
        }

        const avg = stations.length > 0 ? sumScore / stations.length : 0;
        return {
            pilotCallsign: this.callsign,
            overallRapport: stations.length > 0 ? rapportLabelForScore(avg) : 'Solo Flight',
            stations,
            cockpitWarnings
        };
    }
}

export default WormholePilotIdentity;
