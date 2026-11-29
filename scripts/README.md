# SecScan pull request reviews

The Backend CI workflow runs the 8 existing backend tests and the 8 PR script tests.
After they pass, a separate job reviews the complete PR diff using the deployed
SecScan service and uploads its findings and coverage Markdown files.

Essentially, sec-scan will review its own pull requests. 
To see an example of this, go to pull requests and see "Add intentionally flawed SecScan demo"
Click 'checks' to see the automated tests.
Download the available artifact in order to see both an example of sec scan output when
sec-scan finds a SQL injection vulnerability, as well as an example of this workflow. 

Alternatively, see Sec-Scan-VSCode-Extension/sampleOutput
