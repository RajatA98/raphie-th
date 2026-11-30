# Agent instructions

Read this before changing anything in this repo.

## 1. The brief is the source of truth

This project is a take-home with a written brief. When any idea, review comment, or "improvement" disagrees with the brief, the brief wins. Do not add features the brief does not ask for.

**What the brief requires**

1. A Node.js project created with `npm init`.
2. A CLI (built-in `readline`) that asks for: recipient name, company name, short company description, tone (`direct` or `warm`).
3. Email generation through the `openai` npm package. The email is cold outreach from Raphie and must include:
   - the recipient's name
   - the company's name
   - why the company's space is a strong candidate for support automation (from the description)
   - Raphie's value proposition: automating support workflows, improving resolution time, deflecting repetitive tickets, helping agents
   - a suggestion to meet or hop on a short call
   - the chosen tone
4. The go-to-market helper: `POST /company-analysis` with `{ "name": <company> }`. Use it when it succeeds. Handle slow responses and 503s. Treat low-confidence responses differently from high-confidence ones, and document the reasoning.
5. Use the helper data to tailor the email beyond the description (operator vs. B2B vs. affiliate, likely support challenges). Skip fields that add nothing.
6. Output rules, enforced in code:
   - never an em dash
   - never a sentence starting with "Furthermore" or "Additionally"
   - never the word "fantastic"
   - at most one exclamation mark in the email
   - no two consecutive sentences starting with the same word
   - no sentence over 30 words
7. Clean, well-organized code. Thoughtful prompt design and dynamic conditioning. Notes on what to do with more time.

## 2. Fixed stack

- Node.js 22+, plain JavaScript (ESM), no build step.
- Built-in `readline` for input.
- `openai` is the **only** runtime dependency. Use Node built-ins for everything else (`fetch`, `AbortSignal`, `node:test`, `--env-file-if-exists`).
- Do not add packages, TypeScript, or other AI providers.

## 3. Ground rules

- **Code judges, not a model.** Every check and eval is deterministic code. No LLM-as-judge.
- **The model writes only the email body.** Code writes the greeting and the tone-matched sign-off.
- **Model instructions live in `prompts/email-guidelines.md`.** Tune email quality there, not in code. That file must obey the output rules itself.
- **The user's description beats helper data** when they disagree.
- **Nothing is written to disk** by the tool. Samples and evals use fictional companies only.
- **Secrets come from environment variables.** Never commit `.env` or any key.
- **Tests first.** Write the failing test, then the smallest code that passes it. `npm test` must stay green and must not call the network.
- **Commits:** small and logical. The repo owner is the sole author: no `Co-Authored-By` lines.

## 4. Stop and ask before

- adding a dependency or external service
- adding user-facing behavior the brief does not describe
- weakening or removing any output rule
- changing the confidence cut-offs or what each tier is allowed to say

## 5. Log decisions as you go

Whenever you make a choice that is not dictated by the brief or by this file, record it: what you decided, why, and what you rejected.

- If `factory/logs/DECISION_LOG.md` exists locally, append a row to it. That file is untracked working notes.
- If you are a sub-agent working in a separate worktree, list your decisions under a "Decisions made" heading in your final report instead, so they can be logged centrally.
- Design decisions the reviewer should know about also belong in the README.
