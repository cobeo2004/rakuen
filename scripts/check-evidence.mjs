/**
 * Evidence gate. The filled section follows the sstack before/after block:
 * <!-- evidence --> ... <!-- /evidence --> with a screenshot or a real log.
 */

export function hasEvidenceNaLine(body) {
  return (body ?? "").split(/\r?\n/).some((line) => {
    return /^\s*(?:[-*]\s*)?(?:\[[ xX]\]\s*)?Evidence:\s*N\/A\s*[—–-]\s*\S+/i.test(line);
  });
}

export function evidenceBlock(body) {
  const start = (body ?? "").indexOf("<!-- evidence -->");
  const end = (body ?? "").indexOf("<!-- /evidence -->");
  if (start === -1 || end === -1 || end < start) return null;
  return body.slice(start + "<!-- evidence -->".length, end);
}

export function evaluateEvidence({ body = "", labels = [] }) {
  if (labels.includes("evidence:not-needed")) {
    return { ok: true, reason: "label evidence:not-needed" };
  }
  if (hasEvidenceNaLine(body)) {
    return { ok: true, reason: "body contains Evidence: N/A — <reason>" };
  }
  const block = evidenceBlock(body);
  if (block === null) {
    return { ok: false, reason: "missing <!-- evidence --> … <!-- /evidence --> section" };
  }
  const hasImage = /<img\s/i.test(block);
  const fences = [...block.matchAll(/```(?:[\w-]*\n)?([\s\S]*?)```/g)];
  const hasLog = fences.some((match) => (match[1] ?? "").trim().length >= 40);
  if (!hasImage && !hasLog) {
    return { ok: false, reason: "evidence section has no screenshot and no command output" };
  }
  return { ok: true, reason: "before/after evidence is present" };
}

export function formatEvidenceFailure(result) {
  return [
    "Evidence gate failed.",
    result.reason,
    "Add a before/after block inside <!-- evidence --> … <!-- /evidence -->:",
    "screenshots or a short recording for UI, command output or logs for backend and CLI.",
    "Override: label evidence:not-needed, or a body line `Evidence: N/A — <reason>`.",
  ].join("\n");
}
