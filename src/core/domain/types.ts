/**
 * Domain vocabulary shared by every module.
 *
 * Every step of the pipeline receives and returns one of these types, so a
 * reviewer can follow the data from the inbound email to the final action
 * without guessing what an object contains.
 *
 * We use string-literal unions instead of enums so the code runs directly on
 * Node (type stripping) and so `switch` statements can be checked for
 * exhaustiveness by the compiler and the linter.
 */

// ---------------------------------------------------------------------------
// Inbound email and conversation thread
// ---------------------------------------------------------------------------

/** A customer email exactly as it arrived from the mail provider. */
export interface InboundEmail {
  /** Unique id from the mail provider. The idempotency key for everything we do. */
  readonly messageId: string;
  /** Conversation id, so we remember what was already said in earlier turns. */
  readonly threadId: string;
  readonly customerAccountId: string;
  readonly senderAddress: string;
  readonly subject: string;
  readonly bodyText: string;
  readonly receivedAt: Date;
}

/**
 * The email after ingestion: quoted history removed, personal data redacted,
 * invoice reference resolved. This is the only version a language model sees.
 */
export interface NormalizedEmail {
  readonly original: InboundEmail;
  readonly bodyForLanguageModel: string;
  readonly referencedInvoiceNumber: string | null;
  readonly redactedPersonalDataKinds: readonly PersonalDataKind[];
}

export type PersonalDataKind = "payment_card_number" | "bank_account_number" | "phone_number";

/** What we remember about a conversation between turns. */
export interface ConversationThreadState {
  readonly threadId: string;
  readonly invoiceNumber: string | null;
  /** How many times this customer already asked us to confirm a payment. */
  readonly previousPaymentConfirmationRequests: number;
  readonly disputeCaseOpen: boolean;
  readonly processedMessageIds: readonly string[];
  /**
   * When the newest customer message we already handled was received. An email
   * older than this arrived OUT OF ORDER (mail delays, retried webhooks) and must
   * not be answered as if it were the latest word in the conversation.
   */
  readonly latestHandledMessageReceivedAt: Date | null;
}

// ---------------------------------------------------------------------------
// Intent: what the customer wants. PROPOSED by the model, never trusted blindly.
// ---------------------------------------------------------------------------

export type CustomerIntent =
  | "request_invoice_copy_and_explanation"
  | "dispute_invoice"
  | "ask_payment_confirmation"
  | "request_discount_or_waiver"
  | "unknown_or_other";

export interface IntentProposal {
  readonly primaryIntent: CustomerIntent;
  /** 0.0 to 1.0, as reported by the classifier. Compared against per-intent thresholds. */
  readonly confidence: number;
  /** An email can hide a second intent, e.g. "send me the invoice, I never got the service". */
  readonly secondaryIntents: readonly CustomerIntent[];
  /** One sentence the reviewer and the audit log can read. */
  readonly reasoningSummary: string;
}

// ---------------------------------------------------------------------------
// Systems of record (read-only views)
// ---------------------------------------------------------------------------

export interface ErpInvoiceRecord {
  readonly invoiceNumber: string;
  readonly customerAccountId: string;
  readonly amountInCents: number;
  readonly currency: "USD";
  readonly lineItemDescription: string;
  readonly unpaidBalanceInCents: number;
  readonly dueDate: string; // ISO date
}

export interface InvoiceDocument {
  readonly invoiceNumber: string;
  readonly fileName: string;
  readonly documentStoreUri: string;
}

export type ServiceDeliveryEvidence =
  | { readonly kind: "delivery_confirmed"; readonly confirmedOn: string; readonly ticketId: string }
  | { readonly kind: "no_delivery_evidence_found" };

export type PaymentLookupResult =
  | {
      readonly status: "confirmed_settled";
      readonly amountInCents: number;
      readonly settledOn: string;
    }
  | { readonly status: "confirmed_amount_mismatch"; readonly amountInCents: number }
  | { readonly status: "not_found" }
  /** The provider could not tell: pending, timeout, outage. Never treat as paid OR unpaid. */
  | { readonly status: "unknown"; readonly providerMessage: string };

export type PaymentLookupStatus = PaymentLookupResult["status"];

// ---------------------------------------------------------------------------
// Decision routes: the only three ways an email can leave the pipeline.
// ---------------------------------------------------------------------------

export type DecisionRoute =
  /** Safe to send without a human, because every rule and guardrail passed. */
  | "auto_send"
  /** A human approves, edits or rejects the drafted reply. */
  | "draft_for_human_review"
  /** Something is wrong or unusual; a specialist must look before anything is drafted. */
  | "escalate";

export type RiskLevel = "low" | "medium" | "high";

// ---------------------------------------------------------------------------
// Side effects. Every one of them goes through the single action layer.
// ---------------------------------------------------------------------------

export type SideEffect =
  | { readonly kind: "pause_reminders_while_dispute_open"; readonly invoiceNumber: string }
  | {
      readonly kind: "hold_reminders_for_days";
      readonly invoiceNumber: string;
      readonly days: number;
      readonly reason: string;
    }
  | { readonly kind: "stop_reminders_invoice_paid"; readonly invoiceNumber: string }
  | {
      readonly kind: "open_dispute_case";
      readonly invoiceNumber: string;
      readonly summary: string;
    };

// ---------------------------------------------------------------------------
// Outbound reply
// ---------------------------------------------------------------------------

/**
 * One factual statement inside a reply, tied to the evidence that backs it.
 * The output guardrail rejects any reply whose claims cannot be traced.
 */
export interface CitedClaim {
  readonly sentence: string;
  readonly citedFactIds: readonly string[];
}

/** A reply as PROPOSED by the language model. Not yet allowed to go anywhere. */
export interface ProposedReply {
  readonly subject: string;
  readonly bodyText: string;
  readonly claims: readonly CitedClaim[];
  readonly attachmentFactIds: readonly string[];
  readonly authoredBy: "language_model" | "pre_approved_template";
}

/** Exhaustiveness helper: the compiler errors if a union case is not handled. */
export function assertNever(value: never, context: string): never {
  throw new Error(`Unhandled case in ${context}: ${JSON.stringify(value)}`);
}
