import { readdirSync, readFileSync } from "node:fs";
import { record } from "./util.ts";

/** A folder in the user's home that an agent reads, and the files rigdiff watches in it. */
export interface HomeFolder {
  dir: string;
  /** Environment variable that moves the folder, if the agent has one. */
  env?: string;
  files: string[];
}

/** One file in agents/. It lists which setup files an agent reads and contains no code. */
export interface Agent {
  id: string;
  name: string;
  docs: string;
  project: string[];
  home: HomeFolder[];
}

const FOLDER = new URL("../agents/", import.meta.url);
// Fingerprints are stored, so never watch a file whose only job is to hold a credential.
const SECRET = /(^|\/)(\.env[^/]*|\.ssh|\.aws|\.gnupg|\.netrc|[^/]*(auth|credential|secret|token)[^/]*\.(json|toml|ya?ml|txt)|[^/]*\.(pem|key))(\/|$)/i;

/** Finite literal filename alternatives; never a Git glob. */
export function expandFileAlternatives(value: string): string[] | undefined {
  if (!/[{}]/.test(value)) return;
  const slash = value.lastIndexOf("/");
  const prefix = value.slice(0, slash + 1);
  const name = value.slice(slash + 1);
  const invalid = () => new Error(`"${value}" needs bounded literal alternatives in the final filename only`);
  if (value.length > 4096 || /[{}]/.test(prefix) || value.includes("*")) throw invalid();
  const parts = name.split(/(\{[^{}]*\})/);
  let variants = [prefix];
  let groups = 0;
  for (const part of parts) {
    if (!part.startsWith("{")) {
      if (/[{}]/.test(part)) throw invalid();
      variants = variants.map((variant) => variant + part);
      continue;
    }
    if (!part.endsWith("}") || ++groups > 2) throw invalid();
    const choices = part.slice(1, -1).split(",");
    if (choices.length < 2 || choices.some((choice) => !/^[\w.@ -]*$/.test(choice)) ||
      new Set(choices).size !== choices.length || variants.length * choices.length > 256) throw invalid();
    variants = variants.flatMap((variant) => choices.map((choice) => variant + choice));
  }
  if (!groups || new Set(variants).size !== variants.length) throw invalid();
  // The same helper also resolves persisted watched entries. Validate every
  // resulting literal, allowing only the display prefix used for home paths.
  for (const literal of variants) checkPattern(literal.startsWith("~/") ? literal.slice(2) : literal);
  return variants;
}

function checkPattern(value: unknown): string {
  if (typeof value !== "string" || !value) throw new Error("every file must be a non-empty string");
  const alternatives = expandFileAlternatives(value);
  if (alternatives) {
    for (const literal of alternatives) checkPattern(literal);
    return value;
  }
  const parts = value.split("/");
  const last = parts.at(-1) ?? "";
  if (!/^[\w.@ *-]+(\/[\w.@ *-]+)*$/.test(value) || parts.includes("..") || parts.includes(".")) {
    throw new Error(`"${value}" must be a relative path with forward slashes`);
  }
  if (last === "**") throw new Error(`"${value}" must end with a file name, such as "**/*.md"`);
  if (parts.some((part) => part.includes("**") && part !== "**")) throw new Error(`"${value}" must use ** as a whole folder`);
  if (last.startsWith("*") && !/^\*\.[\w.-]+$/.test(last)) throw new Error(`"${value}" needs an extension after *, such as "*.md"`);
  if (SECRET.test(value)) throw new Error(`"${value}" looks like it holds secrets, so rigdiff will not watch it`);
  return value;
}

function checkFields(value: Record<string, unknown>, allowed: string[]): void {
  for (const field of Object.keys(value)) {
    if (!allowed.includes(field)) throw new Error(`unknown field "${field}". Use ${allowed.join(", ")}`);
  }
}

function checkHome(value: unknown): HomeFolder {
  const home = record(value);
  if (!home) throw new Error('every entry in "home" must be an object with "dir" and "files"');
  checkFields(home, ["dir", "env", "files"]);
  const dir = checkPattern(home.dir);
  if (!dir.startsWith(".") || /[*{}]/.test(dir)) throw new Error(`home folder "${dir}" must start with a dot, such as ".cursor"`);
  if (home.env !== undefined && (typeof home.env !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(home.env))) {
    throw new Error('"env" must be the name of an environment variable');
  }
  if (!Array.isArray(home.files) || !home.files.length) throw new Error(`home folder "${dir}" needs at least one file`);
  return { dir, ...(home.env ? { env: home.env } : {}), files: home.files.map(checkPattern) };
}

export function parseAgent(id: string, value: unknown): Agent {
  try {
    if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error("the file name must use lowercase letters, digits and dashes");
    const agent = record(value);
    if (!agent) throw new Error("the file must contain one JSON object");
    checkFields(agent, ["name", "docs", "project", "home"]);
    const { name, docs, project = [], home = [] } = agent;
    if (typeof name !== "string" || !name.trim()) throw new Error('"name" must be the agent\'s name');
    if (typeof docs !== "string" || !docs.startsWith("https://")) {
      throw new Error('"docs" must be an https link to the page that says which files the agent reads');
    }
    if (!Array.isArray(project) || !Array.isArray(home)) throw new Error('"project" and "home" must be lists');
    if (!project.length && !home.length) throw new Error("list at least one file");
    return { id, name, docs, project: project.map(checkPattern), home: home.map(checkHome) };
  } catch (error) {
    throw new Error(`agents/${id}.json: ${(error as Error).message}`);
  }
}

let cached: Agent[] | undefined;

export function loadAgents(): Agent[] {
  return (cached ??= readdirSync(FOLDER).filter((name) => name.endsWith(".json")).sort().map((name) => {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(new URL(name, FOLDER), "utf8"));
    } catch {
      throw new Error(`agents/${name}: not valid JSON`);
    }
    return parseAgent(name.slice(0, -5), value);
  }));
}
