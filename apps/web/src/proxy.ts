import { type NextRequest, NextResponse } from "next/server";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Host header without its port. IPv6 literals keep their brackets. */
function hostname(host: string): string {
  const value = host.trim().toLowerCase();
  if (value.startsWith("[")) return value.slice(0, value.indexOf("]") + 1);
  return value.split(":")[0] ?? "";
}

/**
 * Rejects requests whose Host is not a local name (ADR 0003). A DNS-rebinding page sends its own
 * domain as Host, so it never matches. Skipped only when DEMO_MODE is exactly "1": any other
 * value (a typo like "true") keeps the check on.
 */
export function proxy(request: NextRequest) {
  if (process.env.DEMO_MODE === "1") return NextResponse.next();
  if (LOCAL_HOSTS.has(hostname(request.headers.get("host") ?? ""))) return NextResponse.next();
  return new NextResponse("Forbidden", { status: 403 });
}
