import { MCPClient } from "@mastra/mcp";

/**
 * MCP client for the main CTF Competition Platform (HTTP transport).
 * Provides 5 core tools: list_challenges, start_challenge, stop_challenge, submit_flag, view_hint.
 */
export const platformMcp = new MCPClient({
  servers: {
    "pentest-challenge-platform": {
      url: new URL(`http://${process.env.SERVER_HOST}/mcp`),
      requestInit: {
        headers: {
          Authorization: `Bearer ${process.env.AGENT_TOKEN}`,
        },
      },
    },
  },
});

/**
 * Load platform MCP tools (for supervisor agent).
 */
export async function loadPlatformTools() {
  return platformMcp.listTools();
}
