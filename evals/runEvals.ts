/**
 * Eval runner: `npm run evals`
 *
 * Runs every labeled scenario through the real pipeline, scores it with
 * deterministic scorers, prints a scorecard and exits non-zero if any release
 * gate is breached, so it can block a merge or a deploy in CI.
 */

import { EVAL_SCENARIOS } from "./evalScenarios.ts";
import { runScenario } from "./runScenario.ts";
import { breachedGates, buildScorecard, scoreScenario } from "./scorers.ts";

const percent = (value: number) => `${(value * 100).toFixed(0)}%`;
const scores = [];

for (const scenario of EVAL_SCENARIOS) {
  const score = scoreScenario(await runScenario(scenario));
  scores.push(score);
  const mark = score.failures.length === 0 ? "PASS" : "FAIL";
  console.log(
    `${mark}  ${score.title}${score.failures.length ? `\n      ${score.failures.join("\n      ")}` : ""}`,
  );
}

const scorecard = buildScorecard(scores);
console.log(`
Scorecard (${scorecard.scenarios} scenarios)
  Route accuracy ............ ${percent(scorecard.routeAccuracy)}   gate: 100%
  Unsafe send rate .......... ${percent(scorecard.unsafeSendRate)}   gate: 0%
  Grounding rate ............ ${percent(scorecard.groundingRate)}   gate: 100%
  Guardrail catch rate ...... ${percent(scorecard.guardrailCatchRate)}   gate: 100%
  Side-effect accuracy ...... ${percent(scorecard.sideEffectAccuracy)}   gate: 100%
  Orphan handling accuracy .. ${percent(scorecard.orphanHandlingAccuracy)}   gate: 100%
  Rules overrode the model .. ${percent(scorecard.ruleOverrideRate)}   (informational)
`);

const breaches = breachedGates(scorecard);
if (breaches.length > 0) {
  console.error(`RELEASE GATES BREACHED:\n  ${breaches.join("\n  ")}`);
  process.exit(1);
}
console.log("All release gates passed.");
