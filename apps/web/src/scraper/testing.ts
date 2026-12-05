import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

// A stand-in for a site on this machine, and a clock the tests move, so no test waits or goes out.

type Route = (response: ServerResponse, request: IncomingMessage) => void;

export const reply =
  (status: number, body = "", headers: Record<string, string> = {}): Route =>
  (response) => {
    response.writeHead(status, headers).end(body);
  };

/** Answers each path from `routes`; a list is used one answer at a time, its last one repeating. */
export async function fakeSite(routes: Record<string, Route | Route[]>) {
  const asked: { path: string; agent: string | undefined }[] = [];
  const server = createServer((request, response) => {
    const path = request.url ?? "/";
    const seen = asked.filter((one) => one.path === path).length;
    asked.push({ path, agent: request.headers["user-agent"] });
    const route = [routes[path] ?? reply(404)].flat();
    (route[Math.min(seen, route.length - 1)] as Route)(response, request);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    paths: () => asked.map((one) => one.path),
    close: () => {
      server.closeAllConnections();
      return new Promise((done) => server.close(done));
    },
  };
}

/** Starts at noon here, so the calendar day is the same in every time zone. */
export function fakeClock(start = Date.parse("2027-03-10T12:00:00")) {
  let time = start;
  const waits: number[] = [];
  return {
    waits,
    now: () => time,
    pause: async (ms: number) => {
      waits.push(ms);
      time += ms;
    },
    advance: (ms: number) => {
      time += ms;
    },
  };
}
