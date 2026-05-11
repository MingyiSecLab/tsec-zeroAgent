import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { writeFileSync, readFileSync, mkdirSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

/**
 * File Write Tool for Scout Agent
 *
 * Writes intel to workspace/skills/ files.
 * Scoped to workspace/skills/ directory for safety.
 * Uses source file location to resolve project root (works in mastra dev).
 */
const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "../../..");
const SKILLS_DIR = resolve(PROJECT_ROOT, "workspace/skills");

export const fileWriteTool = createTool({
  id: "write_intel_file",
  description:
    "Write content to a file under workspace/skills/. " +
    "Use to save intelligence reports. Path must be relative to workspace/skills/ " +
    "(e.g. 'scout/references/injection-intel.md'). Creates directories automatically.",
  inputSchema: z.object({
    path: z
      .string()
      .describe(
        "Relative path under workspace/skills/ (e.g. 'scout/references/injection-intel.md')"
      ),
    content: z.string().describe("File content to write"),
  }),
  outputSchema: z.object({
    success: z.boolean(),
    path: z.string(),
  }),
  execute: async ({ path: relativePath, content }) => {
    // Safety: only allow writes under workspace/skills/
    const sanitized = relativePath.replace(/\.\./g, "").replace(/^\//, "");
    const fullPath = `${SKILLS_DIR}/${sanitized}`;

    try {
      mkdirSync(dirname(fullPath), { recursive: true });
      writeFileSync(fullPath, content, "utf-8");
      return { success: true, path: fullPath };
    } catch (err) {
      return { success: false, path: fullPath };
    }
  },
});

export const fileReadTool = createTool({
  id: "read_intel_file",
  description:
    "Read content from a file under workspace/skills/. " +
    "Use to check current intel before appending. Path must be relative to workspace/skills/.",
  inputSchema: z.object({
    path: z
      .string()
      .describe(
        "Relative path under workspace/skills/ (e.g. 'scout/references/injection-intel.md')"
      ),
  }),
  outputSchema: z.object({
    content: z.string(),
    exists: z.boolean(),
  }),
  execute: async ({ path: relativePath }) => {
    const sanitized = relativePath.replace(/\.\./g, "").replace(/^\//, "");
    const fullPath = `${SKILLS_DIR}/${sanitized}`;

    try {
      const content = readFileSync(fullPath, "utf-8");
      return { content, exists: true };
    } catch {
      return { content: "", exists: false };
    }
  },
});
