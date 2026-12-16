# Relay | Customer support CRM and incident desk

[Introduction](https://relay-incident-desk-theta.vercel.app/) · [Workplace sign in](https://relay-incident-desk-theta.vercel.app/#login)

A full-stack incident service with separate client workspaces, invitation-only membership, shared tickets, retrieval-assisted triage and queue simulations. The public introduction offers sign-in and activation. All ticket views require authentication.

## Incident intake

Company management and active Customer Care staff can use **New incident** to create and route cases directly. Other staff use **Request incident**. Managers can also submit a request for independent review under **Requests**.

Company management and Customer Care share the review queue, regardless of lead availability. Nobody may decide their own request. The first decision is final. Approval routes one open incident to a receiving team with an optional owner. Its SLA starts on approval. The original requester can follow the linked ticket. Declining requires a reason. Requests and decisions are stored in PostgreSQL and refresh with the workspace.

## Customer cases and notifications

Select **Customer support case** when requesting or opening an incident. Enter the customer's name, email, optional company and contact channel. The case retains these details through approval. Customer Care and company management can add and edit standalone profiles under Customers. Only company management can delete or restore profiles and view recycled incidents. Select a directory customer on a new support case. Incident history includes linked cases, activity, resolutions, interactions and recycled incidents. Profile edits retain original case contact details. Initial matching uses normalized name, email and company. Other staff see only accessible cases grouped by email. Customer Care and company managers can see customer cases across teams. Other users see only the cases in their existing scope.

Use **Log contact** to record a conversation, schedule a follow-up, mark a case as waiting for the customer or confirm resolution. Follow-up due uses the latest interaction date and the viewer's calendar day. No outbound message is sent. Keep passwords and payment details out of notes.

The bell opens an account-specific inbox. New requests alert Customer Care and company management. Decisions alert the requester. Routing and assignment changes alert the receiving lead and new owner, with one combined alert when they are the same person. Status updates go to the reporter, lead and owner. Customer Care also receives resolution and reopening events for customer cases. Alerts store event labels and record identifiers, without contact details. Access is checked again when a record is opened.

The visible app polls every 25 seconds and on return to the tab. The inbox displays up to 100 alerts, unread first. Delivery is in-app only. Earlier events are not backfilled.

## Company setup and approvals

In the platform client directory, choose **Edit management account** to update the manager’s display name and login username. Share the new username with the manager. Their password, company code, activation status and records are preserved. Suspended companies stay suspended. Restore a deleted company before editing its account.

Platform admins can suspend or reactivate companies. Suspension and deletion invalidate staff sessions and block sign-in and activation. Deletion is reversible and reserves the login code. Restoring a previously suspended company keeps it suspended until explicitly reactivated. Use PLATFORM for administrator access.

Platform admins can use Edit company to rename a company or change its login code. A code change signs staff out. Use the new code with existing credentials.

1. Use PLATFORM and admin to sign in with the existing administrator password. Open Client companies. ABC retains the original workplace. Select Set up management for ABC, or Onboard company to provision a new client. Share the company code, username and one-time code privately.
2. Management opens Activate account, enters its company code and activation code, then chooses a password. Subsequent logins use the company code, username and password. Management can review company cases and activity, create service categories and teams, and invite a lead for each vacant team. Start with Customer Care.
3. Under My team, leads can propose a hire, promotion, successor or removal for management review. Management can also propose a hire or transfer for the receiving lead to review. The approving user receives the activation code for hires. When the receiving team has no active lead, management can decide its pending staffing proposals directly, including those it submitted. A transfer or removal releases open work to the original team. A successor takes over leadership and the former lead stays on the team.
4. Reset access signs the target out and issues a single-use code valid for 24 hours. The platform administrator resets company access, management resets leads and leads reset their own members. Users choose their own passwords.

## Profile and directory

Company management can use **Edit team lead** or **Edit member** in the company directory to update names, usernames and job titles across teams without approval. Team leads can use **Edit member** in their team directory to change a member’s name, login username and job title immediately. The password, permissions and team stay unchanged. Share a changed username with the member before their next login.

Team leads can issue invitations and remove members directly from their team directory without company approval. Removal revokes access and returns open work to the queue. The proposal path remains available for optional review. Team leads can directly suspend and reactivate their own members and restore them as members of the same team. A fresh activation code is required after restoration. Only company management can restore former leads and older removals without a recorded team.

In Management, company managers can suspend and reactivate members and team leads. Suspension revokes sessions and setup codes, returns open assignments to the queue and keeps the team role. Reactivation retains the password or issues a new setup code for pending accounts. Under Removed users, select a team and role and issue a new activation code. Restoration retains the original account ID and history. A restored lead requires a vacancy.

Every signed-in user can open **Edit Profile**, confirm the current password and update their name, username or password. Leaving the new password blank keeps it unchanged. Saving ends other sessions. Previous usernames stay reserved for their owners.

Company management can invite members directly, appoint a lead to a vacant team or remove a member or lead immediately. Direct changes bypass proposal review. Removing an account revokes sessions and pending activation codes, retaining case history and returning open work to the queue. The proposal option remains available for reviewed hires. In the company directory, select an active member and use **Transfer directly** for an immediate move or **Request transfer** for a reviewed move. **Promote to team lead** fills a vacancy. **Replace team lead** appoints the selected member and keeps the previous lead as a member. On an active lead’s row, **Demote to member** leaves the position vacant and keeps their assigned cases. **Transfer team lead** moves them immediately as a member or lead. Choosing Team lead for an occupied destination explicitly replaces the current lead, who stays as a member. Both actions leave the original team without a lead. Appoint a new lead to resume lead-only reviews. Direct actions notify affected staff, supersede conflicting proposals and appear in company activity.

Management can rename teams and service categories. The intake role follows the renamed Customer Care team. Historical notes retain their original wording.

## Management coverage

Open an unresolved incident in Overview and select **Assign incident** or **Reassign incident**. Choose the destination team and an active owner. Direct routing supersedes any outstanding handoff and preserves the status and deadline. Management can open any company incident, edit its summary, priority, service and owner, append a response and change its status. Pending and Resolved require an owner and a note when entering the status. Cancel or complete any pending handoff before resolving. Select **Reopen incident** to save edits and return a resolved case to Open. A former owner who has left the team is cleared on reopening. Previous responses and resolutions stay in the case history.

If the destination has no active lead, management reviews incoming handoffs in Overview and staffing decisions in Management. These vacancy checks apply to staffing and handoffs only. Management can always review other users’ incident requests.

## Recycle bin and customer corrections

Company management can open any incident and select **Delete incident**. Confirming moves the saved case to **Overview → Recycle bin**. The linked request, handoff and published guide are hidden until restoration. There is no automatic purge. Restoration retains the original history, creation time and SLA clock. Open work returns to the queue if its owner is no longer available in that team.

Use **Edit customer** in Customers or open an incident to add or correct its customer name, email, company and channel. Changes apply only to that record and its linked request. Other cases may share an email address and are left unchanged. Activity records identify the editor and case without copying contact values into the log.

## Complaint lifecycle

Customer Care and management route complaints. Leads assign team work. Assignees record responses and can flag Pending with a reason or mark Resolved with a resolution. The owner or responsible lead may request a handoff. The receiving lead accepts and assigns or declines with a reason. The same incident retains the conversation, decisions and status changes. Refresh the queue for new work. Concurrent edits require the latest case version.

Runbooks searches resolved cases visible to the user and company guides. The responsible lead can publish a reusable guide after removing identifying information. Reopening withdraws the guide. Review the text manually before publishing. Staff counts reflect recorded activity in visible cases, not time worked or an automatic recommendation for promotion.

## Run locally

Use Node.js 24. Run npm test for the unit and HTTP integration suites. Run npm start and visit http://127.0.0.1:8080/#activate using the one-time code in .relay-data/activation.txt. The administrator username is admin. This development server binds to loopback, uses native SQLite and needs no cloud credentials. Keep the data directory private. Use the HTTP server for sign-in.

## Deployment and design

Vercel runs build.js to copy only frontend assets into public/. The /api/relay Node function uses pg and a production-only DATABASE_URL from Neon PostgreSQL. For a separate deployment set RELAY_SETUP_HASH to the SHA-256 hex digest of a new cryptographically random 32-byte hex activation string. Keep the original string offline. The default project-specific digest only works before the first admin exists. Never commit an activation string or database URL.

The database registers clients and keeps separate server-selected tables per company. ABC keeps the original tables. A single transaction lock serializes writes and reads across clients. Passwords use salted scrypt. The API checks roles, ticket visibility and session validity on every private request. Production cookies are Secure, HttpOnly and SameSite=Strict and expire after eight hours. GET /api/relay reports database readiness without returning user data.

This portfolio implementation targets small teams. The server returns a complete authorized snapshot, stores ticket history in each case and serializes transactions. Larger deployments would need pagination, narrower locking, monitoring, managed identity and tested recovery. There is no automated email delivery or self-service administrator recovery. Use fictional data for evaluation.

## Technical design

- HTML5, responsive CSS Grid, vanilla JavaScript and browser storage. No external inference requests, keys or build dependencies.
- **engine.js** builds a sparse binary TF–IDF index from company guides and accessible resolutions. ABC also includes 15 authored examples. Each token receives weight 1 + ln((1 + N)/(1 + document frequency)). Cosine similarity ranks evidence. The top three neighbours vote by squared similarity. The classifier defers when the top similarity is below 0.22 or the best vote is less than 1.4 times the runner-up. Active-case similarity of at least 0.45 flags a possible duplicate. These thresholds are heuristic. A person chooses the final service.
- **Capacity lab** uses a seeded pseudo-random generator and 1,000 independent service-time samples per ticket. For each trial, the next job goes to the earliest available agent. Dispatch policies share the same per-ticket draws. The dashboard reports expected missed deadlines, per-ticket risk and the 90th percentile of the time until the backlog clears. The model assumes identical agents, exponential remaining work, no arrivals, no preemption and no shift boundaries. It is a scenario model, not a calibrated forecast.
- **rules.js** defines 1, 4, 8 and 24 elapsed-hour deadlines from creation. Reopening keeps the original creation time. **app.js** handles queue state, notes, validation, persistence and CSV escaping. **studio.js** connects the analytical views to that state.

## Evaluation and limitations

The ABC evaluation uses 15 synthetic queries, three per service, excluded from the index. The baseline routes 13 correctly and defers two. These hand-authored examples overlap the vocabulary of the corpus. They are suitable for regression checks only. A realistic study would use anonymised incidents split by time, measure per-class precision and recall, and backtest simulated risk against observed outcomes.

This is lexical retrieval with a nearest-neighbour classifier. It does not generate text or use an LLM. Results can miss synonyms and depend on the quality of local resolutions. The private workplace only indexes cases available to the signed-in user.


