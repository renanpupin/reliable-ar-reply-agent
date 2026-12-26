/**
 * Composition root: wires real or fake implementations together.
 *
 * Tests and the demo use this to build a complete system around the fictional
 * INV-1042 data. In production, the same function would receive real adapters
 * (LLM client, ERP API, payment provider, mail service, database-backed stores).
 */

import { ActionGateway } from "../application/actions/actionGateway.ts";
import { InMemoryKillSwitch } from "../adapters/inMemory/inMemoryKillSwitch.ts";
import type { LanguageModel } from "../ports/languageModel.ts";
import { FakeLanguageModel } from "../adapters/languageModels/fakeLanguageModel.ts";
import { InMemoryAuditLog } from "../adapters/inMemory/inMemoryAuditLog.ts";
import type { AuditEvent } from "../ports/auditLog.ts";
import type { PaymentLookupResult } from "../core/domain/types.ts";
import {
  RecordingDisputeCaseSystem,
  RecordingOutboundMailer,
  buildFictionalReadOnlyToolbox,
} from "../adapters/fictional/fictionalAccountsReceivableSystems.ts";
import { InMemoryThreadStateStore } from "../adapters/inMemory/inMemoryThreadStateStore.ts";
import { REFERENCE_CUSTOMER_POLICY } from "../core/policy/policyRules.ts";
import { HumanReviewQueue } from "../application/review/humanReviewQueue.ts";
import { InvoiceEventLedger } from "../core/events/invoiceEventLedger.ts";
import { OrphanEventQueue } from "../application/orphans/orphanEventQueue.ts";
import { InMemoryLlmDecisionTracer } from "../adapters/observability/llmDecisionTracers.ts";
import {
  InvoiceLifecycleRegistry,
  LifecycleBackedReminderScheduler,
} from "../application/lifecycle/invoiceLifecycleRegistry.ts";
import { RecordingReviewSlaNotifier } from "../adapters/inMemory/recordingReviewSlaNotifier.ts";
import type { PipelineDependencies } from "../application/inboundEmail/accountsReceivableReplyPipeline.ts";
import { SimulatedClock } from "xstate";

export function composeFictionalSystem(
  options: {
    paymentLookupSequence?: readonly PaymentLookupResult[];
    languageModel?: LanguageModel;
    invoicePdfExists?: boolean;
    now?: Date;
    /** Live subscriber to every audit event (the demo page streams them). */
    onAuditEvent?: (event: AuditEvent) => void;
  } = {},
) {
  const fixedNow = options.now ?? new Date("2026-12-26T12:00:00Z");
  const now = () => fixedNow;
  const auditLog = new InMemoryAuditLog(options.onAuditEvent);
  const killSwitch = new InMemoryKillSwitch();
  // Simulated time: tests can move the clock past deadlines; the demo never waits on real timers.
  const lifecycleClock = new SimulatedClock();
  const reviewSlaNotifier = new RecordingReviewSlaNotifier();
  const lifecycles = new InvoiceLifecycleRegistry({
    clock: lifecycleClock,
    onReviewOverdue: (invoiceNumber) => {
      void reviewSlaNotifier.notifyBreach({
        reviewItemId: `dispute-${invoiceNumber}`,
        risk: "high",
        deadline: fixedNow,
        minutesOverdue: 0,
      });
    },
  });
  const reminders = new LifecycleBackedReminderScheduler(lifecycles);
  const mailer = new RecordingOutboundMailer();
  const disputeCases = new RecordingDisputeCaseSystem();
  const reviewQueue = new HumanReviewQueue();
  const orphanQueue = new OrphanEventQueue();
  const eventLedger = new InvoiceEventLedger();
  const decisionTracer = new InMemoryLlmDecisionTracer();
  const readOnlyTools = buildFictionalReadOnlyToolbox({
    paymentLookupSequence: options.paymentLookupSequence ?? [
      { status: "unknown", providerMessage: "pending" },
    ],
    ...(options.invoicePdfExists === undefined
      ? {}
      : { invoicePdfExists: options.invoicePdfExists }),
  });
  const actions = new ActionGateway({ mailer, reminders, disputeCases, killSwitch, auditLog, now });

  const dependencies: PipelineDependencies = {
    languageModel: options.languageModel ?? new FakeLanguageModel(),
    readOnlyTools,
    policy: REFERENCE_CUSTOMER_POLICY,
    threadStates: new InMemoryThreadStateStore(),
    actions,
    reviewQueue,
    orphanQueue,
    decisionTracer,
    killSwitch,
    auditLog,
    now,
  };

  return {
    dependencies,
    mailer,
    reminders,
    disputeCases,
    reviewQueue,
    orphanQueue,
    eventLedger,
    decisionTracer,
    lifecycles,
    lifecycleClock,
    reviewSlaNotifier,
    killSwitch,
    auditLog,
    readOnlyTools,
    actions,
    now,
  };
}
