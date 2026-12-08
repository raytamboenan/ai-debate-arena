# Two-Mode Debate Platform · Official Product Decisions

**Status:** Product decisions locked. The two-mode entry screen, direct mode-switch navigation, Manual Debate participant types, and local adaptive round planner are implemented on the feature branch. Fully AI-Driven mode is presented as an explicit readiness screen until its orchestration and provider scheduler are integrated.

## 1. Product structure

AI Debate Arena is one platform with two selectable debate experiences:

1. **Debat Manual** — user-controlled, no external AI API calls.
2. **Fully AI-Driven Debate System** — AI Moderator, two AI Debaters, adaptive AI Debate Planner, and five independent AI Judges.

The first page shown on every fresh visit is the mode selector. It presents only these two choices. A mode is not silently selected based on a previous browser session.

## 2. Navigation decisions

- Clicking the brand/home link returns to the mode selector.
- The topbar **Ganti mode** menu can switch directly to either mode or return to the selector.
- The mode selector can be reopened from either mode.
- Match history and Video Production Studio remain shared platform destinations.
- Reloading the site returns to the mode selector; saved match data is retained.

## 3. Debat Manual

Manual mode does not call an external AI API. Each participant can independently be configured as:

- `human`: the participant writes their response directly in the arena.
- `ai-manual`: the user copies the generated prompt to an external AI and pastes the actual response back into the arena.
- `custom`: a user-defined participant workflow, still entered manually.

Team A and Team B can use different participant types in the same match. Existing participant name and model/identity fields remain available.

### Adaptive round plan

Manual mode uses a deterministic local topic-keyword heuristic to suggest a round count. It does not call an AI model. The user can override the suggestion.

- Minimum: 5 rounds.
- Maximum in the current UI: 9 rounds.
- Five-round baseline: Opening Statements, Main Arguments, Evidence & Analysis, Rebuttal, Closing Statements.
- Additional rounds are inserted before Closing Statements: Cross-Examination, Impact & Trade-offs, Feasibility & Implementation, and Deep Rebuttal.

Every planned round contains one turn for Team A and one for Team B. The opening team alternates between rounds. Both responses in every planned round must be present before the match can be closed and submitted to the five-judge panel. Editing an earlier response clears that response and all later planned responses and resets judging.

Legacy matches without a `roundPlan` retain their previous dynamic-turn behavior. Their stored data is migrated with `mode: 'manual'` and a default participant type without rewriting their transcript.

## 4. Fully AI-Driven Debate System

The AI mode entry screen describes the intended autonomous workflow:

- AI Debate Orchestrator and persistent debate state.
- Two independent AI Debaters.
- AI Moderator for opening, transitions, time/turn control, and closing.
- Adaptive AI Round Planner with a minimum of five rounds.
- Five independent AI Judges. Every judge scores every rubric indicator; indicators are not divided among judges.
- One global ZytroAPI request scheduler shared by all AI agents.
- Shared final results and Video Production Studio handoff.

**Release boundary:** the current AI mode screen is a readiness/roadmap view, not an active AI match runner. It does not submit provider requests. The mode must remain visibly marked as in development until the ZytroAPI adapter, global rate/concurrency scheduler, orchestration, durable job recovery, and end-to-end tests are implemented.

The scheduler must enforce the configured per-key limits globally across all workers. The initial target is at most two active requests and a conservative request rate below the provider's stated 12 requests/minute limit. Provider limits must be configurable and verified against the actual account plan before production use.

## 5. Shared platform contracts

New Manual matches persist:

- `mode: 'manual'`
- `schemaVersion: 2`
- `teamA.participantType` and `teamB.participantType`
- `roundPlan` with ordered round identifiers, titles, and descriptions
- `roundPlanSource` as `local-topic-rule` or `manual-selection`
- One turn per team per planned round

The future AI planner must produce the same `roundPlan` shape so both modes can use shared transcript, scoring, result, and video-production components.

The five-judge rubric remains unchanged. Each of the five judges independently evaluates all five indicators for both teams. Aggregation is performed per indicator after all required judges have completed.

## 6. Implementation status

| Capability | Status |
|---|---|
| First-visit two-mode selector | Implemented |
| Return to selector via brand/home | Implemented |
| Direct mode switch menu | Implemented |
| Manual participant type selection | Implemented |
| Local topic-adaptive 5–9 round plan | Implemented |
| Balanced two-team turns per planned round | Implemented |
| Manual round completion and edit reset | Implemented |
| AI mode readiness screen | Implemented |
| ZytroAPI adapter and distributed scheduler | Not yet implemented |
| AI Debate Orchestrator and AI round planner | Not yet implemented |
| AI Moderator and two autonomous debaters | Not yet implemented |
| Five queued independent AI Judges | Existing judge foundations; AI orchestration pending |
| Full AI-mode end-to-end match | Not yet implemented |

## 7. Next implementation sequence

1. ZytroAPI-compatible provider adapter with server-side credentials.
2. Redis-backed global scheduler with rate limit, concurrency limit, cooldown, retries, and durable queue state.
3. Shared debate-state orchestration and AI round planner.
4. AI Moderator and independent Team A/Team B agents.
5. Five independent AI Judges, each scoring all five indicators.
6. Full-match tests using a mock provider constrained to two concurrent requests and the configured per-minute rate.
7. Limited real-account qualification only after configuration, consent, and budget approval.
