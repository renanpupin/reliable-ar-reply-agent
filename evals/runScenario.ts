/**
 * Runs one evaluation scenario through the real pipeline (with the fictional
 * systems and the mock or deliberately wrong model) and collects everything a
 * scorer or the demo page needs to see.
 */

import type { AuditEvent } from "../src/ports/auditLog.ts";
import type { InboundEmail } from "../src/core/domain/types.ts";
import {
  FICTIONAL_CUSTOMER_ACCOUNT_ID,
  FICTIONAL_CUSTOMER_EMAIL,
} from "../src/adapters/fictional/fictionalAccountsReceivableSystems.ts";
import { MisbehavingLanguageModel } from "../src/adapters/languageModels/misbehavingLanguageModel.ts";
import type { PipelineResult } from "../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { handleInboundEmail } from "../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../src/composition/composeSystem.ts";
import type { EvalScenario } from "./evalScenarios.ts";

export interface ScenarioRun {
  readonly scenario: EvalScenario;
  readonly result: Extract<PipelineResult, { outcome: "processed" }>;
  readonly system: ReturnType<typeof composeFictionalSystem>;
  readonly messageId: string;
  readonly auditTrail: readonly AuditEvent[];
}

export async function runScenario(
  scenario: EvalScenario,
  options: { onAuditEvent?: (event: AuditEvent) => void } = {},
): Promise<ScenarioRun> {
  const system = composeFictionalSystem({
    ...(scenario.paymentLookupSequence
      ? { paymentLookupSequence: scenario.paymentLookupSequence }
      : {}),
    ...(scenario.modelMisbehaviour
      ? { languageModel: new MisbehavingLanguageModel(scenario.modelMisbehaviour) }
      : {}),
    ...(options.onAuditEvent ? { onAuditEvent: options.onAuditEvent } : {}),
  });

  const email: InboundEmail = {
    messageId: `${scenario.id}-email`,
    threadId: `${scenario.id}-thread`,
    customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
    senderAddress: FICTIONAL_CUSTOMER_EMAIL,
    subject: scenario.subject ?? "INV-1042",
    bodyText: scenario.customerMessage,
    receivedAt: new Date("2026-12-26T09:00:00Z"),
  };

  if (scenario.arrivesAfterANewerEmail) {
    // Setup step: a newer message in the same thread was already handled.
    await handleInboundEmail(
      {
        ...email,
        messageId: `${scenario.id}-newer-email`,
        receivedAt: new Date("2026-12-26T12:00:00Z"),
      },
      system.dependencies,
    );
    system.mailer.sentEmails.length = 0;
  }

  const result = await handleInboundEmail(email, system.dependencies);
  if (result.outcome !== "processed") throw new Error(`Scenario ${scenario.id} was not processed`);
  return {
    scenario,
    result,
    system,
    messageId: email.messageId,
    auditTrail: system.auditLog.eventsFor(email.messageId),
  };
}
