import { execFile } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const require = createRequire(import.meta.url);
const { backendUrl, reviewCode } = require('../extension/out/secScan.js');
const { saveReports } = require('../extension/out/saveReports.js');
const exec = promisify(execFile);

async function diff(args, cwd) {
    try {
        return (await exec('git', ['-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-textconv', ...args],
            { cwd, maxBuffer: 2 * 1024 * 1024 })).stdout;
    } catch (error) {
        if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('PR diff is too large; review not run. Split this PR into smaller changes.');
        throw error;
    }
}

export async function scanPullRequest({ base, head, pr, output = 'reports/secscan', cwd = process.cwd(),
    endpoint = process.env.SECSCAN_BACKEND_URL, token = process.env.SECSCAN_INSTALLATION_TOKEN }) {
    if (!/^[a-f0-9]{40}$/.test(base || '') || !/^[a-f0-9]{40}$/.test(head || '')) throw new Error('Supply full base and head commit SHAs.');
    if (!/^[1-9][0-9]*$/.test(String(pr || ''))) throw new Error('Supply a positive pull request number.');
    const comparison = `${base}...${head}`;
    // Three dots compares the PR head with its merge base, including every PR commit.
    // Disabling external diff/text conversion prevents repository-configured commands.
    const stats = (await diff(['--no-renames', '--numstat', '-z', comparison, '--'], cwd)).split('\0').filter(Boolean);
    const binaryFiles = stats.filter(row => row.startsWith('-\t-\t')).map(row => row.slice(4));
    const textFiles = stats.length - binaryFiles.length;
    const patch = await diff(['--no-renames', '--unified=20', comparison, '--'], cwd);
    const input = [
        `Pull request #${pr}`,
        `Base commit: ${base}`,
        `Head commit: ${head}`,
        'Scope: changes in this PR, represented as a unified diff with up to 20 surrounding lines per hunk.',
        'Lines prefixed + are additions, - are removals from the old version, and space are unchanged context.',
        'Assess added or changed behavior; removed lines describe the previous version.',
        'Source paths and original/new line numbers are in the diff headers, not the synthetic input line numbers.',
        `Binary file contents not reviewed: ${JSON.stringify(binaryFiles)}`,
        '', patch
    ].join('\n');
    const save = async (status, reports) => {
        const metadata = [
            '# SecScan PR review', '',
            `- Status: ${status}`,
            `- Pull request: #${pr}`,
            `- Base commit: ${base}`,
            `- Head commit: ${head}`,
            '- Scope: PR diff with up to 20 surrounding lines per hunk; unchanged files are outside this review.',
            `- Text files changed: ${textFiles}`,
            `- Binary file contents not reviewed: ${JSON.stringify(binaryFiles)}`,
            '', '---', ''
        ].join('\n');
        const files = await saveReports(resolve(cwd, output), `pr-${pr}.diff`,
            reports.map(report => ({ ...report, text: metadata + '\n' + report.text })));
        return { status, files, pr, base, head };
    };
    if (!textFiles) {
        return save('skipped', [
            { prefix: 'security_review_findings', text: '# Findings\n\nReview not run: this PR has no text changes. This is not a clean security assessment.\n' },
            { prefix: 'security_review_coverage', text: '# Coverage\n\nNo source text was reviewed. Binary contents, if any, are listed above.\n' }
        ]);
    }
    const lines = input.replace(/\r?\n$/, '').split(/\r\n|\n|\r/).length;
    if (lines > 5000 || Buffer.byteLength(input) > 1024 * 1024) {
        throw new Error('PR review input exceeds 5,000 lines or 1 MiB; nothing was submitted. Split this PR into smaller changes.');
    }
    if (!endpoint) throw new Error('Set the SECSCAN_BACKEND_URL repository variable.');
    if (!/^[a-f0-9]{64}$/.test(token || '')) throw new Error('Set the SECSCAN_INSTALLATION_TOKEN repository secret to a registered installation token.');
    const result = await reviewCode(input, `pr-${pr}.diff`, 'diff', 1,
        backendUrl(endpoint), token, AbortSignal.timeout(300_000));
    const incomplete = result.warning || result.reports.length !== 2;
    const saved = await save(incomplete ? 'incomplete' : 'completed', result.reports);
    if (incomplete) throw new Error('SecScan returned an incomplete review. Any returned reports or raw response were saved; inspect the artifact.');
    return saved;
}

async function summary(text) {
    if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, text + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const { values } = parseArgs({ options: {
            base: { type: 'string' }, head: { type: 'string' }, pr: { type: 'string' },
            output: { type: 'string', default: 'reports/secscan' }
        } });
        const result = await scanPullRequest(values);
        console.log(`SecScan review ${result.status} for PR #${result.pr} at ${result.head}.`);
        for (const path of result.files) console.log(path);
        await summary([
            `### SecScan PR review: ${result.status}`, '',
            `- Pull request: #${result.pr}`,
            `- Scanned head commit: ${result.head}`,
            '- Download the reports from this run\'s Artifacts section.',
            '- Completed means the review returned both reports; findings require human review.'
        ].join('\n'));
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
        await summary('### SecScan PR review: incomplete\n\n' + error.message);
    }
}
