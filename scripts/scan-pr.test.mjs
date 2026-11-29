import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { scanPullRequest } from './scan-pr.mjs';

const exec = promisify(execFile);
const token = 'a'.repeat(64);
const script = fileURLToPath(new URL('./scan-pr.mjs', import.meta.url));
const reports = [
    { prefix: 'security_review_findings', text: '# Findings\nExample issue for manual review.\n' },
    { prefix: 'security_review_coverage', text: '# Coverage\nReviewed supplied changes only.\n' }
];

async function repository(t) {
    const dir = await mkdtemp(join(resolve(tmpdir()), 'secscan-pr-test-'));
    assert.ok(dir.startsWith(join(resolve(tmpdir()), 'secscan-pr-test-')));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const git = async (...args) => (await exec('git', args, { cwd: dir })).stdout.trim();
    const commit = async () => {
        await git('add', '.');
        await git('-c', 'user.name=SecScan Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture');
        return git('rev-parse', 'HEAD');
    };
    await git('init', '-q', '--initial-branch=main');
    await writeFile(join(dir, 'app.mjs'), 'export const value = 1;\n');
    await writeFile(join(dir, 'unchanged.txt'), 'UNCHANGED_FILE_MARKER\n');
    const base = await commit();
    await git('switch', '-qc', 'feature');
    return { dir, git, commit, base };
}

async function backend(t, data = { reports }, status = 200) {
    const requests = [];
    const server = createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        requests.push({ path: req.url, authorization: req.headers.authorization,
            body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(data));
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    return { endpoint: `http://127.0.0.1:${server.address().port}`, requests };
}

test('reviews every PR commit from the merge base and saves both reports with provenance', async t => {
    const { dir, git, commit } = await repository(t);
    await writeFile(join(dir, 'app.mjs'), 'export const value = 2;\n');
    await commit();
    await writeFile(join(dir, 'second file.mjs'), 'export const second = true;\n');
    await writeFile(join(dir, 'image.bin'), Buffer.from([0, 1, 2, 3]));
    const head = await commit();
    // Changes added to main after branching must not appear as PR changes.
    await git('switch', '-q', 'main');
    await writeFile(join(dir, 'main-only.txt'), 'BASE_ONLY_MARKER\n');
    const base = await commit();
    const { endpoint, requests } = await backend(t);
    const result = await scanPullRequest({ base, head, pr: '12', cwd: dir, endpoint, token });
    assert.equal(result.status, 'completed');
    assert.equal(requests.length, 1);
    assert.equal(requests[0].path, '/review');
    assert.equal(requests[0].authorization, `Bearer ${token}`);
    assert.equal(requests[0].body.language, 'diff');
    assert.equal(requests[0].body.filename, 'pr-12.diff');
    assert.match(requests[0].body.code, /\+export const value = 2/);
    assert.match(requests[0].body.code, /-export const value = 1/);
    assert.match(requests[0].body.code, /second file\.mjs/);
    assert.match(requests[0].body.code, /image\.bin/);
    assert.doesNotMatch(requests[0].body.code, /BASE_ONLY_MARKER|UNCHANGED_FILE_MARKER/);
    assert.equal(result.files.length, 2);
    const findings = await readFile(result.files[0], 'utf8');
    const coverage = await readFile(result.files[1], 'utf8');
    assert.match(findings, /Example issue for manual review/);
    assert.ok(findings.includes(head) && findings.includes(base));
    assert.match(coverage, /Status: completed/);
    assert.match(coverage, /Binary file contents not reviewed: \["image.bin"\]/);
    assert.equal((await git('rev-parse', 'HEAD')), base);
});

test('binary-only changes are explicitly skipped without a backend request', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'image.bin'), Buffer.from([0, 1, 2, 3]));
    const head = await commit();
    const { endpoint, requests } = await backend(t);
    const result = await scanPullRequest({ base, head, pr: '13', cwd: dir, endpoint, token: '' });
    assert.equal(result.status, 'skipped');
    assert.equal(requests.length, 0);
    assert.match(await readFile(result.files[0], 'utf8'), /not a clean security assessment/);
    assert.match(await readFile(result.files[1], 'utf8'), /image.bin/);
});

test('oversized line count is rejected before any model request', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'large.mjs'), 'const value = 1;\n'.repeat(5001));
    const head = await commit();
    const { endpoint, requests } = await backend(t);
    await assert.rejects(scanPullRequest({ base, head, pr: '14', cwd: dir, endpoint, token }), /exceeds 5,000 lines or 1 MiB/);
    assert.equal(requests.length, 0);
});

test('oversized byte count is rejected without truncating the submitted input', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'large.mjs'), 'x'.repeat(1024 * 1024 + 1));
    const head = await commit();
    const { endpoint, requests } = await backend(t);
    await assert.rejects(scanPullRequest({ base, head, pr: '15', cwd: dir, endpoint, token }), /exceeds 5,000 lines or 1 MiB/);
    assert.equal(requests.length, 0);
});

test('missing coverage preserves the raw response and fails the review', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'app.mjs'), 'export const value = 2;\n');
    const head = await commit();
    const { endpoint } = await backend(t, { warning: 'Coverage missing',
        reports: [{ prefix: 'security_review_raw_response', text: 'Raw model response' }] });
    await assert.rejects(scanPullRequest({ base, head, pr: '16', cwd: dir, endpoint, token }), /incomplete review/);
    const files = await readdir(join(dir, 'reports/secscan'));
    assert.deepEqual(files, ['security_review_raw_response_pr-16.md']);
    const raw = await readFile(join(dir, 'reports/secscan', files[0]), 'utf8');
    assert.match(raw, /Status: incomplete/);
    assert.match(raw, /Raw model response/);
});

test('quota errors fail the review instead of producing a clean report', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'app.mjs'), 'export const value = 2;\n');
    const head = await commit();
    const { endpoint, requests } = await backend(t, { error: 'quota' }, 429);
    await assert.rejects(scanPullRequest({ base, head, pr: '17', cwd: dir, endpoint, token }), /allowance reached/);
    assert.equal(requests.length, 1);
});

test('CLI writes a summary and never prints its installation token', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'app.mjs'), 'export const value = 2;\n');
    const head = await commit();
    const { endpoint } = await backend(t);
    const summary = join(dir, 'summary.md');
    const { stdout, stderr } = await exec(process.execPath,
        [script, '--base', base, '--head', head, '--pr', '18'], { cwd: dir, env: { ...process.env,
            SECSCAN_BACKEND_URL: endpoint, SECSCAN_INSTALLATION_TOKEN: token, GITHUB_STEP_SUMMARY: summary } });
    assert.match(stdout, /review completed/);
    assert.ok(!stdout.includes(token) && !stderr.includes(token));
    assert.match(await readFile(summary, 'utf8'), /findings require human review/);
    assert.ok((await readFile(summary, 'utf8')).includes(head));
});

test('CLI exits unsuccessfully with a useful summary when the secret is missing', async t => {
    const { dir, base, commit } = await repository(t);
    await writeFile(join(dir, 'app.mjs'), 'export const value = 2;\n');
    const head = await commit();
    const { endpoint, requests } = await backend(t);
    const summary = join(dir, 'summary.md');
    await assert.rejects(exec(process.execPath, [script, '--base', base, '--head', head, '--pr', '19'],
        { cwd: dir, env: { ...process.env, SECSCAN_BACKEND_URL: endpoint,
            SECSCAN_INSTALLATION_TOKEN: '', GITHUB_STEP_SUMMARY: summary } }), error => {
        assert.equal(error.code, 1);
        assert.match(error.stderr, /SECSCAN_INSTALLATION_TOKEN/);
        return true;
    });
    assert.equal(requests.length, 0);
    assert.match(await readFile(summary, 'utf8'), /review: incomplete/);
});
