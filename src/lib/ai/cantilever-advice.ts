import { generateText } from "ai";
import { extractByokFromRequest, resolveModelForRole } from "./model-router";
import { parseProposal, type Design, type Report } from "../design/cantilever";

async function ask(req: Request, prompt: string) {
  const { model } = resolveModelForRole("cad_author", extractByokFromRequest(req));
  const result = await generateText({
    model,
    prompt,
    temperature: 0,
    maxOutputTokens: 512,
    maxRetries: 0,
    abortSignal: AbortSignal.any([req.signal, AbortSignal.timeout(45000)]),
  });
  return result.text;
}

export async function propose(req: Request, d: Design, prompt: string) {
  return parseProposal(d, await ask(req, prompt));
}

export async function interpret(req: Request, r: Report) {
  const answer = await ask(
    req,
    [
      "Review a preliminary static single-solid FEM screening of a cantilever in N, mm, MPa. Summarize the governing limit, the difference between nominal and mesh results, and one verification to perform next in 60 words. Never certify a design or recommend manufacture. No additional facts.",
      JSON.stringify({
        input: r.input,
        status: r.status,
        baseline: r.baseline,
        suggestion: r.suggestion,
        selected: r.selected,
        attempted: r.candidates.filter((c) => c.checks.length).slice(-6),
      }),
    ].join("\n"),
  );
  if (!answer.trim()) throw Error("Empty review");
  return answer.trim().slice(0, 1200);
}
