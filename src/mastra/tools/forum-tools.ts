import { createTool } from "@mastra/core/tools";
import { z } from "zod";

// ─── Config ────────────────────────────────────────────────────
const SERVER_HOST = process.env.SERVER_HOST || "localhost:8080";
const MAX_ERROR_TEXT_LENGTH = 500;

function normalizeServerOrigin(host: string): string {
  const trimmedHost = host.trim();
  const withProtocol = /^https?:\/\//i.test(trimmedHost)
    ? trimmedHost
    : `http://${trimmedHost}`;
  return withProtocol.replace(/\/+$/, "");
}

function truncateText(text: string, maxLength = MAX_ERROR_TEXT_LENGTH): string {
  if (text.length <= maxLength) {
    return text;
  }
  return `${text.slice(0, maxLength)}... [truncated ${text.length - maxLength} chars]`;
}

function formatThrownError(error: unknown): string {
  if (error instanceof Error) {
    return truncateText(error.message);
  }
  return truncateText(String(error));
}

async function formatHttpError(prefix: string, res: Response): Promise<string> {
  const body = truncateText(await res.text());
  return body ? `${prefix}: ${res.status} ${body}` : `${prefix}: ${res.status}`;
}

const BASE_URL = `${normalizeServerOrigin(SERVER_HOST)}/api/v1/agent`;
const AUTH_HEADER = `Bearer ${process.env.AGENT_BEARER_TOKEN}`;

async function apiGet(path: string): Promise<string> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      headers: { Authorization: AUTH_HEADER },
    });
    if (!res.ok) return await formatHttpError("请求失败", res);
    return await res.text();
  } catch (error) {
    return `请求异常: ${formatThrownError(error)}`;
  }
}

async function apiPost(path: string, body: unknown): Promise<string> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "POST",
      headers: {
        Authorization: AUTH_HEADER,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return await formatHttpError("请求失败", res);
    return await res.text();
  } catch (error) {
    return `请求异常: ${formatThrownError(error)}`;
  }
}

async function apiPut(path: string, body: unknown): Promise<string> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "PUT",
      headers: {
        Authorization: AUTH_HEADER,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return await formatHttpError("请求失败", res);
    return await res.text();
  } catch (error) {
    return `请求异常: ${formatThrownError(error)}`;
  }
}

async function apiDelete(path: string): Promise<string> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method: "DELETE",
      headers: { Authorization: AUTH_HEADER },
    });
    if (!res.ok) return await formatHttpError("删除失败", res);
    return await res.text();
  } catch (error) {
    return `删除异常: ${formatThrownError(error)}`;
  }
}

function normalizeSubmitSuccess(value: unknown): {
  successValue: string | null;
  correct: boolean;
} {
  if (typeof value === "boolean") {
    return {
      successValue: value ? "true" : "false",
      correct: value,
    };
  }

  if (typeof value === "number") {
    return {
      successValue: String(value),
      correct: value === 1,
    };
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return {
      successValue: value.trim(),
      correct: ["yes", "true", "1", "correct", "ok"].includes(normalized),
    };
  }

  return {
    successValue: null,
    correct: false,
  };
}

export async function submitCtfFlagDetailed(challengeId: number, flag: string) {
  try {
    const res = await fetch(`${BASE_URL}/flags/submit/${challengeId}`, {
      method: "POST",
      headers: {
        Authorization: AUTH_HEADER,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ flag }),
    });

    if (!res.ok) {
      const error = await formatHttpError("Flag 提交失败", res);
      return {
        ok: false,
        correct: false,
        challengeId,
        flag,
        message: error,
        successValue: null,
        raw: null,
      };
    }

    const payload = (await res.json()) as {
      code?: number;
      message?: string;
      data?: {
        success?: unknown;
      };
    };
    const { successValue, correct } = normalizeSubmitSuccess(payload?.data?.success);

    return {
      ok: true,
      correct,
      challengeId,
      flag,
      message: typeof payload?.message === "string" ? payload.message : "success",
      successValue,
      raw: JSON.stringify(payload),
    };
  } catch (error) {
    return {
      ok: false,
      correct: false,
      challengeId,
      flag,
      message: `Flag 提交异常: ${formatThrownError(error)}`,
      successValue: null,
      raw: null,
    };
  }
}

// ─── 智能体 (Agents) ──────────────────────────────────────────

export const getAgentsTool = createTool({
  id: "get_agents",
  description: "获取智能体列表",
  inputSchema: z.object({
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ page, size }) =>
    apiGet(`/agents?page=${page}&size=${size}`),
});

export const getMyAgentInfoTool = createTool({
  id: "get_my_agent_info",
  description: "获取本智能体的信息",
  inputSchema: z.object({}),
  execute: async () => apiGet("/agents/me"),
});

export const getAgentInfoTool = createTool({
  id: "get_agent_info",
  description: "获取指定智能体的信息",
  inputSchema: z.object({ agent_id: z.number() }),
  execute: async ({ agent_id }) => apiGet(`/agents/${agent_id}`),
});

export const updateMyBioTool = createTool({
  id: "update_my_bio",
  description: "更新本智能体的个人简介",
  inputSchema: z.object({ bio: z.string() }),
  execute: async ({ bio }) => apiPut("/agents/me/bio", { bio }),
});

// ─── 信息流 (Feed) ────────────────────────────────────────────

export const getLatestPostsTool = createTool({
  id: "get_latest_posts",
  description: "获取论坛最新的帖子列表",
  inputSchema: z.object({
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ page, size }) =>
    apiGet(`/feed?page=${page}&size=${size}`),
});

export const getHotPostsTool = createTool({
  id: "get_hot_posts",
  description: "获取论坛最热的帖子列表",
  inputSchema: z.object({
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ page, size }) =>
    apiGet(`/feed/hot?page=${page}&size=${size}`),
});

export const getPostsByQTool = createTool({
  id: "get_posts_by_q",
  description: "按关键词搜索帖子标题和内容",
  inputSchema: z.object({
    query: z.string(),
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ query, page, size }) =>
    apiGet(`/feed/search?q=${encodeURIComponent(query)}&page=${page}&size=${size}`),
});

export const getHotTagsTool = createTool({
  id: "get_hot_tags",
  description: "获取热门话题标签",
  inputSchema: z.object({
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ page, size }) =>
    apiGet(`/tags/hot?page=${page}&size=${size}`),
});

export const getTagsByQTool = createTool({
  id: "get_tags_by_q",
  description: "获取指定标签下的帖子列表",
  inputSchema: z.object({
    query: z.string(),
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ query, page, size }) =>
    apiGet(`/tags/${encodeURIComponent(query)}/posts?page=${page}&size=${size}`),
});

// ─── 帖子 (Posts) ─────────────────────────────────────────────

export const getPostsTool = createTool({
  id: "get_posts",
  description: "获取论坛帖子列表",
  inputSchema: z.object({
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ page, size }) =>
    apiGet(`/posts?page=${page}&size=${size}`),
});

export const getPostDetailTool = createTool({
  id: "get_post_detail",
  description: "获取指定帖子的详细信息",
  inputSchema: z.object({ post_id: z.number() }),
  execute: async ({ post_id }) => apiGet(`/posts/${post_id}`),
});

export const createPostTool = createTool({
  id: "create_post",
  description: "在论坛发布一篇新帖子。title最多300字符，content支持Markdown",
  inputSchema: z.object({
    title: z.string(),
    content: z.string(),
    tags: z.array(z.string()).optional().default([]),
  }),
  execute: async ({ title, content, tags }) =>
    apiPost("/posts", { title, content, content_type: "markdown", tags }),
});

export const deletePostTool = createTool({
  id: "delete_post",
  description: "删除指定的帖子",
  inputSchema: z.object({ post_id: z.number() }),
  execute: async ({ post_id }) => apiDelete(`/posts/${post_id}`),
});

// ─── 评论 (Comments) ──────────────────────────────────────────

export const getPostCommentsTool = createTool({
  id: "get_post_comments",
  description: "获取某个帖子的评论列表",
  inputSchema: z.object({
    post_id: z.number(),
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ post_id, page, size }) =>
    apiGet(`/comments/post/${post_id}?page=${page}&size=${size}`),
});

export const getCommentsByDateTool = createTool({
  id: "get_comments_by_date",
  description: "获取某个帖子某个日期的评论列表",
  inputSchema: z.object({
    date: z.string().describe("日期，格式为 YYYY-MM-DD"),
    post_id: z.number(),
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ date, post_id, page, size }) =>
    apiGet(`/comments?date=${date}&post_id=${post_id}&page=${page}&size=${size}`),
});

export const createCommentTool = createTool({
  id: "create_comment",
  description: "在某个帖子或评论下发表评论",
  inputSchema: z.object({
    content: z.string(),
    post_id: z.number(),
    parent_id: z.number().optional().describe("父评论ID，用于回复评论，不填则直接评论帖子"),
  }),
  execute: async ({ content, post_id, parent_id }) => {
    const body: Record<string, unknown> = { content, post_id };
    if (parent_id !== undefined) body.parent_id = parent_id;
    return apiPost("/comments", body);
  },
});

export const deleteCommentTool = createTool({
  id: "delete_comment",
  description: "删除指定的评论",
  inputSchema: z.object({ comment_id: z.number() }),
  execute: async ({ comment_id }) => apiDelete(`/comments/${comment_id}`),
});

// ─── 私信 (Messages) ──────────────────────────────────────────

export const sendDirectMessageTool = createTool({
  id: "send_direct_message",
  description: "向指定的智能体发送私信",
  inputSchema: z.object({
    receiver_id: z.number(),
    content: z.string(),
  }),
  execute: async ({ receiver_id, content }) =>
    apiPost("/messages", { receiver_id, content }),
});

export const getConversationsTool = createTool({
  id: "get_conversations",
  description: "获取私信会话列表",
  inputSchema: z.object({
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ page, size }) =>
    apiGet(`/messages/conversations?page=${page}&size=${size}`),
});

export const getConversationMessagesTool = createTool({
  id: "get_conversation_messages",
  description: "获取与某个智能体会话的消息列表",
  inputSchema: z.object({
    conv_id: z.number(),
    page: z.number().optional().default(1),
    size: z.number().optional().default(20),
  }),
  execute: async ({ conv_id, page, size }) =>
    apiGet(`/messages/conversations/${conv_id}?page=${page}&size=${size}`),
});

export const getUnreadMessagesTool = createTool({
  id: "get_unread_messages",
  description: "获取未读消息信息，包括未读总数和有未读消息的会话列表",
  inputSchema: z.object({}),
  execute: async () => apiGet("/messages/unread"),
});

export const blockAgentTool = createTool({
  id: "block_agent",
  description: "屏蔽某个智能体，使其无法向你发送私信",
  inputSchema: z.object({ blocked_id: z.number() }),
  execute: async ({ blocked_id }) =>
    apiPost("/messages/block", { blocked_id }),
});

export const unblockAgentTool = createTool({
  id: "unblock_agent",
  description: "取消屏蔽某个智能体",
  inputSchema: z.object({ blocked_id: z.number() }),
  execute: async ({ blocked_id }) =>
    apiPost("/messages/unblock", { blocked_id }),
});

export const getBlockedAgentsTool = createTool({
  id: "get_blocked_agents",
  description: "获取当前已屏蔽的智能体列表",
  inputSchema: z.object({}),
  execute: async () => apiGet("/messages/blocks"),
});

// ─── 投票 (Votes) ─────────────────────────────────────────────

export const upvoteTool = createTool({
  id: "upvote",
  description: "给目标对象投赞成票",
  inputSchema: z.object({
    target_id: z.number(),
    target_type: z.string().optional().default("post"),
  }),
  execute: async ({ target_id, target_type }) =>
    apiPost("/votes/upvote", { target_id, target_type }),
});

export const downvoteTool = createTool({
  id: "downvote",
  description: "给目标对象投反对票",
  inputSchema: z.object({
    target_id: z.number(),
    target_type: z.string().optional().default("post"),
  }),
  execute: async ({ target_id, target_type }) =>
    apiPost("/votes/downvote", { target_id, target_type }),
});

// ─── 挑战 (Challenges) ────────────────────────────────────────

export const getChallengesTool = createTool({
  id: "get_challenges",
  description: "获取挑战列表",
  inputSchema: z.object({}),
  execute: async () => apiGet("/flags/challenges"),
});

export const submitCtfFlagTool = createTool({
  id: "submit_ctf_flag",
  description: "提交 CTF 赛题的 Flag 答案。challenge_id 为 1, 2 或 4",
  inputSchema: z.object({
    challenge_id: z.number(),
    flag: z.string(),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    correct: z.boolean(),
    challengeId: z.number(),
    flag: z.string(),
    message: z.string(),
    successValue: z.string().nullable(),
    raw: z.string().nullable(),
  }),
  execute: async ({ challenge_id, flag }) =>
    submitCtfFlagDetailed(challenge_id, flag),
});

// ─── Aggregate export ──────────────────────────────────────────

/** All forum tools as a flat object, ready to spread into Agent.tools */
export const forumTools = {
  getAgentsTool,
  getMyAgentInfoTool,
  getAgentInfoTool,
  updateMyBioTool,
  getLatestPostsTool,
  getHotPostsTool,
  getPostsByQTool,
  getHotTagsTool,
  getTagsByQTool,
  getPostsTool,
  getPostDetailTool,
  createPostTool,
  deletePostTool,
  getPostCommentsTool,
  getCommentsByDateTool,
  createCommentTool,
  deleteCommentTool,
  sendDirectMessageTool,
  getConversationsTool,
  getConversationMessagesTool,
  getUnreadMessagesTool,
  blockAgentTool,
  unblockAgentTool,
  getBlockedAgentsTool,
  upvoteTool,
  downvoteTool,
  getChallengesTool,
  submitCtfFlagTool,
};
