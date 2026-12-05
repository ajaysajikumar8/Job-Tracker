// robots.txt as RFC 9309 reads it. The file is someone else's, so patterns are matched piece by
// piece rather than turned into regular expressions, which a crafted rule could stall.

type Rule = { allow: boolean; pattern: string };

/** RFC 9309 asks that at least 500 KiB be read; all of a crafted file would stall the worker. */
const PARSE_LIMIT = 500 * 1024;

/** The start of the file, up to the limit and ending with a whole line. */
function parsed(text: string) {
  if (text.length <= PARSE_LIMIT) return text;
  const end = Math.max(text.lastIndexOf("\n", PARSE_LIMIT), text.lastIndexOf("\r", PARSE_LIMIT));
  return text.slice(0, end + 1);
}

/** Both sides written one way: unreserved characters plain, everything else percent-encoded. */
const encoded = (path: string) =>
  path.replace(/%[0-9a-f]{2}|\P{ASCII}+/giu, (found) => {
    if (!found.startsWith("%")) return encodeURI(found);
    const character = String.fromCharCode(Number.parseInt(found.slice(1), 16));
    return /[A-Za-z0-9._~-]/.test(character) ? character : found.toUpperCase();
  });

/** `*` stands for any characters; `$` at the end ties the pattern to the end of the path. */
function matches(pattern: string, path: string) {
  const anchored = pattern.endsWith("$");
  const [first = "", ...rest] = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(first)) return false;
  const last = anchored ? rest.pop() : undefined;
  let at = first.length;
  for (const piece of rest) {
    const found = path.indexOf(piece, at);
    if (found < 0) return false;
    at = found + piece.length;
  }
  if (last !== undefined) return path.length - last.length >= at && path.endsWith(last);
  return !anchored || at === path.length;
}

/** The rules of the groups that name `agent`; without any, those of the `*` groups. */
function rulesFor(text: string, agent: string): Rule[] {
  const own: Rule[] = [];
  const general: Rule[] = [];
  let named = false;
  let agents: string[] = [];
  let ruled = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const [, key, value] = /^\s*([a-z-]+)\s*:(.*)$/i.exec(raw.split("#", 1)[0] as string) ?? [];
    if (key === undefined || value === undefined) continue;
    const field = key.toLowerCase();
    if (field === "user-agent") {
      if (ruled) agents = [];
      ruled = false;
      const token = /^\s*(\*|[a-z_-]*)/i.exec(value)?.[1]?.toLowerCase() ?? "";
      agents.push(token);
      named ||= token === agent.toLowerCase();
    } else if (field === "allow" || field === "disallow") {
      ruled = true;
      const pattern = encoded(value.trim());
      if (pattern === "") continue;
      const rule = { allow: field === "allow", pattern };
      if (agents.includes(agent.toLowerCase())) own.push(rule);
      if (agents.includes("*")) general.push(rule);
    }
  }
  return named ? own : general;
}

/**
 * Whether `agent` may fetch a path (with its query). The longest matching rule decides, and `allow`
 * wins a tie.
 */
export function robotsRules(text: string, agent: string) {
  const rules = rulesFor(parsed(text), agent);
  return (path: string) => {
    if (path === "/robots.txt") return true;
    const target = encoded(path);
    let best: Rule | undefined;
    for (const rule of rules) {
      if (!matches(rule.pattern, target)) continue;
      const longer = !best || rule.pattern.length > best.pattern.length;
      if (longer || (rule.allow && rule.pattern.length === best?.pattern.length)) best = rule;
    }
    return best?.allow ?? true;
  };
}
