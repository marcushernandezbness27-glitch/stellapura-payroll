// One LogRoom instance per payroll run (named by payroll id). Holds live
// WebSocket connections for that run and broadcasts step-by-step progress —
// this is the Cloudflare-native replacement for the old custom WebSocket
// manager, and it survives Worker restarts since Durable Objects are
// independently addressable, persistent compute, not just a request-scoped class.
export class LogRoom {
  private sessions = new Set<WebSocket>();

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const client = pair[0];
      const server = pair[1];
      server.accept();
      this.sessions.add(server);
      server.addEventListener("close", () => this.sessions.delete(server));
      server.addEventListener("error", () => this.sessions.delete(server));
      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === "POST") {
      const message = await request.json();
      this.broadcast(message);
      return new Response("ok");
    }

    return new Response("Expected a WebSocket upgrade or POST broadcast", { status: 400 });
  }

  private broadcast(message: unknown): void {
    const data = JSON.stringify(message);
    for (const ws of this.sessions) {
      try {
        ws.send(data);
      } catch {
        this.sessions.delete(ws);
      }
    }
  }
}
