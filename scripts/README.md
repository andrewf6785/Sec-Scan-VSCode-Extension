# SecScan pull request reviews

The Backend CI workflow runs the existing backend tests and the PR script tests.
After they pass, a separate job reviews the complete PR diff using the deployed
SecScan service and uploads its findings and coverage Markdown files.

## One-time setup

1. Register a dedicated CI installation from your own PowerShell terminal:

   ```powershell
   $secScanRegistration = Invoke-RestMethod -Method Post -Uri "https://cyberscurity-scan-vscode-extension.onrender.com/register"
   $secScanRegistration.token | Set-Clipboard
   ```

2. In the repository on GitHub, open **Settings → Secrets and variables → Actions**.
   Under **Secrets**, add `SECSCAN_INSTALLATION_TOKEN` and paste the copied token.
   This is an installation token, not an OpenAI API key. Keep it out of code and logs.
   Reuse it on later runs rather than registering each time.
3. Under **Variables**, add `SECSCAN_BACKEND_URL` with the value
   `https://cyberscurity-scan-vscode-extension.onrender.com`.
4. Merge this scanner setup into `main`, then create a small demonstration PR.
   The setup PR's review job explains that the helper is not in its base commit yet;
   the next PR can use the trusted helper from `main`.
5. Open the run in **Actions → Backend CI**. Download the `secscan-pr-...`
   artifact from its summary. It normally contains two files:
   `security_review_findings_pr-N.md` and `security_review_coverage_pr-N.md`.

## What is reviewed

- `git diff BASE...HEAD` includes all PR commits since the merge base, with up to
  20 context lines per hunk. The script preserves file paths and diff line numbers.
- The input is labeled as a diff, including which lines were added or removed.
  This is a review of changes, with limited surrounding context, not the entire repository.
- Binary contents are not submitted; their paths are recorded in report metadata.
  A binary-only or empty change is explicitly marked as skipped.
- Inputs above 5,000 lines or 1 MiB, including review metadata, fail without being
  submitted or truncated. Split large PRs for this proof of concept.
- Each report records the PR number and exact base/head commit SHAs.

## Tests, credentials, and outcomes

The existing eight backend tests and the eight PR script tests use local servers
and simulated model responses. They do not consume real SecScan reviews.
The later review job calls the hosted service and consumes its configured quota.
The backend source defaults to three reviews per hour and five per day per
installation; deployed environment variables can override those limits.
The review job queues requests so the shared installation has one active request.

The review job checks out the trusted base commit and compiles its client.
It fetches the PR head only to calculate a diff and never executes PR source with
the installation token. The token is supplied only to the review step.
Fork PRs and Dependabot runs skip this authenticated job; the tests still run.

A completed review means both reports were returned. Findings require human
review and do not automatically fail the job based on their severity.
Request failures and incomplete responses fail the review job. If the backend
returns a raw response instead of both reports, it is preserved in the artifact
with an incomplete status. Any generated reports are uploaded even after failure.

## Local validation

From the repository root, after installing dependencies:

```powershell
npm.cmd run compile --prefix extension
npm.cmd test --prefix backend
node --test scripts/scan-pr.test.mjs
```

To run a live review locally, set `SECSCAN_BACKEND_URL` and
`SECSCAN_INSTALLATION_TOKEN` in your terminal environment, then:

```powershell
node scripts/scan-pr.mjs --base FULL_BASE_SHA --head FULL_HEAD_SHA --pr PR_NUMBER --output "$env:TEMP/secscan-reports"
```

Both commit objects must be available in the local repository.
