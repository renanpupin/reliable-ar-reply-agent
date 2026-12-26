/**
 * Demo: runs the three core scenario emails through the full pipeline and
 * prints, for each one, the decision, the reasons, the side effects and what
 * was (or was not) sent.
 *
 *   npm run demo
 */

import type { InboundEmail } from "../../src/core/domain/types.ts";
import {
  FICTIONAL_CUSTOMER_ACCOUNT_ID,
  FICTIONAL_CUSTOMER_EMAIL,
} from "../../src/adapters/fictional/fictionalAccountsReceivableSystems.ts";
import { handleInboundEmail } from "../../src/application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { composeFictionalSystem } from "../../src/composition/composeSystem.ts";

const CORE_SCENARIO_EMAILS: readonly { title: string; body: string }[] = [
  {
    title: "1. Invoice copy and explanation",
    body: "Could you send me the invoice and explain what it's for?",
  },
  {
    title: "2. Dispute: service not received",
    body: "I haven't received the service, so I dispute this invoice.",
  },
  {
    title: "3. Payment confirmation (provider returns UNKNOWN)",
    body: "I tried to pay it. Can you confirm that it went through?",
  },
];

for (const [index, { title, body }] of CORE_SCENARIO_EMAILS.entries()) {
  // Each email is considered independently, by design: a fresh system per case.
  const system = composeFictionalSystem();
  const email: InboundEmail = {
    messageId: `demo-message-${index + 1}`,
    threadId: `demo-thread-${index + 1}`,
    customerAccountId: FICTIONAL_CUSTOMER_ACCOUNT_ID,
    senderAddress: FICTIONAL_CUSTOMER_EMAIL,
    subject: "INV-1042",
    bodyText: body,
    receivedAt: new Date("2026-12-26T12:00:00Z"),
  };

  const result = await handleInboundEmail(email, system.dependencies);
  if (result.outcome !== "processed") continue;

  console.log(`\n=== ${title} ===`);
  console.log(`Customer: "${body}"`);
  console.log(
    `Intent:   ${result.classifiedIntent.effectiveIntent} (confidence ${result.classifiedIntent.proposal.confidence})`,
  );
  console.log(`Route:    ${result.decision.route}   Risk: ${result.decision.risk}`);
  console.log(`Reasons:  ${result.decision.reasons.join(" | ")}`);
  console.log(
    `Side effects: ${result.decision.sideEffectsToApply.map((e) => e.kind).join(", ") || "none"}`,
  );
  for (const sent of system.mailer.sentEmails) {
    console.log(
      `--- Sent to ${sent.to}${sent.attachmentUris.length ? ` (attachments: ${sent.attachmentUris.join(", ")})` : ""}\n${sent.bodyText}`,
    );
  }
  if (result.reviewItem) {
    console.log(
      `--- Queued for human review (${result.reviewItem.route}). Draft:\n${result.reviewItem.draft?.bodyText ?? "(none)"}`,
    );
  }
}
