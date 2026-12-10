import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const WEB_PORT = 5173;
const API_PORT = 3000;
const page = new URL("./index.html", import.meta.url);
const users = [];

const send = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
  });
  res.end(JSON.stringify(body));
};

createServer(async (req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(await readFile(page));
}).listen(WEB_PORT, () => process.stdout.write(`web  http://localhost:${WEB_PORT}\n`));

createServer((req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, {});
  if (req.url === "/api/health") return send(res, 200, { status: "ok", users: users.length });
  if (req.url === "/api/stats") return send(res, 500, { error: "stats_unavailable" });
  if (req.url === "/api/users" && req.method === "POST") {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const { email } = JSON.parse(raw || "{}");
      if (!email?.includes("@")) return send(res, 400, { error: "invalid_email" });
      users.push(email);
      return send(res, 201, { email, id: users.length });
    });
    return undefined;
  }
  return send(res, 404, { error: "not_found" });
}).listen(API_PORT, () => process.stdout.write(`api  http://localhost:${API_PORT}\n`));
