/**
 * Systems the action gateway writes to. Only the action gateway holds these;
 * the agent never sees them.
 */

export interface OutboundMailer {
  send(params: {
    to: string;
    subject: string;
    bodyText: string;
    attachmentUris: readonly string[];
  }): Promise<void>;
}

export interface DisputeCaseSystem {
  openCase(params: {
    invoiceNumber: string;
    summary: string;
    sourceMessageId: string;
  }): Promise<string>;
}
