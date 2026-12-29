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

test('Arabic print localizes only presentation labels for round 1 and 2, keeping stored report text intact', async () => {
  const history = [1,2].map(roundNumber => ({roundNumber, encryptedFinalReport: {
    ...makeReport('', []), verdict: roundNumber===1?'BUILD':'PIVOT',
    executiveSummary: 'ملخص الجولة ' + roundNumber,
    verdictExplanation: 'شرح القرار ' + roundNumber,
    strongestOpportunity: 'فرصة السوق ' + roundNumber,
    biggestRisk: 'مخاطرة التكلفة ' + roundNumber,
    criticalQuestion: 'سؤال العميل ' + roundNumber,
    validationPlan: {suggestedDuration: roundNumber===1?'١٤ يومًا':'٧ أيام', hypothesis:'نختبر الطلب '+roundNumber, channel:'قناة تجريبية '+roundNumber, successMetric:'معيار نجاح '+roundNumber}
  }}));
  for(const [round,duration,badge] of [['1','١٤ يومًا','انطلق في البناء (ضوء أخضر)'],['2','٧ أيام','إعادة توجيه'],['1','١٤ يومًا','انطلق في البناء (ضوء أخضر)']]) {
    const result=await sandbox(history,'ar')('html',round);
    assert.equal(result.status,200);
    assert.equal(result.headers['Content-Type'],'text/html; charset=utf-8');
    assert.match(result.body, /<html lang="ar" dir="rtl">/);
    assert.ok(result.body.includes('الجولة '+round+' — تقرير لجنة الأفكار'));
    assert.ok(result.body.includes('<div class="badge">'+badge+'</div>'));
    for(const heading of ['الملخص التنفيذي','أبرز النتائج','خطة التحقق ('+duration+')']) assert.ok(result.body.includes('<h3>'+heading+'</h3>'));
    for(const label of ['أقوى فرصة','أكبر خطر','السؤال الحاسم','الفرضية','القناة','مقياس النجاح']) assert.ok(result.body.includes('<strong>'+label+':</strong>'));
    for(const text of ['ملخص الجولة','شرح القرار','فرصة السوق','مخاطرة التكلفة','سؤال العميل','نختبر الطلب','قناة تجريبية','معيار نجاح']) {
      assert.ok(result.body.includes(text+' '+round));
      assert.ok(!result.body.includes(text+' '+(round==='1'?'2':'1')));
    }
    for(const label of ['Idea Council Report','Executive Summary','Key Takeaways','Strongest Opportunity:','Biggest Risk:','Critical Question:','Validation Plan','Hypothesis:','Channel:','Success Metric:']) assert.ok(!result.body.includes(label));
  }
});

test('Arabic print translates known remaining verdicts, preserving unknown verdict and latest selection',async()=>{
  for(const [verdict,label] of [['VALIDATE_FIRST','تحقق أولاً (ضوء أصفر)'],['DO_NOT_BUILD','لا تبنِ الآن (ضوء أحمر)'],['Future status','Future status']]) {
    const history=[reports[0],{...reports[1],encryptedFinalReport:{...reports[1].encryptedFinalReport,verdict}}];
    const result=await sandbox(history,'ar')('html');
    assert.equal(result.status,200);
    assert.ok(result.body.includes('<div class="badge">'+label+'</div>'));
    assert.ok(result.body.includes('خطة التحقق (7 days)'));
    assert.ok(!result.body.includes('الجولة 2'));
  }
});

test('EN HTML and all Markdown exports and missing-language HTML match byte-for-byte baseline fixtures',async()=>{
  const hash = value => require('node:crypto').createHash('sha256').update(value).digest('hex');
  const expected = [
    ['en','markdown',['59f766a1bbd1711238e6109387f6638ddbf5173404c8f88c1ab3503465f4e9e8','bc53c4f19b0ca4156ef78e311a1b2932103053e4754f73da42a707ce24fb50fb','73214e21b4d3e7d6ca7060474ca38cd37c271e71212e2e7ea36cd81e76d7f6fc']],
    ['en','html',['41d9d3fb3b3a8c944e2e04685c1c2aa33e8e9bb81074a0ef83f2e35e4998e8c2','69cdefa94c785eff35e86ecc0d1aa8def8b07384db307e33d28e6e33028e7a1a','9e5616299cea7f531f16f3f295b385b403ce3f9162e87b8f0d3ab0cd3b534a4f']],
    ['ar','markdown',['59f766a1bbd1711238e6109387f6638ddbf5173404c8f88c1ab3503465f4e9e8','921df9038ad87eaa85aa5604a4c70b76fe1ba7212252223400190c23b2b35dd1','bf139849aa0b04bd51055db79747ea3d94d2053498d0b65166ffa8698deb2ccf']],
    [null,'html',['ac198d70a9117dc9a295adfc1e337be49ddf8b4ab68dce18e6e9ea017a2a2664','37c50c7225a231735b06f88ef2204e5209fd2891095701f73cf4216bdaa9b174','b85d07050096dad2f79bf94355ee930738ddca49b3969820ebbe2b516af57d60']],
    [null,'markdown',['59f766a1bbd1711238e6109387f6638ddbf5173404c8f88c1ab3503465f4e9e8','921df9038ad87eaa85aa5604a4c70b76fe1ba7212252223400190c23b2b35dd1','bf139849aa0b04bd51055db79747ea3d94d2053498d0b65166ffa8698deb2ccf']]
  ];
  for(const [lang,format,hashes] of expected) for(const [index,round] of [undefined,'1','2'].entries()) {
    const result=await sandbox(reports,lang)(format,round);
    assert.equal(result.status,200);
    assert.equal(hash(result.body),hashes[index],`${lang} ${format} ${round}`);
  }
});
