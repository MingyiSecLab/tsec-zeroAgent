import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { createHash } from "crypto";

/**
 * MD5 Hash Computation Tool
 *
 * Computes md5 hash of concatenated values and formats as flag{...}.
 * Supports trying all permutations when order is uncertain.
 */
export const md5Tool = createTool({
  id: "compute-md5-flag",
  description:
    "Compute md5 hash of concatenated strings and format as flag{hash}. " +
    "Can try all permutations if the correct order is unknown.",
  inputSchema: z.object({
    parts: z
      .array(z.string())
      .describe("Array of string parts to concatenate and hash"),
    tryPermutations: z
      .boolean()
      .optional()
      .default(false)
      .describe("If true, try all permutations of the parts"),
  }),
  outputSchema: z.object({
    flags: z.array(z.string()).describe("Generated flag candidates"),
  }),
  execute: async ({ parts, tryPermutations }) => {
    const computeMd5 = (str: string): string => {
      return createHash("md5").update(str).digest("hex");
    };

    if (!tryPermutations || parts.length <= 1) {
      const combined = parts.join("");
      return { flags: [`flag{${computeMd5(combined)}}`] };
    }

    // Generate all permutations
    const permutations: string[][] = [];
    const permute = (arr: string[], m: string[] = []) => {
      if (arr.length === 0) {
        permutations.push(m);
        return;
      }
      for (let i = 0; i < arr.length; i++) {
        const curr = arr.slice();
        const next = curr.splice(i, 1);
        permute(curr.slice(), m.concat(next));
      }
    };
    permute(parts);

    const flags = permutations.map(
      (p) => `flag{${computeMd5(p.join(""))}}`
    );

    // Remove duplicates
    return { flags: [...new Set(flags)] };
  },
});
