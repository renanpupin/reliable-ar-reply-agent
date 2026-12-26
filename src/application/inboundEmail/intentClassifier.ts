/**
 * Intent classification use case: the model PROPOSES an intent, and the
 * deterministic core resolves which intent the pipeline acts on.
 */

import type { ClassifiedIntent } from "../../core/decision/intentResolution.ts";
import { resolveEffectiveIntent } from "../../core/decision/intentResolution.ts";
import type { LanguageModel } from "../../ports/languageModel.ts";

export async function classifyCustomerIntent(
  languageModel: LanguageModel,
  customerMessage: string,
): Promise<ClassifiedIntent> {
  const proposal = await languageModel.proposeIntent(customerMessage);
  return { effectiveIntent: resolveEffectiveIntent(proposal), proposal };
}
