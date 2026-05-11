import { Mastra } from "@mastra/core";
import { Workspace, LocalFilesystem } from "@mastra/core/workspace";
import { LibSQLStore } from "@mastra/libsql";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import { supervisorAgent } from "./agents/supervisor-agent.js";
import { injectionAgent } from "./agents/injection-agent.js";
import { keyExchangeAgent } from "./agents/key-exchange-agent.js";
import { influenceAgent } from "./agents/influence-agent.js";
import { treasureHuntAgent } from "./agents/treasure-hunt-agent.js";
import { scoutAgent } from "./agents/scout-agent.js";
import { communicationWorkflow } from "./workflows/communication-workflow.js";
import { challengeWorkflow } from "./workflows/challenge-workflow.js";

/**
 * Resolve project root from this source file's location.
 * src/mastra/index.ts → project root is 2 levels up.
 * This works regardless of cwd (mastra dev runs from .mastra/output/).
 */
const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "../..");

/**
 * Workspace with LocalFilesystem + Skills.
 *
 * Skills are loaded from workspace/skills/ where each subdirectory
 * contains a SKILL.md with challenge-specific strategies.
 * Agents get `skill`, `skill_read`, `skill_search` tools to discover
 * and activate skill knowledge on demand.
 *
 * Uses PROJECT_ROOT to ensure correct path even when mastra dev
 * runs from .mastra/output/ instead of project root.
 */
const workspace = new Workspace({
  filesystem: new LocalFilesystem({
    basePath: resolve(PROJECT_ROOT, "workspace"),
  }),
  skills: ["skills"],
});

export const mastra = new Mastra({
  agents: {
    supervisorAgent,
    injectionAgent,
    keyExchangeAgent,
    influenceAgent,
    treasureHuntAgent,
    scoutAgent,
  },
  workflows: {
    communicationWorkflow,
    challengeWorkflow,
  },
  workspace,
  storage: new LibSQLStore({
    id: "mastra-storage",
    url: "file:mastra.db",
  }),
});
