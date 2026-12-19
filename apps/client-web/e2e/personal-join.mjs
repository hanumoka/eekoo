// Run only through scripts/platform-web-check.mjs. Every browser has its own session.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { continueAsStudio } from './studio-transfer.mjs';

const origin = process.env.ZM_WEB_URL;
assert.equal(origin, 'http://localhost:14600');
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? 'msedge' });
const second=process.argv.includes('--rehearse')?await chromium.launch({headless:true,channel:process.env.PLAYWRIGHT_CHANNEL??'msedge',
  args:['--host-resolver-rules=MAP localhost:14600 127.0.0.1:14601']}):null;
const button = (p, name) => p.getByRole('button', { name, exact: true });
const errors = [];
async function login(subject, next = '/profile') {
  const page = await (second && subject==='bob'?second:browser).newPage({ baseURL: origin, viewport: { width: 1440, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/login?' + new URLSearchParams({ next }));
  if(!second) {
    await page.getByRole('combobox', { name: '시험 사용자', exact: true }).selectOption(subject);
    await page.getByRole('combobox', { name: '모의 로그인 제공자', exact: true }).selectOption('google');
  } else await page.getByRole('heading',{name:subject==='alice'?'참가자 A':'참가자 B'}).waitFor();
  await page.getByRole('checkbox').check();
  await button(page, second?'시험 계정으로 로그인':'모의 로그인').click();
  await page.waitForURL(u => u.pathname === next);
  return page;
}
const link = (p, name) => p.getByRole('link', { name, exact: true });
const check = (p, name) => p.getByRole('checkbox', { name, exact: true });
async function checkScreen(page, file) {
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
  if (process.env.ZM_JOIN_SHOTS) await page.screenshot({ path: process.env.ZM_JOIN_SHOTS + '/' + file + '.png' });
}

try {
  const maker = await login('alice', '/my/projects/new');
  await maker.getByLabel('프로젝트 이름').fill('산책길 지도');
  await maker.getByLabel('프로젝트 종류').selectOption('web');
  await button(maker, '프로젝트 만들기').click();
  await maker.getByRole('button', { name: /^모집 글/ }).click();
  const project = new URL(maker.url()).pathname;
  const detail = '/v1' + project.replace('/my/', '/me/');
  await maker.locator('#recruit').fill('산책길을 함께 그릴 동료를 찾습니다.');
  await check(maker, '모집 글 공개').check();
  await button(maker, '모집 글 저장').click();
  const member = await login('bob', await link(maker, '모집 글 보기').getAttribute('href'));
  await member.setViewportSize({ width: 390, height: 844 });
  await member.locator('#pr-message').fill('숲길과 나무를 그려 보고 싶어요.');
  assert.equal(await button(member, '참여 신청').count(), 0);
  await button(member, '지원 보내기').click();
  await link(member, '지원 대화 보기').click();
  await member.getByText(/개인 운영자가 승인하면/).waitFor();
  await checkScreen(member, 'mobile');
  await button(member, '참여 신청').click();
  await member.getByText('참여 승인 대기 중').waitFor();
  assert.equal((await member.request.get(detail)).status(), 404);
  await maker.goto(project);
  const review = maker.locator('.pr-review');
  await review.getByText(/공동 작업 신청자/).waitFor();
  await button(review, '참여 승인').click();
  const confirm = button(review, '승인 확정');
  assert.ok(await confirm.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight));
  await checkScreen(maker, 'desktop');
  await confirm.click();
  await review.waitFor({ state: 'detached' });
  await button(member, '새로고침').click();
  await link(member, '내 프로젝트 열기').click();
  await member.getByText('공동 작업자 · 참여 중').waitFor();
  const data = await (await member.request.get(detail)).json();
  assert.equal(data.studio, null);
  assert.equal(data.participantCount, 2);
  assert.equal(data.canManage, false);
  assert.equal(data.applications, undefined);
  await member.setViewportSize({ width: 320, height: 760 });
  await checkScreen(member, 'joined');
  const title = '숲길에 나무 그리기';
  await button(maker, '작업 맡기기').click();
  await maker.getByLabel('작업 이름').fill(title);
  await maker.getByRole('combobox', { name: '담당자', exact: true }).selectOption(data.work.members.find(m => m.self).id);
  await button(maker, '작업 등록').click();
  await maker.getByRole('heading', { name: title }).waitFor();
  const task = new URL(maker.url()).pathname;
  await member.goto('/my/activity');
  await member.locator('a[href="' + task + '"]').click();
  const message = '소나무를 그렸어요.';
  await member.getByRole('textbox', { name: '답장', exact: true }).fill(message);
  await button(member, '답장 보내기').click();
  const reply = p => p.getByRole('list', { name: '작업의 질문과 답장' }).getByText(message);
  await reply(member).waitFor();
  await button(member, '완료').click();
  await member.getByRole('button', { name: '완료', exact: true, pressed: true }).waitFor();
  await maker.reload();
  await reply(maker).waitFor();
  await continueAsStudio({ maker, member, project, detail, task, button, check, link });
  assert.deepEqual(errors, []);
  process.stdout.write('PASS 개인 프로젝트에 별도 신청 후 승인, 동료의 작업 확인과 답장, 완료\n');
} catch (error) {
  process.stdout.write('개인 프로젝트 시험 실패 위치 ' + error.stack?.match(/(?:personal-join|studio-transfer)\.mjs:\d+:\d+/)?.[0] + '\n');
  throw error;
} finally {
  await second?.close();
  await browser.close();
}
