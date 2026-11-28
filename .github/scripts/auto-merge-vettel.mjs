// A trusted default-branch workflow invokes this after Check Bored CI completes.
// Never check out or execute PR code in this script's privileged workflow.
import fs from 'node:fs';

const VETTEL_ACCOUNT_IDS = new Set([188396997, 307236910]); // PenguinV360, penguinv360-jpg
import { classify } from '../../scripts/ci-scope.mjs';

export function isAllowedGameFile(filename) { return !classify([filename]).full; }
export function relevantJobsPassed(jobs) {
  return ['scope','vettel-games'].every(name => jobs.some(job => job.name === name && job.conclusion === 'success'));
}

const log = message => console.log(message);
const note = message => log(`::notice::${message}`);
const warn = message => log(`::warning::${message}`);
const repo = process.env.GITHUB_REPOSITORY;
const readToken = process.env.GITHUB_TOKEN;
const mergeToken = process.env.BORED_AUTOMERGE_TOKEN;
const eventFile = process.env.GITHUB_EVENT_PATH;

async function api(path, token, method = 'GET', body) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path}: HTTP ${response.status}: ${payload.message || 'Unknown error'}`);
  return { payload, response };
}

async function changedFiles(number) {
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const { payload } = await api(`pulls/${number}/files?per_page=100&page=${page}`, readToken);
    if (!Array.isArray(payload)) throw new Error('Unexpected changed-files response');
    files.push(...payload);
    if (payload.length < 100) return files;
  }
  throw new Error('PR too large to classify safely');
}

// A concurrent changelog or game merge can advance main between GitHub's
// mergeability calculation and its merge request. Retry only that transient
// response, never a conflict, denied permission, or changed PR head.
export async function mergeWithRetry(pr, request = api, pause = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const number = pr.number;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {
      await pause(attempt * 1500);
      const { payload: current } = await request(`pulls/${number}`, readToken);
      if (current.head?.sha !== pr.head.sha || current.head?.ref !== pr.head.ref ||
          current.head?.repo?.full_name !== pr.head.repo.full_name ||
          current.base?.ref !== 'main' || current.base?.repo?.full_name !== pr.base.repo.full_name ||
          current.user?.id !== pr.user.id || current.draft) throw new Error(`PR #${number} changed while retrying; fresh CI required.`);
      if (current.merged === true) return { merged: true };
      if (current.state !== 'open') throw new Error(`PR #${number} is no longer open.`);
    }
    try {
      const { payload } = await request(`pulls/${number}/merge`, mergeToken, 'PUT', {
        sha: pr.head.sha, merge_method: 'merge',
      });
      return payload;
    } catch (error) {
      if (attempt === 2 || !/HTTP 405: Base branch was modified/i.test(error.message)) throw error;
      note(`PR #${number}: main advanced during merge; rechecking the same head.`);
    }
  }
}

export async function run() {
  if (!repo || !readToken || !eventFile) throw new Error('Missing Actions event or read token');
  if (repo !== 'bassdrum4/bored') throw new Error('This workflow only operates in bassdrum4/bored');
  const event = JSON.parse(fs.readFileSync(eventFile, 'utf8'));
  const ci = event.workflow_run;
  if (ci?.name !== 'Check Bored' || ci.event !== 'pull_request' || !['success', 'failure'].includes(ci.conclusion)) {
    note('Not a completed pull-request Check Bored run; nothing to merge.');
    return;
  }
  // GitHub sometimes reports an empty workflow_run.pull_requests array even
  // for a same-repository PR. Resolve the exact current head SHA instead.
  const candidates = new Set((ci.pull_requests || []).map(pr => pr.number).filter(Number.isInteger));
  if (candidates.size === 0) {
    for (let page = 1; page <= 5; page++) {
      const { payload: prs } = await api(`pulls?state=open&per_page=100&page=${page}`, readToken);
      if (!Array.isArray(prs)) throw new Error('Unexpected open-PR response');
      for (const pr of prs) {
        if (pr.head?.sha === ci.head_sha && pr.head?.repo?.full_name === repo) candidates.add(pr.number);
      }
      if (prs.length < 100) break;
    }
  }
  if (candidates.size === 0) {
    note('No open PR matches the completed CI run head. Nothing to merge.');
    return;
  }
  for (const number of candidates) {
    const { payload: pr } = await api(`pulls/${number}`, readToken);
    if (pr.state !== 'open' || pr.draft || pr.base?.ref !== 'main' ||
        pr.head?.repo?.full_name !== repo || pr.base?.repo?.full_name !== repo ||
        !VETTEL_ACCOUNT_IDS.has(pr.user?.id) ||
        !(VETTEL_ACCOUNT_IDS.has(ci.actor?.id) || ci.actor?.id === 255225351) || // Owner retargets/reruns
        !ci.head_sha || ci.head_sha !== pr.head?.sha) {
      note(`PR #${number}: not an eligible, current Vettel game-only update.`);
      continue;
    }
    const files = await changedFiles(number);
    const disallowed = files.filter(f =>
      f.status === 'removed' || f.status === 'renamed' ||
      !isAllowedGameFile(f.filename) ||
      (f.previous_filename && !isAllowedGameFile(f.previous_filename)));
    if (!files.length || disallowed.length) {
      note(`PR #${number}: manual review required (${disallowed.slice(0, 5).map(f => f.filename).join(', ') || 'no changes'}${disallowed.length > 5 ? ', …' : ''}).`);
      continue;
    }
    // The dedicated changed-game job is independent of unrelated checks.
    const { payload: jobList } = await api(`actions/runs/${ci.id}/jobs?per_page=100`, readToken);
    if (!relevantJobsPassed(jobList.jobs || [])) {
      note(`PR #${number}: relevant CI tests have not passed. Manual review required.`);
      continue;
    }
    if (!mergeToken) {
      warn(`PR #${number} eligible, but BORED_AUTOMERGE_TOKEN secret is not configured. Manual review still applies.`);
      continue;
    }
    // Preserve ancestry so stacked game PRs can be retargeted after their parent lands.
    // The bypass-capable owner's token is used for the SHA-locked merge and safe retargeting.
    // GitHub refuses if the PR head changes after classification or CI.
    const result = await mergeWithRetry(pr);
    if (result.merged !== true) throw new Error(`PR #${number} was not merged: ${result.message || 'Unknown reason'}`);
    note(`Automatically merged vetted game-only PR #${number} after the relevant Check Bored jobs passed.`);
    // Only retarget trusted same-repo children of this exact merged branch.
    // Retargeting never merges a child: its own fresh main-targeted CI and full
    // allowlist check must run before it can merge. The owner token triggers CI.
    for (let page = 1; page <= 5; page++) {
      const { payload: children } = await api(`pulls?state=open&base=${encodeURIComponent(pr.head.ref)}&per_page=100&page=${page}`, readToken);
      for (const child of children) {
        if (child.draft || child.base?.ref !== pr.head.ref || child.head?.repo?.full_name !== repo ||
            child.base?.repo?.full_name !== repo || !VETTEL_ACCOUNT_IDS.has(child.user?.id)) continue;
        const { payload: comparison } = await api(`compare/${pr.head.sha}...${child.head.sha}`, readToken);
        if (comparison.merge_base_commit?.sha !== pr.head.sha || comparison.status !== 'ahead') continue;
        const childFiles = await changedFiles(child.number);
        if (!childFiles.length || childFiles.some(f => f.status === 'removed' || f.status === 'renamed' ||
            !isAllowedGameFile(f.filename) || (f.previous_filename && !isAllowedGameFile(f.previous_filename)))) continue;
        try {
          await api(`pulls/${child.number}`, mergeToken, 'PATCH', { base: 'main' });
          note(`Retargeted stacked PR #${child.number} to main for fresh CI.`);
        } catch (error) { warn(`PR #${child.number}: retarget manually: ${error.message}`); }
      }
      if (children.length < 100) break;
    }
  }
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  run().catch(error => { console.error(error.message); process.exitCode = 1; });
}
