# Relay | IT incident desk

A frontend portfolio project for a service desk handling payment, identity, network, data and workplace incidents. Built with semantic HTML, responsive CSS and vanilla JavaScript. No build step or dependencies.

## Run and review

Open index.html in a modern browser. For a local server run `python -m http.server 8080` and visit http://localhost:8080. Run `node --test rules.test.js` with Node 20+.

1. Select Overdue and open the checkout incident. Check its owner and original deadline.
2. Change status to Resolved. Try saving without a note, then record how service was restored.
3. Reopen the record to review its history. Filter by Resolved and export the results to CSV.
4. Create an incident, reload to check persistence, then reset the demo to restore fictional records.

## Design decisions

- rules.js isolates validation, deadline arithmetic and CSV escaping for unit tests.
- app.js manages the form, queue, local storage and export. User text is inserted through textContent.
- Resolution targets are 1, 4, 8 and 24 elapsed hours from creation. Priority changes recalculate the deadline. Resolution stops the clock. Reopening retains the original creation time. Counts cover the entire queue. Export follows active filters.
- This single-browser simulation has no shared database, access controls or server audit trail. Only use fictional data. A production version would enforce transitions on a server, authenticate staff and handle concurrent edits.

## Deployment

Import the repository on Vercel as a static site with the root directory selected. Leave the build command blank. No environment variables are needed.

