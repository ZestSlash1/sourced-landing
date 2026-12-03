import type { IdeaDrop } from "@/types/idea-drop";
import type {
  CompiledSquadBundle,
  CompiledSquadFile,
  MatchedSpecialist,
  SquadExportFormat,
} from "./types";

function renderSharedBriefContext(idea: IdeaDrop, member: MatchedSpecialist): string {
  const coreLoop = idea.buildBrief.coreLoop.map((step, i) => `${i + 1}. ${step}`).join("\n");
  const mvpScope = idea.buildBrief.mvpScope.map((item) => `- [x] ${item}`).join("\n");
  const explicitlyCut =
    idea.buildBrief.explicitlyCut.map((item) => `- [ ] PROHIBITED: ${item}`).join("\n") || "- None";
  const dataModel =
    idea.buildBrief.dataModel.map((d) => `- \`${d.name}\`: ${d.fields}`).join("\n") || "- Defined in schema.sql";
  const apis =
    idea.matchedApis.map((a) => `- **${a.name}**: ${a.purpose} (${a.freeTierLimit})`).join("\n") ||
    "- No external public APIs required";
  const stack =
    idea.launchStack.map((s) => `- **${s.layer}**: ${s.tool} (${s.freeTierNote})`).join("\n") ||
    "- Standard Next.js + Supabase stack";

  return `# ${member.persona.name} — ${idea.title}

> Adapted from msitarzewski/agency-agents (MIT) for Sourced drop \`${idea.slug}\`
> Role Focus: ${member.matchReason}

## Mission
${member.persona.mission}

## Product Context
- **Problem:** ${idea.problem.summary}
- **Target User:** ${idea.problem.whoFeelsIt}
- **Core Loop:**
${coreLoop}

## MVP Scope (Build ONLY These)
${mvpScope}

## Explicitly Cut (DO NOT BUILD)
${explicitlyCut}

## Data Model & Stack
${dataModel}

### Launch Stack
${stack}

### External APIs
${apis}

## Non-Negotiable Rules
${member.persona.rules.map((r) => `- ${r}`).join("\n")}

## Expected Deliverables
${member.persona.deliverables.map((d) => `- ${d}`).join("\n")}
`;
}

function compileClaudeFile(idea: IdeaDrop, member: MatchedSpecialist): CompiledSquadFile {
  const body = renderSharedBriefContext(idea, member);
  const content = `---
name: ${member.persona.id}
description: "${member.persona.tagline.replace(/"/g, '\\"')}"
---

${body}`;
  return {
    path: `.claude/agents/${member.persona.id}.md`,
    filename: `${member.persona.id}.md`,
    roleName: member.persona.name,
    content,
  };
}

function compileClaudeSquadRoster(idea: IdeaDrop, squad: MatchedSpecialist[]): CompiledSquadFile {
  const rows = squad
    .map((m) => `| \`${m.persona.id}\` | ${m.persona.track} | ${m.matchReason} |`)
    .join("\n");
  const content = `# Specialist Agent Squad — ${idea.title}

Drop: https://www.getsourced.dev/feed/${idea.slug}

| Agent | Track | Why Matched |
| --- | --- | --- |
${rows}

## Usage
Invoke any specialist in Claude Code or Cursor from \`.claude/agents/\` alongside your root \`CLAUDE.md\`.
`;
  return {
    path: "CLAUDE-SQUAD.md",
    filename: "CLAUDE-SQUAD.md",
    roleName: "Squad Roster",
    content,
  };
}

function compileAntigravityFile(idea: IdeaDrop, member: MatchedSpecialist): CompiledSquadFile {
  const body = renderSharedBriefContext(idea, member);
  const slugName = `sourced-${member.persona.id}`;
  const content = `---
name: ${slugName}
description: "${member.persona.name} for ${idea.title.replace(/"/g, '\\"')} — ${member.persona.tagline.replace(/"/g, '\\"')}"
---

${body}`;
  return {
    path: `.agents/skills/${slugName}/SKILL.md`,
    filename: `${slugName}-SKILL.md`,
    roleName: member.persona.name,
    content,
  };
}

function buildInstallSh(files: CompiledSquadFile[], slug: string): string {
  const chunks = files.map((f, idx) => {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".";
    const eof = `SOURCED_EOF_${idx}`;
    return `mkdir -p "${dir}"\ncat <<'${eof}' > "${f.path}"\n${f.content}\n${eof}`;
  });
  return `#!/usr/bin/env bash
set -euo pipefail
# Installs Sourced Specialist Agent Squad for ${slug}
${chunks.join("\n\n")}
echo "Installed ${files.length} Sourced squad files."
`;
}

function buildInstallPs1(files: CompiledSquadFile[], slug: string): string {
  const chunks = files.map((f, idx) => {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".";
    const winPath = f.path.replace(/\//g, "\\");
    const winDir = dir.replace(/\//g, "\\");
    const dirCmd =
      winDir === "." ? "" : `New-Item -ItemType Directory -Force -Path "${winDir}" | Out-Null\n`;
    return `${dirCmd}@'\n${f.content}\n'@ | Set-Content -Encoding UTF8 -Path "${winPath}"`;
  });
  return `# Installs Sourced Specialist Agent Squad for ${slug}
$ErrorActionPreference = "Stop"
${chunks.join("\n\n")}
Write-Host "Installed ${files.length} Sourced squad files."
`;
}

export function compileSquadBundle(
  idea: IdeaDrop,
  squad: MatchedSpecialist[],
  format: SquadExportFormat,
): CompiledSquadBundle {
  const files: CompiledSquadFile[] =
    format === "claude"
      ? [...squad.map((m) => compileClaudeFile(idea, m)), compileClaudeSquadRoster(idea, squad)]
      : squad.map((m) => compileAntigravityFile(idea, m));

  return {
    format,
    files,
    installSh: buildInstallSh(files, idea.slug),
    installPs1: buildInstallPs1(files, idea.slug),
  };
}
