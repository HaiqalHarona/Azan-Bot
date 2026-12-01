# Future MCP Integration Roadmap (v2.0)

[← Back to README](../README.md)

`Azan Bot 1.0` ships **without** an active MCP runtime (`No MCP`), while preserving clean boundaries so an MCP server can be added in `v2.0` for other AI Discord bots without rewriting business logic.

## Separation of Concerns

```text
Discord Slash Commands (src/commands/) ──┐
                                         ├──▶ Pure Services (src/services/) ──▶ Storage & APIs
Future MCP Tools (src/mcp/) ─────────────┘
```

### Rules for Keeping `v1.0` MCP-Ready

1. **Keep `src/commands/` thin**: Command files should only parse `interaction.options`, call a function in `src/services/`, and format the Discord reply/embed.
2. **No `discord.js` `Interaction` objects in `src/services/`**: Services should accept plain IDs/parameters (e.g. `{ guildId, userId, action }`) and return plain data objects.
3. **Adding MCP in `v2.0`**:
   - Install `@modelcontextprotocol/sdk` and `zod`.
   - Implement `src/mcp/server.js` registering tools (`get_azan_timings`, `get_current_prayer`, `list_azan_members`, `manage_azan_member`, `set_azan_mode`) that invoke `src/services/` directly.
