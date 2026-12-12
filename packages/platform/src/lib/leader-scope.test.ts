import { describe, expect, it } from "vitest";
import { leaderRepos, leaderScopes, repoRoleByGithubUser, roleInRepo, setLeaderRepos } from "./leader-scope";
import { database } from "./test-db";

function world() {
  const { db, raw } = database();
  raw.exec("INSERT INTO orgs (id, installation_id, account_login, account_type) VALUES (1, 3, 'o', 'Organization'), (2, 4, 'other', 'Organization')");
  raw.exec("INSERT INTO repos (id, org_id, github_repo_id, full_name, status) VALUES (1, 1, 77, 'o/a', 'active'), (2, 1, 78, 'o/b', 'active'), (3, 2, 79, 'other/c', 'active')");
  raw.exec("INSERT INTO users (id, github_id, login) VALUES (10, 100, 'lead'), (11, 101, 'dev')");
  raw.exec("INSERT INTO memberships (user_id, org_id, role, state) VALUES (10, 1, 'team_leader', 'active'), (11, 1, 'member', 'active')");
  return { db, raw };
}

describe("Team Leaders scoped to repositories", () => {
  it("lead every repository until an Owner chooses some", async () => {
    const { db } = world();
    expect(await leaderRepos(db, 1, 10)).toBeNull();
    expect(await repoRoleByGithubUser(db, 100, 1, 1)).toBe("team_leader");
    expect(await repoRoleByGithubUser(db, 100, 1, 2)).toBe("team_leader");
  });

  it("are Members in the repositories they do not lead", async () => {
    const { db } = world();
    expect(await setLeaderRepos(db, 1, 10, [2])).toEqual([2]);
    expect(await repoRoleByGithubUser(db, 100, 1, 1)).toBe("member");
    expect(await repoRoleByGithubUser(db, 100, 1, 2)).toBe("team_leader");
    expect(await roleInRepo(db, "team_leader", 1, 10, 1)).toBe("member");
    // Owners and Members are never changed by it.
    expect(await roleInRepo(db, "owner", 1, 10, 1)).toBe("owner");
    expect(await roleInRepo(db, "member", 1, 11, 2)).toBe("member");
    expect((await leaderScopes(db, 1)).get(10)).toEqual([2]);
  });

  it("keep only repositories of their own organization, so a form cannot name another one's", async () => {
    const { db } = world();
    expect(await setLeaderRepos(db, 1, 10, [3])).toBeNull();
    expect(await leaderRepos(db, 1, 10)).toBeNull();
    // Once scoped, a list of another organization's repositories leaves the scope as it was.
    await setLeaderRepos(db, 1, 10, [2]);
    expect(await setLeaderRepos(db, 1, 10, [3])).toEqual([2]);
    expect(await setLeaderRepos(db, 1, 10, [1, 3, 1, -4, 1.5])).toEqual([1]);
    expect(await leaderRepos(db, 1, 10)).toEqual([1]);
  });

  it("lead every repository again when the list is cleared, and lose it with the repository", async () => {
    const { db, raw } = world();
    await setLeaderRepos(db, 1, 10, [1, 2]);
    expect(await setLeaderRepos(db, 1, 10, null)).toBeNull();
    expect(await repoRoleByGithubUser(db, 100, 1, 1)).toBe("team_leader");
    await setLeaderRepos(db, 1, 10, [2]);
    raw.exec("DELETE FROM repos WHERE id = 2");
    // With no repository left they lead none, never every one, until an Owner chooses again.
    expect(await leaderRepos(db, 1, 10)).toEqual([]);
    expect(await repoRoleByGithubUser(db, 100, 1, 1)).toBe("member");
    expect((await leaderScopes(db, 1)).get(10)).toEqual([]);
  });

  it("ask nothing of someone who is not active", async () => {
    const { db, raw } = world();
    raw.exec("UPDATE memberships SET state = 'gone' WHERE user_id = 10");
    expect(await repoRoleByGithubUser(db, 100, 1, 1)).toBeNull();
  });
});

describe("the suggested CODEOWNERS", () => {
  it("names only the Team Leaders who lead the repository", async () => {
    const { ruleOwners } = await import("./setup");
    const { db } = world();
    expect(await ruleOwners(db, 1, 1)).toEqual(["lead"]);
    await setLeaderRepos(db, 1, 10, [2]);
    expect(await ruleOwners(db, 1, 1)).toEqual([]);
    expect(await ruleOwners(db, 1, 2)).toEqual(["lead"]);
  });
});
