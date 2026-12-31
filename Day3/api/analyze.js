const { createClient } = require("redis");

const MODELS = ["gemini-3.5-flash-lite", "gemini-flash-latest"];
const GEMINI_TIMEOUT_MS = 25000;

function buildPrompt(diaryText) {
  return [
    "너는 심리 상담가야, 사용자가 작성한 일기 내용을 읽고, 사용자의 감정을 한단어 (예: 기쁨, 슬픔, 분노, 불안, 평온)로 요약해줘, 그리고 그 감정에 공감해주고, 따뜻한 응원의 메시지를 2~3문장으로 작성해줘, 답변 형식은 반드시 '감정:[요약된 감정] \\n\\n[응원 메시지]'와 같이 줄바꿈을 포함해서 보내줘",
    "",
    `일기 내용:\n${diaryText}`
  ].join("\n");
}

function parseBody(body) {
  if (!body) return {};
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch {
      return {};
    }
  }
  return body;
}

function createDiaryKey(now = new Date()) {
  const pad = (n, len = 2) => String(n).padStart(len, "0");
  const timestamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
    pad(now.getMilliseconds(), 3)
  ].join("");
  return `diary-${timestamp}`;
}

async function getRedisClient() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl || redisUrl === "[SENSITIVE]") {
    throw new Error("REDIS_URL 환경 변수가 설정되지 않았습니다.");
  }

  if (!globalThis.__redisClient) {
    const client = createClient({
      url: redisUrl,
      socket: {
        tls: redisUrl.startsWith("rediss://"),
        reconnectStrategy: (retries) => {
          if (retries > 3) {
            return new Error("Redis 재연결 시도 횟수를 초과했습니다.");
          }
          return Math.min(retries * 100, 3000);
        }
      }
    });

    client.on("error", (err) => {
      console.error("Redis Client Error:", err);
    });

    globalThis.__redisClient = client;
  }

  if (!globalThis.__redisClient.isOpen) {
    await globalThis.__redisClient.connect();
  }

  return globalThis.__redisClient;
}

async function saveDiaryToRedis(diaryText, reply) {
  const now = new Date();
  const key = createDiaryKey(now);
  const value = JSON.stringify({
    id: key,
    diary: diaryText,
    reply,
    createdAt: now.toISOString()
  });

  const client = await getRedisClient();
  await client.set(key, value);
  return key;
}

async function requestGemini(model, apiKey, prompt) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }]
    }),
    signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS)
  });

  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

/**
 * Vercel Serverless Function: POST /api/analyze
 * GEMINI_API_KEY와 REDIS_URL은 서버리스 환경 변수에서만 읽습니다.
 */
module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "POST 요청만 허용됩니다." });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (
    !apiKey ||
    apiKey === "[SENSITIVE]" ||
    apiKey === "여기에_발급받은_API_키를_입력하세요" ||
    apiKey === "your_gemini_api_key_here"
  ) {
    return res.status(500).json({
      error: "GEMINI_API_KEY 환경 변수가 설정되지 않았습니다. Vercel 프로젝트 환경 변수를 확인해 주세요."
    });
  }

  const body = parseBody(req.body);
  const diaryText = typeof body.text === "string" ? body.text.trim() : "";

  if (!diaryText) {
    return res.status(400).json({ error: "일기 내용을 먼저 입력해 주세요." });
  }

  try {
    const prompt = buildPrompt(diaryText);
    let lastErrorMessage = "Gemini API 호출 중 오류가 발생했습니다.";
    let reply = null;

    for (const model of MODELS) {
      const result = await requestGemini(model, apiKey, prompt);

      if (result.ok) {
        reply = result.data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
        if (reply) break;
        return res.status(502).json({ error: "AI 응답을 생성하지 못했습니다." });
      }

      lastErrorMessage = result.data?.error?.message || lastErrorMessage;
      if (result.status !== 503) {
        return res.status(result.status >= 400 ? result.status : 502).json({ error: lastErrorMessage });
      }
    }

    if (!reply) {
      return res.status(503).json({ error: lastErrorMessage });
    }

    let diaryId = null;
    let saved = false;
    let storageError = null;

    try {
      diaryId = await saveDiaryToRedis(diaryText, reply);
      saved = true;
    } catch (redisError) {
      console.error("Redis save failed:", redisError);
      storageError = redisError.message || "Redis 저장 중 오류가 발생했습니다.";
    }

    return res.status(200).json({
      id: diaryId,
      reply,
      saved,
      ...(storageError ? { storageError } : {})
    });
  } catch (error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return res.status(504).json({ error: "Gemini API 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요." });
    }
    return res.status(500).json({ error: error.message || "서버 오류가 발생했습니다." });
  }
};
