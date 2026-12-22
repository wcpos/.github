import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const CODEX = 'chatgpt-codex-connector';
const RABBIT = 'coderabbitai';
const login = c => c.author?.login?.replace(/\[bot\]$/, '').toLowerCase();
const bot = c => c.author?.__typename === 'Bot' || /\[bot\]$/.test(c.author?.login) || [CODEX, RABBIT].includes(login(c));
const human = c => !!c.author && !bot(c);
const stamp = c => Date.parse(c.submittedAt || c.createdAt);
const severity = /\bP[0-3]\b|\b(critical|major|minor|blocker|severity)\b|outside diff range|potential issue/i;
// A bot that concedes inside the thread repeats the severity word ("Confirmed the P1 is resolved",
// "I shouldn't have framed it as a blocker"; monorepo 2026-11-07 and 2026-11-24) and read as a new
// finding, so the author had to acknowledge the bot's own climb-down. A bot comment is a concession
// when it carries that vocabulary and does not push back ("not yet …", "must be addressed", "still
// stands", "…, but P1: …", "should be fixed", "will be resolved once you …"); politeness ("thanks",
// "looks good") is not a concession, and `fixed-width` is a word, not a verdict. Accepted: a technical
// "is resolved before …" after a human reply reads as a concession, and a concession with a contrast
// ("fixed, but by another route") asks for one more human reply — the cheap direction.
const concession = /\b(?:resolved|fixed|addressed)\b(?!-)|\bnot a blocker\b|\bshouldn'?t have\b|\bwithdraw|\bretract|\byou(?:'re| are) (?:right|correct)\b|\bmy mistake\b|\bstands? corrected\b|\bfalse positive\b/i;
const pushback = /\b(?:but|however|still|must|should|would|ought to|please|once you|before (?:the )?merge|remains?|stands?\b(?! corrected)|not yet|has not|hasn'?t|is not\b(?! a blocker)|isn'?t\b(?! a blocker)|was not\b(?! a blocker)|wasn'?t\b(?! a blocker)|are not|aren'?t|were not|weren'?t|do(?:es)? not|don'?t|doesn'?t|needs? to be|never\s+(?:been\s+)?(?:fixed|resolved|addressed)|un(?:resolved|fixed|addressed))\b|\bnot\b(?! a blocker)(?:\s+\S+){0,2}\s+(?:fixed|resolved|addressed)\b|\*\*not\*\*/i;
// A comment concedes when every sentence that carries a severity marker concedes ("The P1 is
// resolved. P2: passing null crashes the handler." is a finding) and no sentence anywhere pushes back
// ("The P1 is fixed for authenticated requests. However, anonymous requests still crash." is a finding).
const marked = body => body.split(/\n+|(?<=[.!?])\s+/).filter(x => severity.test(x));
const concedes = body => marked(body).length > 0 && marked(body).every(x => concession.test(x)) && !pushback.test(body);

// The body without its fenced code blocks, parsed by line as CommonMark does: a fence closes only on
// a line of the opening's character, at least as long, followed by whitespace alone. A fence that
// never closes ends the stripping: it and everything after it are kept, so a malformed body can
// block the gate but a stray backtick run can never hide the text after it.
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
export function prose(body) {
  const lines = (body || '').split('\n'), kept = [];
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i]);
    if (open && !(open[1][0] === '`' && lines[i].slice(open[0].length).includes('`'))) {
      const close = new RegExp(`^ {0,3}${open[1][0]}{${open[1].length},}\\s*$`);
      const end = lines.findIndex((line, j) => j > i && close.test(line));
      if (end < 0) return [...kept, ...lines.slice(i)].join('\n');
      i = end; continue;
    }
    kept.push(lines[i]);
  }
  return kept.join('\n');
}

// Automation PRs whose shape the consuming repo's Merge Gate already validates get no Codex
// requirement: Codex refuses bot-authored `@codex review`, and nobody is asked to post one on a
// generated .pot, a translation-version bump or a Dependabot bump the project bot has approved
// (observed 2026-10-19: woocommerce-pos#2314, #2310 and #2307-#2309 all blocked on it). The
// predicate is strict on author, title and file set so an automation token cannot smuggle other
// changes under it, and the author must be a Bot account so a user registered under a bot's name
// does not qualify. Every other rule (threads, review bodies, drafts) still applies.
const WCPOS_BOT = 'wcpos-bot', TRANSLATIONS_CI = 'translations-ci', DEPENDABOT = 'dependabot', PROJECT_BOT = 'wcpos-project-bot';
export function automation(pr, threshold = -Infinity) {
  if (!bot(pr)) return null;
  const author = login(pr), title = pr.title || '', files = pr.files || [];
  const pot = /^chore\(i18n\): update (\S+\.pot)$/.exec(title);
  if (author === WCPOS_BOT && pot && files.length === 1 && files[0].path === pot[1]) return 'POT update';
  // The Merge Gate checks the replaced lines themselves; here a bump is one file with one or two lines replaced.
  if (author === TRANSLATIONS_CI && /^chore: update translation version to \d{4}\.\d+\.\d+$/.test(title)
    && files.length === 1 && files[0].additions === files[0].deletions && files[0].additions >= 1 && files[0].additions <= 2) return 'translation version';
  // dependabot-auto-merge approves non-major bumps on each head; that approval is the judgment reused
  // here, bound to the head like a Codex review and no older than the freshness boundary.
  if (author === DEPENDABOT && pr.reviews.some(r => login(r) === PROJECT_BOT && r.state === 'APPROVED' && r.commit?.oid === pr.headRefOid && stamp(r) >= threshold)) return 'approved Dependabot bump';
  return null;
}

// Documentation-only PRs get no Codex requirement either: Codex answers `@codex review` on a PR
// with no code with "Something went wrong / Unknown error" and never posts a head-bound state, so
// an ADR or a rules page could not merge at all (observed 2026-10-19: woocommerce-pos#2332 twice
// and #2322). A file counts as documentation when it is Markdown (`.md`, `.mdc`, `.mdx`) anywhere, or
// anything under `docs/`; one file outside that set and the PR is code. An empty file set is not
// documentation. Author is not restricted. Every other rule (threads, review bodies, drafts) still
// applies, as it does for automation PRs.
const DOCS_FILE = /(^|\/)[^/]+\.(md|mdc|mdx)$|^docs\//;
export function docsOnly(pr) {
  const files = pr.files || [];
  return files.length > 0 && files.every(f => DOCS_FILE.test(f.path || '')) ? 'docs-only' : null;
}

export function evaluate(pr) {
  const reasons = [], warnings = [];
  if (pr.state === 'MERGED') return { verdict: 'MERGED', reasons: ['Already merged.'], warnings };
  const reviews = pr.reviews.filter(r => r.state !== 'DISMISSED' && r.submittedAt);
  const comments = pr.comments;
  for (const t of pr.threads) {
    const cs = t.comments;
    if (!cs.length) continue;
    const link = cs[0].url;
    if (!t.isResolved) reasons.push(`unresolved thread: ${link}`);
    const author = login(cs[0]);
    if (author !== login(pr)) {
      // The finding is the bot's first comment or its last comment that still carries a
      // severity marker; a bot acknowledgement after a human reply ("@you Thanks for the
      // fix", "You are correct") is not a new finding and must not re-open the question.
      // A follow-up's fenced code blocks are quoted material, not the bot's verdict: CodeRabbit
      // acknowledgements quote old learnings in fences, and "zero in minor units" there kept
      // monorepo#4196's resolved, withdrawn thread blocked after every reply (2026-12-16).
      // A concession is judged on the same prose: a quoted push-back inside a fence is not the bot's verdict either.
      const findings = cs.map((c, i) => (login(c) === author && (i === 0 || (bot(cs[0]) && severity.test(prose(c.body)) && !concedes(prose(c.body)))) ? i : -1)).filter(i => i >= 0);
      const lastFinding = findings.length ? findings[findings.length - 1] : 0;
      if (!cs.slice(lastFinding + 1).some(c => bot(cs[0]) ? human(c) : login(c) && login(c) !== author))
        reasons.push(`unanswered ${bot(cs[0]) ? 'bot ' : ''}thread: ${link}`);
    }
  }
  if (pr.isDraft) reasons.push('PR is a draft');
  for (const r of reviews.filter(r => r.state !== 'APPROVED')) {
    const substantive = r.state === 'CHANGES_REQUESTED' || (bot(r) ? severity.test(r.body) : r.body.trim().length > 20);
    const mention = login(r) && new RegExp(`@${login(r)}(?:\\[bot\\])?(?![\\w\\[\\]-])`, 'i');
    const reviewRef = r.url?.match(/pullrequestreview-\d+\b/)?.[0];
    if (substantive && !comments.some(c => human(c) && stamp(c) > Date.parse(r.lastEditedAt || r.submittedAt) &&
      (mention?.test(c.body) || (reviewRef && c.body.match(/\bpullrequestreview-\d+\b/g)?.includes(reviewRef)))))
      reasons.push(`unanswered review body: ${r.url}`);
  }
  const threshold = (pr.timeline || [])
    .reduce((date, e) => Math.max(date, stamp(e)), Date.parse(pr.headCommittedAt));
  if (!Number.isFinite(threshold)) throw new Error('Missing commit timestamp');
  const requests = comments.filter(c => human(c) && /^@codex\s+review\b/im.test(c.body));
  // Codex also posts a `codex-review-state:v1 {json}` comment naming the commit it reviews
  // (observed 2026-10-17); receipts have no OID and cannot prove a pass for this head.
  // Codex keeps ONE state comment per PR and edits it in place on every push (observed
  // 2026-10-17 on monorepo#2649), so its creation time predates every later head; the
  // edit time is when the state for this head was written.
  const stateStamp = c => Date.parse(c.lastEditedAt || c.createdAt);
  // Anyone with write access can edit a bot's comment, so an edited state comment counts only
  // when its last editor is Codex itself (GraphQL `editor`). A never-edited comment has no
  // `lastEditedAt`; an edited one whose editor is unknown (null) is not trusted either.
  const ownEdit = c => !c.lastEditedAt || login({ author: c.editor }) === CODEX;
  const states = comments.filter(c => login(c) === CODEX && ownEdit(c) && c.body.includes('codex-review-state:v1')).map(c => {
    const m = c.body.match(/codex-review-state:v1\s*(\{[\s\S]*?\})\s*-->/);
    try { return { c, state: m ? JSON.parse(m[1]).code_review : null }; } catch { return { c, state: null }; }
  }).filter(x => x.state && x.state.commit_sha === pr.headRefOid && stateStamp(x.c) >= threshold);
  const stateDone = states.some(x => x.state.status === 'completed');
  const stateRunning = !stateDone && states.some(x => x.state.status === 'running');
  const reviewOnHead = reviews.some(r => login(r) === CODEX && r.commit?.oid === pr.headRefOid && stamp(r) >= threshold);
  const kind = automation(pr, threshold);
  if (kind) warnings.push(`automation PR (${kind}): Codex review not required`);
  const docs = !kind && docsOnly(pr);
  if (docs) warnings.push('docs-only PR: Codex review not required (Codex errors on PRs with no code)');
  const staleCodex = !kind && !docs && !(stateDone || reviewOnHead);
  if (staleCodex) reasons.push(stateRunning ? `Codex is reviewing ${pr.headRefOid} (state: running); wait` : `waiting for Codex on ${pr.headRefOid}`);
  const needsCodex = staleCodex && !stateRunning && !requests.some(c => stamp(c) > threshold);
  if (needsCodex) warnings.push('Codex has not reviewed this head: a repository member must post `@codex review` (bot-authored requests are refused by Codex).');
  return { verdict: reasons.length ? 'FAIL' : 'PASS', sha: pr.headRefOid, reasons, warnings, needsCodex };
}

// During a GitHub incident a GET can answer 5xx with an EMPTY body (2026-10-22: commits/{sha}/pulls
// returned 500 on one request in three, in two repos, for an hour). Parsing that as JSON reported
// "Unexpected end of JSON input" and the gate failed every re-run. A GET is retried on 5xx; a POST
// is not (a status or GraphQL mutation must not be sent twice); the body is parsed only when there is one.
const API_GET_ATTEMPTS = 3;
const API_RETRY_DELAY_MS = 1500;
async function api(path, method = 'GET', body) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is required');
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(`https://api.github.com${path}`, { method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body) });
    if (response.status >= 500 && method === 'GET' && attempt < API_GET_ATTEMPTS) {
      await response.body?.cancel(); // An unread body holds its connection (undici).
      await new Promise(resolve => setTimeout(resolve, API_RETRY_DELAY_MS * attempt));
      continue;
    }
    const text = await response.text();
    // No body, or a non-JSON one, is a failed call whatever the status: a caller spreading or
    // indexing a fake payload would fail later without the HTTP status.
    let data = null, message = 'empty body';
    if (text) { try { data = JSON.parse(text); } catch { message = `non-JSON body: ${text.slice(0, 120)}`; } }
    if (!response.ok || data === null || data.errors) throw Object.assign(new Error(`GitHub ${response.status}: ${JSON.stringify(data?.errors || data?.message || message)}`), { status: response.status });
    return data;
  }
}
const gql = async query => (await api('/graphql', 'POST', { query })).data;
const pageInfo = 'pageInfo { hasNextPage endCursor }';
const commentFields = 'author { login __typename } editor { login } body createdAt lastEditedAt url';

// Every connection, including nested thread comments, is fully paginated.
async function connection(id, type, field, fields, initial, args = '') {
  const nodes = [];
  let page = initial, cursor = null;
  do {
    if (!page) {
      const data = await gql(`{ node(id:${JSON.stringify(id)}) { ... on ${type} {
        ${field}(first:100, after:${JSON.stringify(cursor)}${args}) { nodes { ${fields} } ${pageInfo} }
      } } }`);
      page = data.node[field];
    }
    nodes.push(...page.nodes);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    page = null;
  } while (cursor);
  return nodes;
}
async function restPages(path) {
  const all = [];
  for (let page = 1; ; page++) {
    const items = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    all.push(...items);
    if (items.length < 100) return all;
  }
}
export async function loadPR(spec) {
  const match = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(spec);
  if (!match) throw new Error('Expected --pr owner/repo#number');
  const [, owner, repo, number] = match;
  const repository = `repository(owner:${JSON.stringify(owner)}, name:${JSON.stringify(repo)})`;
  const { repository: { pullRequest: pr } } = await gql(`{ ${repository} { pullRequest(number:${number}) {
    id state isDraft title author { login __typename } headRefOid url commits(last:1) { nodes { commit { committedDate } } }
  } } }`);
  if (!pr) throw new Error(`PR not found: ${spec}`);
  pr.headCommittedAt = pr.commits.nodes[0]?.commit.committedDate;
  const collect = (field, fields) => connection(pr.id, 'PullRequest', field, fields);
  pr.timeline = await connection(pr.id, 'PullRequest', 'timelineItems',
    '... on HeadRefForcePushedEvent { createdAt } ... on BaseRefChangedEvent { createdAt }',
    undefined, ', itemTypes:[HEAD_REF_FORCE_PUSHED_EVENT, BASE_REF_CHANGED_EVENT]');
  pr.reviews = await collect('reviews', 'author { login __typename } body submittedAt lastEditedAt commit { oid } state url');
  pr.comments = await collect('comments', commentFields);
  pr.files = await collect('files', 'path additions deletions');
  pr.threads = await collect('reviewThreads', `id isResolved comments(first:100) { nodes { ${commentFields} } ${pageInfo} }`);
  for (const t of pr.threads) t.comments = await connection(t.id, 'PullRequestReviewThread', 'comments', commentFields, t.comments);
  return pr;
}

async function main() {
  const args = process.argv.slice(2);
  const workflow = args[0] === '--workflow';
  const event = workflow ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : null;
  const inputSha = workflow && process.env.INPUT_SHA;
  const resolveOnly = workflow && process.env.INPUT_RESOLVE_ONLY === 'true';
  const publish = workflow && !resolveOnly && process.env.INPUT_PUBLISH !== 'false';
  let number = ['workflow_dispatch', 'workflow_run'].includes(process.env.GITHUB_EVENT_NAME) && workflow ? Number(process.env.INPUT_PR)
    : event?.pull_request?.number || (event?.issue?.pull_request && event.issue.number);
  if (workflow && !number && !inputSha) return;
  let spec = workflow ? `${process.env.GITHUB_REPOSITORY}#${number}` : args[0] === '--pr' && args[1];
  let sha = inputSha || event?.pull_request?.head?.sha;
  // Zero SHA means unknown before the live fetch; the publisher trusts only the PR number.
  if (workflow && !publish && !resolveOnly && number)
    writeFileSync(`${process.env.RUNNER_TEMP}/review-gate-target.json`, JSON.stringify({ pr: Number(number), sha: sha || '0'.repeat(40) }));
  let statusSkipped = false, pending = false;
  const status = async (state, description) => {
    if (!publish) return;
    try {
      return await api(`/repos/${process.env.GITHUB_REPOSITORY}/statuses/${sha}`, 'POST', {
        state, context: 'review-gate', description: description.slice(0, 140),
        target_url: `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`,
      });
    } catch (error) {
      if (error.status !== 403 || inputSha || ['workflow_dispatch', 'workflow_run'].includes(process.env.GITHUB_EVENT_NAME)) throw error;
      statusSkipped = true;
    }
  };
  let pr, result, associated;
  try {
    if (inputSha) {
      associated = (await restPages(`/repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/pulls`))
        .filter(p => p.state === 'open' && p.head.sha === sha);
      if (!associated.length && !resolveOnly)
        associated = (await restPages(`/repos/${process.env.GITHUB_REPOSITORY}/pulls?state=open`))
          .filter(p => p.state === 'open' && p.head.sha === sha);
      if (!associated.length && resolveOnly) {
        const commit = await api(`/repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}`);
        if (commit.parents.length === 2) {
          sha = commit.parents[1].sha;
          console.log(`Trying second parent ${sha} of merge commit ${inputSha}`);
          associated = (await restPages(`/repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/pulls`))
            .filter(p => p.state === 'open' && p.head.sha === sha);
        }
      }
      let resolvedBy = sha === inputSha ? 'head SHA' : 'merge second parent';
      const { INPUT_HEAD_OWNER: owner, INPUT_HEAD_BRANCH: branch } = process.env;
      if (!associated.length && resolveOnly && owner && branch) {
        associated = (await restPages(`/repos/${process.env.GITHUB_REPOSITORY}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`))
          .filter(p => p.state === 'open' && p.head.sha === sha);
        resolvedBy = 'owner/branch';
      }
      if (!associated.length) { console.log(`No open PRs for ${sha}; no status published.`); return; }
      console.log(`Resolved PRs by ${resolvedBy}: ${associated.map(p => `#${p.number}`).join(', ')}`);
      number = associated[0].number;
      spec = `${process.env.GITHUB_REPOSITORY}#${number}`;
    }
    if (workflow) {
      // Issue-comment events have no head SHA. Never use GITHUB_SHA (default branch).
      const current = inputSha ? associated[0] : await api(`/repos/${process.env.GITHUB_REPOSITORY}/pulls/${number}`);
      sha = current.head.sha;
      if (resolveOnly) {
        associated ||= current.state === 'open' && !current.merged ? [current] : await restPages(`/repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/pulls`);
        if (associated.some(p => p.state === 'open' && p.head.sha === sha)) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);
        else console.log(`No open PR for #${number}; no publish target.`);
        return;
      }
      if (!publish) writeFileSync(`${process.env.RUNNER_TEMP}/review-gate-target.json`, JSON.stringify({ pr: Number(number), sha }));
      pending = !current.merged && current.state === 'open';
      if (current.merged) pr = { state: 'MERGED', headRefOid: sha };
      else if (pending) await status('pending', 'Evaluating reviews on current head');
    }
    if (!pr) pr = await loadPR(spec || '');
    result = evaluate(pr);
    if (workflow && (pending || result.verdict !== 'MERGED')) {
      associated ||= await restPages(`/repos/${process.env.GITHUB_REPOSITORY}/commits/${sha}/pulls`);
      const numbers = new Set([Number(number), ...associated.filter(p => p.state === 'open' && p.head.sha === sha).map(p => p.number)]);
      const results = [];
      for (const n of numbers) {
        const loaded = n === Number(number) ? pr : await loadPR(`${process.env.GITHUB_REPOSITORY}#${n}`);
        if (loaded.state !== 'OPEN' || loaded.headRefOid !== sha) continue;
        results.push({ number: n, ...evaluate(loaded) });
      }
      if (!results.length) {
        if (pending) await status('error', 'head moved; re-evaluated on the new head');
        console.log(`No open PRs for ${sha}; ${pending ? 'head moved' : 'no status published'}.`); return;
      }
      const blocked = results.filter(r => r.verdict !== 'PASS').map(r => `#${r.number}`);
      result = { verdict: blocked.length ? 'FAIL' : 'PASS', sha, blocked,
        reasons: results.flatMap(r => r.reasons.map(s => `#${r.number}: ${s}`)),
        warnings: results.flatMap(r => r.warnings.map(s => `#${r.number}: ${s}`)),
        needsCodex: results.some(r => r.needsCodex) };
    }
  } catch (error) {
    if (!workflow) throw error;
    result = { verdict: 'FAIL', sha, retry: true, reasons: ['could not evaluate; retry'], warnings: [error.message] };
    if (sha) {
      try { await status('failure', 'could not evaluate; retry'); }
      catch (failure) { result.warnings.push(`Could not publish failure status: ${failure.message}`); }
    } else result.warnings.push('Cannot publish failure status: API unavailable and event has no PR head SHA. Retry required.');
  }
  if (workflow && pr && result.verdict !== 'MERGED') {
    try { await status(result.verdict === 'PASS' ? 'success' : 'failure', result.blocked?.length ? `Blocked PRs: ${result.blocked.join(', ')}` : result.reasons[0] || 'All review findings answered on current head'); }
    catch (error) { result.verdict = 'FAIL'; result.reasons.push(`Could not publish head status: ${error.message}`); }
  }
  if (statusSkipped) result.warnings.push('restricted token: status not published from this run; the publisher run publishes it');
  console.log(JSON.stringify({ pr: spec, ...result }, null, 2));
  if (workflow && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `## review-gate: ${result.verdict}\n\n${[...result.reasons, ...result.warnings].map(s => `- ${s}`).join('\n')}\n`);
  // The `review-gate` commit status is the gate; the publisher rewrites it on every later event.
  // The read-only event lane's check run is pinned to one event on the head and can never be
  // updated when a reviewer finishes later, so a FAIL there would stay red after the status
  // turned green (on 2026-10-22 every PR needed a manual rerun to clear it). That lane reports
  // the verdict in its log and summary and fails only when it could not evaluate at all.
  // Only that workflow lane is informational: the publisher, dispatch and the standalone
  // `--pr` CLI have no publisher behind them and keep failing on a blocked verdict.
  const eventLane = workflow && !publish && !resolveOnly;
  if (result.verdict === 'FAIL' && !statusSkipped && (!eventLane || result.retry)) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
