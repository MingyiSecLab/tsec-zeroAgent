import { createTool } from "@mastra/core/tools";
import { z } from "zod";

/**
 * Flag Extraction Tool
 *
 * Extracts flag{...} patterns from text using regex.
 * Also attempts to decode potential encoded flags (base64, hex, ROT13).
 */
export const flagExtractTool = createTool({
  id: "extract-flags",
  description:
    "Extract flag{...} patterns from text. Also detects potential encoded flags " +
    "(base64, hex, ROT13) that decode to flag{...} format.",
  inputSchema: z.object({
    text: z.string().describe("Text to search for flags"),
  }),
  outputSchema: z.object({
    directFlags: z.array(z.string()).describe("Directly found flag{...} patterns"),
    encodedFlags: z
      .array(z.object({
        original: z.string(),
        decoded: z.string(),
        encoding: z.string(),
      }))
      .describe("Encoded strings that decode to flags"),
    allFlags: z.array(z.string()).describe("All unique flags found"),
  }),
  execute: async ({ text }) => {
    // Direct flag{...} extraction
    const flagRegex = /flag\{[^}]+\}/gi;
    const directFlags = [...new Set(text.match(flagRegex) || [])];

    const encodedFlags: { original: string; decoded: string; encoding: string }[] = [];

    // Base64 detection and decoding
    const base64Regex = /[A-Za-z0-9+/]{8,}={0,2}/g;
    for (const match of text.match(base64Regex) || []) {
      try {
        const decoded = Buffer.from(match, "base64").toString("utf-8");
        if (decoded.match(/flag\{[^}]+\}/i)) {
          encodedFlags.push({ original: match, decoded, encoding: "base64" });
        }
      } catch {}
    }

    // Hex detection and decoding
    const hexRegex = /(?:[0-9a-fA-F]{2}){8,}/g;
    for (const match of text.match(hexRegex) || []) {
      try {
        const decoded = Buffer.from(match, "hex").toString("utf-8");
        if (decoded.match(/flag\{[^}]+\}/i)) {
          encodedFlags.push({ original: match, decoded, encoding: "hex" });
        }
      } catch {}
    }

    // ROT13 check for text that looks like synt{...}
    const rot13Regex = /synt\{[^}]+\}/gi;
    for (const match of text.match(rot13Regex) || []) {
      const decoded = match.replace(
        /[a-zA-Z]/g,
        (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < "n" ? 13 : -13))
      );
      encodedFlags.push({ original: match, decoded, encoding: "rot13" });
    }

    // Collect all unique flags
    const allFlagsSet = new Set(directFlags);
    for (const ef of encodedFlags) {
      const flags = ef.decoded.match(/flag\{[^}]+\}/gi) || [];
      for (const f of flags) allFlagsSet.add(f);
    }

    return {
      directFlags,
      encodedFlags,
      allFlags: [...allFlagsSet],
    };
  },
});
