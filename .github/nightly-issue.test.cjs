const assert = require('node:assert/strict');
const { pickIssue } = require('./nightly-issue.cjs');

const pr = { number: 1, title: 'Bump something', pull_request: { url: 'https://example/pulls/1' } };
const issue = { number: 2, title: 'Nightly data build needs a look' };
assert.equal(pickIssue([pr, issue]), issue);
assert.equal(pickIssue([pr]), null);
assert.equal(pickIssue({ message: 'Not Found' }), null);
assert.equal(pickIssue(null), null);
console.log('nightly issue lookup checks passed');
