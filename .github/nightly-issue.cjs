// Opens, comments on, or closes the one issue that means "the nightly publish is not on a fresh archive".
// Lookups use the nightly-failure label, so a pull request and the first page of unrelated issues are not in the way.
const LABEL = 'nightly-failure';
const TITLE = 'Nightly data build needs a look';

function pickIssue(items) {
  return (Array.isArray(items) ? items : []).find((i) => i && !i.pull_request) || null;
}

function runUrl(context) {
  return context.serverUrl + '/' + context.repo.owner + '/' + context.repo.repo + '/actions/runs/' + context.runId;
}

async function ensureLabel(github, owner, repo) {
  try {
    await github.rest.issues.getLabel({ owner, repo, name: LABEL });
  } catch (e) {
    const status = e.status || (e.response && e.response.status);
    if (status !== 404) throw e;
    await github.rest.issues.createLabel({
      owner, repo, name: LABEL, color: 'b60205',
      description: 'The nightly build could not publish a fresh Cricsheet archive',
    });
  }
}

async function findOpen(github, owner, repo) {
  const found = await github.rest.issues.listForRepo({
    owner, repo, state: 'open', labels: LABEL, per_page: 20,
  });
  return pickIssue(found.data);
}

// action: 'open' comments or creates. 'close' comments and closes after a fresh deploy.
async function nightlyIssue({ github, context, action, detail }) {
  const { owner, repo } = context.repo;
  const run = runUrl(context);
  if (action === 'close') {
    const existing = await findOpen(github, owner, repo);
    if (!existing) return;
    await github.rest.issues.createComment({
      owner, repo, issue_number: existing.number,
      body: 'Run ' + run + ' downloaded a valid Cricsheet archive and the Pages deploy succeeded. Closing.',
    });
    await github.rest.issues.update({ owner, repo, issue_number: existing.number, state: 'closed' });
    return;
  }
  await ensureLabel(github, owner, repo);
  const body = 'Run ' + run + '\n\n' + (detail || 'This run did not publish a fresh Cricsheet archive. The live site keeps the last successful deploy.');
  const existing = await findOpen(github, owner, repo);
  if (existing) await github.rest.issues.createComment({ owner, repo, issue_number: existing.number, body });
  else await github.rest.issues.create({ owner, repo, title: TITLE, body, labels: [LABEL] });
}

module.exports = { LABEL, TITLE, pickIssue, nightlyIssue };
