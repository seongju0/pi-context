# pi-context

**Start a new session without starting over.** pi-context gives Pi a shared memory of your project across sessions and worktrees.

A new agent can see where the work stands, what you’ve tried and why you chose this approach. That understanding stays available even after repeated conversation compactions.

[Pi CLI](src/pi/README.md) and [Pi Roam](src/roam/README.md) share one local SQLite database. Both can read and maintain Briefs and topics. Use the CLI to create projects, change outcomes or relationships, and manage reusable knowledge.

The Roam plugin is on by default after installation. To grant access, add **Project memory** to a workspace or session. Sessions that inherit the setting can read and maintain **all local projects**, not just the one matching the current folder. Existing read-only settings keep their access and attachments but require one-time admin confirmation at their original workspace before edits.

## How it works

1. **Attach a project.** The agent gets a Brief and a topic index. The Brief explains where the work stands, what’s unresolved and which constraints matter.
2. **Follow the reasoning.** Open a topic for the decision, alternatives and evidence. Search when you don’t know where to look.
3. **Update what changed.** Keep decisions, constraints and open questions current. Leave routine activity in Git and the conversation.

If a new test narrows the retry rule, update the retry topic with the new limit, why it changed and a pointer to the earlier evidence. Correct the Brief if it repeats the old rule. Don’t create a separate “QA follow-up” topic for the same decision.

The agent chooses what to save. Context doesn’t record every turn, and a saved decision doesn’t grant permission to act.

## Architecture

Each CLI or Roam session chooses its own project. Sessions using the same database share project memory, not conversation history.

```mermaid
flowchart LR
    Roam["Pi Roam plugin"] -->|Reads and document edits| Core
    Pi["Pi CLI extension"] -->|Tool calls| Core["TypeScript core"]
    Core -->|Validated changes| DB[("Local SQLite")]
    DB -->|Brief and topic index| Core
    Core -->|On attach or refresh| Pi
    Core -->|Current Brief and index| Roam
```

The [core](src/core/README.md) validates changes and keeps revision history. After Pi compacts a conversation, the extension reloads the Brief and index on the next normal request.

## Pi CLI tools

| Tool                | Use it to                                                                         |
| ------------------- | --------------------------------------------------------------------------------- |
| `context_project`   | Find a project by title or goal. Manage status, questions and prerequisites.      |
| `context_session`   | Check the current attachment, attach, refresh, reconcile or detach.               |
| `context_recap`     | Answer “Where did we leave off?” using saved sources and recent conversation.     |
| `context_search`    | Find passages in project memory or discover matching projects and knowledge.      |
| `context_document`  | Read or update the Brief and topics, or preview memory cleanup without writes.    |
| `context_knowledge` | Read and explicitly maintain reusable knowledge outside any one project.          |
| `context_link`      | Connect related projects and knowledge, or specify which sources a project loads. |

For example, `context_search` with `query: "caching"` finds matching passages across projects. Add `selector` to narrow the search to one project and its direct sources, or `scope: "all"` for one hit per project or knowledge entry.

[Core and storage](src/core/README.md) · [Usage analysis](src/usage/README.md) · [Tests](tests/README.md)
