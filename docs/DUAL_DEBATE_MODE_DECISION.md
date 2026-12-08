# Dual Debate Mode Decision

**Status:** Approved product decision  
**Decision date:** 2026-12-08  
**Applies to:** AI Debate Arena web entry point, debate engine, match persistence, and future API orchestration

## 1. Product decision

AI Debate Arena has two first-class modes. The application must open on a mode-selection screen that presents only these two choices:

1. **Debat Manual**
2. **Fully AI-Driven**

The user chooses a mode before entering its setup and debate workspace. The user can return to the selector and choose the other mode at any time. Switching the selected mode must not convert, overwrite, or delete existing matches.

## 2. Debat Manual

Manual mode remains a no-API workflow.

- The user can independently choose the participant type for Team A and Team B.
- Supported participant types are external AI, human, mixed team, and custom type with a free-text detail.
- The user controls prompt distribution, response entry, turn progression, moderator decisions, and final jury input.
- Every match must have at least five paired rounds. The moderator may continue when the topic or argument clash requires it; the first implementation uses an adjustable technical ceiling of 10 rounds.
- External AI can still participate through copy-paste. The application itself must not call an AI provider for debate responses, moderator decisions, or judge scoring in this mode.
- The five final judges continue to use the existing manual prompt-and-score workflow.
- Match data remains local to the browser and retains the existing backup/import/export behavior.
- The optional Video Production Studio remains a separate feature with its own backend/API requirements; it is not part of the manual debate engine.

## 3. Fully AI-Driven Debate System

Fully AI-Driven is intended to automate the complete match:

1. Generate the opening statements for both AI debaters.
2. Run alternating argument and rebuttal turns.
3. Let an AI moderator evaluate balance, unresolved arguments, repetition, and whether another round is needed.
4. Adapt the total number of rounds to the topic and the quality of the exchange, while enforcing a hard minimum of five rounds.
5. Generate closing statements for both sides.
6. Send the complete, immutable transcript to five independent AI judges.
7. Produce a final verdict only after all five judges return valid, complete evaluations.

The final-match jury must be distinct from per-response quality indicators. A response-level score must never be treated as the match winner verdict.

For the first implementation, use an adjustable technical ceiling of 10 rounds to prevent unbounded sessions. This is an initial safety guardrail, not a permanent product limit; the moderator may close a match after the minimum five rounds when the exchange is complete.

All provider calls, API credentials, quotas, spending caps, retries, and audit records must be handled by the backend. Provider secrets must never be placed in browser code, HTML, localStorage, or exported match data. The system must show explicit pending/failed states and must never invent debate responses or scores.

## 4. Mode switching and data compatibility

- Add a `mode` field to new match records: `manual` or `ai`.
- Existing records without a mode are migrated to `manual`.
- Each team stores `participantType` and optional `participantTypeDetail`.
- Legacy team profiles with a model name migrate to external AI; profiles without a model name migrate to human.
- Returning to the mode selector preserves all saved matches.
- The selected mode only controls which workspace is opened. It does not mutate a saved match's mode.
- History must identify the mode of each match and opening a match must restore its original mode.

## 5. Current implementation status

The first UI/data-model increment is on the `feature/dual-debate-modes` branch:

- The entry point presents two mode choices.
- Manual mode includes independent participant-type selectors for both teams.
- Legacy matches migrate to the manual mode and receive participant-type defaults.
- The API-backed response-judge panel is hidden in manual mode.
- The Fully AI-Driven setup screen states the current backend readiness and keeps match launch disabled.

The existing backend has a provider-neutral foundation for automated per-response judging and video media generation. It does **not** yet provide the complete debate-agent orchestration, AI moderator, adaptive round controller, or five-judge final-match verdict. The AI mode must remain launch-gated until those components and their production controls are implemented.

## 6. Implementation sequence

### Stage A — Dual-mode entry and manual-mode contract

- Add the two-choice entry screen and persistent mode switching.
- Preserve existing manual debate behavior and legacy match data.
- Allow arbitrary participant combinations in Manual mode.
- Guarantee no AI provider API calls from the Manual debate workflow.
- Keep the Fully AI-Driven workspace visible but clearly gated.

### Stage B — AI debate backend

- Add server-side profiles for Team A, Team B, and the moderator.
- Add provider-neutral generation adapters and strict structured-output validation.
- Add authenticated debate-session endpoints and durable match/turn state.
- Add topic-aware round planning with a minimum of five rounds.
- Add moderator continuation, final-exchange, and close decisions.
- Add idempotency, retry, per-match quotas, daily budgets, and cost estimates.

### Stage C — Final AI jury

- Configure five independent judge profiles.
- Evaluate the complete transcript, not a single response.
- Require all five valid evaluations before publishing a verdict.
- Preserve individual rationales, rubric scores, model/version identity, and audit metadata.
- Keep manual judging as a separate workflow, never as a mislabeled AI result.

### Stage D — End-to-end qualification

- Test opening-to-closing orchestration on short, medium, and complex topics.
- Verify the five-round minimum and adaptive extension behavior.
- Test timeouts, partial provider failure, retries, cancellation, and resumability.
- Verify cost ceilings, authentication, privacy, and secret handling.
- Run real-provider Indonesian and English quality reviews before enabling the mode for general users.

## 7. Acceptance criteria

The dual-mode product is complete only when:

- A fresh visit shows the two mode choices before either debate workspace.
- The user can switch modes without losing saved matches.
- Manual mode supports human, external-AI, mixed, and custom participants without application-side AI API calls.
- Fully AI-Driven mode can complete opening, at least five adaptive rounds, closing, moderator decisions, and five independent final judge evaluations.
- The winner is not shown until all five final judges complete successfully.
- Provider calls are authenticated, server-side, auditable, and protected by explicit spending limits.
- Existing manual matches, backup files, Video Studio snapshots, and Phase 6 regression behavior remain compatible.
