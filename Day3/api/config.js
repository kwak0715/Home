/**
 * Vercel Serverless Function: GET /api/config
 * 프론트엔드 Supabase 클라이언트 초기화에 필요한 공개 설정(URL, Anon Key)을 반환합니다.
 */
module.exports = function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "GET 요청만 허용됩니다." });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const supabaseAnonKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    "";

  if (
    !supabaseUrl ||
    !supabaseAnonKey ||
    supabaseUrl === "[SENSITIVE]" ||
    supabaseAnonKey === "[SENSITIVE]"
  ) {
    return res.status(500).json({
      error: "Supabase 환경 변수(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY)가 설정되지 않았습니다."
    });
  }

  return res.status(200).json({ supabaseUrl, supabaseAnonKey });
};
