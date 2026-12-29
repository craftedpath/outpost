---
paths:
  - 'desktop/tests/*browser*.test.mjs'
---

# Tests

## Keep browser benchmarks separate from control tests
Grade browser-agent workflows from independently persisted fixture state, preserve failed runs, and record model, tool configuration, source hashes and timing boundaries. Scripted locator tests establish that controls work, not agent performance. Keep the single GPT reference frozen when iterating Outpost; report repeated and changed-data runs instead of selecting only the fastest attempt.
