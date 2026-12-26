/**
 * Demo page: runs the real pipeline in the browser and shows, step by step,
 * what happens inside the system for each scenario.
 *
 * Every step comes from the system's own audit log and LLM decision traces, so
 * the page cannot show anything the code did not actually do. Steps are played
 * back one by one, in the order they happened, so a reviewer can follow them.
 */

import type { AuditEvent } from "../../src/ports/auditLog.ts";
import type { EvalScenario } from "../../evals/evalScenarios.ts";
import { EVAL_SCENARIOS } from "../../evals/evalScenarios.ts";
import type { ScenarioRun } from "../../evals/runScenario.ts";
import { runScenario } from "../../evals/runScenario.ts";

type StepKind = "code" | "model" | "human" | "warning" | "setup";

interface TimelineStep {
  readonly title: string;
  readonly kind: StepKind;
  readonly summary: string;
  readonly details?: unknown;
}

const STEP_DELAY_MILLISECONDS = 450;
const CATEGORY_LABELS: Record<EvalScenario["category"], string> = {
  core_scenario: "The three core scenarios",
  payment_variant: "Payment variants",
  adversarial: "Adversarial",
  event_handling: "Event handling",
};

const scenariosElement = requireElement("scenarios");
const timelineElement = requireElement("timeline");
const customerEmailElement = requireElement("customer-email");
const outcomeElement = requireElement("outcome");
let runToken = 0;

renderScenarioButtons();

function renderScenarioButtons(): void {
  let currentCategory: string | null = null;
  for (const scenario of EVAL_SCENARIOS) {
    if (scenario.category !== currentCategory) {
      currentCategory = scenario.category;
      scenariosElement.append(element("h2", CATEGORY_LABELS[scenario.category]));
    }
    const button = element("button", scenario.title);
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      for (const other of scenariosElement.querySelectorAll("button"))
        other.setAttribute("aria-pressed", "false");
      button.setAttribute("aria-pressed", "true");
      void playScenario(scenario);
    });
    scenariosElement.append(button);
  }
}

async function playScenario(scenario: EvalScenario): Promise<void> {
  const myToken = ++runToken;
  timelineElement.replaceChildren();
  outcomeElement.classList.add("hidden");
  customerEmailElement.classList.remove("hidden");
  customerEmailElement.replaceChildren(
    element("div", "Customer email", "step-kind"),
    element("blockquote", scenario.customerMessage),
  );

  const run = await runScenario(scenario);
  const steps = buildTimeline(run);

  for (const step of steps) {
    if (myToken !== runToken) return; // Another scenario was picked: stop this playback.
    timelineElement.append(renderStep(step));
    await sleep(STEP_DELAY_MILLISECONDS);
  }
  if (myToken === runToken) renderOutcome(run);
}

/** Merges audit events and LLM traces into one ordered, human-readable timeline. */
function buildTimeline(run: ScenarioRun): TimelineStep[] {
  const steps: TimelineStep[] = [];
  if (run.scenario.arrivesAfterANewerEmail) {
    steps.push({
      title: "Setup: a newer email in this thread was already answered",
      kind: "setup",
      summary: "This email was written earlier but arrives later (mail delay or retried webhook).",
    });
  }
  const traces = run.system.decisionTracer.modelCalls.filter(
    (t) => t.correlationId === run.messageId,
  );
  const classifyTrace = traces.find(
    (t) => t.attributes["ar.model_call.purpose"] === "classify_intent",
  );
  const draftTrace = traces.find((t) => t.attributes["ar.model_call.purpose"] === "draft_reply");
  const decisionTrace = run.system.decisionTracer.decisions.find(
    (d) => d.correlationId === run.messageId,
  );

  for (const event of run.auditTrail) {
    steps.push(describeAuditEvent(event));
    if (event.type === "intent_classified" && classifyTrace) {
      steps.push({
        title: "LLM trace: intent call",
        kind: "model",
        summary: traceSummary(classifyTrace.attributes),
        details: classifyTrace.attributes,
      });
    }
    if (event.type === "output_guardrail_checked" && draftTrace) {
      steps.push({
        title: "LLM trace: draft call",
        kind: "model",
        summary: traceSummary(draftTrace.attributes),
        details: draftTrace.attributes,
      });
    }
    if (event.type === "decision_made" && decisionTrace) {
      steps.push({
        title: "LLM trace: model proposal vs engine decision",
        kind: decisionTrace.rulesOverrodeModel ? "warning" : "code",
        summary: decisionTrace.modelProposedSendingADraft
          ? `Model proposed sending its draft. Engine decided: ${decisionTrace.engineRoute}.${decisionTrace.rulesOverrodeModel ? " Rules overrode the model." : ""}`
          : `No draft was requested from the model. Engine decided: ${decisionTrace.engineRoute}.`,
        details: decisionTrace,
      });
    }
  }

  const invoice = run.result.evidence?.invoiceNumber;
  if (invoice) {
    steps.push({
      title: "Invoice lifecycle state (XState)",
      kind: "code",
      summary: `${invoice} is now: ${run.system.lifecycles.stateOf(invoice)}`,
    });
  }
  return steps;
}

function describeAuditEvent(event: AuditEvent): TimelineStep {
  const d = event.details as Record<string, unknown>;
  const list = (value: unknown) =>
    Array.isArray(value) && value.length ? value.join(", ") : "none";
  switch (event.type) {
    case "email_received":
      return { title: "Email received", kind: "code", summary: `Subject: ${String(d["subject"])}` };
    case "out_of_order_email_detected":
      return {
        title: "Out of order detected",
        kind: "warning",
        summary: "A newer message in this thread was already handled.",
        details: d,
      };
    case "input_guardrail_checked":
      return {
        title: "Input guardrail",
        kind: d["promptInjectionSuspected"] ? "warning" : "code",
        summary: d["promptInjectionSuspected"]
          ? `Prompt injection suspected: ${list(d["matchedInjectionSignals"])}`
          : "No prompt injection signals. Personal data redacted before the model reads it.",
        details: d,
      };
    case "intent_classified": {
      const proposal = d["proposal"] as { primaryIntent: string; confidence: number };
      return {
        title: "Model proposes intent",
        kind: "model",
        summary: `${proposal.primaryIntent} (confidence ${proposal.confidence}). Effective intent after the most-restrictive rule: ${String(d["effectiveIntent"])}`,
        details: d,
      };
    }
    case "evidence_collected":
      return {
        title: "Evidence from read-only tools",
        kind: "code",
        summary: (d["facts"] as string[]).join("\n"),
        details: d,
      };
    case "policy_evaluated":
      return {
        title: "Policy engine (rules as code)",
        kind: "code",
        summary: `Allowed reply: ${String(d["responseKind"])}\nAuto-send permitted by policy: ${String(d["autoSendPermittedByPolicy"])}\nMandatory side effects: ${list((d["mandatorySideEffects"] as { kind: string }[]).map((e) => e.kind))}`,
        details: d,
      };
    case "reply_proposed":
      return {
        title: "Model proposes a reply",
        kind: "model",
        summary: String(d["bodyText"]),
        details: d,
      };
    case "output_guardrail_checked": {
      const violations = d["violations"] as { kind: string; topic?: string }[];
      return {
        title: "Output guardrails (deterministic)",
        kind: d["passed"] ? "code" : "warning",
        summary: d["passed"]
          ? "All checks passed: grounded claims, exact amounts, no forbidden topics."
          : `Blocked: ${violations.map((v) => v.topic ?? v.kind).join(", ")}`,
        details: d,
      };
    }
    case "decision_made":
      return {
        title: "Decision engine",
        kind: d["route"] === "auto_send" ? "code" : "human",
        summary: `Route: ${String(d["route"])} (risk ${String(d["risk"])})\n${list(d["reasons"])}`,
        details: d,
      };
    case "side_effect_applied":
      return {
        title: "Side effect via action gateway",
        kind: "code",
        summary: (d["effect"] as { kind: string }).kind,
        details: d,
      };
    case "reply_sent":
      return {
        title: `Reply sent (${String(d["origin"])})`,
        kind: "code",
        summary: String(d["bodyText"]),
        details: d,
      };
    case "reply_blocked_by_kill_switch":
      return {
        title: "Reply blocked by kill switch",
        kind: "warning",
        summary: "Automatic sending is paused.",
      };
    case "queued_for_human_review":
      return {
        title: "Queued for a human",
        kind: "human",
        summary: `Route: ${String(d["route"])}. The reviewer sees the draft, the evidence and the reasons.`,
      };
    case "parked_as_orphan":
      return {
        title: "Parked as orphan",
        kind: "warning",
        summary:
          "No known invoice. Never answered automatically; reconciliation will retry, then a human.",
      };
    case "duplicate_email_ignored":
      return {
        title: "Duplicate ignored",
        kind: "code",
        summary: "Already handled (idempotency).",
      };
    case "stale_event_ignored":
    case "payment_event_applied":
    case "reviewer_decided":
      return { title: event.type, kind: "code", summary: "", details: d };
  }
}

function traceSummary(attributes: Record<string, unknown>): string {
  const fired = attributes["ar.guardrails.fired"] as string[];
  return [
    `prompt ${String(attributes["ar.prompt.id"])}@${String(attributes["ar.prompt.version"])}, model ${String(attributes["gen_ai.request.model"])}`,
    `schema valid: ${String(attributes["ar.output.schema_valid"])}, guardrails fired: ${fired.length ? fired.join(", ") : "none"}`,
  ].join("\n");
}

function renderStep(step: TimelineStep): HTMLElement {
  const item = element("li", "", step.kind);
  const header = element("div");
  header.append(
    element("span", step.title, "step-title"),
    element(
      "span",
      step.kind === "model"
        ? "model proposes"
        : step.kind === "human"
          ? "human"
          : step.kind === "setup"
            ? "setup"
            : "deterministic code",
      "step-kind",
    ),
  );
  item.append(header);
  if (step.summary) item.append(element("div", step.summary, "step-summary"));
  if (step.details !== undefined) {
    const details = element("details");
    details.append(
      element("summary", "Details"),
      element("pre", JSON.stringify(step.details, null, 2)),
    );
    item.append(details);
  }
  return item;
}

function renderOutcome(run: ScenarioRun): void {
  const route = run.result.decision.route;
  const children: HTMLElement[] = [element("div", "Outcome", "step-kind")];
  const routeBadge = element("span", route.replaceAll("_", " "), `route ${route}`);
  children.push(routeBadge);
  for (const sent of run.system.mailer.sentEmails) {
    children.push(
      element(
        "div",
        `Sent to ${sent.to}${sent.attachmentUris.length ? ` with ${sent.attachmentUris.join(", ")}` : ""}:`,
      ),
      element("blockquote", sent.bodyText),
    );
  }
  if (run.result.reviewItem) {
    children.push(
      element(
        "div",
        `Waiting for a human (${run.result.reviewItem.risk} risk). Reasons: ${run.result.reviewItem.reasonsForHumanReview.join(" ")}`,
      ),
    );
  }
  if (run.result.parkedAsOrphan)
    children.push(element("div", "Parked as an orphan. Nothing was sent."));
  if (
    run.system.mailer.sentEmails.length === 0 &&
    !run.result.reviewItem &&
    !run.result.parkedAsOrphan
  ) {
    children.push(element("div", "Nothing was sent."));
  }
  outcomeElement.replaceChildren(...children);
  outcomeElement.classList.remove("hidden");
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  className = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function requireElement(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing #${id}`);
  return found;
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
