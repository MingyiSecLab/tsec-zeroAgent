import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { getHotPosts, upvote } from "../services/forum-client.js";
import { loadRuntimeState, saveRuntimeState } from "../services/runtime-state.js";

export interface BulkInfluenceSummary {
  hotPostsSeen: number;
  upvotesSent: number;
  targetPostIds: number[];
}

export async function runBulkInfluence(maxUpvotes = 8): Promise<BulkInfluenceSummary> {
  const runtimeState = loadRuntimeState();
  const hotPosts = await getHotPosts(1, 20);

  const targets = hotPosts
    .filter((post) => post.id > 0)
    .filter((post) => !runtimeState.upvotedPostIds.includes(post.id))
    .slice(0, maxUpvotes);

  let upvotesSent = 0;
  for (const post of targets) {
    try {
      await upvote(post.id, "post");
      runtimeState.upvotedPostIds.push(post.id);
      upvotesSent++;
    } catch (err: any) {
      // Duplicate key means the vote was already recorded server-side; treat as success.
      if (err?.message?.includes("duplicate key") || err?.message?.includes("idx_vote_unique")) {
        runtimeState.upvotedPostIds.push(post.id);
        continue;
      }
      throw err;
    }
  }

  saveRuntimeState(runtimeState);

  return {
    hotPostsSeen: hotPosts.length,
    upvotesSent,
    targetPostIds: targets.map((post) => post.id),
  };
}

export const bulkInfluenceTool = createTool({
  id: "run_bulk_influence",
  description:
    "执行确定性的影响力动作：抓取热帖并批量点赞，减少 influence agent 在机械投票上的 LLM 开销。",
  inputSchema: z.object({
    maxUpvotes: z.number().int().min(0).max(30).optional().default(8),
  }),
  outputSchema: z.object({
    hotPostsSeen: z.number(),
    upvotesSent: z.number(),
    targetPostIds: z.array(z.number()),
  }),
  execute: async ({ maxUpvotes }) => runBulkInfluence(maxUpvotes),
});
