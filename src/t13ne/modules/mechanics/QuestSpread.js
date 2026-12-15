/**
 * Interpret six cards bottom-to-top. Each card's two Tao bits form the
 * corresponding lines of the situation and solution hexagrams.
 */
export function interpretQuestSpread(spread, hexagrams) {
    if (!spread || spread.spreadDefinition?.id !== 'quest-6-card' ||
        !Array.isArray(spread.cards) || spread.cards.length !== 6) {
        throw new TypeError('Quest interpretation requires a six-card Quest spread.');
    }
    if (!Array.isArray(hexagrams)) throw new TypeError('Quest interpretation requires hexagrams.');
    const logical = [0, 0];
    for (let index = 0; index < 6; index++) {
        const tao = spread.cards[index]?.card?.data?.Tao;
        if (!Array.isArray(tao) || tao.length !== 2 || tao.some(bit => bit !== 0 && bit !== 1)) {
            throw new TypeError(`Quest card ${index + 1} requires two binary Tao values.`);
        }
        logical[0] |= tao[0] << index;
        logical[1] |= tao[1] << index;
    }
    const lookup = value => {
        const matches = hexagrams.filter(record => record?.Hexagram?.Logical === value);
        if (matches.length !== 1) throw new Error(`Expected one hexagram for logical value ${value}.`);
        return matches[0];
    };
    const situation = lookup(logical[0]);
    const solution = lookup(logical[1]);
    const changingMask = logical[0] ^ logical[1];
    const lines = spread.cards.map((entry, index) => {
        const number = index + 1;
        const changing = Boolean(changingMask & (1 << index));
        return {
            number, card: entry.card, position: entry.position,
            situationTao: (logical[0] >> index) & 1,
            solutionTao: (logical[1] >> index) & 1,
            changing,
            quest: changing
                ? situation.Hexagram_Quest?.Line_Quests?.find(line => line.Line === number)?.Quest ?? null
                : null
        };
    });
    return { situation, solution, changingMask, lines };
}

/**
 * The 19 canonical T13 Quest Element Types ported from class-t13-ne-quests.php.
 */
export const QUEST_ELEMENTS = Object.freeze([
    Object.freeze({ id: 'agent-of-change', type: 'Agent of Change', role: 'catalyst', description: 'Works openly to overturn the status-quo of the world before the Quest.' }),
    Object.freeze({ id: 'agent-of-chaos', type: 'Agent of Chaos', role: 'opposition', description: 'Opposition that works to overturn the status-quo; may assist or hinder unpredictably.' }),
    Object.freeze({ id: 'authority', type: 'Authority', role: 'neutral', description: 'Character with political or social power, usually allied with the Old Guard and responsible for Bystanders.' }),
    Object.freeze({ id: 'bystander', type: 'Bystander', role: 'neutral', description: 'Not directly involved with the Quest, but may be pulled in by Opposition, Quester, or Dragon.' }),
    Object.freeze({ id: 'complicator', type: 'Complicator', role: 'opposition', description: 'Works for the Opposition and complicates the Quest, often turning allies against the Quester.' }),
    Object.freeze({ id: 'dragon', type: 'Dragon', role: 'opposition', description: 'Guardian of a Quest Object, often threatening Bystanders with physical or fiery destruction.' }),
    Object.freeze({ id: 'enemy-agent', type: 'Enemy Agent', role: 'opposition', description: 'Member of the Opposition known as a friend or ally, often revealed late in the Quest.' }),
    Object.freeze({ id: 'fox', type: 'Fox', role: 'catalyst', description: 'Cunning character or descendant that may act as Complicator, Object, or opportunistic thief.' }),
    Object.freeze({ id: 'informer', type: 'Informer', role: 'ally', description: 'Informs the Quester of some aspect of the Quest, Opposition, or Target weakness.' }),
    Object.freeze({ id: 'law-enforcer', type: 'Law-Enforcer', role: 'neutral', description: 'Aligned with the Status Quo and given authority to impose its laws.' }),
    Object.freeze({ id: 'object', type: 'Object', role: 'objective', description: 'Location, Descendant, or Character that is the objective of the Quest.' }),
    Object.freeze({ id: 'old-guard', type: 'Old Guard', role: 'neutral', description: 'Promotes and benefits from the status-quo; opposes anyone seeking to change it.' }),
    Object.freeze({ id: 'opposition', type: 'Opposition', role: 'opposition', description: 'Generic opposition to the Questers and the Quest goals.' }),
    Object.freeze({ id: 'quartermaster', type: 'Quartermaster', role: 'ally', description: 'Provides assistive descendants (gadgets, magic items, spells), often after testing the Quester.' }),
    Object.freeze({ id: 'quest-giver', type: 'Quest-Giver', role: 'catalyst', description: 'Has knowledge of the Quest and authority to send someone upon it.' }),
    Object.freeze({ id: 'quester', type: 'Quester', role: 'ally', description: 'Any Character who has accepted this Quest, including the hero and rivals.' }),
    Object.freeze({ id: 'supporter', type: 'Supporter', role: 'ally', description: 'Offers the Quester assistance along the way, from encouragement to dedicated aid.' }),
    Object.freeze({ id: 'warner', type: 'Warner', role: 'catalyst', description: 'Of equal or greater authority to the Quest-Giver; warns the Quester not to take the Quest.' }),
    Object.freeze({ id: 'wolf', type: 'Wolf', role: 'opposition', description: 'Predator unconnected to the Quest, driven by hunger, anger, or manipulation to attack.' })
]);

/**
 * Generates a full 19-element Quest structure, optionally incorporating a 6-card Quest spread.
 * @param {object} [options={}] - { title, questFacet, spread, hexagrams, overrides }.
 * @returns {object} The generated 19-element Quest object.
 */
export function generateFullQuest(options = {}) {
    let spreadInterpretation = null;
    if (options.spread && options.hexagrams) {
        spreadInterpretation = interpretQuestSpread(options.spread, options.hexagrams);
    }

    const overrides = options.overrides || {};
    const elements = QUEST_ELEMENTS.map((def, index) => ({
        index,
        id: def.id,
        type: def.type,
        role: def.role,
        description: def.description,
        entity: overrides[def.id] ?? overrides[def.type] ?? null,
        status: 'unresolved',
        outcome: null,
        notes: []
    }));

    return {
        title: options.title || 'Untitled Quest',
        questFacet: options.questFacet ?? null,
        spreadInterpretation,
        elements,
        resolvedCount: 0,
        totalElements: elements.length,
        status: 'active'
    };
}

/**
 * Resolves a specific Quest element by id, type, or index.
 * @param {object} quest - The Quest object produced by generateFullQuest.
 * @param {string|number} elementIdentifier - Element id, type name, or 0-based index.
 * @param {object} [resolution={}] - { status, outcome, entity, note }.
 * @returns {object} { quest, element }.
 */
export function resolveQuestElement(quest, elementIdentifier, resolution = {}) {
    if (!quest || !Array.isArray(quest.elements)) {
        throw new TypeError('resolveQuestElement requires a valid quest with an elements array.');
    }

    let element = null;
    if (typeof elementIdentifier === 'number') {
        element = quest.elements[elementIdentifier] || null;
    } else if (typeof elementIdentifier === 'string') {
        const key = elementIdentifier.toLowerCase();
        element = quest.elements.find(
            el => el.id.toLowerCase() === key || el.type.toLowerCase() === key
        ) || null;
    }

    if (!element) {
        throw new Error(`Quest element not found: ${elementIdentifier}`);
    }

    element.status = resolution.status || 'resolved';
    element.outcome = resolution.outcome ?? 'completed';
    if (resolution.entity !== undefined) {
        element.entity = resolution.entity;
    }
    if (resolution.note) {
        element.notes.push(resolution.note);
    }

    quest.resolvedCount = quest.elements.filter(el => el.status !== 'unresolved').length;
    quest.status = quest.resolvedCount === quest.totalElements ? 'completed' : 'active';

    return { quest, element };
}
