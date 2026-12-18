const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return Response.json({ error: "Use POST with a JSON assessment" }, {
      status: 405, headers: { ...corsHeaders, Allow: "POST, OPTIONS" },
    });
  }

  const { score, gaps } = (await req.json().catch(() => null)) ?? {};
  if (!Number.isFinite(score) || score < 0 || score > 100 ||
      !Array.isArray(gaps) || !gaps.length ||
      gaps.some(gap => typeof gap?.title !== "string" || !gap.title.trim())) {
    return Response.json({ error: "Expected a score and identified gaps" },
      { status: 400, headers: corsHeaders });
  }

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) {
    console.error("Missing Gemini configuration");
    return Response.json({ error: "Service unavailable" }, { status: 503, headers: corsHeaders });
  }

  const prompt = `
You are assisting with a prototype summer-camp safety assessment.

The application's deterministic rules have already calculated
the risk score and identified the safety gaps.

Do not recalculate the risk score.
Do not determine whether the camp is safe or unsafe.
Do not make legal or regulatory compliance determinations.

Risk score: ${score}/100

Identified safety gaps:
${JSON.stringify(gaps, null, 2)}

For each identified gap:
1. Give a short recommendation title.
2. Give a practical recommended action.
3. Briefly explain why the action is useful.

Keep the recommendations concise and easy for a camp administrator
to understand.
`;

  const models = ["gemini-3.8-flash", "gemini-3.1-flash-lite"];
  const body = JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] });

  // Retry transient failures once. Leave permanent errors to the app's standard guidance.
  for (const [attempt, model] of models.entries()) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    if (attempt) await new Promise(resolve => setTimeout(resolve, 750 + Math.random() * 500));
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal: AbortSignal.timeout(attempt ? 15000 : 10000),
      });
      if (!response.ok) {
        console.warn("Gemini HTTP status", model, response.status);
        await response.body?.cancel();
        if ([500, 502, 503, 504].includes(response.status)) continue;
        break;
      }

      const data = await response.json();
      const recommendations = data.candidates?.[0]?.content?.parts
        ?.filter((part: { thought?: boolean }) => !part.thought)
        .map((part: { text?: string }) => part.text)
        .join("").trim();
      if (recommendations) return Response.json({ recommendations }, { headers: corsHeaders });
      console.warn("Gemini returned no recommendation text");
      break;
    } catch (error) {
      console.warn("Gemini request failed", error instanceof Error ? error.name : "Unknown error");
    }
  }

  return Response.json({ error: "Unable to generate recommendations" },
    { status: 503, headers: corsHeaders });
});
