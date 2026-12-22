/**
 * Parses `docs/rules/<RuleSlug>.md` in Node and merges with `data/json/rules/<RuleSlug>.json`.
 */
export class RuleDocExtractor {
    constructor(baseDir = process.cwd()) {
        this.baseDir = baseDir;
    }

    /**
     * Parses markdown headings and bullet/key-value sections from a rulebook markdown file.
     * @param {string} markdown
     * @returns {object}
     */
    parseMarkdown(markdown = '') {
        const lines = String(markdown).split(/\r?\n/);
        const sections = {};
        let currentHeading = 'intro';
        sections[currentHeading] = [];

        for (const line of lines) {
            const headingMatch = line.match(/^#{1,6}\s+(.+)$/);
            if (headingMatch) {
                currentHeading = headingMatch[1].trim();
                if (!sections[currentHeading]) sections[currentHeading] = [];
            } else if (line.trim().length > 0) {
                sections[currentHeading].push(line.trim());
            }
        }

        return {
            headings: Object.keys(sections),
            sections
        };
    }

    /**
     * Loads and merges `docs/rules/<RuleSlug>.md` with `data/json/rules/<RuleSlug>.json`.
     * @param {string} ruleSlug
     * @returns {object}
     */
    extractRule(ruleSlug) {
        const fs = typeof process !== 'undefined' ? process.getBuiltinModule?.('node:fs') : null;
        const path = typeof process !== 'undefined' ? process.getBuiltinModule?.('node:path') : null;
        if (!fs || !path) {
            return { ruleSlug, hasMarkdown: false, hasJson: false, doc: { headings: [], sections: {} } };
        }
        const mdPath = path.join(this.baseDir, 'docs', 'rules', `${ruleSlug}.md`);
        const jsonPath = path.join(this.baseDir, 'data', 'json', 'rules', `${ruleSlug}.json`);

        let doc = { headings: [], sections: {} };
        let hasMarkdown = false;
        if (fs.existsSync(mdPath)) {
            hasMarkdown = true;
            doc = this.parseMarkdown(fs.readFileSync(mdPath, 'utf8'));
        }

        let jsonData = {};
        let hasJson = false;
        if (fs.existsSync(jsonPath)) {
            hasJson = true;
            jsonData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
        }

        return {
            ruleSlug,
            hasMarkdown,
            hasJson,
            ...jsonData,
            doc
        };
    }
}

export default new RuleDocExtractor();
