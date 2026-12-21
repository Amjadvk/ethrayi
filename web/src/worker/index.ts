import { Hono } from "hono";
import { api } from "./api";
import { auth } from "./auth";
import { mcp } from "./mcp";
import { passkeys } from "./passkeys";
import type { AppEnv } from "./env";

const app = new Hono<AppEnv>();

app.route("/auth/passkey", passkeys);
app.route("/auth", auth);
app.route("/api", api);
// Ethrayi as a ChatGPT plugin: add https://<host>/mcp under ChatGPT → Plugins → Add custom MCP server.
app.route("/mcp", mcp);
// Everything else is the single-page app, served from static assets.
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default app;
