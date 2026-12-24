export function compileRefundNote(body: string, requiresSavedDraft: boolean) {
  let result: unknown;
  try { result = JSON.parse(body); } catch { throw new Error("invalid_bankr_compile_result"); }
  if (!result || typeof result !== "object" || !("shouldSave" in result) || typeof result.shouldSave !== "boolean") {
    throw new Error("invalid_bankr_compile_result");
  }
  if (!result.shouldSave) return "Skill compile did not produce an eligible private draft.";
  const draft = "experience" in result ? result.experience : undefined;
  if (!draft || typeof draft !== "object") return "Skill compile returned no private draft.";
  if (requiresSavedDraft && (!("id" in draft) || typeof draft.id !== "string" || !/^exp_[a-f0-9]{24}$/.test(draft.id)
    || !("visibility" in draft) || draft.visibility !== "private")) return "Skill compile did not save a private draft.";
  return undefined;
}
