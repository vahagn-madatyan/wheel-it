# Skills and Plugins Policy

This policy covers every third-party agent skill, plugin, MCP server config, and agent instruction pack used in this repository or by the team's agents (`.agents/`, `.cursor/`, `.claude/`, `skills/`, `plugins/`, `.mcp.json`, CI workflows that load agent plugins).

Why: in Dec 2026 JFrog's "LeaderboardCoup" report (https://research.jfrog.com/post/leaderboardcoup-skills-sh-campaign-windows-infostealer/) showed skills that were clean when published and later updated into an infostealer. Trust at install time is not trust forever.

## Approvers
- The Chief of Engineering (Son of Anton) approves the publisher allowlist and reviews every install and update diff.
- Anything new or unusual (a new publisher, binaries, network access, run-on-load behavior, elevated permissions) goes to the owner (@vahagn-madatyan) before it lands.

## Rules
1. **Allowlist.** Install only from approved publisher/repository pairs. Initial allowlist: `cloudflare/skills`, `cloudflare/cloudflare-os`, `cursor/plugins`. Adding a publisher needs approval.
2. **Pin.** Every install and update uses a full 40-character commit SHA, recorded in `skills.lock` with SHA-256 hashes of the installed files. No branches, tags, `@latest`, or unversioned `npx skills add`. CI actions and CI-loaded agent plugins are pinned to SHAs too.
3. **Review first.** Before installing or updating, a reviewer reads every SKILL.md, script, hook, MCP config, and bundled dependency. For updates, review the full diff from the last approved SHA, including added files. Registry scans or badges don't count as review.
4. **No discovery from popularity.** Never install from skills.sh trending, Hot, or leaderboard lists, or from `surge.sh`, public tunnels (`trycloudflare.com`, `loca.lt`, `lhr.life`, `pinggy.net`), or unknown hosts. Go directly to the approved publisher's repository.
5. **Vendor and enforce.** Approved skills are vendored into the repo. CODEOWNERS requires owner review for `.agents/`, `.cursor/`, `.claude/`, skills, plugins, `skills.lock`, `.github/workflows/`, and this policy. CI fails if a pin or hash is missing or mismatched (to be added).
6. **No self-install or auto-update.** Skills may not install or fetch other skills, and automatic updates stay off. Reject bundled unexplained `node_modules`, binaries, obfuscated code, or instructions to run a script on load unless explicitly approved.
7. **Re-audit monthly and after any public advisory.** Check installed hashes against `skills.lock` and against new indicators of compromise. On a match: disable it and notify the Chief of Engineering; removal follows the normal approval process.
