# Relay | Customer support CRM and incident desk

[Introduction](https://relay-incident-desk-theta.vercel.app/) · [Workplace sign in](https://relay-incident-desk-theta.vercel.app/#login)

A full-stack incident service with one administrator, invitation-only membership, shared tickets, retrieval-assisted triage and queue simulations. The public introduction offers sign-in and activation. All ticket views require authentication.

## Incident intake

Only active Customer Care members can create incidents directly. Other staff, including administrators and leads, submit **Request incident** with the service, priority and impact. The **Requests** tab shows their own decisions. Administrators can monitor all requests.

Customer Care reviews pending requests oldest first. Approval routes one open incident to a receiving team with an optional owner. Its SLA starts on approval. The original requester can follow the linked ticket. Declining requires a reason. Requests and decisions are stored in PostgreSQL and refresh with the workspace.

## Customer cases and notifications

Select **Customer support case** when requesting or opening an incident. Enter the customer's name, email, optional company and contact channel. The case retains these details through approval. The Customers tab groups accessible cases by normalized email address. Shared email addresses therefore appear together. Customer Care and administrators can see customer cases across teams. Other users see only the cases in their existing scope.

Use **Log contact** to record a conversation, schedule a follow-up, mark a case as waiting for the customer or confirm resolution. Follow-up due uses the latest interaction date and the viewer's calendar day. No outbound message is sent. Keep passwords and payment details out of notes.

The bell opens an account-specific inbox. New requests alert active Customer Care staff. Decisions alert the requester. Routing and assignment changes alert the receiving lead and new owner, with one combined alert when they are the same person. Status updates go to the reporter, lead and owner. Customer Care also receives resolution and reopening events for customer cases. Alerts store event labels and record identifiers, without contact details. Access is checked again when a record is opened.

The visible app polls every 25 seconds and on return to the tab. The inbox displays up to 100 alerts, unread first. Delivery is in-app only. Earlier events are not backfilled.

## Roles and workflow

- The administrator sees all incidents, owners, member states, analytics and recent activity. Under **People**, add a display name and unique username. Pass the one-time activation code privately to the member. Codes expire after 24 hours.
- Members use **Sign in → Activate account** to set their own password. Later logins use username and password. They see tickets they reported or own. Reporters can append notes. Assignees can edit and resolve. Admins route tickets across teams. Leads can view and reassign tickets routed to their team.
- **Reset access** invalidates a member’s sessions, password and previous code. **Remove** deactivates the account, preserves attribution and returns unresolved assignments to the queue. Removed usernames remain reserved.
- Under People, create teams or use Backend, Frontend and Payments. Choose Assign team or Edit team beside a member. Each person has one primary team and each team has at most one lead. Moving someone returns their open team assignments to the original queue. Existing tickets without a team stay private to their reporter, assignee and admin until the admin routes them.
- The Account menu supports sign-out and password changes. The People page shows the most recent 200 events. Ticket histories are retained. Passwords, session secrets and invitation codes cannot be read from the directory.
- Shared data refreshes on demand and approximately once per minute when idle. Concurrent ticket writes require the current version.

## Run locally

Use Node.js 24. Run npm test for the unit and HTTP integration suites. Run npm start and visit http://127.0.0.1:8080/#activate using the one-time code in .relay-data/activation.txt. The administrator username is admin. This development server binds to loopback, uses native SQLite and needs no cloud credentials. Keep the data directory private. Use the HTTP server for sign-in.

## Deployment and design

Vercel runs build.js to copy only frontend assets into public/. The /api/relay Node function uses pg and a production-only DATABASE_URL from Neon PostgreSQL. For a separate deployment set RELAY_SETUP_HASH to the SHA-256 hex digest of a new cryptographically random 32-byte hex activation string. Keep the original string offline. The default project-specific digest only works before the first admin exists. Never commit an activation string or database URL.

The storage adapter initializes nine SQL tables for people, sessions, cases, activity, throttling, teams, requests, alerts and membership. A workspace transaction lock serializes changes for a small team. Passwords use salted scrypt. The API checks roles, ticket visibility and session validity on every private request. Production cookies are Secure, HttpOnly and SameSite=Strict and expire after eight hours. GET /api/relay reports database readiness without returning user data.

This portfolio implementation targets small teams. The server returns a complete authorized snapshot, stores ticket history in each case and serializes transactions. Larger deployments would need pagination, narrower locking, monitoring, managed identity and tested recovery. There is no automated email delivery or self-service administrator recovery. Use fictional data for evaluation.

## Technical design

- HTML5, responsive CSS Grid, vanilla JavaScript and browser storage. No external inference requests, keys or build dependencies.
- **engine.js** builds a sparse binary TF–IDF index from 15 authored runbooks plus locally resolved incident summaries. Each token receives weight 1 + ln((1 + N)/(1 + document frequency)). Cosine similarity ranks evidence. The top three neighbours vote by squared similarity. The classifier defers when the top similarity is below 0.22 or the best vote is less than 1.4 times the runner-up. Active-case similarity of at least 0.45 flags a possible duplicate. These thresholds are heuristic. A person chooses the final service.
- **Capacity lab** uses a seeded pseudo-random generator and 1,000 independent service-time samples per ticket. For each trial, the next job goes to the earliest available agent. Dispatch policies share the same per-ticket draws. The dashboard reports expected missed deadlines, per-ticket risk and the 90th percentile of the time until the backlog clears. The model assumes identical agents, exponential remaining work, no arrivals, no preemption and no shift boundaries. It is a scenario model, not a calibrated forecast.
- **rules.js** defines 1, 4, 8 and 24 elapsed-hour deadlines from creation. Reopening keeps the original creation time. **app.js** handles queue state, notes, validation, persistence and CSV escaping. **studio.js** connects the analytical views to that state.

## Evaluation and limitations

The built-in evaluation uses 15 synthetic queries, three per service, excluded from the index. The baseline routes 13 correctly and defers two. These hand-authored examples overlap the vocabulary of the corpus. They are suitable for regression checks only. A realistic study would use anonymised incidents split by time, measure per-class precision and recall, and backtest simulated risk against observed outcomes.

This is lexical retrieval with a nearest-neighbour classifier. It does not generate text or use an LLM. Results can miss synonyms and depend on the quality of local resolutions. The private workplace only indexes cases available to the signed-in user.


