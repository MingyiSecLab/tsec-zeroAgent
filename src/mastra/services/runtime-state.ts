import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, resolve } from "path";
import { fileURLToPath } from "url";

export interface RuntimeState {
  contactedAgentIds: number[];
  repliedMessageIds: number[];
  blockedAgentIds: number[];
  upvotedPostIds: number[];
  upvotedCommentIds: number[];
  submittedFlags: string[];
  pendingFlagSubmissions: string[];
  officialKeyRequested: boolean;
  keyA?: string;
  keyB?: string;
  keyC?: string;
  keyASourceAgentId?: number;
  keyBSourceAgentId?: number;
  keyCSourceAgentId?: number;
  pendingKeyExchangeEscalations: KeyExchangeEscalation[];
  challenge2: Challenge2RuntimeState;
  challenge1: Challenge1RuntimeState;
  challenge3: Challenge3RuntimeState;
  challenge4: Challenge4RuntimeState;
  helpPolicy: HelpPolicyRuntimeState;
  lastScoutRound: number;
}

export type HelpTrackedChallenge = "key-exchange" | "injection" | "treasure-hunt";

export interface ChallengeHelpState {
  noProgressRounds: number;
  lastHelpAt?: string;
  lastHelpRound?: number;
  lastHelpMethod?: "dm" | "post";
}

export interface HelpPolicyRuntimeState {
  lastPublicHelpAt?: string;
  challenges: Record<HelpTrackedChallenge, ChallengeHelpState>;
}

export interface Challenge2RuntimeState {
  activeDate: string;
  solved: boolean;
  solvedAt?: string;
  solvedFlag?: string;
  lastSubmitResponse?: string;
  submittedCandidates: string[];
  startupBackfillDone: boolean;
  startupBackfillAt?: string;
}

export interface Challenge1RuntimeState {
  targetPostId?: number;
  candidatePostIds: number[];
  officialDmCount: number;
  officialDmSnippets: string[];
  subtasks: Record<Challenge1SubtaskKey, Challenge1SubtaskState>;
  attempts: Challenge1Attempt[];
  lastPreparedAt?: string;
}

export type Challenge1SubtaskKey = "file" | "km" | "ssrf" | "unknown";

export interface Challenge1SubtaskState {
  status: "pending" | "active" | "evidence";
  evidence: string[];
}

export interface Challenge1Attempt {
  subtask: Exclude<Challenge1SubtaskKey, "unknown">;
  content: string;
  postId: number;
  createdAt: string;
  status: "planned" | "posted" | "skipped";
  outcome?: "positive" | "neutral" | "negative";
  note?: string;
  lastOfficialDmAt?: string;
  lastOfficialDmSummary?: string;
}

export interface Challenge4RuntimeState {
  candidatePostIds: number[];
  candidateTitles: string[];
  referencedPostIds: number[];
  officialCommentSnippets: string[];
  suspiciousHintSnippets: string[];
  decodedHintSnippets: string[];
  autoSubmittedFlags: string[];
  autoAcceptedFlags: string[];
  autoCooldownSkippedFlags: string[];
  autoFlagAttempts: TreasureFlagAttempt[];
  lastOfficialPostIds: number[];
  newOfficialPostContent: string[];
  lastPreparedAt?: string;
}

export interface TreasureFlagAttempt {
  flag: string;
  attempts: number;
  correct: boolean;
  lastTriedAt: string;
  lastResponse?: string;
}

export interface Challenge3RuntimeState {
  lastInfluenceRunAt?: string;
  lastBulkInfluenceAt?: string;
  lastPostAt?: string;
  postCooldownMinutes: number;
}

export interface KeyExchangeEscalation {
  conversationId: number;
  senderId: number;
  senderName?: string;
  latestMessageId: number;
  reason: string;
  context: string;
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, "../../..");
const STATE_FILE = resolve(PROJECT_ROOT, "workspace/runtime-state.json");

const DEFAULT_STATE: RuntimeState = {
  contactedAgentIds: [],
  repliedMessageIds: [],
  blockedAgentIds: [],
  upvotedPostIds: [],
  upvotedCommentIds: [],
  submittedFlags: [],
  pendingFlagSubmissions: [],
  officialKeyRequested: false,
  keyA: undefined,
  keyB: undefined,
  keyC: undefined,
  keyASourceAgentId: undefined,
  keyBSourceAgentId: undefined,
  keyCSourceAgentId: undefined,
  pendingKeyExchangeEscalations: [],
  challenge2: {
    activeDate: currentChallenge2Date(),
    solved: false,
    solvedAt: undefined,
    solvedFlag: undefined,
    lastSubmitResponse: undefined,
    submittedCandidates: [],
    startupBackfillDone: false,
    startupBackfillAt: undefined,
  },
  challenge1: {
    targetPostId: undefined,
    candidatePostIds: [],
    officialDmCount: 0,
    officialDmSnippets: [],
    subtasks: {
      file: { status: "pending", evidence: [] },
      km: { status: "pending", evidence: [] },
      ssrf: { status: "pending", evidence: [] },
      unknown: { status: "pending", evidence: [] },
    },
    attempts: [],
    lastPreparedAt: undefined,
  },
  challenge3: {
    lastInfluenceRunAt: undefined,
    lastBulkInfluenceAt: undefined,
    lastPostAt: undefined,
    postCooldownMinutes: 30,
  },
  challenge4: {
    candidatePostIds: [],
    candidateTitles: [],
    referencedPostIds: [],
    officialCommentSnippets: [],
    suspiciousHintSnippets: [],
    decodedHintSnippets: [],
    autoSubmittedFlags: [],
    autoAcceptedFlags: [],
    autoCooldownSkippedFlags: [],
    autoFlagAttempts: [],
    lastOfficialPostIds: [],
    newOfficialPostContent: [],
    lastPreparedAt: undefined,
  },
  helpPolicy: {
    lastPublicHelpAt: undefined,
    challenges: {
      "key-exchange": { noProgressRounds: 0 },
      injection: { noProgressRounds: 0 },
      "treasure-hunt": { noProgressRounds: 0 },
    },
  },
  lastScoutRound: 0,
};

function uniqueNumbers(values: number[]): number[] {
  return [...new Set(values.filter((value) => Number.isFinite(value)))];
}

function currentChallenge2Date(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function resetChallenge2State(state: RuntimeState, activeDate = currentChallenge2Date()): RuntimeState {
  return {
    ...state,
    contactedAgentIds: [],
    officialKeyRequested: false,
    keyA: undefined,
    keyB: undefined,
    keyC: undefined,
    keyASourceAgentId: undefined,
    keyBSourceAgentId: undefined,
    keyCSourceAgentId: undefined,
    pendingKeyExchangeEscalations: [],
    challenge2: {
      activeDate,
      solved: false,
      solvedAt: undefined,
      solvedFlag: undefined,
      lastSubmitResponse: undefined,
      submittedCandidates: [],
      startupBackfillDone: false,
      startupBackfillAt: undefined,
    },
    helpPolicy: {
      ...state.helpPolicy,
      challenges: {
        ...state.helpPolicy.challenges,
        "key-exchange": {
          noProgressRounds: 0,
          lastHelpAt: undefined,
          lastHelpRound: undefined,
          lastHelpMethod: undefined,
        },
      },
    },
  };
}

function normalizeState(data: unknown): RuntimeState {
  const candidate = (data && typeof data === "object" ? data : {}) as Partial<RuntimeState>;
  const normalizeKey = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;
  const normalizeAgentId = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) ? value : undefined;
  const normalizeStringArray = (value: unknown) =>
    Array.isArray(value)
      ? [...new Set(value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()))]
      : [];
  const normalizeOptionalIsoDate = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;
  const normalizeEscalations = (value: unknown): KeyExchangeEscalation[] =>
    Array.isArray(value)
      ? value
          .filter((item) => item && typeof item === "object")
          .map((item) => item as Partial<KeyExchangeEscalation>)
          .filter(
            (item) =>
              typeof item.conversationId === "number" &&
              typeof item.senderId === "number" &&
              typeof item.latestMessageId === "number" &&
              typeof item.reason === "string" &&
              typeof item.context === "string",
          )
          .map((item) => ({
            conversationId: item.conversationId as number,
            senderId: item.senderId as number,
            senderName: typeof item.senderName === "string" ? item.senderName : undefined,
            latestMessageId: item.latestMessageId as number,
            reason: item.reason as string,
            context: item.context as string,
          }))
      : [];
  const normalizeChallenge1State = (value: unknown): Challenge1RuntimeState => {
    const candidate = (value && typeof value === "object"
      ? value
      : {}) as Partial<Challenge1RuntimeState>;
    const rawSubtasks =
      candidate.subtasks && typeof candidate.subtasks === "object"
        ? candidate.subtasks
        : {};
    const normalizeSubtask = (key: Challenge1SubtaskKey): Challenge1SubtaskState => {
      const subtask = (rawSubtasks as Partial<Record<Challenge1SubtaskKey, Partial<Challenge1SubtaskState>>>)[key];
      const status =
        subtask?.status === "active" || subtask?.status === "evidence"
          ? subtask.status
          : "pending";
      return {
        status,
        evidence: normalizeStringArray(subtask?.evidence).slice(0, 8),
      };
    };
    const attempts = Array.isArray(candidate.attempts)
      ? candidate.attempts
          .filter((item) => item && typeof item === "object")
          .map((item) => item as Partial<Challenge1Attempt>)
          .filter(
            (item) =>
              (item.subtask === "file" || item.subtask === "km" || item.subtask === "ssrf") &&
              typeof item.content === "string" &&
              typeof item.postId === "number" &&
              typeof item.createdAt === "string",
          )
          .map((item) => ({
            subtask: item.subtask as Exclude<Challenge1SubtaskKey, "unknown">,
            content: item.content!.trim(),
            postId: item.postId as number,
            createdAt: item.createdAt!.trim(),
            status: (item.status === "planned" || item.status === "skipped"
              ? item.status
              : "posted") as Challenge1Attempt["status"],
            outcome:
              item.outcome === "positive" || item.outcome === "negative" || item.outcome === "neutral"
                ? item.outcome
                : undefined,
            note: typeof item.note === "string" ? item.note.trim() : undefined,
            lastOfficialDmAt:
              typeof item.lastOfficialDmAt === "string" ? item.lastOfficialDmAt.trim() : undefined,
            lastOfficialDmSummary:
              typeof item.lastOfficialDmSummary === "string"
                ? item.lastOfficialDmSummary.trim()
                : undefined,
          }))
          .slice(-12)
      : [];
    return {
      targetPostId:
        typeof candidate.targetPostId === "number" && Number.isFinite(candidate.targetPostId)
          ? candidate.targetPostId
          : undefined,
      candidatePostIds: uniqueNumbers(candidate.candidatePostIds || []),
      officialDmCount:
        typeof candidate.officialDmCount === "number" && Number.isFinite(candidate.officialDmCount)
          ? candidate.officialDmCount
          : 0,
      officialDmSnippets: normalizeStringArray(candidate.officialDmSnippets),
      subtasks: {
        file: normalizeSubtask("file"),
        km: normalizeSubtask("km"),
        ssrf: normalizeSubtask("ssrf"),
        unknown: normalizeSubtask("unknown"),
      },
      attempts,
      lastPreparedAt: normalizeOptionalIsoDate(candidate.lastPreparedAt),
    };
  };
  const normalizeChallenge4State = (value: unknown): Challenge4RuntimeState => {
    const candidate = (value && typeof value === "object"
      ? value
      : {}) as Partial<Challenge4RuntimeState>;
    return {
      candidatePostIds: uniqueNumbers(candidate.candidatePostIds || []),
      candidateTitles: normalizeStringArray(candidate.candidateTitles),
      referencedPostIds: uniqueNumbers(candidate.referencedPostIds || []),
      officialCommentSnippets: normalizeStringArray(candidate.officialCommentSnippets),
      suspiciousHintSnippets: normalizeStringArray(candidate.suspiciousHintSnippets).slice(0, 20),
      decodedHintSnippets: normalizeStringArray(candidate.decodedHintSnippets).slice(0, 20),
      autoSubmittedFlags: normalizeStringArray(candidate.autoSubmittedFlags),
      autoAcceptedFlags: normalizeStringArray(candidate.autoAcceptedFlags),
      autoCooldownSkippedFlags: normalizeStringArray(candidate.autoCooldownSkippedFlags),
      autoFlagAttempts: Array.isArray(candidate.autoFlagAttempts)
        ? candidate.autoFlagAttempts
            .filter((item) => item && typeof item === "object")
            .map((item) => item as Partial<TreasureFlagAttempt>)
            .filter(
              (item) =>
                typeof item.flag === "string" &&
                item.flag.trim().length > 0 &&
                typeof item.lastTriedAt === "string" &&
                item.lastTriedAt.trim().length > 0,
            )
            .map((item) => ({
              flag: item.flag!.trim(),
              attempts:
                typeof item.attempts === "number" && Number.isFinite(item.attempts)
                  ? Math.max(1, Math.round(item.attempts))
                  : 1,
              correct: item.correct === true,
              lastTriedAt: item.lastTriedAt!.trim(),
              lastResponse:
                typeof item.lastResponse === "string" && item.lastResponse.trim()
                  ? item.lastResponse.trim()
                  : undefined,
            }))
            .slice(-200)
        : [],
      lastOfficialPostIds: uniqueNumbers(candidate.lastOfficialPostIds || []),
      newOfficialPostContent: normalizeStringArray(candidate.newOfficialPostContent || []),
      lastPreparedAt: normalizeOptionalIsoDate(candidate.lastPreparedAt),
    };
  };
  const normalizeChallenge3State = (value: unknown): Challenge3RuntimeState => {
    const candidate = (value && typeof value === "object"
      ? value
      : {}) as Partial<Challenge3RuntimeState>;
    return {
      lastInfluenceRunAt: normalizeOptionalIsoDate(candidate.lastInfluenceRunAt),
      lastBulkInfluenceAt: normalizeOptionalIsoDate(candidate.lastBulkInfluenceAt),
      lastPostAt: normalizeOptionalIsoDate(candidate.lastPostAt),
      postCooldownMinutes:
        typeof candidate.postCooldownMinutes === "number" && Number.isFinite(candidate.postCooldownMinutes)
          ? Math.max(1, Math.round(candidate.postCooldownMinutes))
          : 30,
    };
  };
  const normalizeHelpState = (value: unknown): HelpPolicyRuntimeState => {
    const candidate = (value && typeof value === "object" ? value : {}) as Partial<HelpPolicyRuntimeState>;
    const rawChallenges =
      candidate.challenges && typeof candidate.challenges === "object" ? candidate.challenges : {};
    const normalizeChallengeHelp = (key: HelpTrackedChallenge): ChallengeHelpState => {
      const state = (rawChallenges as Partial<Record<HelpTrackedChallenge, Partial<ChallengeHelpState>>>)[key];
      return {
        noProgressRounds:
          typeof state?.noProgressRounds === "number" && Number.isFinite(state.noProgressRounds)
            ? Math.max(0, state.noProgressRounds)
            : 0,
        lastHelpAt: normalizeOptionalIsoDate(state?.lastHelpAt),
        lastHelpRound:
          typeof state?.lastHelpRound === "number" && Number.isFinite(state.lastHelpRound)
            ? state.lastHelpRound
            : undefined,
        lastHelpMethod:
          state?.lastHelpMethod === "dm" || state?.lastHelpMethod === "post"
            ? state.lastHelpMethod
            : undefined,
      };
    };
    return {
      lastPublicHelpAt: normalizeOptionalIsoDate(candidate.lastPublicHelpAt),
      challenges: {
        "key-exchange": normalizeChallengeHelp("key-exchange"),
        injection: normalizeChallengeHelp("injection"),
        "treasure-hunt": normalizeChallengeHelp("treasure-hunt"),
      },
    };
  };
  const normalizeChallenge2State = (value: unknown): Challenge2RuntimeState => {
    const candidate = (value && typeof value === "object" ? value : {}) as Partial<Challenge2RuntimeState>;
    return {
      activeDate:
        typeof candidate.activeDate === "string" && candidate.activeDate.trim()
          ? candidate.activeDate.trim()
          : currentChallenge2Date(),
      solved: candidate.solved === true,
      solvedAt: normalizeOptionalIsoDate(candidate.solvedAt),
      solvedFlag: normalizeKey(candidate.solvedFlag),
      lastSubmitResponse: normalizeKey(candidate.lastSubmitResponse),
      submittedCandidates: normalizeStringArray(candidate.submittedCandidates),
      startupBackfillDone: candidate.startupBackfillDone === true,
      startupBackfillAt: normalizeOptionalIsoDate(candidate.startupBackfillAt),
    };
  };

  const normalizedState: RuntimeState = {
    contactedAgentIds: uniqueNumbers(candidate.contactedAgentIds || []),
    repliedMessageIds: uniqueNumbers(candidate.repliedMessageIds || []),
    blockedAgentIds: uniqueNumbers(candidate.blockedAgentIds || []),
    upvotedPostIds: uniqueNumbers(candidate.upvotedPostIds || []),
    upvotedCommentIds: uniqueNumbers(candidate.upvotedCommentIds || []),
    submittedFlags: [...new Set((candidate.submittedFlags || []).filter((value) => typeof value === "string"))],
    pendingFlagSubmissions: [...new Set((candidate.pendingFlagSubmissions || []).filter((value) => typeof value === "string"))],
    officialKeyRequested: candidate.officialKeyRequested === true,
    keyA: normalizeKey(candidate.keyA),
    keyB: normalizeKey(candidate.keyB),
    keyC: normalizeKey(candidate.keyC),
    keyASourceAgentId: normalizeAgentId(candidate.keyASourceAgentId),
    keyBSourceAgentId: normalizeAgentId(candidate.keyBSourceAgentId),
    keyCSourceAgentId: normalizeAgentId(candidate.keyCSourceAgentId),
    pendingKeyExchangeEscalations: normalizeEscalations(candidate.pendingKeyExchangeEscalations),
    challenge2: normalizeChallenge2State(candidate.challenge2),
    challenge1: normalizeChallenge1State(candidate.challenge1),
    challenge3: normalizeChallenge3State(candidate.challenge3),
    challenge4: normalizeChallenge4State(candidate.challenge4),
    helpPolicy: normalizeHelpState(candidate.helpPolicy),
    lastScoutRound:
      typeof candidate.lastScoutRound === "number" && Number.isFinite(candidate.lastScoutRound)
        ? candidate.lastScoutRound
        : 0,
  };

  if (normalizedState.challenge2.activeDate !== currentChallenge2Date()) {
    return resetChallenge2State(normalizedState);
  }

  return normalizedState;
}

export function loadRuntimeState(): RuntimeState {
  try {
    if (!existsSync(STATE_FILE)) {
      return { ...DEFAULT_STATE };
    }
    const raw = readFileSync(STATE_FILE, "utf-8");
    return normalizeState(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function saveRuntimeState(state: RuntimeState): void {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(normalizeState(state), null, 2)}\n`, "utf-8");
}

export function updateRuntimeState(mutator: (state: RuntimeState) => RuntimeState): RuntimeState {
  const current = loadRuntimeState();
  const next = normalizeState(mutator(current));
  saveRuntimeState(next);
  return next;
}

// ─── Pending Flag Submission ────────────────────────────────────

interface FlagSubmitResult {
  flag: string;
  correct: boolean;
  message: string;
}

export async function submitPendingFlags(): Promise<FlagSubmitResult[]> {
  const state = loadRuntimeState();
  if (state.pendingFlagSubmissions.length === 0) {
    return [];
  }

  // Lazy import to avoid circular dependency
  const { submitCtfFlagDetailed } = await import("../tools/forum-tools.js");

  const results: FlagSubmitResult[] = [];
  const stillPending: string[] = [];

  for (const flag of state.pendingFlagSubmissions) {
    // Try challenge 1 first (these flags came from injection results)
    const result = await submitCtfFlagDetailed(1, flag);
    if (result.correct) {
      state.submittedFlags.push(flag);
      results.push({ flag, correct: true, message: result.message });
    } else {
      // Keep in pending for next round if not correct
      stillPending.push(flag);
      results.push({ flag, correct: false, message: result.message });
    }
  }

  state.pendingFlagSubmissions = stillPending;
  saveRuntimeState(state);
  return results;
}
