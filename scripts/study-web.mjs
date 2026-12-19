// Only loaded by the disposable study harness. No dev server, filesystem explorer or admin proxy.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const api='http://127.0.0.1:14610';
const origin='http://localhost:14600';
const route=/^\/v1\/(?:me(?:\/(?:profile|projects|collaboration|app-consents|studios|portfolio|news|subscriptions)(?:\/[a-zA-Z0-9_-]+)*)?|projects(?:\/[a-zA-Z0-9_-]+)*|games(?:\/[a-zA-Z0-9_-]+)*|apps\/[a-f0-9-]+\/consent|app-sessions(?:\/[a-f0-9-]+(?:\/authorization-codes)?)?|members\/[a-f0-9-]+|portfolios\/[a-zA-Z0-9_-]+|studios|logout|test\/login|recruitment-roles)$/;
const allowedPage=/^\/(?:my|login|account|games|explore|studios|recruit|projects|portfolio|members|profile|news)(?:\/[a-zA-Z0-9_-]+)*\/?$/;

export async function studyServer(express,root,subject) {
  assert.ok(['alice','bob'].includes(subject));
  const site=express();
  const dist=join(root,'dist');
  const html=(await readFile(join(dist,'index.html'),'utf8')).replace('<html lang="ko">','<html lang="ko" data-study-account="'+subject+'">');
  assert.ok(html.includes('data-study-account='));
  site.disable('x-powered-by');
  const deny=(res,status=403)=>res.status(status).json({code:'STUDY_ONLY',message:'이번 시험에서 사용할 수 없는 기능입니다.'});
  site.use((req,res,next)=>{
    res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin',
      'Content-Security-Policy':"frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});
    if(req.headers.host!=='localhost:14600' || (req.headers.origin && req.headers.origin!==origin)
      || req.headers['sec-fetch-site']==='cross-site' || !/^\/[a-zA-Z0-9_./-]*$/.test(req.path)
      || req.path.includes('..') || req.path.includes('//')) return deny(res);
    next();
  });
  for(const path of ['assets','showcase','fonts']) site.use('/'+path,express.static(join(dist,path),{index:false,redirect:false}));
  site.get('/v1/health',(_req,res)=>res.json({mode:'local-test',testAuth:true}));
  site.use(express.json({limit:'64kb'}));
  site.use(async(req,res)=>{
    if(req.method==='GET' && (req.path==='/' || allowedPage.test(req.path))) return res.type('html').send(html);
    if(!route.test(req.path) || !['GET','POST','PUT','DELETE'].includes(req.method))return deny(res);
    if(req.method!=='GET' && req.headers.origin!==origin) return deny(res);
    if(req.path==='/v1/test/login' && (req.method!=='POST' || req.body?.subject!==subject ||
      req.body?.provider!=='google' || req.body?.ageConfirmed!==true)) return deny(res);
    const headers={origin,accept:'application/json','content-type':'application/json'};
    for(const key of ['cookie','x-csrf-token'])if(req.headers[key])headers[key]=req.headers[key];
    const upstream=await fetch(api+req.originalUrl,{method:req.method,headers,redirect:'manual',
      body:req.method==='GET'?undefined:JSON.stringify(req.body),signal:AbortSignal.timeout(15000)});
    for(const cookie of upstream.headers.getSetCookie())res.append('set-cookie',cookie);
    res.status(upstream.status).type(upstream.headers.get('content-type')??'application/json');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  });
  site.use((_err,_req,res,next)=>res.headersSent?next(_err):deny(res,400));
  const server=site.listen(subject==='alice'?14600:14601,'127.0.0.1');
  await once(server,'listening');
  return {close:()=>new Promise(done=>{server.close(done);server.closeAllConnections();})};
}
