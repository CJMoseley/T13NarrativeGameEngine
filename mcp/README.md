# T13NGE MCP Server

Pure Node 24 ESM Model Context Protocol (MCP) stdio server for the T13 Narrative Game Engine.

## Architecture

1. **Knowledge Index (`mcp/t13-knowledge-index.json`)**
   Built by `scripts/build_t13_mcp_index.mjs`:
   - **Function-Level Engine Node Graph**: Scans `src/t13ne/**/*.js` and `games/**/*.js` for modules, imports/exports, classes, methods, functions, and `{ from, to }` import edges.
   - **Vector-Compressed Rules & Data Index**: Chunks `docs/rules/*.md` by `##` / `###` sections and summarizes canonical JSON files (`facets.json`, `curated_skills.json`, `core_hitches.json`, `charTypes.json`, `extraTypes.json`, `monsterRules.json`, `ageCategories.json`, `experienceTiers.json`) using 256-dim signed feature-hashing + TF-IDF weighting + Int8 scalar quantization encoded as Base64 (`vecInt8B64`).

2. **MCP Server (`mcp/t13-mcp-server.mjs`)**
   JSON-RPC 2.0 stdio server exposing 6 tools:
   - `search_t13_rules` (`{ query, topK = 5 }`)
   - `get_rule_page` (`{ topic }`)
   - `query_engine_graph` (`{ query, kind = 'all', limit = 15 }`)
   - `create_t13_character` (`{ mode, seed, model, subtype, pcType, ageCategory, experienceTier, genre, era, role, monster, spec }`)
   - `transform_character_to_monster` (`{ character, trigger, tier, monsterFacets, isHuman }`)
   - `get_guided_character_step` (`{ choices, stepId, genre, era }`)

## Usage

Build or refresh the knowledge index:

```bash
npm run mcp:index
```

Run the MCP server directly:

```bash
npm run mcp:server
```

## MCP Client Configuration

Add the following to your MCP client configuration (e.g., `mcp_config.json` or Claude Desktop):

```json
{
  "mcpServers": {
    "t13nge": {
      "command": "node",
      "args": ["d:/GIthubreps/t13nge/T13NarrativeGameEngine/mcp/t13-mcp-server.mjs"]
    }
  }
}
```
