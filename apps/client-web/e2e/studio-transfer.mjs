import assert from 'node:assert/strict';

async function capture(page, locator, name) {
  await page.evaluate(() => document.fonts.ready);
  await locator.evaluate(el => el.scrollIntoView({block: 'center'}));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize().width);
  if (process.env.ZM_LAUNCH_SHOTS) await page.screenshot({path: process.env.ZM_LAUNCH_SHOTS + '/' + name + '.png'});
}

// Continue on the same web project and accounts as personal-join. No game, studio or member fixture.
export async function continueAsStudio({maker, member, project, detail, task, button, check, link}) {
  member.setDefaultTimeout(9000);
  maker.setDefaultTimeout(9000);
  await maker.goto(project);
  await maker.locator('#intro').fill('가까운 숲길을 지도에서 찾아보세요.');
  await check(maker,'프로젝트 소개 공개').check();
  await button(maker,'프로젝트 소개 저장').click();
  const intro = await link(maker,'소개 보기').getAttribute('href');
  await button(maker,'결과물 추가').click();
  await maker.getByLabel('결과물 이름').fill('숲길 지도');
  await maker.getByLabel('결과물 설명').fill('산책로와 나무 위치를 표시했습니다.');
  await button(maker,'결과물 저장').click();
  const result=p=>p.getByRole('article',{name:'숲길 지도',exact:true});
  await result(maker).waitFor();
  await button(maker,'작업 맡기기').click();
  const route='지도에 북쪽 길 연결';
  await maker.getByLabel('작업 이름').fill(route);
  const owner=(await (await maker.request.get(detail)).json()).work.members.find(m=>m.self).id;
  await maker.getByRole('combobox',{name:'담당자',exact:true}).selectOption(owner);
  await button(maker,'작업 등록').click();
  await maker.getByRole('heading',{name:route}).waitFor();
  await button(maker,'완료').click();
  await maker.getByRole('button',{name:'완료',exact:true,pressed:true}).waitFor();
  await maker.goto(project);
  const firstWork='북쪽 산책로를 연결했습니다.';
  await button(result(maker),'내가 한 일 기록').click();
  await result(maker).getByLabel('완료한 작업 연결').selectOption({label:route});
  await result(maker).getByLabel('내가 한 일',{exact:true}).fill(firstWork);
  await button(maker,'기여 저장').click();
  await result(maker).getByText(firstWork).waitFor();
  await member.goto(project);
  await button(member,'내가 한 일 기록').click();
  await member.getByLabel('완료한 작업 연결').selectOption({index:1});
  const work='산책로에 소나무를 표시했습니다.';
  await member.getByRole('textbox',{name:'내가 한 일',exact:true}).fill(work);
  await button(member,'기여 저장').click();
  await member.getByText(work).waitFor();

  await result(member).getByText(firstWork).waitFor();
  await maker.reload();
  await result(maker).getByText(work).waitFor();
  await capture(maker,result(maker),'two-contributors');
  await member.goto(intro);
  await member.getByRole('heading',{name:'산책길 지도',exact:true}).waitFor();
  assert.equal(await member.getByText('숲길 지도',{exact:true}).count(),0);
  await button(maker,'결과물 공개').click();
  await button(maker,'결과물 숨기기').waitFor();

  const team='숲길을 만드는 사람들 '+crypto.randomUUID().slice(0,6);
  const row=member.locator('.studio-list > li').filter({hasText:team});
  await member.setViewportSize({width:390,height:844});
  await member.goto('/profile');
  await button(member,'스튜디오 만들기').click();
  await member.getByRole('textbox',{name:'스튜디오 이름'}).fill(team);
  await button(member,'만들기').click();
  await row.locator('summary').click();
  const studioId=await row.getByLabel('프로젝트 운영 요청용 스튜디오 번호').inputValue();
  const panel=maker.locator('.pr-transfer');
  await panel.locator('summary').click();
  await panel.getByLabel('스튜디오 번호').fill(studioId);
  await panel.getByLabel('맡길 스튜디오 이름').fill(team);
  await capture(maker,panel,'transfer-request');
  await button(panel,'운영 요청 보내기').click();
  await button(panel,'운영 요청 취소').waitFor();
  assert.equal((await (await member.request.get(detail)).json()).canManage,false);
  await button(row,'구성원 새로고침').click();
  await button(row,'운영 수락').waitFor();
  await capture(member,row.locator('.sp-entry'),'transfer-mobile');
  await button(row,'운영 수락').click();
  await button(row,'운영 수락').waitFor({state:'detached'});
  await maker.reload();
  await maker.getByText('외부 참여자 · 참여 중').waitFor();
  assert.equal(await panel.count(),0);
  await member.goto(project);
  await member.getByText(work).waitFor();
  assert.ok((await link(member,'연결한 작업').evaluateAll(els=>els.map(el=>el.getAttribute('href')))).includes(task));
  await button(member,'작업 맡기기').click();
  await member.getByLabel('작업 이름').fill('동쪽 산책로 추가');
  const id=(await (await member.request.get(detail)).json()).work.members.find(m=>m.self).id;
  await member.getByRole('combobox',{name:'담당자',exact:true}).selectOption(id);
  await button(member,'작업 등록').click();
  await member.getByRole('heading',{name:'동쪽 산책로 추가'}).waitFor();
  await button(member,'완료').click();
  await member.getByRole('button',{name:'완료',exact:true,pressed:true}).waitFor();
  await member.goto('/profile');
  await row.locator('summary').click();
  await button(row,'스튜디오 해산').click();
  await row.getByLabel('확인할 스튜디오 이름').fill(team);
  await button(row,'해산 확정').click();
  await row.waitFor({state:'detached'});
  for (const page of [maker,member]) {
    assert.equal((await page.request.get('/v1/me')).status(),200);
    assert.equal((await page.request.get(detail)).status(),404);
    await page.goto('/my/activity');
    await page.getByRole('heading',{name:'내 활동',exact:true}).waitFor();
    assert.equal(await page.locator('a[href="'+task+'"]').count(),0);
    assert.equal((await page.request.get('/v1'+task.replace('/my/','/me/'))).status(),404);
    await page.goto(intro);
    await page.getByText(/팀 활동 종료/).first().waitFor();
    await page.getByRole('heading',{name:'숲길 지도',exact:true}).waitFor();
    await page.getByText('불러오는 중입니다.',{exact:true}).first().waitFor({state:'hidden'});
    assert.equal(await page.getByText(work).count(),0);
  }
  await capture(member,member.locator('.po-public'),'transfer-ended');
  process.stdout.write('PASS 웹 서비스 공동 작업, 운영 전환, 이전 기여와 작업 유지, 해산 후 공개 결과 확인\n');
}
