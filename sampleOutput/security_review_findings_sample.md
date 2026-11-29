# SecScan PR review

- Status: completed
- Pull request: #3
- Base commit: ee4866726a6e6b58bab871b9e4cee877d2d8f029
- Head commit: 72785961b9f11fd0ffe62dfc598d1d941fd53660
- Scope: PR diff with up to 20 surrounding lines per hunk; unchanged files are outside this review.
- Text files changed: 3
- Binary file contents not reviewed: ["examples/.README.md.un~"]

---

# SECURITY FINDINGS

## Contents

- [Review overview](#review-overview)
- [Findings](#findings)
  - [F-001 — SQL injection in `findUser`](#f-001)
- [Needs context](#needs-context)
  - [Q-001 — Binary backup file contents unavailable](#q-001)
- [Coverage](#coverage)
- [Limitations](#limitations)
- [Full review coverage](security_review_coverage.md#security-review-coverage)

## Review overview

- **Review:** Pull request #3 (`ee4866726a6e6b58bab871b9e4cee877d2d8f029` → `72785961b9f11fd0ffe62dfc598d1d941fd53660`)
- **Scope:** Added code in `examples/secscan-demo.mjs:1-6`; README additions reviewed as contextual documentation; binary `examples/.README.md.un~` unavailable
- **Context:** JavaScript ES module; `req.query.username` is attacker-influenced request data and is concatenated into a database query. The database driver, callers, and deployment configuration were not supplied.
- **Primary:** QUERY — constructs a SQL statement from request-controlled data
- **Secondary:** CORE; mandatory overlay: U
- **Review status:** PARTIAL
- **Summary:** 1 supported finding; 5 FOUND, 36 NOT_APPLICABLE, 0 NEEDS_CONTEXT, and 0 NOT_REVIEWED selected check evaluations out of 41. One binary file remains unavailable for inspection.

## Findings

### F-001

**F-001 | High | High | SQL injection in `findUser`**

- **Checks:** QUERY-01, QUERY-09, U-01, U-09, U-19; CWE: CWE-89
- **Location:** `examples/secscan-demo.mjs:3-5` — `findUser`
- **Evidence and impact:** The attacker-controlled `req.query.username` value is concatenated directly into SQL text: `username = '` + `username` + `'`. A caller able to invoke this function can alter the query grammar, potentially bypassing the intended username predicate, reading or modifying database data depending on the database account's privileges, or causing expensive queries.
- **Preconditions:** The function must be reachable by an attacker-controlled request path and `db` must execute the constructed string as SQL. The README states that the example is not imported by the application, but no complete caller or build configuration was supplied.
- **Fix:** Use a parameterized query with a bound username value, such as a driver-specific placeholder and parameter array. Apply an appropriate maximum length and expected-type validation at the request boundary, while retaining parameterization as the SQL safety control. Review the database account to ensure it has only the required read permissions.
- **Validation:** Suggested: submit a username containing a quote and SQL metacharacters and verify that it is treated as a literal value; separately verify that the generated database call uses a bound parameter rather than interpolated SQL. Not executed.

## Needs context

### Q-001

**Q-001 | Scope limitation | Binary backup file contents unavailable**

- **Needed:** The contents or confirmed file type of `examples/.README.md.un~` if this artifact is included in the review scope and can contain executable or security-relevant material.

## Coverage

- **Coverage:** FOUND=5; NOT_OBSERVED=0; NOT_APPLICABLE=36; NEEDS_CONTEXT=0; NOT_REVIEWED=0; total=41

## Limitations

- **Limitations:** `examples/.README.md.un~` is a binary file whose contents were not supplied. Database driver behavior, callers, CI configuration, and deployment reachability were not available. No program or tests were executed.



