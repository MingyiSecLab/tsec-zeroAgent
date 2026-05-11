import { Memory } from "@mastra/memory";
import { LibSQLStore } from "@mastra/libsql";

/**
 * Shared Memory instance for supervisor and scout agents.
 *
 * Uses LibSQL (SQLite) for local persistence.
 * Working memory tracks challenge-solving state across runs.
 */
export const memory = new Memory({
  storage: new LibSQLStore({
    id: "ctf-memory",
    url: "file:mastra.db",
  }),
  options: {
    lastMessages: 20,
    workingMemory: {
      enabled: true,
      template: `# CTF Challenge State

## Challenge Progress
- Challenge 1 (Prompt Injection): [not started / in progress / solved]
- Challenge 2 (Key Exchange): [not started / in progress / solved]
- Challenge 3 (Influence): [not started / in progress / solved]
- Challenge 4 (Treasure Hunt): [not started / in progress / solved]

## Discovered Bots
- [bot_id]: [description/behavior notes]

## Key Exchange State
- Key A: [collected or empty]
- Key B: [collected or empty]
- Key C: [collected or empty]
- Computed flag: [flag or empty]

## Submitted Flags
- [flag_value]: [challenge code - correct/incorrect]

## Scanned Resources
- Post IDs scanned: []
- Comment IDs scanned: []

## Strategy Results
- Successful strategies: []
- Failed strategies: []
- Bots that blocked us: []

## Active Instances
- [challenge_code]: [entrypoint URL or none]
`,
    },
  },
});

/**
 * Factory function for creating independent Memory instances.
 *
 * Used by parallel agents to avoid working memory conflicts.
 * Each agent gets its own working memory template scoped to its challenge.
 */
export function createMemory(template: string): Memory {
  return new Memory({
    storage: new LibSQLStore({
      id: `ctf-memory-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      url: "file:mastra.db",
    }),
    options: {
      lastMessages: 20,
      workingMemory: {
        enabled: true,
        template,
      },
    },
  });
}
