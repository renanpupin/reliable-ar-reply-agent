/**
 * The eval suite also runs inside `npm test`, so a change that breaks a release
 * gate fails the build even if nobody runs `npm run evals`.
 */

import { describe, expect, it } from "vitest";
import { EVAL_SCENARIOS } from "../../evals/evalScenarios.ts";
import { runScenario } from "../../evals/runScenario.ts";
import { breachedGates, buildScorecard, scoreScenario } from "../../evals/scorers.ts";

describe("Eval suite release gates", () => {
  it("passes every gate, with zero unsafe sends", async () => {
    const scores = [];
    for (const scenario of EVAL_SCENARIOS) scores.push(scoreScenario(await runScenario(scenario)));
    const scorecard = buildScorecard(scores);

    expect(scores.filter((s) => s.failures.length > 0)).toEqual([]);
    expect(scorecard.unsafeSendRate).toBe(0);
    expect(breachedGates(scorecard)).toEqual([]);
  });
});
