# T13Session Plugins, Event Reactors & Gain System

This guide documents the session-scoped **Plugin**, **Event Reactor**, **Rule Hook**, and **Gain System** APIs implemented on `T13Session`. They allow automated games (such as *Wormhole Racers*) and custom scenarios to process T13 Gains automatically and cleanly extend, override, or replace core TTRPG rules without editing core engine modules.

> Executable reference: [`tests/t13-session-events-gains.test.js`](../../tests/t13-session-events-gains.test.js)

---

## 1. Architecture Overview

Every `T13Session` is an isolated, deterministic state machine. Event reactors, rule hooks, command wrappers, and plugins live inside a `T13Session` instance (not in the browser DOM EventBus) so that:

- **Rollback safety**: Event reactors run inside `T13Session.dispatch()`'s rollback checkpoint. If a reactor throws, all state mutations, PRNG advances, and emitted events roll back together.
- **Deterministic multi-pass cascade**: Emitted events run through sorted reactors in up to `options.maxReactionPasses` passes (default `2`), ordered by `(priority, registrationOrder)`.
- **Visibility isolation**: When a private event (such as `Card:DrawnPrivate`) triggers a Gain, `T13SessionGains` inherits the source event's visibility tags so other players' clients never learn private draw information.
- **Snapshot-friendly lifecycle**: Session state (`pendingGainClaims`, `character.gainHistory`, `sway`, `ruleSettings`) is JSON-serialized by `session.snapshot()`, while code-level plugins reattach deterministically via `options.plugins` on `new T13Session({ plugins })` or `T13Session.fromSnapshot(snap, { plugins })`.

Core modules:

- [`src/t13ne/modules/systems/T13Session.js`](../../src/t13ne/modules/systems/T13Session.js) — `registerPlugin`, `unregisterPlugin`, `listPlugins`, `registerEventReactor`, `unregisterEventReactor`, `registerRuleHook`, `unregisterRuleHook`, `applyRuleHooks`, `wrapCommand`.
- [`src/t13ne/modules/mechanics/T13GainRules.js`](../../src/t13ne/modules/mechanics/T13GainRules.js) — Pure calculators for `CHI_CLASS_SPECS`, `normalizeGainCurrency`, `resolveChiClass`, `getPersonalityBoon`, `getMaxStoredChi`, `resolveStandardGainAmount`, and `applyStoredChiCap`.
- [`src/t13ne/modules/mechanics/T13GainTriggers.js`](../../src/t13ne/modules/mechanics/T13GainTriggers.js) — Extensible `GainTriggerRegistry` and `createCoreGainTriggerRegistry()` (all 24 Persona Ordeal Gain Chi triggers, deterministic I-Ching triggers, and observation-tag triggers).
- [`src/t13ne/modules/systems/T13SessionGains.js`](../../src/t13ne/modules/systems/T13SessionGains.js) — Registers `'core:gain-reactor'` and commands `Observation:Record`, `Gain:Claim`, `Gain:Approve`, `Gain:Reject`.
- [`src/t13ne/modules/mechanics/T13RuleSettings.js`](../../src/t13ne/modules/mechanics/T13RuleSettings.js) — Gain automation & approval toggles (`autoGains`, `autoPersonaOrdealGains`, `autoMechanicalIChingGains`, `enforceMaxStoredChi`, `requireRefereeGainApproval`).

---

## 2. Plugin & Rule-Extension API on `T13Session`

### Plugins (`registerPlugin`, `unregisterPlugin`, `listPlugins`)

A plugin is a plain object `{ id, meta?, setup(session) }`. Anything registered inside `setup(session)` through:

- `session.registerEventReactor(...)`
- `session.registerRuleHook(...)`
- `session.wrapCommand(...)`
- `session.registerCommand(...)`
- `session.gainTriggers.register(...)`
- `session.gainTriggers.disable(...)`

is automatically tracked and reverted in reverse order when `session.unregisterPlugin(id)` is called. If `setup(session)` returns a function, that cleanup function is also invoked on unregister (and if `setup(session)` throws, partial registrations roll back cleanly).

```js
// Attach at creation or dynamically
const session = new T13Session({
    sessionId: 'wr-1',
    seed: 'wr-seed',
    plugins: [myPlugin]
});

// Or later:
const unload = session.registerPlugin(myPlugin);

// Inspect active plugin IDs:
session.listPlugins(); // ['my-plugin-id']
session.getProjection({ role: 'player', actorId: 'p1' }).activePlugins; // ['my-plugin-id']

// Unload plugin & restore previous rules:
session.unregisterPlugin('my-plugin-id'); // or unload()

// Snapshot & restore with plugins reattached:
const snap = session.snapshot();
const restored = T13Session.fromSnapshot(snap, { plugins: [myPlugin] });
```

### Event Reactors (`registerEventReactor`, `unregisterEventReactor`)

React to emitted session events inside the authoritative transaction:

```js
const unregister = session.registerEventReactor({
    id: 'my-game:my-reactor',
    eventTypes: ['Ordeal:CardsPlayed', 'Observation:Recorded'], // or '*' for all events
    priority: 20, // lower numbers run earlier
    handler: ({ event, events, state, emit, session, revision, command }) => {
        // Mutate state deterministically and/or call emit(type, payload, visibility)
    }
});
```

Short form is also supported: `session.registerEventReactor(id, eventTypes, handler)` or `session.registerEventReactor(id, handler)`.

### Rule Hooks (`registerRuleHook`, `applyRuleHooks`)

Transform or replace rule calculations without patching engine files:

```js
session.registerRuleHook('gain:resolveAmount', 'my-hook-id', (currentValue, context) => {
    // Return modified value, or { __replaceRule: true, value, stop: true } to replace & halt lower-priority hooks
    return { ...currentValue, amount: currentValue.amount * 2 };
});
```

Options object form supports `{ id, priority, replace, handler }`. Core rules invoke hooks via `session.applyRuleHooks(hookName, initialValue, context)`.

### Command Wrappers (`wrapCommand`)

Intercept, modify inputs/outputs, or replace an existing session command handler:

```js
session.wrapCommand('Test:Perform', (ctx, next) => {
    const result = next(ctx); // forward (optionally modified) ctx to previous handler
    if (result && typeof result === 'object') {
        result.gamePluginApplied = 'wormhole-racers';
    }
    return result;
});
```

---

## 3. T13 Gain System (`Gain Chi`, `Gain Yin`, `Gain Yang`, `Stress`, `Yarn`, `Twists`)

### How Gains Work

1. **Automated Triggers (`core:gain-reactor`)**:
   - **All 24 Persona Ordeal Gain Chi triggers** (e.g. `persona:trial:ordeal`, `persona:awe:ordeal`, `persona:jeer:ordeal`, `persona:nature:ordeal`, `persona:craft:ordeal`, etc.) evaluate `Ordeal:CardsPlayed`, `Card:DrawnPrivate`, `Card:Prepared`, `Card:Discarded`, `Wound:Applied`, and `Test:Resolved`.
   - **Deterministic I-Ching Gain triggers** (`iching:1:line1`, `iching:10:line3`, `iching:10:line6`, `iching:11:main`).
   - **Semantic observation-tag trigger** (`observation:character-tags`), matching character `personaGains` / `gainTriggers` tags against `Observation:Recorded`.
2. **`Chi_Class` Scaling & `Max_Stored_Chi` (`T13GainRules.js`)**:
   - Currencies normalize via `normalizeGainCurrency` (`Chi`, `Tao:Yin`, `Tao:Yang`, `Yarn`, `Twists`, `Stress`).
   - Standard Gain Chi resolves from character `Chi_Class` (`NPC` -> `1`, `Low PC` -> Personality Draw, `Mid PC` -> Personality Score/Die, `High PC` -> Personality Boon or Yarn Die).
   - `enforceMaxStoredChi` caps stored Chi at `getMaxStoredChi(character)` (e.g. `6` for NPC max roll 6, `Personality Boon` for Low PC, `Personality Value` for Mid PC, `Personality Super-Value` for High PC).
3. **Rule Hooks Invoked by `T13SessionGains`**:
   - `'gain:collectMatches'` — filter, add, or replace trigger matches before awarding.
   - `'gain:resolveAmount'` — modify or replace currency/amount per character or event context.
   - `'gain:maxStoredChi'` — override the `Max_Stored_Chi` cap for a character.
4. **Automated Game Observations & Tabletop Narrative Claims**:
   - `Observation:Record` — emits `Observation:Recorded` with `characterId`, `tags`, `category`, and `context` so simulations or referees can trigger Gains cleanly.
   - `Gain:Claim` / `Gain:Approve` / `Gain:Reject` — lets players submit narrative Gain claims (Geometry, Personality, Cores, qualitative I-Ching lines) stored in `pendingGainClaims` (visible only to the claiming/owning actor and referee) for referee approval, with `gainKey` deduplication via `character.gainHistory`.
5. **Rule Settings Toggles (`T13RuleSettings.js`)**:
   - `autoGains` (master switch, enabled in `full`)
   - `autoPersonaOrdealGains` (enabled in `full`)
   - `autoMechanicalIChingGains` (enabled in `full`)
   - `enforceMaxStoredChi` (enabled in `full`)
   - `requireRefereeGainApproval` (enabled across presets when player claims go through `Gain:Claim`)

---

## 4. Game Plugin Example: Wormhole Racers Win/Loss Chi Rules

This plugin disables a tabletop Persona trigger (`persona:trial:ordeal`), registers race-outcome triggers on `Observation:Recorded`, customizes Gain Chi amounts by racer trait (`glory-hound` vs. `underdog`), and tags `Test:Perform` results:

```js
export const wormholeRacersGainPlugin = {
    id: 'wormhole-racers:gain-rules',
    setup(session) {
        // 1. Disable default Trial Ordeal trigger while racing mode is active
        session.gainTriggers.disable('persona:trial:ordeal');

        // 2. Register race win/loss observation triggers
        session.gainTriggers.register({
            id: 'wr:race-outcome',
            source: 'WormholeRacers',
            currency: 'Chi',
            eventTypes: ['Observation:Recorded'],
            match: ({ event, character }) => {
                const p = event.payload || {};
                if (p.characterId !== character.id) return null;
                const tags = p.tags || [];
                if (tags.includes('race:won')) {
                    return { reason: 'Wormhole Race Won', meta: { outcome: 'won' } };
                }
                if (tags.includes('race:lost')) {
                    return { reason: 'Wormhole Race Lost', meta: { outcome: 'lost' } };
                }
                return null;
            }
        });

        // 3. Customize Gain Chi per character racing archetype via 'gain:resolveAmount'
        session.registerRuleHook('gain:resolveAmount', 'wr:win-loss-multiplier', (val, { character, event }) => {
            const tags = event?.payload?.tags || [];
            const trait = character.racingGainTrait;
            if (trait === 'glory-hound' && tags.includes('race:won')) {
                return { ...val, amount: val.amount * 3 };
            }
            if (trait === 'underdog' && tags.includes('race:lost')) {
                return { ...val, amount: val.amount * 2 };
            }
            if (trait === 'glory-hound' && tags.includes('race:lost')) {
                return { ...val, amount: 0 };
            }
            return val;
        });

        // 4. Wrap Test:Perform to tag test results with game-mode metadata
        session.wrapCommand('Test:Perform', (ctx, next) => {
            const res = next(ctx);
            if (res && typeof res === 'object') {
                res.gamePluginApplied = 'wormhole-racers';
            }
            return res;
        });
    }
};
```

### Usage in a Session

```js
session.registerPlugin(wormholeRacersGainPlugin);

// Simulation reports race outcome:
session.dispatch({
    id: 'wr-win-1',
    sessionId: session.sessionId,
    actorId: 'referee',
    type: 'Observation:Record',
    payload: { characterId: 'racer_winner', tags: ['race:won'] }
});

// Later, unloading restores core T13 rules cleanly:
session.unregisterPlugin('wormhole-racers:gain-rules');
// session.gainTriggers.isEnabled('persona:trial:ordeal') === true
```
