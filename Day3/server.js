const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const ENV_PATH = path.join(__dirname, ".env");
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

    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(ENV_PATH);

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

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

async function callGemini(diaryText) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "여기에_발급받은_API_키를_입력하세요" || apiKey === "your_gemini_api_key_here") {
    throw new Error("GEMINI_API_KEY 환경 변수가 설정되지 않았습니다. Day3/.env 파일을 확인해 주세요.");
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = [
    "너는 심리 상담가야, 사용자가 작성한 일기 내용을 읽고, 사용자의 감정을 한단어 (예: 기쁨, 슬픔, 분노, 불안, 평온)로 요약해줘, 그리고 그 감정에 공감해주고, 따뜻한 응원의 메시지를 2~3문장으로 작성해줘, 답변 형식은 반드시 '감정:[요약된 감정] \\n\\n[응원 메시지]'와 같이 줄바꿈을 포함해서 보내줘",
    "",
    `일기 내용:\n${diaryText}`
  ].join("\n");

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }]
    })
  });

  const data = await response.json();
  if (!response.ok) {
    const message = data?.error?.message || "Gemini API 호출 중 오류가 발생했습니다.";
    throw new Error(message);
  }

  const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
  if (!reply) {
    throw new Error("AI 응답을 생성하지 못했습니다.");
  }

  return reply;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
    fs.readFile(INDEX_PATH, "utf-8", (err, html) => {
      if (err) {
        sendJson(res, 500, { error: "index.html을 불러올 수 없습니다." });
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    });
    return;
  }

  if (req.method === "POST" && req.url === "/api/analyze") {
    try {
      const body = await readJsonBody(req);
      const diaryText = typeof body.text === "string" ? body.text.trim() : "";

      if (!diaryText) {
        sendJson(res, 400, { error: "일기 내용을 먼저 입력해 주세요." });
        return;
      }

      const reply = await callGemini(diaryText);
      sendJson(res, 200, { reply });
    } catch (error) {
      sendJson(res, 500, { error: error.message || "서버 오류가 발생했습니다." });
    }
    return;
  }

  sendJson(res, 404, { error: "요청한 경로를 찾을 수 없습니다." });
});

server.listen(PORT, () => {
  console.log(`AI 감정 일기 서버 실행 중: http://localhost:${PORT}`);
});
