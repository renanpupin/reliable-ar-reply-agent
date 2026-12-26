/**
 * Pre-approved reply templates.
 *
 * Some replies are too sensitive to let a model write, but too time-critical to
 * wait for a human. A dispute acknowledgement is the example: the customer
 * should hear back within minutes, but a single wrong word ("sorry for our
 * mistake", "we'll waive it") creates legal and financial exposure.
 *
 * Solution: a fixed text, reviewed once by legal/finance, with only safe
 * variables filled in by code. The model never touches it.
 */

import type { ProposedReply } from "../domain/types.ts";

export function buildPreApprovedDisputeAcknowledgement(invoiceNumber: string): ProposedReply {
  return {
    subject: `Re: ${invoiceNumber}`,
    authoredBy: "pre_approved_template",
    bodyText: [
      "Hi,",
      "",
      `Thank you for letting us know. We've recorded your dispute on invoice ${invoiceNumber} and paused payment reminders while our team reviews it.`,
      "We'll get back to you once the review is complete.",
    ].join("\n"),
    claims: [],
    attachmentFactIds: [],
  };
}
