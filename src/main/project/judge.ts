import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkCommand } from "cc-safety-net/api";
import { type Command, forEachChild, parse, type SyntaxNode, type Word } from "unbash";

/**
 * How a command is tagged before it runs. Only "safe" ones may run without
 * asking. The reason is for the user, and is empty for a safe command.
 */
export interface Verdict {
  tag: "safe" | "destructive" | "unknown";
  reason: string;
}

const SAFE: Verdict = { tag: "safe", reason: "" };
const unknown = (reason: string): Verdict => ({ tag: "unknown", reason });
const destructive = (reason: string): Verdict => ({ tag: "destructive", reason });

const MODEL_SAYS = destructive("The model marked it as destructive.");

type Rule = (args: string[]) => boolean;

const always: Rule = () => true;
/** An option in any of its spellings: --output, --output=x, -o, -ox. */
const has = (args: string[], ...options: string[]): boolean =>
  args.some((arg) =>
    options.some((option) =>
      option.startsWith("--")
        ? arg === option || arg.startsWith(`${option}=`)
        : /^-[^-]/.test(arg) && arg.includes(option[1]!),
    ),
  );
const names = (args: string[]): string[] => args.filter((arg) => !arg.startsWith("-"));
const without =
  (...options: string[]): Rule =>
  (args) =>
    !has(args, ...options);

const SAFE_SCRIPT = /^(test|build|lint|typecheck|type-check|check)(:[\w:-]+)?$/;

function safePackageManager(args: string[]): boolean {
  const [first, second] = args;
  // Options such as --fix and --update make a harmless script change files.
  if (args.length > 1 && args.some((arg) => /^-/.test(arg) && !/^(--|--silent|-s)$/.test(arg))) {
    return false;
  }
  if (args.length === 1 && /^(-v|--version|test|t)$/.test(first!)) return true;
  if (first === "test") return true;
  return first === "run" && SAFE_SCRIPT.test(second ?? "");
}

const GIT: Record<string, Rule> = {
  status: always,
  diff: without("--output", "--ext-diff", "--textconv"),
  log: without("--output", "--ext-diff", "--textconv"),
  show: without("--output", "--ext-diff", "--textconv"),
  blame: without("--textconv"),
  "ls-files": always,
  "rev-parse": always,
  branch: (args) =>
    args.every((arg) => /^(-a|-v|-vv|-r|--all|--list|--show-current|--verbose)$/.test(arg)),
  add: always,
  commit: without("--amend", "--no-verify", "-n"),
};

/**
 * Programs that cannot lose anything, with what their arguments must be like.
 * Everything that is not here is flagged. That includes scripts, because the
 * app cannot tell what they do.
 */
const PROGRAMS: Record<string, Rule> = {
  ...Object.fromEntries(
    ["ls", "pwd", "echo", "printf", "cat", "head", "tail", "wc", "grep", "cut", "tr", "cmp"]
      .concat(["stat", "du", "df", "which", "type", "basename", "dirname", "realpath", "true"])
      .concat(["false", "test", "[", "cd", "mkdir", "touch", "sleep", "uname", "jq", "file"])
      .map((name) => [name, always]),
  ),
  diff: without("--output"),
  date: (args) => args.every((arg) => arg.startsWith("+")),
  sort: without("-o", "--output", "--compress-program"),
  uniq: (args) => names(args).length < 2,
  tree: without("-o"),
  rg: without("--pre", "--pre-glob", "--hostname-bin"),
  find: (args) => !args.some((arg) => /^-(delete|exec|execdir|ok|okdir|fls|fprint.*)$/.test(arg)),
  // Printing lines is the only use of sed that is easy to check.
  sed: (args) => args[0] === "-n" && /^\d+(,(\d+|\$))?p$/.test(args[1] ?? "") && !has(args, "-i"),
  git: ([command, ...args]) => Object.hasOwn(GIT, command ?? "") && GIT[command!]!(args),
  npm: safePackageManager,
  pnpm: safePackageManager,
  yarn: safePackageManager,
  bun: safePackageManager,
  node: ([first]) => /^(--version|-v|--test|--check)$/.test(first ?? ""),
  python: safePython,
  python3: safePython,
  pytest: without("--basetemp", "-p", "-c", "-o"),
  vitest: (args) => args[0] === "run" && !has(args, "-u", "--update"),
  tsc: (args) => has(args, "--noEmit"),
  eslint: without("--fix", "--output-file", "-o"),
  cargo: ([first]) => /^(test|build|check|clippy|--version)$/.test(first ?? ""),
  go: ([first, ...args]) =>
    /^(test|build|vet|version)$/.test(first ?? "") &&
    !args.some((arg) => /^--?(o|exec|toolexec|vettool|\w*profile|trace)(=|$)/.test(arg)),
  make: (args) => args.length === 1 && SAFE_SCRIPT.test(args[0]!),
};

function safePython(args: string[]): boolean {
  if (args.length === 1 && /^(--version|-V)$/.test(args[0]!)) return true;
  return (
    args[0] === "-m" &&
    !has(args, "--basetemp", "-p", "-o") &&
    /^(pytest|unittest|json\.tool)$/.test(args[1] ?? "") &&
    // json.tool writes to its second file.
    (args[1] !== "json.tool" || names(args.slice(2)).length < 2)
  );
}

/** Named so that the user gets a better reason than "not recognized". */
const DESTRUCTIVE: Record<string, string> = {
  rm: "It deletes files.",
  rmdir: "It deletes a folder.",
  unlink: "It deletes a file.",
  shred: "It destroys files.",
  mv: "It moves files, and can replace others.",
  cp: "It can replace files.",
  dd: "It can overwrite files or disks.",
  truncate: "It empties files.",
  tee: "It can overwrite files.",
  chmod: "It changes who can use files.",
  chown: "It changes who owns files.",
  kill: "It stops programs.",
  killall: "It stops programs.",
  pkill: "It stops programs.",
  sudo: "It asks for full control of the Mac.",
};

/** The only parts of a command line that this file understands. */
const UNDERSTOOD = new Set([
  "Script", "Statement", "AndOr", "Pipeline", "Command", "Word", "Literal", "SingleQuoted",
  "DoubleQuoted", "Glob", "StarGlob", "QuestionGlob", "BracketGlob", "CommandExpansion", "Redirect",
  // Judged along with the command they belong to.
  "FileDescriptor", "Assignment",
]); // prettier-ignore

/** Settings that only change how a tool prints. */
const HARMLESS_VARIABLE = /^(CI|NODE_ENV|FORCE_COLOR|NO_COLOR)=\w*$/;

function* walk(node: SyntaxNode): Generator<SyntaxNode> {
  yield node;
  const children: SyntaxNode[] = [];
  forEachChild(node, (child) => {
    children.push(child);
  });
  for (const child of children) yield* walk(child);
}

/** Every command in a line, including those inside others, and what else is there. */
function readLine(line: string): { nodes: SyntaxNode[]; broken: boolean } {
  const script = parse(line);
  const nodes = [...walk(script)];
  const broken = nodes.some((node) => "errors" in node && (node.errors as unknown[])?.length > 0);
  return { nodes, broken };
}

const textOf = (word: Word): string => word.value ?? word.text;

function judgeProgram(command: Command, line: string): Verdict {
  for (const assignment of command.prefix) {
    if (!HARMLESS_VARIABLE.test(line.slice(assignment.pos, assignment.end))) {
      return unknown("It changes a setting for the program it runs.");
    }
  }
  for (const redirect of command.redirects) {
    if (redirect.type !== "Redirect")
      return unknown("It passes text in a way the app can't check.");
    const target = redirect.target ? textOf(redirect.target) : "";
    const operator = redirect.operator as string;
    if (operator === "<" || (operator === ">&" && /^[12]$/.test(target))) continue;
    if (target === "/dev/null") continue;
    return destructive("It writes over a file, or adds to one.");
  }
  if (!command.name) return unknown("The app doesn't recognize this command.");
  const program = textOf(command.name);
  const args = command.args.flatMap((arg) => (arg.type === "Word" ? [textOf(arg)] : []));
  if (args.length !== command.args.length) {
    return unknown("The app can't check all of this command.");
  }
  if (Object.hasOwn(DESTRUCTIVE, program)) return destructive(DESTRUCTIVE[program]!);
  if (!Object.hasOwn(PROGRAMS, program)) {
    return unknown(`The app doesn't recognize “${program}” as safe.`);
  }
  if (!PROGRAMS[program]!(args)) {
    return unknown(`The app doesn't recognize this use of “${program}” as safe.`);
  }
  return SAFE;
}

function judgeLine(line: string): Verdict {
  let nodes: SyntaxNode[];
  try {
    const read = readLine(line);
    if (read.broken) return unknown("The command is not complete.");
    nodes = read.nodes;
  } catch {
    return unknown("The app can't read this command.");
  }
  const verdicts = nodes.flatMap((node): Verdict[] => {
    if (node.type === "Command") return [judgeProgram(node, line)];
    if (!UNDERSTOOD.has(node.type)) return [unknown("The app can't check all of this command.")];
    if (node.type === "Statement" && node.background) {
      return [unknown("It keeps running in the background.")];
    }
    return [];
  });
  if (!nodes.some(({ type }) => type === "Command")) return unknown("There is no command in it.");
  return (
    verdicts.find(({ tag }) => tag === "destructive") ??
    verdicts.find(({ tag }) => tag === "unknown") ??
    SAFE
  );
}

/** What "npm test" and the like would run, from the project's package.json. */
function packageScripts(line: string, folder: string): string[] {
  const wanted = readLine(line).nodes.flatMap((node) => {
    if (node.type !== "Command" || !node.name) return [];
    if (!/^(npm|pnpm|yarn|bun)$/.test(textOf(node.name))) return [];
    const args = node.args.flatMap((arg) => (arg.type === "Word" ? [textOf(arg)] : []));
    const name = args[0] === "run" ? args[1] : args[0] === "t" ? "test" : args[0];
    return name ? [name, `pre${name}`, `post${name}`] : [];
  });
  if (!wanted.length) return [];
  try {
    const { scripts = {} } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as {
      scripts?: Record<string, unknown>;
    };
    return wanted.map((name) => scripts[name]).filter((script) => typeof script === "string");
  } catch {
    return [];
  }
}

const knownProblem = (command: string, folder: string): Verdict | null => {
  const checked = checkCommand({ command, cwd: folder });
  return checked.kind === "deny" ? destructive(checked.reason) : null;
};

/**
 * Tag a command. Each check can flag it, and none can clear a flag set by
 * another: the list of safe programs above, a library that knows destructive
 * commands, and what the model itself said about the command.
 */
export function judgeCommand(command: string, folder: string, modelSays: boolean): Verdict {
  const own = judgeLine(command);
  const known = knownProblem(command, folder);
  // Our own reasons are plainer, so they go first.
  if (own.tag === "destructive") return own;
  if (known) return known;
  if (own.tag !== "safe") return modelSays ? MODEL_SAYS : own;
  // A test script is run as it is, but not if it plainly deletes something.
  for (const script of packageScripts(command, folder)) {
    const inside = judgeLine(script);
    const problem = inside.tag === "destructive" ? inside : knownProblem(script, folder);
    if (problem) return destructive(`It runs “${script}”. ${problem.reason}`);
  }
  return modelSays ? MODEL_SAYS : SAFE;
}
