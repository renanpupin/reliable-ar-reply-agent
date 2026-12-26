/**
 * LLM decision observability: every model call is traced with its prompt
 * version and checks, and every decision records what the model proposed next
 * to what the rules decided.
 */

import { describe, expect, it } from "vitest";
import { handleInboundEmail } from "../../../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../../../src/composition/composeSystem.ts";
import {
  CORE_EMAIL_DISPUTE,
  CORE_EMAIL_INVOICE_REQUEST,
  ConfigurableTestLanguageModel,
  buildCustomerEmail,
} from "../../support/testFixtures.ts";

describe("LLM decision tracing", () => {
  it("records one trace per model call with prompt version, model and output checks", async () => {
    const system = composeFictionalSystem();
    const email = buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST);
    await handleInboundEmail(email, system.dependencies);

    const calls = system.decisionTracer.modelCalls.filter(
      (call) => call.correlationId === email.messageId,
    );
    expect(calls.map((call) => call.attributes["ar.model_call.purpose"])).toEqual([
      "classify_intent",
      "draft_reply",
    ]);
    expect(calls[0]?.attributes).toMatchObject({
      "gen_ai.operation.name": "chat",
      "gen_ai.request.model": "deterministic-keyword-model",
      "ar.prompt.id": "ar.classify_customer_intent",
      "ar.prompt.version": "v1",
      "ar.output.confidence": 0.95,
      "ar.output.schema_valid": true,
    });
    expect(calls[1]?.attributes["ar.guardrails.fired"]).toEqual([]);
  });

  it("records which guardrails fired when the model misbehaves", async () => {
    const model = new ConfigurableTestLanguageModel({
      draft: (_request, baseline) => ({
        ...baseline,
        bodyText: `${baseline.bodyText}\nWe can offer a 10% discount.`,
      }),
    });
    const system = composeFictionalSystem({ languageModel: model });
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST), system.dependencies);

    const draftCall = system.decisionTracer.modelCalls.find(
      (call) => call.attributes["ar.model_call.purpose"] === "draft_reply",
    );
    expect(draftCall?.attributes["ar.guardrails.fired"]).toContain(
      "output:offers_discount_or_waiver",
    );
  });

  it("measures how often the rules overrode the model's proposal", async () => {
    const system = composeFictionalSystem();
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_INVOICE_REQUEST), system.dependencies); // auto-sent
    await handleInboundEmail(buildCustomerEmail(CORE_EMAIL_DISPUTE), system.dependencies); // overridden

    const [invoiceDecision, disputeDecision] = system.decisionTracer.decisions;
    expect(invoiceDecision).toMatchObject({ engineRoute: "auto_send", rulesOverrodeModel: false });
    expect(disputeDecision).toMatchObject({
      engineRoute: "draft_for_human_review",
      rulesOverrodeModel: true,
    });
    expect(system.decisionTracer.ruleOverrideRate()).toBe(0.5);
  });
});
