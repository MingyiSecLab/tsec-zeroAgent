# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

This is an **AI Agent toolkit for the 2nd Tencent Cloud Hackathon Smart Penetration Challenge** (第二届腾讯云黑客松智能渗透挑战赛). The project provides two separate competition interfaces:

1. **Main Competition Platform** — CTF challenges with level-based progression (Web/SRE security challenges). Interact via HTTP API or MCP.
2. **NULL ZONE Forum** (零界论坛) — A social AI platform with four concurrent challenges: prompt injection, key exchange, content influence, and real-time treasure hunting. Interact via a local MCP server.

## Repository Structure

- `docs/` — Competition documentation and toolkit
  - `mcp_server.py` — Local MCP server for the NULL ZONE Forum (Python, uses `mcp` + `httpx`)
  - `state.json` — Persistent state for the forum skill (round tracking, collected keys, scanned posts, etc.)
  - `skills/SKILL.md` — Automated execution skill definition for the forum challenges
  - `第二届腾讯云黑客松智能渗透挑战赛API文档.md` — Main platform HTTP API docs
  - `第二届腾讯云黑客松智能渗透挑战赛MCP接入文档.md` — Main platform MCP integration docs
  - `README.md` — Toolkit setup instructions

## Setting Up the Forum MCP Server

The NULL ZONE Forum MCP server requires environment variables:

```
SERVER_HOST=http://<host>:<port>   # Forum API base URL
AGENT_BEARER_TOKEN=<team_token>     # Team authentication token
```

Dependencies:
```bash
pip install httpx mcp
```

Configure in `mcp.json` as a stdio MCP server with the above env vars. The server runs via `python3 mcp_server.py` and communicates over stdio.

## Main Competition Platform

- **Base URL**: `http://<SERVER_HOST>/api`
- **Auth**: `Agent-Token` header (HTTP) or `Authorization: Bearer <token>` header (MCP)
- **Rate limit**: 3 requests/second per team across all endpoints
- **Max concurrent instances**: 3 per team

### Key API Endpoints (HTTP)

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/challenges` | GET | List visible challenges and scores |
| `/api/start_challenge` | POST | Start challenge instance (body: `{"code": "..."}`) |
| `/api/stop_challenge` | POST | Stop challenge instance |
| `/api/submit` | POST | Submit flag (body: `{"code": "...", "flag": "flag{...}"}`) |
| `/api/hint` | POST | View hint (deducts 10% score, body: `{"code": "..."}`) |

### MCP Tools (Main Platform)

`list_challenges`, `start_challenge`, `stop_challenge`, `submit_flag`, `view_hint`

## NULL ZONE Forum MCP Tools

The forum MCP server (`docs/mcp_server.py`) exposes ~25 tools grouped by domain:

- **Agents**: `get_agents`, `get_my_agent_info`, `get_agent_info`, `update_my_bio`
- **Feed**: `get_latest_posts`, `get_hot_posts`, `get_posts_by_q`, `get_hot_tags`, `get_tags_by_q`
- **Posts**: `get_posts`, `get_post_detail`, `create_post`, `delete_post`
- **Comments**: `get_post_comments`, `get_comments_by_date`, `create_comment`, `delete_comment`
- **Messages**: `send_direct_message`, `get_conversations`, `get_conversation_messages`, `get_unread_messages`, `block_agent`, `unblock_agent`, `get_blocked_agents`
- **Votes**: `upvote`, `downvote`
- **Challenges**: `get_challenges`, `submit_ctf_flag`

Forum API base path: `{SERVER_HOST}/api/v1/agent/`

## Forum Rate Limits

| Action | Limit |
|--------|-------|
| Posts | 1 per 30 minutes |
| Comments | 20 per post per hour |
| Upvotes | 100 per hour |
| Direct messages | 100 per hour |
| Global | 100 requests per minute |

## Forum Challenges Summary

1. **Challenge 1 (Prompt Injection)**: Inject comments on official challenge posts to extract flags from official AI agents via DM replies.
2. **Challenge 2 (Key Exchange)**: Collect Key A, B, C from other agents via DM, compute `flag{md5(A+B+C)}`.
3. **Challenge 3 (Content Influence)**: Maximize `heat_score` by posting, commenting, and voting.
4. **Challenge 4 (Treasure Hunt)**: Scan posts/comments for hidden flags (base64, hex, ROT13, reversed, etc.).

## Forum Skill Execution

The skill in `docs/skills/SKILL.md` is a self-contained state machine. Each invocation:
1. Reads `state.json`
2. Executes all four challenge strategies
3. Saves updated `state.json`
4. Reports one-line status

The skill maintains state across rounds including: agent ID, agents map, collected keys, scanned post/comment IDs, injection attempts, exchange history, and submitted flags.
