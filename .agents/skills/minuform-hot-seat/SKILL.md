---
name: minuform-hot-seat
description: Grill the user on a Minuform feature, ticket, interaction, or architecture decision one question at a time until the consequential tradeoffs are resolved.
---

# Minuform Hot Seat

Start from the live issue or stated decision. Read the relevant requirements, local code, and design sources before asking anything. Use `ARCHITECTURE.md` when a decision changes a boundary or invariant. Identify which parts of the architecture are proposals and test them against the PRD release scenarios.

Ask one focused question at a time. Start with the choice that unlocks the most downstream decisions. Give your recommended answer and a concrete consequence when the tradeoff benefits from it. Use repository evidence to answer questions about existing behavior. Follow each answer with the next unresolved decision that can change scope, interaction, data integrity, or acceptance.

For UI, open the relevant mockup and anchor questions in visible flow and behavior. Walk real states such as first use, updating an entry during a running timer, narrow layouts, retry, or conflict. For contracts, use scenarios such as offline restart, concurrent starts, or a month-end report and export. Concentrate on the cases relevant to the ticket.

Finish with agreed decisions, testable acceptance, and any real blockers. A grill session records a decision in chat. Apply changes to issues, docs, or code when the user requests that work.
