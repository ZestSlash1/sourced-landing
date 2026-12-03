export type AgencyTrack = "Build" | "Quality & Security" | "AI & Data" | "Launch";

export interface AgencyPersona {
  id: string;
  name: string;
  track: AgencyTrack;
  tagline: string;
  mission: string;
  rules: string[];
  deliverables: string[];
}

export interface MatchedSpecialist {
  persona: AgencyPersona;
  matchReason: string;
}

export type SquadExportFormat = "claude" | "antigravity";

export interface CompiledSquadFile {
  path: string;
  filename: string;
  roleName: string;
  content: string;
}

export interface CompiledSquadBundle {
  format: SquadExportFormat;
  files: CompiledSquadFile[];
  installSh: string;
  installPs1: string;
}
