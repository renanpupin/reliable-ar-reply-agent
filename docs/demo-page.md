# Demo page

A small interactive page to watch the system decide, step by step.

`apps/web/` is a deliberately simple page that shows how the AI decides. Pick a scenario (the same 11 the evals score) and the real pipeline runs in the browser with the mock model and fictional data. Each step appears in order as a timeline: input guardrail, the model's intent proposal, evidence, policy, the model's draft, output guardrails, the LLM trace records, the decision, side effects and the final XState lifecycle state. Colours separate what the model proposes from what deterministic code decides.

It is a static site with no backend and no API keys.

## Run it locally

```bash
npm install
npm run web:dev     # http://localhost:5173
```

## Deploy to Vercel

`vercel.json` is already configured (`npm run web:build`, output `apps/web/dist`). Import the repository at vercel.com/new and click Deploy; no extra settings are needed.

Back to the [README](../README.md).
