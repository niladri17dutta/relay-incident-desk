# Relay | Multi-user IT service desk

[Public demo](https://relay-incident-desk-theta.vercel.app/) · [Workplace sign in](https://relay-incident-desk-theta.vercel.app/#login)

A full-stack incident service with one administrator, invitation-only membership, shared tickets, retrieval-assisted triage and queue simulations. Public visitors can explore a separate seeded demo. No personal workspace data is imported from the demo.

## Roles and workflow

- The administrator sees all incidents, owners, member states, analytics and recent activity. Under **People**, add a display name and unique username. Pass the one-time activation code privately to the member. Codes expire after 24 hours.
- Members use **Sign in → Activate account** to set their own password. Later logins use username and password. They see tickets they reported or own. Reporters can append notes. Assignees can edit and resolve. Only the administrator can reassign existing tickets.
- **Reset access** invalidates a member’s sessions, password and previous code. **Remove** deactivates the account, preserves attribution and returns unresolved assignments to the queue. Removed usernames remain reserved.
- The Account menu supports sign-out and password changes. The People page shows the most recent 200 events. Ticket histories are retained. Passwords, session secrets and invitation codes cannot be read from the directory.
- Shared data refreshes on demand and approximately once per minute when idle. Concurrent ticket writes require the current version.

## Run locally

Use Node.js 24. Run npm test for the unit and HTTP integration suites. Run npm start and visit http://127.0.0.1:8080/#activate using the one-time code in .relay-data/activation.txt. The administrator username is admin. This development server binds to loopback, uses native SQLite and needs no cloud credentials. Keep the data directory private. Opening index.html directly runs only the public demo.

## Deployment and design

Vercel runs build.js to copy only frontend assets into public/. The /api/relay Node function uses pg and a production-only DATABASE_URL from Neon PostgreSQL. For a separate deployment set RELAY_SETUP_HASH to the SHA-256 hex digest of a new cryptographically random 32-byte hex activation string. Keep the original string offline. The default project-specific digest only works before the first admin exists. Never commit an activation string or database URL.

The storage adapter initializes five SQL tables for people, sessions, cases, activity and throttling. A workspace transaction lock serializes changes for a small team. Passwords use salted scrypt. The API checks roles, ticket visibility and session validity on every private request. Production cookies are Secure, HttpOnly and SameSite=Strict and expire after eight hours. GET /api/relay reports database readiness without returning user data.

This portfolio implementation targets small teams. The server returns a complete authorized snapshot, stores ticket history in each case and serializes transactions. Larger deployments would need pagination, narrower locking, monitoring, managed identity and tested recovery. There is no automated email delivery or self-service administrator recovery. Use fictional data for evaluation.

## Five-minute walkthrough

1. Choose Investigate on Overview. Expand the recommended source and inspect the matched terms. Check for similar active tickets before assigning work.
2. Create a ticket titled **VPN tunnel drops**. Apply the suggested service, select an owner and save it. Resolve it with a work note. Search Runbooks for the same symptom to retrieve the local resolution.
3. In Capacity lab, change the agent count and estimated mean work duration. Compare the three queue policies. Already overdue incidents cannot be recovered by adding staff.
4. In Analytics, inspect time to resolution, workload and SLA compliance. Expand Routing evaluation to audit each prediction and deferral.
5. Export a filtered CSV or reset fictional data from the footer.

## Technical design

- HTML5, responsive CSS Grid, vanilla JavaScript and browser storage. No external inference requests, keys or build dependencies.
- **engine.js** builds a sparse binary TF–IDF index from 15 authored runbooks plus locally resolved incident summaries. Each token receives weight 1 + ln((1 + N)/(1 + document frequency)). Cosine similarity ranks evidence. The top three neighbours vote by squared similarity. The classifier defers when the top similarity is below 0.22 or the best vote is less than 1.4 times the runner-up. Active-case similarity of at least 0.45 flags a possible duplicate. These thresholds are heuristic. A person chooses the final service.
- **Capacity lab** uses a seeded pseudo-random generator and 1,000 independent service-time samples per ticket. For each trial, the next job goes to the earliest available agent. Dispatch policies share the same per-ticket draws. The dashboard reports expected missed deadlines, per-ticket risk and the 90th percentile of the time until the backlog clears. The model assumes identical agents, exponential remaining work, no arrivals, no preemption and no shift boundaries. It is a scenario model, not a calibrated forecast.
- **rules.js** defines 1, 4, 8 and 24 elapsed-hour deadlines from creation. Reopening keeps the original creation time. **app.js** handles queue state, notes, validation, persistence and CSV escaping. **studio.js** connects the analytical views to that state.

## Evaluation and limitations

The built-in evaluation uses 15 synthetic queries, three per service, excluded from the index. The baseline routes 13 correctly and defers two. These hand-authored examples overlap the vocabulary of the corpus. They are suitable for regression checks only. A realistic study would use anonymised incidents split by time, measure per-class precision and recall, and backtest simulated risk against observed outcomes.

This is lexical retrieval with a nearest-neighbour classifier. It does not generate text or use an LLM. Results can miss synonyms and depend on the quality of local resolutions. The public demo stays browser-local. The private workplace only indexes cases available to the signed-in user.


