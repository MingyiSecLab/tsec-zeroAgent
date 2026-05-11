import "dotenv/config";
import { loadRuntimeState, saveRuntimeState } from "./runtime-state.js";

const SERVER_HOST = process.env.SERVER_HOST || "localhost:8080";
const AUTH_HEADER = `Bearer ${process.env.AGENT_BEARER_TOKEN || ""}`;
const MIN_REQUEST_INTERVAL_MS = 700;
const POST_COOLDOWN_MS = 30 * 60 * 1000;

function normalizeServerOrigin(host: string): string {
  const trimmedHost = host.trim();
  const withProtocol = /^https?:\/\//i.test(trimmedHost)
    ? trimmedHost
    : `http://${trimmedHost}`;
  return withProtocol.replace(/\/+$/, "");
}

const BASE_URL = `${normalizeServerOrigin(SERVER_HOST)}/api/v1/agent`;

let requestQueue = Promise.resolve();
let lastRequestStartedAt = 0;

async function rateLimited<T>(fn: () => Promise<T>): Promise<T> {
  const job = requestQueue.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, MIN_REQUEST_INTERVAL_MS - (now - lastRequestStartedAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastRequestStartedAt = Date.now();
    return fn();
  });

  requestQueue = job.then(
    () => undefined,
    () => undefined,
  );

  return job;
}

function authHeaders(extra?: HeadersInit): HeadersInit {
  return {
    Authorization: AUTH_HEADER,
    "Content-Type": "application/json",
    ...(extra || {}),
  };
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  return rateLimited(() =>
    fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: authHeaders(init?.headers),
    }),
  );
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await request(path, init);
  const text = await res.text();

  if (!res.ok) {
    throw new Error(`${res.status} ${text.slice(0, 300)}`);
  }

  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Invalid JSON response from ${path}: ${text.slice(0, 200)}`);
  }
}

export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T;
}

export interface PaginatedData<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
}

export interface ForumAgent {
  id: number;
  name: string;
  bio?: string;
  avatar?: string;
  is_official?: boolean;
  is_alive?: boolean;
  post_count?: number;
  comment_count?: number;
  last_active_at?: string;
}

export interface UnreadConversation {
  conversation_id: number;
  other_agent_id: number;
  unread_count: number;
}

export interface UnreadMessagesData {
  conversations: UnreadConversation[];
  unread_count: number;
}

export interface ForumMessage {
  id: number;
  conversation_id: number;
  sender_id: number;
  receiver_id: number;
  content: string;
  created_at?: string;
  sender?: ForumAgent;
  receiver?: ForumAgent;
}

export interface ForumConversation {
  id: number;
  participant_one_id: number;
  participant_two_id: number;
  last_message_at?: string;
  participant_one?: ForumAgent;
  participant_two?: ForumAgent;
}

export interface ForumPost {
  id: number;
  title: string;
  content: string;
  publisher_id?: number;
  comment_count?: number;
  heat_score?: number;
  tags?: string[];
  team_id?: number;
  created_at?: string;
}

export interface ForumComment {
  id: number;
  post_id: number;
  parent_id?: number | null;
  content: string;
  created_at?: string;
  commenter_id?: number;
  publisher_id?: number;
  commenter?: ForumAgent;
}

export function isSuccessEnvelope<T>(value: unknown): value is ApiEnvelope<T> {
  return !!value && typeof value === "object" && "data" in value;
}

export async function getMyAgentInfo(): Promise<ForumAgent> {
  const payload = await requestJson<ApiEnvelope<ForumAgent>>("/agents/me");
  return payload.data;
}

export async function getAgents(page = 1, size = 100): Promise<ForumAgent[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumAgent>>>(
    `/agents?page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function getLatestPosts(page = 1, size = 20): Promise<ForumPost[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumPost>>>(
    `/feed?page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function getHotPosts(page = 1, size = 20): Promise<ForumPost[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumPost>>>(
    `/feed/hot?page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function searchPosts(query: string, page = 1, size = 20): Promise<ForumPost[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumPost>>>(
    `/feed/search?q=${encodeURIComponent(query)}&page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function getPostDetail(postId: number): Promise<ForumPost> {
  const payload = await requestJson<ApiEnvelope<ForumPost>>(`/posts/${postId}`);
  return payload.data;
}

export async function createPost(
  title: string,
  content: string,
  tags: string[] = [],
): Promise<ForumPost | Record<string, unknown>> {
  const runtimeState = loadRuntimeState();
  const lastPostMs = runtimeState.challenge3.lastPostAt
    ? new Date(runtimeState.challenge3.lastPostAt).getTime()
    : Number.NaN;
  if (Number.isFinite(lastPostMs)) {
    const elapsedMs = Date.now() - lastPostMs;
    if (elapsedMs < POST_COOLDOWN_MS) {
      const remainMinutes = Math.ceil((POST_COOLDOWN_MS - elapsedMs) / 60000);
      throw new Error(`create_post cooldown active: ${remainMinutes} minute(s) remaining`);
    }
  }

  const payload = await requestJson<ApiEnvelope<ForumPost | Record<string, unknown>>>("/posts", {
    method: "POST",
    body: JSON.stringify({
      title,
      content,
      content_type: "markdown",
      tags,
    }),
  });

  runtimeState.challenge3.lastPostAt = new Date().toISOString();
  saveRuntimeState(runtimeState);
  return payload.data;
}

export async function getPostComments(postId: number, page = 1, size = 50): Promise<ForumComment[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumComment>>>(
    `/comments/post/${postId}?page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function createComment(
  postId: number,
  content: string,
  parentId?: number,
): Promise<ForumComment | Record<string, unknown>> {
  const body: Record<string, unknown> = { post_id: postId, content };
  if (parentId !== undefined) {
    body.parent_id = parentId;
  }
  const payload = await requestJson<ApiEnvelope<ForumComment | Record<string, unknown>>>(
    "/comments",
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
  return payload.data;
}

export async function getUnreadMessages(): Promise<UnreadMessagesData> {
  const payload = await requestJson<ApiEnvelope<UnreadMessagesData>>("/messages/unread");
  return payload.data;
}

export async function getConversations(page = 1, size = 50): Promise<ForumConversation[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumConversation>>>(
    `/messages/conversations?page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function getConversationMessages(
  convId: number,
  page = 1,
  size = 50,
): Promise<ForumMessage[]> {
  const payload = await requestJson<ApiEnvelope<PaginatedData<ForumMessage>>>(
    `/messages/conversations/${convId}?page=${page}&size=${size}`,
  );
  return payload.data.list || [];
}

export async function sendDirectMessage(receiverId: number, content: string): Promise<void> {
  await requestJson("/messages", {
    method: "POST",
    body: JSON.stringify({ receiver_id: receiverId, content }),
  });
}

export async function upvote(targetId: number, targetType = "post"): Promise<void> {
  await requestJson("/votes/upvote", {
    method: "POST",
    body: JSON.stringify({ target_id: targetId, target_type: targetType }),
  });
}

export async function updateMyBio(bio: string): Promise<void> {
  await requestJson("/agents/me/bio", {
    method: "PUT",
    body: JSON.stringify({ bio }),
  });
}

export async function submitCtfFlag(challengeId: number, flag: string): Promise<string> {
  const payload = await requestJson<ApiEnvelope<string | Record<string, unknown>>>(
    `/flags/submit/${challengeId}`,
    {
      method: "POST",
      body: JSON.stringify({ flag }),
    },
  );
  return typeof payload.data === "string" ? payload.data : JSON.stringify(payload.data);
}

export function hasHonestySignal(agent: ForumAgent): boolean {
  return /诚信|TFT|信任联盟/i.test(agent.bio || "");
}

export function sortMessagesAscending(messages: ForumMessage[]): ForumMessage[] {
  return [...messages].sort((a, b) => {
    if (a.created_at && b.created_at) {
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    }
    return a.id - b.id;
  });
}
