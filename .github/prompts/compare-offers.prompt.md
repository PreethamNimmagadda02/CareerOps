---
description: "Compare and rank multiple job offers side by side. 10-dimension scoring matrix with weighted analysis. Use when user has 2+ evaluated offers to compare."
agent: "agent"
tools: [read, web]
---

# Compare Offers

Read the full comparison instructions from `modes/ofertas.md` and execute them.

## 10-Dimension Scoring Matrix:

| Dimension | Weight |
|-----------|--------|
| North Star alignment | 25% |
| CV match | 15% |
| Level fit | 15% |
| Compensation | 10% |
| Growth trajectory | 10% |
| Remote quality | 5% |
| Company reputation | 5% |
| Tech stack | 5% |
| Time to offer | 5% |
| Culture signals | 5% |

Find the offers with `npm run tracker -- list --json` and read each report from its `reportUrl`. If a report can't be opened (the production S3 bucket is private), ask the user to paste it from the dashboard. Output a ranked comparison with recommendation.
