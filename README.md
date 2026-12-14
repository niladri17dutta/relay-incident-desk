# Relay | Incident intelligence and capacity planning

[Open the production demo](https://relay-incident-desk-theta.vercel.app/)

Relay is a browser-based decision support project for an IT operations team. It explores two questions. Can a service desk route short incident summaries while deferring uncertain cases? How would staffing and dispatch order affect missed resolution deadlines?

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

This is lexical retrieval with a nearest-neighbour classifier. It does not generate text or use an LLM. Results can miss synonyms and depend on the quality of local resolutions. No shared backend, account permissions or durable audit log. Use fictional data only.

## Run

Open index.html or run `python -m http.server 8080` from the repository and visit http://localhost:8080. Run `node --test rules.test.js engine.test.js` with Node 20+. Tests include an analytical check against the exponential survival function. Vercel serves the repository root as a static project.
