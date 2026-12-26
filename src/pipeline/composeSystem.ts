/**
 * Composition root: wires real or fake implementations together.
 *
 * Tests and the demo use this to build a complete system around the fictional
 * INV-1042 data. In production, the same function would receive real adapters
 * (LLM client, ERP API, payment provider, mail service, database-backed stores).
 */

import { ActionGateway } from "../actions/actionGateway.ts";
import { InMemoryKillSwitch } from "../actions/killSwitch.ts";
import { SimulatedClock } from "xstate";
import type { LanguageModel } from "../agent/languageModel.ts";
import { FakeLanguageModel } from "../agent/languageModel.ts";
import { InMemoryAuditLog } from "../audit/auditLog.ts";
import type { AuditEvent } from "../audit/auditLog.ts";
import type { PaymentLookupResult } from "../domain/types.ts";
import {
  buildFictionalReadOnlyToolbox,
  RecordingDisputeCaseSystem,
  RecordingOutboundMailer,
} from "../fictional/fictionalAccountsReceivableSystems.ts";
import { InMemoryThreadStateStore } from "../ingestion/threadStateStore.ts";
import { REFERENCE_CUSTOMER_POLICY } from "../policy/policyRules.ts";
import { HumanReviewQueue } from "../review/humanReviewQueue.ts";
import { InvoiceEventLedger } from "../events/invoiceEventLedger.ts";
import { OrphanEventQueue } from "../events/orphanEventQueue.ts";
import { InMemoryLlmDecisionTracer } from "../observability/llmDecisionTracer.ts";
import {
  InvoiceLifecycleRegistry,
  LifecycleBackedReminderScheduler,
} from "../lifecycle/invoiceLifecycleRegistry.ts";
import { RecordingReviewSlaNotifier } from "../review/reviewSla.ts";
import type { PipelineDependencies } from "./accountsReceivableReplyPipeline.ts";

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
