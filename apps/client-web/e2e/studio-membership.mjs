// Run only through scripts/platform-web-check.mjs. Every browser has its own session.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const button = (p, name) => p.getByRole('button', { name, exact: true });
const errors = [];
async function login(subject, next = '/profile') {
  const page = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/login?' + new URLSearchParams({ next }));
  await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
  await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  await page.getByRole('checkbox').check();
  await button(page, '모의 로그인').click();
  await page.waitForURL(u => u.pathname === next);
  return page;
}
async function capture(page,locator,name) {
  await page.evaluate(()=>document.fonts.ready);
  await locator.evaluate(el=>el.scrollIntoView({block:'start'}));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
  if(process.env.ZM_LAUNCH_SHOTS) await page.screenshot({path:process.env.ZM_LAUNCH_SHOTS+'/'+name+'.png'});
}
try {
  const owner=await login('alice'), next=await login('bob');
  const team='달빛 공방 '+crypto.randomUUID().slice(0,6);
  const row=p=>p.locator('.studio-list > li').filter({hasText:team});
  const panel=p=>row(p).locator('summary');
  await button(owner,'스튜디오 만들기').click();
  await owner.getByRole('textbox',{name:'스튜디오 이름'}).fill(team);
  await button(owner,'만들기').click();
  await panel(owner).click();
  await next.setViewportSize({width:390,height:844});
  const inbox=next.locator('.sp-inbox');
  await inbox.locator('summary').click();
  await button(inbox,'초대 번호 만들기').click();
  const field=inbox.getByRole('textbox',{name:'내 초대 번호'});
  await field.waitFor();
  await row(owner).getByLabel('동료의 초대 번호').fill(await field.inputValue());
  await button(row(owner),'스튜디오 초대 보내기').click();
  await button(row(owner),'초대 취소').waitFor();
  await button(inbox,'초대 새로고침').click();
  await button(inbox,'가입 수락').waitFor();
  await capture(next,inbox,'studio-join');
  await button(inbox,'가입 수락').click();
  await panel(next).waitFor();
  await button(row(owner),'구성원 새로고침').click();
  await button(row(owner),'후임 지명').waitFor();
  await row(owner).getByText('2명',{exact:true}).waitFor();
  await capture(owner,row(owner),'studio-people');
  await button(row(owner),'후임 지명').click();
  await button(row(owner),'지명 취소').waitFor();
  await panel(next).click();
  await button(row(next),'관리자 수락').waitFor();
  await capture(next,row(next),'studio-transfer');
  await button(row(next),'관리자 수락').click();
  await button(next,team+' 이름 변경').waitFor();
  await owner.reload();
  await panel(owner).click();
  await button(row(owner),'스튜디오 나가기').click();
  await button(row(owner),'나가기 확정').click();
  await row(owner).waitFor({state:'detached'});
  await next.reload();
  await panel(next).click();
  await button(row(next),'스튜디오 해산').click();
  await row(next).getByLabel('확인할 스튜디오 이름').fill(team);
  assert.equal(await row(next).getByLabel('확인할 스튜디오 이름').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(22, 23, 28)');
  await next.setViewportSize({width:320,height:760});
  await capture(next,row(next).locator('.sp-entry'),'studio-end');
  await button(row(next),'해산 확정').click();
  await row(next).waitFor({state:'detached'});
  assert.equal((await next.request.get('/v1/me')).status(),200);
  assert.deepEqual(errors,[]);
  process.stdout.write('PASS 스튜디오 초대 수락, 후임 수락과 즉시 권한 이전, 탈퇴와 계정 유지 해산\n');
} catch(error) {
  process.stdout.write('스튜디오 시험 실패 위치 '+error.stack?.match(/studio-membership\.mjs:(\d+:\d+)/)?.[1]+'\n');
  throw error;
} finally { await browser.close(); }
