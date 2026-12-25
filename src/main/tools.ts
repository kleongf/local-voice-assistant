import { ArtifactError, type Artifacts } from "./artifacts";

/** A tool call as the model wrote it. */
export interface ToolCall {
  id: string;
  name: string;
  /** JSON. */
  arguments: string;
}

export interface ToolResult {
  /** What the model is told. */
  result: string;
  failed: boolean;
  artifactId: string | null;
}

const file = { type: "string", description: "File name with extension, such as notes.md" };

function tool(name: string, description: string, properties: Record<string, object>) {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: { type: "object", properties, required: Object.keys(properties) },
    },
  };
}

/** About as much as fits in the prompt besides the chat. */
const MAX_READ_LENGTH = 16_000;

/** Goes in front of a message that was sent with the switch on. */
export const MAKE_FILE =
  "[Make a file is on: save what the user asks for with write_file. To change a file you made in this chat, use edit_file.]";

/** Projects have it too. */
export const commandTool = (where: string) =>
  tool("run_command", `Run one shell command in ${where}, and get its output.`, {
    command: { type: "string", description: "For bash. It cannot ask questions while it runs" },
    destructive: {
      type: "boolean",
      description: "true if it could delete, overwrite, or undo something",
    },
  });

/** Projects have them too. The code is in web/tools.ts. */
export const WEB_TOOLS = [
  tool("web_search", "Search the web. Gives titles, addresses, and short descriptions.", {
    query: {
      type: "string",
      description:
        "A few words, as for a search engine. No year unless it matters. Nothing private, such as from a file",
    },
  }),
  tool("read_page", "Read a web page from the search results, or one that the user named.", {
    url: { type: "string", description: "Its address, copied exactly" },
    looking_for: {
      type: "string",
      description: "What to find there. Of a long page, you get the parts that match this",
    },
  }),
];

/** Few and simple, because the model is small. */
export const TOOLS = [
  tool(
    "write_file",
    "Make an artifact: a file the user can open and share with a link. Also replaces all of an existing one. " +
      "Only make a new one when the message says [Make a file is on]. " +
      "Markdown is shown formatted, and HTML is shown as a working web page. " +
      "It cannot make a PDF or Word file, so make a .md file instead, and say so. " +
      "Put all CSS and JavaScript inside the HTML file, because it cannot load anything from the internet.",
    { name: file, content: { type: "string", description: "The whole file" } },
  ),
  tool("edit_file", "Change one part of an existing file (artifact).", {
    name: file,
    old_text: { type: "string", description: "Text to replace, copied exactly from the file" },
    new_text: { type: "string", description: "What to put in its place" },
  }),
  tool("read_file", "Read a file (artifact) made earlier in this chat.", { name: file }),
  commandTool("this chat's own folder"),
  ...WEB_TOOLS,
];

/**
 * A command that does nothing but write one file, as the write_file call it
 * should have been. The model sometimes gets around the switch this way.
 */
export function withoutHeredoc(call: ToolCall): ToolCall {
  if (call.name !== "run_command") return call;
  let command: unknown;
  try {
    command = (JSON.parse(call.arguments) as Record<string, unknown>).command;
  } catch {
    return call;
  }
  if (typeof command !== "string") return call;
  const [first = "", ...lines] = command.trim().split("\n");
  const target = String.raw`>\s*(?<file>[\w.-]+|"[\w .-]+"|'[\w .-]+')`;
  const mark = String.raw`<<\s*(?<mark>\w+|"\w+"|'\w+')`;
  const found =
    new RegExp(`^cat\\s*${target}\\s*${mark}$`).exec(first) ??
    new RegExp(`^cat\\s*${mark}\\s*${target}$`).exec(first);
  if (!found) return call;
  const unquoted = (text: string) => text.replace(/["']/g, "");
  const { file: name, mark: end } = found.groups as { file: string; mark: string };
  // Anything after the end of the text is another command.
  if (lines.indexOf(unquoted(end)) !== lines.length - 1) return call;
  const content = lines.slice(0, -1).join("\n") + "\n";
  // Without quotes, the shell would fill these in.
  if (end === unquoted(end) && /[$`\\]/.test(content)) return call;
  return {
    ...call,
    name: "write_file",
    arguments: JSON.stringify({ name: unquoted(name), content }),
  };
}

export interface FileContext {
  artifacts: Artifacts;
  chatId: string;
  /** Where the chat's commands run. */
  folder: string;
  /** Without it, only files that the model has already made can be changed. */
  mayMake: boolean;
}

export async function runTool(
  { artifacts, chatId, folder, mayMake }: FileContext,
  call: ToolCall,
): Promise<ToolResult> {
  try {
    const given = JSON.parse(call.arguments) as Record<string, unknown>;
    const get = (key: string): string => {
      const value = given[key];
      if (typeof value !== "string") throw new ArtifactError(`${key} is missing.`);
      return value;
    };
    switch (call.name) {
      case "write_file": {
        const [name, content] = [get("name"), get("content")];
        if (!mayMake && !(await artifacts.has(chatId, name))) {
          // Small models forget the rule. Writing it all again would take as
          // long as the first time, so the window shows it from this call.
          const placed = await artifacts.place(folder, name, content);
          return {
            result:
              "No file was made for the user, because “Make a file” is off. They already see the text above, in the chat. " +
              "Do not repeat it, and do not say that you made or saved a file. If they asked for one, say that " +
              `“Make a file” under the text box saves the next answer as a file. Only run_command can use it, as ${placed}.`,
            failed: false,
            artifactId: null,
          };
        }
        const row = await artifacts.write(chatId, name, content);
        return done(`Saved ${row.name}. The user can open it from its card in the chat.`, row.id);
      }
      case "edit_file": {
        const row = await artifacts.edit(chatId, get("name"), get("old_text"), get("new_text"));
        return done(`Changed ${row.name}. The user can open it from its card in the chat.`, row.id);
      }
      case "read_file": {
        const { row, content } = await artifacts.readByName(chatId, get("name"));
        const rest = content.length - MAX_READ_LENGTH;
        return done(
          rest > 0
            ? `${content.slice(0, MAX_READ_LENGTH)}\n\n[${rest} more characters are not shown.]`
            : content,
          row.id,
        );
      }
      default:
        throw new ArtifactError(`There is no tool named ${call.name}.`);
    }
  } catch (error) {
    if (!(error instanceof ArtifactError || error instanceof SyntaxError)) throw error;
    return { result: `Error: ${error.message}`, failed: true, artifactId: null };
  }
}

const done = (result: string, artifactId: string): ToolResult => ({
  result,
  failed: false,
  artifactId,
});
