const http = require("http");
const net = require("net");
const fs = require("fs");
const path = require("path");
const analyzeHandler = require("./api/analyze");
const configHandler = require("./api/config");

// 로컬 Windows 환경에서 Node.js IPv6 자동 선택 지연 방지
if (typeof net.setDefaultAutoSelectFamily === "function") {
  net.setDefaultAutoSelectFamily(false);
}

const PORT = process.env.PORT || 3000;
const ENV_PATH = path.join(__dirname, ".env");
const ENV_LOCAL_PATH = path.join(__dirname, ".env.local");
const INDEX_PATH = path.join(__dirname, "index.html");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (value === "[SENSITIVE]") continue;

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(ENV_PATH);
loadEnvFile(ENV_LOCAL_PATH);

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error("요청 본문이 너무 큽니다."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("올바른 JSON 형식이 아닙니다."));
      }
    });
    req.on("error", reject);
  });
}

function createVercelRes(res) {
  let statusCode = 200;
  return {
    setHeader(name, value) {
      res.setHeader(name, value);
    },
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
    }
  };
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    fs.readFile(INDEX_PATH, "utf-8", (err, html) => {
      if (err) {
        res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: "index.html을 불러올 수 없습니다." }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    return;
  }

  if (req.url === "/api/config") {
    configHandler(req, createVercelRes(res));
    return;
  }

  if (req.url === "/api/analyze") {
    try {
      req.body = req.method === "POST" ? await readJsonBody(req) : {};
      await analyzeHandler(req, createVercelRes(res));
    } catch (error) {
      res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: error.message || "잘못된 요청입니다." }));
    }
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ error: "요청한 경로를 찾을 수 없습니다." }));
});

server.listen(PORT, () => {
  console.log(`로컬 개발 서버 실행 중: http://localhost:${PORT}`);
});
