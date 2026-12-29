'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../server/controllers/ideaCouncilController.js'), 'utf8');
const start = src.indexOf("    if (format === 'md') {");
const end = src.indexOf('    // HTML print-ready format', start);
assert.ok(start !== -1 && end > start);
const render = vm.runInNewContext('(function (finalReport, title, reportFilename, res) { const format = "md";\n' + src.slice(start, end) + '\n})', {});
const sample = {
  verdict: 'VALIDATE_FIRST', sevenDayBuildVerdict: 'NO', executiveSummary: 'Fictional summary',
  verdictExplanation: 'Fixture explanation', strongestOpportunity: 'Fixture opportunity',
  biggestRisk: 'Fixture risk', top3Assumptions: ['Assumption'], criticalQuestion: 'Question?',
  validationPlan: {hypothesis: 'Test', targetAudience: 'Example audience', channel: 'Fixture', suggestedDuration: '14 days', successMetric: 'Example metric', stopCondition: 'Example stop'}
};
const invoke = (scope) => {
  const headers = {};
  const res = { setHeader(key, value) { headers[key] = value; }, send(body) { return { body, headers }; } };
  return render({...sample, sevenDayMvpScope: scope}, 'Fictional report', 'idea-report-fixture-id.md', res);
};
const cases = [
  ['legacy array', ['First','Second'], '- First\n- Second'],
  ['schema approved object', {coreFeatures:['First','Second'],uniqueWedge:'Separate context'}, '- First\n- Second'],
  ['empty array', [], ''],
  ['missing scope', undefined, ''],
  ['null scope', null, ''],
  ['empty coreFeatures', {coreFeatures:[]}, ''],
  ['incorrect coreFeatures', {coreFeatures:'not an array'}, ''],
  ['unexpected primitive', 'not list', ''],
  ['blank malformed entries', {coreFeatures:['First','',null,'  ','Second']}, '- First\n- Second'],
  ['Arabic coreFeatures', {coreFeatures:['فكرة أولى','فكرة ثانية']}, '- فكرة أولى\n- فكرة ثانية'],
  ['legacy mixed numbers', ['First',2,0,-1.5,null,'',{},[],false,'Second'], '- First\n- 2\n- 0\n- -1.5\n- Second'],
  ['finite object numeric features', {coreFeatures:[3,NaN,Infinity,-Infinity,'نص']}, '- 3\n- نص']
];
for (const [name, scope, expected] of cases) {
  test(name, () => {
    const {body,headers} = invoke(scope);
    const section = body.split('## 7-Day MVP Scope\n')[1].split('\n\n## Validation Plan')[0];
    assert.equal(section, expected);
    assert.equal(headers['Content-Type'], 'text/markdown; charset=utf-8');
    assert.match(headers['Content-Disposition'], /\.md"/);
    assert.match(body, /Fictional report/);
    assert.match(body, /14 days/);
    assert.match(body, /Example stop/);
  });
}
