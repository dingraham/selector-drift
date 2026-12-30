/**
 * Comments, blanked out.
 *
 * Markup that is commented out is not rendered, and may not count. The files this is for are
 * not parsed, so comments are found by their delimiters, and only where that is safe: taking
 * live code for a comment would hide what the app does render, which is worse than reading a
 * comment as code. So a string is never looked into, and `//` only opens a comment where a
 * line starts with it.
 *
 * Every character of a comment becomes a space and line breaks stay, so offsets and line
 * numbers in the result are those of the original.
 */

const STRING = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'`;

/** What a Handlebars template adds to HTML's and JavaScript's comments. */
const HANDLEBARS = /\.(?:hbs|handlebars|gjs|gts)$/;
const HANDLEBARS_COMMENTS = `\\{\\{!--[\\s\\S]*?--\\}\\}|\\{\\{![\\s\\S]*?\\}\\}`;

const sourcePatterns = new Map<string, RegExp>();

function sourcePattern(extra: string): RegExp {
  let regex = sourcePatterns.get(extra);
  if (!regex) {
    regex = new RegExp(
      // HTML, then JSX's `{/* */}`; a string is kept whole (group 1); then `/* */` (group
      // 2), and `//` where it starts a line. `src/*` is a path, not the start of a comment
      `<!--[\\s\\S]*?-->|\\{\\s*/\\*[\\s\\S]*?\\*/\\s*\\}|${extra ? `${extra}|` : ""}(${STRING})|(?<![\\w*/\\\\.$])(/\\*[\\s\\S]*?\\*/)|^[ \\t]*//[^\\n]*`,
      "gm",
    );
    sourcePatterns.set(extra, regex);
  }
  return regex;
}

const blank = (text: string) => text.replace(/[^\n]/g, " ");

const MAY_HAVE_COMMENTS = /<!--|\/\*|\/\/|\{\{!/;

/** A frontend source file without its comments. */
export function sourceWithoutComments(text: string, file: string): string {
  if (!MAY_HAVE_COMMENTS.test(text)) return text;
  return text.replace(
    sourcePattern(HANDLEBARS.test(file) ? HANDLEBARS_COMMENTS : ""),
    (match, string?: string, block?: string) => {
      if (string !== undefined) return match;
      // A `/*` inside a template literal is text, and what closes it may be far away: a
      // span with a backtick in it is left as it is
      if (block !== undefined && block.includes("`")) return match;
      return blank(match);
    },
  );
}
