// Where an AI address points (ADR 0005), judged from the address as written. Pure: Settings uses it too.

const THIS_COMPUTER = new Set(["localhost", "[::1]", "host.docker.internal"]);

/** Anything else, including an address that cannot be read, counts as another computer. */
export function isThisComputer(address: string): boolean {
  if (!URL.canParse(address)) return false;
  const { protocol, hostname } = new URL(address);
  if (protocol !== "http:" && protocol !== "https:") return false;
  return THIS_COMPUTER.has(hostname) || /^127(\.\d+){3}$/.test(hostname);
}

/** The scheme, host and port of an address: who receives what is sent there. */
export function serverOf(address: string): string {
  const origin = URL.canParse(address) ? new URL(address).origin : "null";
  return origin === "null" ? address : origin;
}
