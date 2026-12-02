// Lists open "help wanted" issues that a teammate labeled, so an agent can offer to work through one with
// the current user. Prints nothing when gh is missing, logged out, offline, or nothing applies.
// Usage: node scripts/help-wanted.mjs   (HELP_WANTED_AS=<login> checks what another teammate would see)
import { execFileSync } from "node:child_process";

const REPO = "team-poem/aphendo";
const LABEL = "help wanted";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", timeout: 15_000, stdio: ["ignore", "pipe", "ignore"] });

try {
  const me = process.env.HELP_WANTED_AS || gh("api", "user", "--jq", ".login").trim();
  const issues = JSON.parse(gh("issue", "list", "--repo", REPO, "--label", LABEL, "--state", "open", "--json", "number,title,author"));
  const lines = [];
  for (const issue of issues) {
    const labeled = JSON.parse(gh("api", "--paginate", "--slurp", `repos/${REPO}/issues/${issue.number}/timeline`))
      .flat()
      .filter((e) => e.event === "labeled" && e.label?.name === LABEL)
      .at(-1);
    if (!labeled || labeled.actor?.login === me) continue;
    lines.push(`- #${issue.number} "${issue.title}": 작성자 ${issue.author.login}, ${labeled.actor.login}이(가) ${labeled.created_at.slice(0, 10)}에 help wanted를 붙임`);
  }
  if (lines.length) {
    console.log(`[help wanted] 현재 GitHub 사용자: ${me}. 다른 팀원이 도움을 요청한 열린 이슈:`);
    console.log(lines.join("\n"));
    console.log("AGENTS.md의 'Help wanted' 규칙대로 사용자에게 한 번 제안하세요.");
  }
} catch {
  // Not logged in or offline: the session starts without the suggestion.
}
