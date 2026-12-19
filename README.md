# Context

**Start a new session without starting over.** Context gives coding agents a shared memory of your project across sessions and worktrees.

A new agent can see where the work stands, what you’ve tried and why you chose this approach. That understanding stays available even after repeated conversation compactions.

## How it works

1. **Attach a project.** The agent gets a Brief and a topic index. The Brief explains where the work stands, what’s unresolved and which constraints matter.
2. **Follow the reasoning.** Open a topic for the decision, alternatives and evidence. Search when you don’t know where to look.
3. **Update what changed.** Keep decisions, constraints and open questions current. Leave routine activity in Git and the conversation.

The agent chooses what to save. Context doesn’t record every turn, and a saved decision doesn’t grant permission to act.

## Architecture

Each session chooses its own project. Both adapters use the same core to validate changes and keep revision history. Sessions using the same store share project memory, not conversation history.

```mermaid
flowchart TD
    Pi["Pi extension"] -->|Direct calls| Core["Shared TypeScript core"]
    AG["Antigravity plugin"] -->|Starts| MCP["MCP server"]
    Other["Other MCP clients"] -->|stdio| MCP
    MCP --> Core
    Core -->|Reads and writes| DB[("Local SQLite")]
```

[Pi](src/pi/README.md) reloads the Brief and index on the next normal request after compaction. [Antigravity](src/antigravity/README.md) uses hooks to flag changes. Other [MCP clients](src/mcp/README.md) refresh explicitly.

## Tools available to the agent

| Tool                | Use it to                                                                         |
| ------------------- | --------------------------------------------------------------------------------- |
| `context_project`   | Find a project by title or goal. Manage status, questions and prerequisites.      |
| `context_session`   | Check the current attachment, attach, refresh, reconcile or detach.               |
| `context_recap`     | Answer “Where did we leave off?” using saved sources and recent conversation.     |
| `context_search`    | Find passages in project memory or discover matching projects and knowledge.      |
| `context_document`  | Read or update the Brief and topics.                                              |
| `context_knowledge` | Read and explicitly maintain reusable knowledge outside any one project.          |
| `context_link`      | Connect related projects and knowledge, or specify which sources a project loads. |

For example, `context_search` with `query: "caching"` finds matching passages across projects. Add `selector` to narrow the search to one project and its direct sources, or `scope: "all"` for one hit per project or knowledge entry.

[Core and storage](src/core/README.md) · [Usage analysis](src/usage/README.md) · [Tests](tests/README.md)
