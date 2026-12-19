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
const link = (p, name) => p.getByRole('link', { name, exact: true });
const check = (p, name) => p.getByRole('checkbox', { name, exact: true });
async function capture(p,name){
  await p.evaluate(()=>document.fonts.ready);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),p.viewportSize().width);
  if(process.env.ZM_LAUNCH_SHOTS) await p.screenshot({path:process.env.ZM_LAUNCH_SHOTS+'/'+name+'.png'});
}
try {
  const owner = await login('alice');
  const team = '별자리 작업실 ' + crypto.randomUUID().slice(0, 8);
  await button(owner, '스튜디오 만들기').click();
  await owner.getByRole('textbox', { name: '스튜디오 이름' }).fill(team);
  await button(owner, '만들기').click();
  await button(owner, team + ' 이름 변경').waitFor();
  await owner.goto('/my/projects/new');
  await owner.getByLabel('운영 주체').selectOption({ label: team });
  await owner.getByLabel('프로젝트 이름').fill('별을 잇는 밤');
  await check(owner, '스튜디오 외부 참여 허용').check();
  assert.equal(await owner.getByLabel('외부 참여 방식').inputValue(), 'approval');
  await owner.getByLabel('외부 참여 방식').selectOption('invite');
  await button(owner, '프로젝트 만들기').click();
  await owner.getByRole('button', { name: /^모집 글/ }).click();
  const project = new URL(owner.url()).pathname;
  const detail = '/v1' + project.replace('/my/', '/me/');
  await owner.locator('#recruit').fill('밤하늘을 함께 그릴 동료를 찾습니다.');
  await check(owner, '모집 글 공개').check();
  await button(owner, '모집 글 저장').click();
  const recruit = await link(owner, '모집 글 보기').getAttribute('href');
  const applicant = await login('bob', recruit);
  await applicant.setViewportSize({ width: 390, height: 844 });
  await applicant.locator('#pr-message').fill('별자리를 그려 보고 싶습니다.');
  await button(applicant, '지원 보내기').click();
  await link(applicant, '지원 대화 보기').click();
  await applicant.getByRole('heading',{name:'별을 잇는 밤'}).waitFor();
  assert.equal(await button(applicant,'참여 신청').count(),0);
  await owner.goto(project);
  const panel=owner.locator('.pa-manage');
  await panel.locator('summary').click();
  await button(panel,'초대 보내기').waitFor();
  await capture(owner,'admission');
  await button(panel,'초대 보내기').click();
  await button(panel,'초대 취소').waitFor();
  await applicant.goto('/my/activity');
  await button(applicant,'초대 수락').waitFor();
  await capture(applicant,'invitation');
  assert.equal((await applicant.request.get(detail)).status(),404);
  await button(applicant,'초대 수락').click();
  await applicant.locator('a[href="'+project+'"]').click();
  await applicant.getByText('외부 참여자 · 참여 중').waitFor();
  assert.equal(await applicant.locator('.pa-manage').count(),0);
  await owner.reload();
  await panel.locator('summary').click();
  await button(panel,'참여 해제').click();
  await button(panel,'해제 확정').click();
  await button(panel,'초대 보내기').waitFor();
  assert.equal((await applicant.request.get(detail)).status(),404);
  await owner.setViewportSize({width:390,height:844});
  await panel.getByLabel('외부 참여 방식').selectOption('free');
  await panel.getByLabel('스튜디오 구성원 참여 방식').selectOption('automatic');
  await panel.getByRole('heading',{name:'참여 조건'}).evaluate(el=>el.scrollIntoView({block:'start'}));
  await capture(owner,'settings');
  await button(panel,'참여 조건 저장').click();
  await owner.getByText('참여 조건을 저장했습니다.',{exact:true}).waitFor();
  await owner.reload();
  await owner.getByText('스튜디오 관리자 · 참여 중').waitFor();
  await applicant.goto(recruit);
  await button(applicant,'참여하기').click();
  await applicant.getByText('프로젝트에 참여했습니다.',{exact:true}).waitFor();
  await applicant.goto(project);
  await applicant.getByText('외부 참여자 · 참여 중').waitFor();
  await owner.setViewportSize({width:320,height:760});
  await panel.locator('summary').click();
  await capture(owner,'settings-small');
  assert.deepEqual(errors,[]);
  process.stdout.write('PASS 프로젝트 초대·수락, 외부 참여 해제와 조건 변경, 자동 참여\n');
} catch (error) {
  process.stdout.write('프로젝트 초대 시험 실패 위치 '+error.stack?.match(/project-invitations\.mjs:(\d+:\d+)/)?.[1]+'\n');
  throw error;
} finally {
  await browser.close();
}
