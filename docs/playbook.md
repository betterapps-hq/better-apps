# Shared Playbook guidance

Shared rules, documentation, and selected skills come from
[betterapps-hq/playbook](https://github.com/betterapps-hq/playbook).

- `pnpm guidance:sync` fetches the latest Playbook revision, copies rules and best practices, and regenerates
  instructions. If the fetch fails, sync stops.
- `pnpm guidance:check` checks for drift against the installed revision without fetching or writing files.
- `pnpm skills:add <source> --skill <name>` installs selected skills through Vercel's CLI.
- `pnpm skills:update` updates project skills using their recorded sources.
- `pnpm skills:remove <name>` removes a skill.
- `pnpm skills:sync` restores the Playbook skill selection and Claude Code links on this checkout.

Playbook owns every Markdown file in `.rulesync/rules/`. Sync overwrites local edits there and removes rules absent from
Playbook. Rulesync reads those copies to generate `AGENTS.md`, `CLAUDE.md` and `.github/copilot-instructions.md`. Make
rule changes in Playbook. Keep project documentation in `docs/`.

Commit copied rules, generated instructions, shared docs, `.rulesync/playbook-docs.json` and the updated lockfiles.
Shared-doc copying refuses local differences. Edit the source in Playbook or preserve the project-specific content
separately. Skill updates may replace local edits. Review guidance and skill changes before merging.

See [Playbook's sync guide](https://github.com/betterapps-hq/playbook/blob/main/docs/sync.md) for setup details.
