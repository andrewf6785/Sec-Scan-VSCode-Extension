# Intentionally flawed PR demo

`secscan-demo.mjs` deliberately contains SQL injection. The application does not import it.

Opening a pull request into `main` will:

1. Run all 16 automated tests.
2. If they pass, submit the PR diff to SecScan.
3. Upload findings and coverage reports as a downloadable artifact in GitHub Actions.

Expected finding: **SQL injection**. A green review check means the review completed; findings still require human review.

This demonstration pr will remain unmerged, obviously.
