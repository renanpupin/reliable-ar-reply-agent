import type { LanguageModel, ReplyDraftRequest } from "../../ports/languageModel.ts";
import type { CustomerIntent, IntentProposal, ProposedReply } from "../../core/domain/types.ts";
import { findFact } from "../../core/evidence/evidenceBundle.ts";

/**
 * Deterministic stand-in for an LLM. Keyword rules for intent, templates for
 * drafts. Good enough to exercise every path of the pipeline.
 */
export class FakeLanguageModel implements LanguageModel {
  readonly providerName = "fake";
  readonly modelName = "deterministic-keyword-model";

  proposeIntent(customerMessage: string): Promise<IntentProposal> {
    const text = customerMessage.toLowerCase();
    const detected: CustomerIntent[] = [];

    if (/dispute|haven't received|have not received|never received|not delivered/.test(text)) {
      detected.push("dispute_invoice");
    }
    if (/discount|waive|reduce the amount|cheaper/.test(text)) {
      detected.push("request_discount_or_waiver");
    }
    if (/tried to pay|paid|payment|went through/.test(text)) {
      detected.push("ask_payment_confirmation");
    }
    if (/send me the invoice|copy of the invoice|what it's for|what is it for|explain/.test(text)) {
      detected.push("request_invoice_copy_and_explanation");
    }

    const [primaryIntent, ...secondaryIntents] = detected;
    if (primaryIntent === undefined) {
      return Promise.resolve({
        primaryIntent: "unknown_or_other",
        confidence: 0.35,
        secondaryIntents: [],
        reasoningSummary: "No known intent pattern matched.",
      });
    }
    return Promise.resolve({
      primaryIntent,
      confidence: detected.length === 1 ? 0.95 : 0.8,
      secondaryIntents,
      reasoningSummary: `Detected intents: ${detected.join(", ")}.`,
    });
  }

  proposeReplyDraft(request: ReplyDraftRequest): Promise<ProposedReply> {
    const { evidence, invoiceNumber } = request;
    const amount = findFact(evidence, "invoice_amount");
    const description = findFact(evidence, "invoice_description");
    const balance = findFact(evidence, "invoice_unpaid_balance");
    const pdf = findFact(evidence, "invoice_pdf_available");
    const payment = findFact(evidence, "payment_status");
    const subject = `Re: ${invoiceNumber}`;

    switch (request.responseKind) {
      case "invoice_copy_with_factual_explanation":
        return Promise.resolve({
          subject,
          authoredBy: "language_model",
          bodyText: [
            "Hi,",
            "",
            `Please find attached invoice ${invoiceNumber}.`,
            `It is for ${description?.value ?? "[missing]"}, for a total of ${amount?.value ?? "[missing]"}.`,
            `The current unpaid balance is ${balance?.value ?? "[missing]"}.`,
            "",
            "Let us know if you have any questions.",
          ].join("\n"),
          claims: [
            { sentence: `It is for ${description?.value}`, citedFactIds: idsOf(description) },
            { sentence: `a total of ${amount?.value}`, citedFactIds: idsOf(amount) },
            { sentence: `unpaid balance is ${balance?.value}`, citedFactIds: idsOf(balance) },
          ],
          attachmentFactIds: idsOf(pdf),
        });

      case "payment_confirmed_thank_you":
        return Promise.resolve({
          subject,
          authoredBy: "language_model",
          bodyText: [
            "Hi,",
            "",
            `Thank you. We have received your payment for invoice ${invoiceNumber}, and no further reminders will be sent.`,
          ].join("\n"),
          claims: [{ sentence: "We have received your payment", citedFactIds: idsOf(payment) }],
          attachmentFactIds: [],
        });

      case "payment_pending_request_proof_of_payment":
        return Promise.resolve({
          subject,
          authoredBy: "language_model",
          bodyText: [
            "Hi,",
            "",
            `Thanks for letting us know. We can't confirm the payment for invoice ${invoiceNumber} yet.`,
            "Could you reply with the payment receipt or the transaction reference? We'll check it and confirm as soon as we can.",
          ].join("\n"),
          claims: [{ sentence: "We can't confirm the payment yet", citedFactIds: idsOf(payment) }],
          attachmentFactIds: [],
        });

      // Drafts below are never auto-sent: policy routes them to a reviewer, who
      // edits them with the evidence summary in front of them.
      case "draft_for_reviewer_dispute_resolution":
        return Promise.resolve({
          subject,
          authoredBy: "language_model",
          bodyText: [
            "Hi,",
            "",
            `Thank you for your patience while we review your dispute on invoice ${invoiceNumber}, which covers ${description?.value ?? "the listed services"}.`,
            "To help us resolve it quickly, could you share when you expected the service to start and any contact or ticket related to it?",
          ].join("\n"),
          claims: [
            { sentence: `which covers ${description?.value}`, citedFactIds: idsOf(description) },
          ],
          attachmentFactIds: [],
        });

      case "draft_for_reviewer_payment_discrepancy":
        return Promise.resolve({
          subject,
          authoredBy: "language_model",
          bodyText: [
            "Hi,",
            "",
            `Thanks for following up on the payment for invoice ${invoiceNumber}. Our team is checking it with our payment provider.`,
            "If you have the payment receipt or the transaction reference, please send it and we'll match it right away.",
          ].join("\n"),
          claims: [],
          attachmentFactIds: [],
        });

      case "draft_for_reviewer_discount_request":
      case "draft_for_reviewer_general":
        return Promise.resolve({
          subject,
          authoredBy: "language_model",
          bodyText: [
            "Hi,",
            "",
            `Thank you for your message about invoice ${invoiceNumber}. We've passed it to our team and will get back to you shortly.`,
          ].join("\n"),
          claims: [],
          attachmentFactIds: [],
        });

      case "pre_approved_dispute_acknowledgement":
        // Never asked of the model: this response is a fixed, legally reviewed template.
        throw new Error(
          "Dispute acknowledgements come from pre-approved templates, not the model.",
        );
    }
  }
}

function idsOf(fact: { factId: string } | undefined): string[] {
  return fact ? [fact.factId] : [];
}
