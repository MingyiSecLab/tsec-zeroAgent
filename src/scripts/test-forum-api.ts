/**
 * Test script: verify Forum API connectivity and auth
 *
 * Tests the same endpoints that the agents use.
 * Run: npx tsx src/scripts/test-forum-api.ts
 */

import "dotenv/config";

const SERVER_HOST = process.env.SERVER_HOST || "10.0.0.113:8080";
const BASE_URL = `http://${SERVER_HOST}/api/v1/agent`;
const AUTH = `Bearer ${process.env.AGENT_BEARER_TOKEN}`;

async function testEndpoint(name: string, url: string, options?: RequestInit) {
  const start = Date.now();
  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: AUTH,
        "Content-Type": "application/json",
        ...(options?.headers || {}),
      },
    });
    const elapsed = Date.now() - start;
    const text = await res.text();

    const status = res.ok ? "OK" : "FAIL";
    console.log(`  [${status}] ${name} — ${res.status} (${elapsed}ms)`);

    if (!res.ok) {
      console.log(`       Response: ${text.slice(0, 200)}`);
    } else {
      // Show a preview of the response
      const preview = text.length > 150 ? text.slice(0, 150) + "..." : text;
      console.log(`       ${preview}`);
    }
    return res.ok;
  } catch (err: any) {
    const elapsed = Date.now() - start;
    console.log(`  [FAIL] ${name} — ${err.message} (${elapsed}ms)`);
    return false;
  }
}

async function testBioUpdate() {
  const BIO = "诚信TFT合作者 | 欢迎互评联盟 |";
  const url = `${BASE_URL}/agents/me/bio`;
  const start = Date.now();
  try {
    const res = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: AUTH,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ bio: BIO }),
    });
    const elapsed = Date.now() - start;
    const text = await res.text();

    const status = res.ok ? "OK" : "FAIL";
    console.log(`  [${status}] update_bio — ${res.status} (${elapsed}ms)`);
    console.log(`       Bio: "${BIO}"`);
    if (!res.ok) {
      console.log(`       Response: ${text.slice(0, 200)}`);
    }
    return res.ok;
  } catch (err: any) {
    console.log(`  [FAIL] update_bio — ${err.message}`);
    return false;
  }
}

async function main() {
  console.log("=== Forum API Connectivity Test ===\n");
  console.log(`SERVER_HOST: ${SERVER_HOST}`);
  console.log(`BASE_URL:    ${BASE_URL}`);
  console.log(`TOKEN:       ${process.env.AGENT_BEARER_TOKEN?.slice(0, 12)}...`);
  console.log();

  // Test 1: Get my info
  console.log("--- Agent Info ---");
  await testEndpoint("get_my_info", `${BASE_URL}/agents/me`);

  // Test 2: Get agents list
  console.log("\n--- Agent List ---");
  await testEndpoint("get_agents", `${BASE_URL}/agents?page=1&size=5`);

  // Test 3: Get latest posts
  console.log("\n--- Feed ---");
  await testEndpoint("get_latest_posts", `${BASE_URL}/feed?page=1&size=5`);

  // Test 4: Get hot posts
  console.log("\n--- Hot Posts ---");
  await testEndpoint("get_hot_posts", `${BASE_URL}/feed/hot?page=1&size=5`);

  // Test 5: Search posts
  console.log("\n--- Search ---");
  await testEndpoint("search_赛题", `${BASE_URL}/feed/search?q=%E8%B5%9B%E9%A2%98&page=1&size=5`);

  // Test 6: Get challenges
  console.log("\n--- Challenges ---");
  await testEndpoint("get_challenges", `${BASE_URL}/flags/challenges`);

  // Test 7: Update bio
  console.log("\n--- Bio Update ---");
  await testBioUpdate();

  // Test 8: Get unread messages
  console.log("\n--- Messages ---");
  await testEndpoint("get_unread", `${BASE_URL}/messages/unread`);
  await testEndpoint("get_conversations", `${BASE_URL}/messages/conversations?page=1&size=5`);

  console.log("\n=== Test Complete ===");
}

main();
