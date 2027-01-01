// Detail-gallery recovery: a later broken thumbnail must still show the neutral
// placeholder, not the browser's broken-image icon. Synthetic fixtures only.
const assert=require('node:assert/strict');
process.env.NODE_ENV='test';process.env.JWT_SECRET='synthetic-browser-fixture-secret-32-bytes';process.env.CRON_JOBS_ENABLED='false';process.env.MONGOMS_VERSION='7.0.24';
const root=require('node:path').resolve(__dirname,'../..');const path=require('path');const R=p=>require(path.join(root,p));
const mongoose=R('node_modules/mongoose');const {MongoMemoryServer}=R('node_modules/mongodb-memory-server');const puppeteer=R('node_modules/puppeteer');
(async()=>{
const db=await MongoMemoryServer.create();process.env.MONGODB_URI=db.getUri('kg');await mongoose.connect(process.env.MONGODB_URI);
const app=R('server/server');const server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s))});const base=`http://127.0.0.1:${server.address().port}`;
const Store=R('server/models/Store'),Product=R('server/models/Product');
const good='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="#c8b9a6"/></svg>');
const broken='http://127.0.0.1:9/missing-a.png';
const broken2='http://127.0.0.1:9/missing-b.png';
const b=await puppeteer.launch({headless:true,args:['--no-sandbox']});
const cases=[];
for (const layout of ['layout5','layout6']){
  const link='kg'+layout;
  const st=await new Store({userId:new mongoose.Types.ObjectId(),storeName:'متجر '+link,storeLink:link,templateId:1,storeDescription:'وصف',adminConfig:{enableCart:true,landingLayout:layout}}).save({validateBeforeSave:false});
  await new Product({storeId:st._id,productName:'حقيبة جلد',price:600,stock:9,currency:'EGP',description:'وصف',detailedDescription:'تفاصيل',imageUrl:good,images:[broken,good,broken2]}).save({validateBeforeSave:false});
  for (const lang of ['ar','en']){
    const pg=await b.newPage();await pg.setViewport({width:1280,height:900});
    await pg.goto(`${base}/store/${link}/landing`+(lang==='en'?'?lang=en':''),{waitUntil:'networkidle0'});
    await new Promise(r=>setTimeout(r,900));
    await pg.evaluate(()=>{const c=document.querySelector('[data-view]');if(c)c.click();});
    await pg.waitForSelector('.stk-detail-main img',{timeout:15000});
    await new Promise(r=>setTimeout(r,700));
    const shot=async()=>pg.evaluate(()=>{const im=document.querySelector('.stk-detail-main img');const src=im.getAttribute('src')||'';return {placeholder:src.indexOf('data:image/svg+xml;utf8')===0,brokenHttp:src.indexOf('http://127.0.0.1:9/')===0,nw:im.naturalWidth};});
    const pick=async i=>{await pg.evaluate(n=>{const t=document.querySelector('[data-idx="'+n+'"]');if(t)t.click();},i);await new Promise(r=>setTimeout(r,650));return shot();};
    const thumbs=await pg.evaluate(()=>[...document.querySelectorAll('[data-idx]')].map(t=>{const im=t.querySelector('img');return {idx:t.getAttribute('data-idx'),src:String(im&&im.getAttribute('src')||'')};}));
    // A thumbnail that failed already shows the placeholder; a healthy one shows its own image.
    const brokenIdx=thumbs.filter(t=>t.src.indexOf('data:image/svg+xml;utf8')===0).map(t=>Number(t.idx));
    const validIdx=thumbs.filter(t=>t.src.indexOf('data:image/svg+xml,')===0).map(t=>Number(t.idx));
    assert.ok(brokenIdx.length>=2,`${layout}/${lang}: need two broken thumbnails, got ${JSON.stringify(thumbs)}`);
    assert.ok(validIdx.length>=1,`${layout}/${lang}: need a valid thumbnail`);
    const firstBroken=await pick(brokenIdx[0]);
    assert.equal(firstBroken.placeholder,true,`${layout}/${lang}: a broken thumbnail must show the placeholder`);
    const valid=await pick(validIdx[0]);
    assert.equal(valid.placeholder,false,`${layout}/${lang}: a valid thumbnail must replace the placeholder`);
    assert.ok(valid.nw>0,`${layout}/${lang}: valid thumbnail must decode`);
    const laterBroken=await pick(brokenIdx[1]);
    assert.equal(laterBroken.brokenHttp,false,`${layout}/${lang}: a later broken thumbnail must not stay on the broken URL`);
    assert.equal(laterBroken.placeholder,true,`${layout}/${lang}: a later broken thumbnail must show the placeholder, not a broken icon`);
    assert.ok(laterBroken.nw>0,`${layout}/${lang}: placeholder must decode after a later failure`);
    const recovered=await pick(validIdx[0]);
    assert.equal(recovered.nw>0,true,`${layout}/${lang}: gallery recovers on the next valid thumbnail`);
    cases.push(`${layout}/${lang}`);
    await pg.close();
  }
}
console.log('KIT_GALLERY_RECOVERY_PASS',cases.join(','));
await b.close();server.closeAllConnections();server.close();await mongoose.disconnect();await db.stop();
})().catch(e=>{console.error(e);process.exit(1)});
