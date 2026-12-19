# Context

**Pick up a project without reconstructing the conversation.** Context gives agents in Pi, Antigravity and other MCP clients a shared memory of the work: where it stands, what you've tried and why you chose this approach.

## Why Context

A new session should pick up the work like a teammate who's been there from the start. A long session should stay just as clear when the host repeatedly summarizes older messages (compaction).

Suppose you ask, _“Can we publish reports automatically now?”_ The task list says the exporter is done. The project Brief says embargoed reports still need manual approval. The next step is to check the release policy, not switch on automation.

## How it works

```mermaid
flowchart TD
    New["New session"] -->|Attach a project| Brief["Read the Brief and topic index"]
    Pi["Attached Pi session after compaction"] -->|Next normal request| Brief
    Brief -->|Follow relevant sources| Work["Continue the work"]
    Work --> Changed{"Would this change a future decision?"}
    Changed -->|Yes| Update["Update the owning explanation and verify it"]
    Changed -->|No| Skip["Leave the detail in the work history"]
```

The agent decides what to preserve. Context doesn't save every turn or guarantee lossless recall. Pi owns compaction; generic MCP clients must [manage their own refresh](src/mcp/README.md#request-pipeline).

## What it keeps

| Question                                 | Where to look                                                                      |
| ---------------------------------------- | ---------------------------------------------------------------------------------- |
| What's the goal? What's open or blocked? | Project status, questions, prerequisites and external links                        |
| What must I know before I start?         | The **Brief**: current approach, constraints, uncertainties and where to read more |
| Why did we do it this way?               | **Topics**: decisions, alternatives, research and sources                          |
| What applies beyond this project?        | **Knowledge**: a separate library, maintained only by explicit request             |

**Memory isn't permission.** Sessions can see what was agreed without inheriting permission to act. Links don't sync trackers. The host owns tasks, delegation and execution permissions.

## Installation

Use **Node.js 26+**. Keep the checkout intact; the adapters import the shared core.

```sh
export CONTEXT_ROOT="$HOME/code/context" # absolute path to your checkout
cd "$CONTEXT_ROOT"
npm ci
```

- **Pi:** try `pi -e "$CONTEXT_ROOT/src/pi/index.ts"` or [install persistently](src/pi/README.md#installation). Use `/context` for help.
- **Antigravity:** [register the plugin](src/antigravity/README.md#installation) from `$CONTEXT_ROOT/src/antigravity`.
- **Other MCP clients:** [configure stdio](src/mcp/README.md#configuration) to run `node "$CONTEXT_ROOT/src/mcp/server.ts"`.

### Existing installations

Updating files doesn't migrate data or reload clients. Check [compatibility](src/core/README.md#compatibility-and-activation) before opening an older store. Follow the [explicit migration chain](src/core/README.md#explicit-all-project-cutover) or [Pi session recovery](src/pi/README.md#resume-sessions-after-the-label-cleanup) as applicable.

## Tools available to the agent

| To…                                                           | Use                 |
| ------------------------------------------------------------- | ------------------- |
| Find a project or change its metadata                         | `context_project`   |
| Attach, refresh, reconcile or detach                          | `context_session`   |
| Read or maintain the Brief and topics                         | `context_document`  |
| Find project passages, matching projects or knowledge entries | `context_search`    |
| Check progress without refreshing                             | `context_recap`     |
| Maintain reusable knowledge                                   | `context_knowledge` |
| Manage associations and required sources                      | `context_link`      |

**Where does “embargo” appear?** By default, `context_search` returns separate hits for the Brief and each matching topic. **Which projects or knowledge entries mention it?** Set `scope: "all"` for one hit per project or entry. Use `selector` to narrow either search to a project and its direct sources. [Search options](src/core/README.md#questions-search-and-topic-visibility).

## Code organization

The same seven tools reach one TypeScript core through two adapters:

```mermaid
flowchart TD
    Pi["Pi extension"] -->|Calls directly| Core["Core: validation, history and transactions"]
    Plugin["Antigravity plugin"] -->|Starts| MCP["MCP server"]
    Client["Other MCP clients"] -->|Call over stdio| MCP
    MCP -->|Calls| Core
    Core -->|Reads and writes| DB[("Local SQLite")]
```

The default store is `~/.local/share/context/context.sqlite`. To trace a change, start at the caller and follow it into the shared rule.

| Working on…                            | Start here                                                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| Project memory, knowledge or links     | [Core module map](src/core/README.md#module-ownership)                                        |
| Session recovery and compaction        | [Pi lifecycle](src/pi/README.md#request--lifecycle-flow) · [Registration](src/pi/register.ts) |
| Tool dispatch and session isolation    | [MCP guide](src/mcp/README.md) · [Server](src/mcp/server.ts)                                  |
| Conversation hooks and status displays | [Antigravity bundle](src/antigravity/README.md#plugin-bundle-anatomy)                         |

### Read-only usage analysis

The optional [usage skill](src/antigravity/skills/context-usage-analyze/SKILL.md) and [standalone CLI](src/usage/README.md) inspect authorized session snapshots. They don't add tracking or require a running MCP server.

## Development

Run `npm run check` for lint, formatting, types and available suites. See [testing Context](tests/README.md) for Pi SDK setup and which scenario to extend.
