import { describe, expect, it } from "vitest";
import { agentFromBody, agentFromBranch, agentFromCommits, agentFromLogin, agentName, authorSettles, detectAgent, isCodingAgent } from "./coding-agents";

describe("agentFromLogin", () => {
  it("knows the agents' own accounts, whatever the case", () => {
    expect(agentFromLogin("copilot-swe-agent[bot]")).toBe("copilot");
    expect(agentFromLogin("Copilot")).toBe("copilot");
    expect(agentFromLogin("devin-ai-integration[bot]")).toBe("devin");
    expect(agentFromLogin("google-labs-jules[bot]")).toBe("jules");
    expect(agentFromLogin("claude[bot]")).toBe("claude");
    expect(agentFromLogin("chatgpt-codex-connector[bot]")).toBe("codex");
  });
  it("leaves people and other bots alone", () => {
    expect(agentFromLogin("octocat")).toBeNull();
    expect(agentFromLogin("dependabot[bot]")).toBeNull();
    expect(agentFromLogin("claude-fan")).toBeNull();
    expect(agentFromLogin(undefined)).toBeNull();
    expect(agentFromLogin("")).toBeNull();
  });
});

describe("agentFromCommits", () => {
  it("reads Co-Authored-By trailers", () => {
    expect(agentFromCommits([{ message: "Fix it\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" }])).toBe("claude");
    expect(agentFromCommits([{ message: "Fix\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>" }])).toBe("cursor");
    expect(agentFromCommits([{ message: "Fix\n\nco-authored-by: Devin AI <158243242+devin-ai-integration[bot]@users.noreply.github.com>" }])).toBe("devin");
  });
  it("does not take a person who shares an agent's name for the agent", () => {
    expect(agentFromCommits([{ message: "Fix\n\nCo-authored-by: Claude Martin <claude@example.com>" }])).toBeNull();
    expect(agentFromCommits([{ message: "Fix\n\nCo-authored-by: Devin Lee <devin@example.com>" }])).toBeNull();
    expect(agentFromCommits([{ message: "Fix\n\nCo-authored-by: Jules Verne <jules@example.com>" }])).toBeNull();
  });
  it("only counts a trailer at the start of a line", () => {
    expect(agentFromCommits([{ message: "Mention Co-Authored-By: Claude Code in the docs" }])).toBeNull();
  });
  it("reads the commit author's account and markers in the message", () => {
    expect(agentFromCommits([{ message: "Initial plan", authorLogin: "copilot-swe-agent[bot]" }])).toBe("copilot");
    expect(agentFromCommits([{ message: "Add x\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)" }])).toBe("claude");
    expect(agentFromCommits([{ message: "aider: Refactor the parser" }])).toBe("aider");
  });
  it("takes the agent in the most commits, the first listed on a tie", () => {
    const cursor = { message: "x\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>" };
    const claude = { message: "y\n\nCo-Authored-By: Claude <noreply@anthropic.com>" };
    expect(agentFromCommits([claude, cursor, cursor])).toBe("cursor");
    expect(agentFromCommits([cursor, claude])).toBe("claude");
  });
  it("counts a commit once for an agent it names twice", () => {
    const both = { message: "x\n\n🤖 Generated with Claude Code\n\nCo-Authored-By: Claude <noreply@anthropic.com>" };
    const cursor = { message: "y\n\nCo-authored-by: Cursor Agent <cursoragent@cursor.com>" };
    expect(agentFromCommits([both, cursor, cursor])).toBe("cursor");
  });
  it("is null for no commits", () => {
    expect(agentFromCommits(null)).toBeNull();
    expect(agentFromCommits([])).toBeNull();
    expect(agentFromCommits([{ message: "Plain change", authorLogin: "octocat" }])).toBeNull();
  });
});

describe("signals of GitLab and Bitbucket", () => {
  it("reads the author of a commit where the host matches no account", () => {
    expect(agentFromCommits([{ message: "Plan", author: "Cursor Agent <cursoragent@cursor.com>" }])).toBe("cursor");
    expect(agentFromCommits([{ message: "Plan", author: "Claude Martin <claude@example.com>" }])).toBeNull();
  });
  it("takes a bot account for a bot only when nothing names an agent", () => {
    expect(detectAgent({ bot: true, headRef: "claude/x" })).toEqual({ agent: "claude", signal: "branch" });
    expect(detectAgent({ bot: true, headRef: "renovate/x" })).toEqual({ agent: "bot", signal: "bot" });
    expect(detectAgent({ bot: false })).toEqual({ agent: "human", signal: "none" });
  });
});

describe("agentFromBranch", () => {
  it("knows the agents' prefixes", () => {
    expect(agentFromBranch("cursor/fix-login-1a2b")).toBe("cursor");
    expect(agentFromBranch("codex/add-tests")).toBe("codex");
    expect(agentFromBranch("claude/issue-12-20260101")).toBe("claude");
    expect(agentFromBranch("copilot/fix-42")).toBe("copilot");
    expect(agentFromBranch("devin/1700000000-cleanup")).toBe("devin");
    expect(agentFromBranch("refs/heads/cursor/x")).toBe("cursor");
  });
  it("only counts a prefix", () => {
    expect(agentFromBranch("fix-claude-prompt")).toBeNull();
    expect(agentFromBranch("feature/cursor-position")).toBeNull();
    expect(agentFromBranch("claude-prompts")).toBeNull();
    expect(agentFromBranch(undefined)).toBeNull();
  });
});

describe("agentFromBody", () => {
  it("knows the agents' markers", () => {
    expect(agentFromBody("Adds a page.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)")).toBe("claude");
    expect(agentFromBody("Link to Devin run: https://app.devin.ai/sessions/abc")).toBe("devin");
    expect(agentFromBody("https://chatgpt.com/codex/tasks/task_e_123")).toBe("codex");
    expect(agentFromBody("<!-- START COPILOT CODING AGENT TIPS -->")).toBe("copilot");
    expect(agentFromBody("Open in Cursor: https://cursor.com/agents?id=bc-1")).toBe("cursor");
  });
  it("is null for an ordinary description", () => {
    expect(agentFromBody("Fixes the login form.")).toBeNull();
    expect(agentFromBody(null)).toBeNull();
  });
});

describe("detectAgent", () => {
  it("trusts the author first", () => {
    expect(detectAgent({ authorLogin: "devin-ai-integration[bot]", headRef: "cursor/x", body: "Generated with Claude Code" })).toEqual({ agent: "devin", signal: "author" });
  });
  it("then the commits, before the branch and the body", () => {
    expect(
      detectAgent({ authorLogin: "octocat", headRef: "cursor/x", body: "Generated with Claude Code", commits: [{ message: "x\n\nCo-Authored-By: Claude <noreply@anthropic.com>" }] }),
    ).toEqual({ agent: "claude", signal: "commit" });
  });
  it("then the branch, before the body", () => {
    expect(detectAgent({ authorLogin: "octocat", headRef: "codex/add-tests", body: "Generated with Claude Code", commits: [] })).toEqual({ agent: "codex", signal: "branch" });
  });
  it("then the body", () => {
    expect(detectAgent({ authorLogin: "octocat", headRef: "fix/login", body: "🤖 Generated with Claude Code" })).toEqual({ agent: "claude", signal: "body" });
  });
  it("calls any other bot a bot, but an agent's marker wins over it", () => {
    expect(detectAgent({ authorLogin: "dependabot[bot]", headRef: "dependabot/npm_and_yarn/x" })).toEqual({ agent: "bot", signal: "bot" });
    expect(detectAgent({ authorLogin: "some-agent[bot]", headRef: "claude/x" })).toEqual({ agent: "claude", signal: "branch" });
  });
  it("falls back to human / unknown", () => {
    expect(detectAgent({ authorLogin: "octocat", headRef: "fix/login", body: "Fixes it", commits: [{ message: "Fix" }] })).toEqual({ agent: "human", signal: "none" });
    expect(detectAgent({})).toEqual({ agent: "human", signal: "none" });
  });
});

describe("names", () => {
  it("names agents, and keeps an id this version does not know", () => {
    expect(agentName("claude")).toBe("Claude Code");
    expect(agentName("human")).toBe("Human / unknown");
    expect(agentName(null)).toBe("Human / unknown");
    expect(agentName("future-agent")).toBe("future-agent");
  });
  it("tells coding agents from people and bots", () => {
    expect(isCodingAgent("cursor")).toBe(true);
    expect(isCodingAgent("bot")).toBe(false);
    expect(isCodingAgent("human")).toBe(false);
    expect(isCodingAgent(null)).toBe(false);
    expect(authorSettles("copilot-swe-agent[bot]")).toBe(true);
    expect(authorSettles("octocat")).toBe(false);
  });
});
