'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../server/controllers/ideaCouncilController.js'), 'utf8');
const start = source.indexOf('async function exportIdeaReport(req, res) {');
const end = source.indexOf('\nmodule.exports =', start);
assert.ok(start >= 0 && end > start);
const makeReport = (days, scope) => ({
  verdict: 'BUILD', sevenDayBuildVerdict: 'YES', executiveSummary: 'Fictional summary',
  verdictExplanation: 'Fictional explanation', strongestOpportunity: 'Fixture opportunity', biggestRisk: 'Fixture risk',
  top3Assumptions: ['One'], criticalQuestion: 'Question?', sevenDayMvpScope: scope,
  validationPlan: { hypothesis: 'Example', suggestedDuration: days, channel: 'Test', successMetric: 'Test' }
});
const reports = [
  { roundNumber: 1, encryptedFinalReport: makeReport('14 days', ['One', 'Two']) },
  { roundNumber: 2, encryptedFinalReport: makeReport('7 days', { coreFeatures: ['Three', 4, ''] }) }
];
function sandbox(history = reports, lang = 'en') {
  const context = {
    getUserId: () => 'fictional-user',
    IdeaProject: { findOne: async () => ({ _id: 'fictional-idea', latestRunId: 'latest', encryptedTitle: 'Fictional report', outputLanguage: lang }) },
    IdeaEvaluationRun: {
      findOne: async () => history.at(-1),
      find: () => ({ sort: () => ({ lean: async () => history }) })
    },
    decryptIdeaJson: x => x, decryptIdeaField: x => x,
    logger: { error() {} }
  };
  const handler = vm.runInNewContext(source.slice(start, end) + '\nexportIdeaReport', context);
  return async (format, round) => {
    const headers = {};
    let status = 200;
    const reply = {
      status(value) { status=value; return this; },
      json(body) { return { status, body, headers }; },
      setHeader(key, value) { headers[key]=value; },
      send(body) { return { status, body, headers }; }
    };
    return handler({ params: { ideaId:'fictional-idea' }, query: round === undefined ? {format} : {format,round} }, reply);
  };
}
for(const format of ['markdown','html']) {
  test(format + ' exact 1 → 2 → 1 content', async () => {
    const call = sandbox();
    for(const [round,days,other] of [['1','14 days','7 days'],['2','7 days','14 days'],['1','14 days','7 days']]) {
      const result = await call(format,round);
      assert.equal(result.status,200);
      assert.ok(result.body.includes('Round '+round));
      assert.ok(result.body.includes(days));
      assert.ok(!result.body.includes(other));
      if(format==='markdown') assert.ok(result.headers['Content-Disposition'].endsWith('-round-'+round+'.md"'));
    }
  });
  test(format + ' legacy latest export unchanged in title and duration', async () => {
    const result=await sandbox()(format);
    assert.equal(result.status,200);
    assert.ok(result.body.includes('7 days'));
    assert.ok(!result.body.includes('Round 2'));
    if(format==='markdown') assert.equal(result.headers['Content-Disposition'],'attachment; filename="idea-report-fictional-idea.md"');
  });
  test(format + ' missing selected report returns a not-found result, never latest content', async () => {
    const result = await sandbox([{roundNumber:1,encryptedFinalReport:null},reports[1]])(format,'1');
    assert.equal(result.status,404);
    assert.ok(!JSON.stringify(result.body).includes('7 days'));
  });
}
test('Arabic selected-report title and MVP formatting retained', async () => {
  const result = await sandbox(reports,'ar')('markdown','2');
  assert.equal(result.status,200);
  assert.ok(result.body.includes('الجولة 2'));
  assert.ok(result.body.includes('- Three\n- 4'));
});
test('legacy history missing a round number uses the displayed ordinal', async () => {
  const result = await sandbox([{encryptedFinalReport:reports[0].encryptedFinalReport},reports[1]])('markdown','1');
  assert.equal(result.status,200);
  assert.ok(result.body.includes('14 days'));
});
test('duplicate round number returns a not-found result without silently guessing', async () => {
  const result=await sandbox([reports[0],{...reports[1],roundNumber:1}])('markdown','1');
  assert.equal(result.status,404);
});
