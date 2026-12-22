---
name: t13nge-mcp
description: >-
  Use the t13nge MCP server to search T13 rules, read rulebook pages, query the
  engine module/function graph, and create or transform T13 characters.
---

# T13NGE MCP Server Skill

The `t13nge` MCP server exposes 6 tools for working with the T13 Narrative Game Engine:

- `search_t13_rules` (`{ query, topK = 5 }`): Vector-compressed search over `docs/rules/*.md` and canonical JSON tables.
- `get_rule_page` (`{ topic }`): Fetch a specific rulebook markdown page.
- `query_engine_graph` (`{ query, kind = 'all', limit = 15 }`): Query the function-level engine node and import graph.
- `create_t13_character` (`{ mode, seed, model, subtype, pcType, ageCategory, experienceTier, genre, era, role, monster, spec }`): Create a T13 character via `T13CharacterCreator.js`.
- `transform_character_to_monster` (`{ character, trigger, tier, monsterFacets, isHuman }`): Transform a character into a T13 monster.
- `get_guided_character_step` (`{ choices, stepId, genre, era }`): Step through guided character creation.

If the engine graph or rules have changed, refresh the index with `npm run mcp:index`.
