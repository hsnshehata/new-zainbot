'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = n => fs.readFileSync(path.join(__dirname,'../public/js/layout'+n+'.js'),'utf8');
const read = p => fs.readFileSync(path.join(__dirname,'../',p),'utf8');
const extract = (s,from,to) => { const i=s.indexOf(from); const j=s.indexOf(to,i+from.length); assert.ok(i>=0&&j>i); return s.slice(i,j); };
// The real locale helpers (uiText/uiHtml on layouts 1-2, text/htmlText on layout 3) from the file under test.
function localeHelpers(n){
  const s=source(n);
  return n===3 ? extract(s,'function text(','function productHref(') : extract(s,'function uiText(','function productHref(');
}
const localeContext=()=>({S:{esc:String,img:String},window:{},document:{documentElement:{lang:'ar'}}});
function header(n, enableCart, showFavs){
  const s=source(n), context={store:{storeName:'Demo',adminConfig:{enableCart}},UI_STATE:{showFavs},...localeContext()};
  const body=n===3 ? extract(s,'const topBar = `','    // حقن طبقة الخلفية')+'\ntopBar' : extract(s,'function renderHeader(store){','  function renderBanner')+'\nrenderHeader(store)';
  return vm.runInNewContext(localeHelpers(n)+'\n'+body,context);
}
function mockNode(hidden=false){
  const attrs={}, events=new Map(), classes=new Set(hidden?['hidden']:[]);
  return {attrs, events, value:'', focusCount:0, classList:{
    toggle(c,force){ if(force===undefined) force=!classes.has(c); if(force) classes.add(c); else classes.delete(c); return force;},
    contains:c=>classes.has(c),add:c=>classes.add(c)},
    setAttribute:(k,v)=>{attrs[k]=v;},addEventListener:(k,fn)=>{ assert.ok(!events.has(k));events.set(k,fn);},focus(){this.focusCount++;}
  };
}
for(const n of [1,2,3]){
  for(const cart of [false,true]){
    for(const fav of [false,true]){
      test(`layout ${n}: cart=${cart}, favorites=${fav}: real header template`,()=>{
        const html=header(n,cart,fav);
        const favorites=n===3?'util-btn favs-toggle':'icon favs';
        const cartCls=n===3?'util-btn go-cart':'icon cart';
        assert.match(html,new RegExp('<button type="button" class="'+favorites+'"[^>]*aria-label="[^"]+"[^>]*aria-pressed="'+fav+'"'));
        assert.equal(html.includes('class="'+cartCls+'"'),cart);
        if(cart) assert.match(html,new RegExp('<button type="button" class="'+cartCls+'"[^>]*aria-label="[^"]+"'));
        if(n===1) {assert.match(html,/<button type="button" class="icon search"[^>]*aria-expanded="false"[^>]*aria-controls="store-search-bar"/);assert.match(html,/id="store-search-bar" class="search-bar hidden"/);}
        else assert.match(html,/<input type="search"[^>]*aria-label="/);
      });
    }
  }
  test(`layout ${n}: filtered state updates active and pressed consistently`,()=>{
    const fragment=extract(source(n),'function applyFilters(root, ctx){','    const grid =')+'}';
    const toggle=mockNode(),UI_STATE={showFavs:false};
    const root={querySelector:()=>toggle};
    const fn=vm.runInNewContext(fragment+'\napplyFilters',{UI_STATE});
    for(const v of [false,true,false]){
      UI_STATE.showFavs=v;fn(root,{});
      assert.equal(toggle.attrs['aria-pressed'],String(v));
      assert.equal(toggle.classList.contains('active'),v);
    }
    fn({querySelector:()=>null},{});
  });
}
test('layout1 search real bindings handle open, input, Escape, and repeat without stale focus',()=>{
  const s=source(1), fragment=extract(s,"const searchIcon = root.querySelector('.icons .search');",'    // تفاعل أزرار الأقسام');
  const icon=mockNode(),bar=mockNode(true),input=mockNode(),UI_STATE={query:'',page:3};let count=0;
  const nodes={'.icons .search':icon,'.search-bar':bar,'.search-bar input':input};
  const root={querySelector:k=>nodes[k]};
  vm.runInNewContext(fragment,{root,ctx:{},UI_STATE,applyFilters(){count++;}});
  const click=icon.events.get('click');click();
  assert.equal(icon.attrs['aria-expanded'],'true');assert.equal(input.focusCount,1);
  input.value=' Demo ';input.events.get('input')();assert.equal(UI_STATE.query,'demo');assert.equal(UI_STATE.page,1);
  input.events.get('keyup')({key:'Escape'});assert.equal(icon.attrs['aria-expanded'],'false');assert.equal(UI_STATE.query,'');assert.equal(icon.focusCount,1);assert.equal(bar.classList.contains('hidden'),true);
  click();click();assert.equal(icon.attrs['aria-expanded'],'false');assert.equal(input.focusCount,2);assert.equal(count,3);
});
test('layout1 and layout2 keep floating carts named and conditional',()=>{
  for(const n of [1,2]){
    const s=extract(source(n),'function mountCartFab(){','  function renderCartList(');
    assert.match(s,/if \(!STORE_REF\?\.adminConfig\?\.enableCart\) return;/);
    assert.match(s,/fab\.type = 'button'/);
    // The visible name resolves to the Arabic cart label through the real helper.
    assert.match(s,/fab\.setAttribute\('aria-label', (?:uiText\('cart','السلة'\)|'السلة')\)/);
    const label=vm.runInNewContext(localeHelpers(n)+'\nuiText',localeContext());
    assert.equal(label('cart','السلة'),'السلة');
  }
});
test('layout3 hero favorites goes through shared filter state update',()=>{
  assert.match(source(3),/UI_STATE\.showFavs = true; UI_STATE\.page = 1; applyFilters\(root, ctx\)/);
});
// A cache token is a real dated version: 8+ characters and at least one digit.
const CACHE_TOKEN=/^(?=[A-Za-z0-9._-]{8,}$)(?=.*\d)[A-Za-z0-9._-]+$/;
test('loader versions all three JS/CSS assets and layout4 alias',()=>{
  const s=read('public/js/store-landing.js');
  const cssTokens=[...s.matchAll(/css: '\/css\/layout[123]\.css\?v=([^']+)'/g)].map(m=>m[1]);
  assert.equal(cssTokens.length,4);
  const jsTokens=[...s.matchAll(/js: '\/js\/layout[123]\.js\?v=([^']+)'/g)].map(m=>m[1]);
  assert.equal(jsTokens.length,4);
  for(const t of [...cssTokens,...jsTokens]) assert.match(t,CACHE_TOKEN,`weak cache token: ${t}`);
  const landingToken=(read('public/landing.html').match(/store-landing\.js\?v=([A-Za-z0-9._-]+)/)||[])[1];
  assert.ok(landingToken,'landing.html must version store-landing.js');
  assert.match(landingToken,CACHE_TOKEN,`weak cache token: ${landingToken}`);
});
