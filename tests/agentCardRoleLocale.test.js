'use strict';
// Bridge #56: card role labels must match the existing setup options in both languages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const js = fs.readFileSync(path.join(root, 'public/js/dashboard_new.js'), 'utf8').replace(/\r\n/g, '\n');
const html = fs.readFileSync(path.join(root, 'public/dashboard.html'), 'utf8');
const dictScope = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(root, 'public/js/dashboard-translations.js'), 'utf8'), dictScope);
const translations = dictScope.window.DASHBOARD_TRANSLATIONS;
const start = js.indexOf('function renderAgents()');
const end = js.indexOf('\n  async function loadAgents()', start);
assert.ok(start >= 0 && end > start);
const binding = js.match(/window\.ZainBotDashboardI18n\.registerLanguageRenderer\('agents', renderAgents\);/);
assert.ok(binding, 'agents renderer must be registered');
const formStart = html.indexOf('id="agentType"');
const formEnd = html.indexOf('</select>', formStart);
assert.ok(formStart >= 0 && formEnd > formStart);
const keys = [...html.slice(formStart, formEnd).matchAll(/<option value="([^"]+)" data-i18n="([^"]+)"/g)].map(m => [m[1], m[2]]);
assert.deepEqual(keys, [['customer_support','agent_role_support'],['sales','agent_role_sales'],['lead_qualification','agent_role_leads'],['custom','agent_role_custom']]);
const roles = [...keys, [null, 'agent_role_support'], ['legacy_role', null]];
function node() {
  return {
    children: [], style: {}, events: {},
    append(...nodes) { this.children.push(...nodes); },
    appendChild(child) { this.children.push(child); },
    replaceChildren() { this.children = []; },
    addEventListener(name, handler) { this.events[name] = handler; },
  };
}
const list = node(), entitlement = node(), calls = [];
const bots = roles.map(([agentType], i) => ({
  _id: String(i), name: 'Fictional ' + i, description: 'Example ' + i, agentType,
  replyMode: ['auto','manual','copilot',undefined,undefined,'manual'][i],
  autoReplyEnabled: i !== 3,
}));
let renderer;
const ctx = {
  document: { getElementById(id) { return id === 'agentsList' ? list : entitlement; }, createElement: node },
  window: { ZainBotDashboardI18n: { registerLanguageRenderer(id, fn) { assert.equal(id, 'agents'); renderer = fn; } }, openChatPageModal(bot) { calls.push(['chat', bot._id]); } },
  translations, currentLanguage: 'ar', currentUser: {subscriptionTier:'free'},
  clientAgentLimit: () => 3, workspaceBots: bots, currentBot: bots[0],
  isForeignBot: () => false, refreshActiveBot(bot) { calls.push(['select',bot._id]); }, openAgentModal(bot) { calls.push(['edit',bot._id]); },
};
vm.runInNewContext(js.slice(start, end) + '\n' + binding[0], ctx);
assert.equal(typeof renderer,'function');
for (const [step, lang] of ['ar','en','ar'].entries()) {
  ctx.currentLanguage = lang;
  renderer();
  for (const [i,[role,key]] of roles.entries()) {
    const row = list.children[i];
    const expectedMode = bots[i].replyMode || (bots[i].autoReplyEnabled === false ? 'manual' : 'auto');
    const expectedLabel = key ? translations[lang][key] : 'legacy role';
    test(`step ${step+1} ${lang}: ${role || 'default'} role + mode`, () => {
      assert.equal(row.children[1].textContent, expectedLabel + ' · ' + translations[lang]['reply_mode_' + expectedMode]);
    });
    test(`step ${step+1} ${lang}: ${role || 'default'} content unchanged`, () => {
      assert.equal(row.children[0].textContent, bots[i].name);
      assert.equal(row.children[2].textContent, bots[i].description);
    });
    test(`step ${step+1} ${lang}: ${role || 'default'} controls unchanged`, () => {
      const controls = row.children[3].children;
      assert.equal(controls.length,3);
      assert.ok(controls.every(el=>typeof el.events.click === 'function'));
      assert.equal(controls[0].disabled,i===0);
    });
  }
  const countText = entitlement.textContent, cardCount = list.children.length;
  test(`step ${step+1} ${lang}: count unchanged`, () => {
    assert.ok(countText.startsWith('6 / 3 ')); assert.equal(cardCount,6);
  });
  calls.length=0;
  list.children[1].children[3].children.forEach(control=>control.events.click());
  const observed = calls.map(x=>[...x]);
  test(`step ${step+1} ${lang}: click handlers unchanged`, () => {
    assert.deepEqual(observed,[['select','1'],['edit','1'],['chat','1']]);
  });
}
