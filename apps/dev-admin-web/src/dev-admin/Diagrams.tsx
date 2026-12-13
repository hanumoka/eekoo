import { useState } from "react";
import {
  IconArrowDown, IconArrowRight, IconArrowUpRight, IconBrowser, IconCode, IconDatabase,
  IconFileText, IconLayoutSidebar, IconServer, IconSettings, IconUser, IconUsers,
} from "@tabler/icons-react";
import { Reader, SourceLine } from "./Documents";
import { sections, type Source, type Views } from "./model";

export function Scenarios({ selected, docs, cases }: { selected: number; docs: Source[]; cases: Views["cases"] }) {
  const scenario = cases[selected] ?? cases[0]!;
  const source = docs.find(d => d.id === scenario.source);
  const section = sections(source?.body ?? "").findIndex(s => s.text.includes("### " + scenario.heading));
  const part = source?.body.split("### " + scenario.heading + "\n")[1]?.split("\n#")[0] ?? "";
  const steps = [...part.matchAll(/^(\d+)\. (.+)$/gm)].map(m => m[2]!);
  const [active, setActive] = useState(0);
  const index = active < scenario.steps.length ? active : 0;
  return <>
    <div className="dv-head"><div><h1>유스케이스</h1>
      <p>역할별 행동을 선택하면 해당 단계의 시나리오를 원문으로 읽을 수 있습니다.</p></div></div>
    <div className="dv-tabs">{cases.map((c, i) => <a key={c.title} aria-current={scenario === c ? "page" : undefined}
      href={"#cases/" + i} onClick={() => setActive(0)}>{c.title}</a>)}</div>
    <div className="dv-map-layout">
      <section className="dv-case dv-canvas">
        <div className="dv-legend"><span>{scenario.title}</span><small>{scenario.note}</small></div>
        <div className="dv-actors dv-dots">
          <div className="dv-boundary">Eekoo</div>
          {scenario.steps.map(([actor, action], i) => <div className="dv-actor" key={action}>
            <div>{actor.includes("·") || actor.endsWith("팀") ? <IconUsers size={32} /> : <IconUser size={32} />}{actor}</div>
            <i />
            <button aria-pressed={index === i} onClick={() => {
              setActive(i);
              if (matchMedia("(max-width: 910px)").matches) document.querySelector(".dv-paper")?.scrollIntoView();
            }}><small>0{i+1}</small>{action}</button>
          </div>)}
        </div>
      </section>
      <article className="dv-paper">
        <div className="dv-kicker">{scenario.note} / 0{index+1}</div>
        <h2>{scenario.steps[index]?.[1]}</h2>
        <Reader body={steps[index] ?? "원문에 이 단계가 없습니다. 연결된 문서를 확인하세요."} docs={docs} />
        {section >= 0 && <a className="dv-next" href={"#" + scenario.source + "/" + section}>전체 시나리오 읽기<IconArrowUpRight size={16} /></a>}
        {source && <SourceLine source={source} />}
      </article>
    </div>
  </>;
}

const symbols = new Map(Object.entries({ IconBrowser, IconLayoutSidebar, IconServer, IconDatabase, IconSettings, IconFileText }));

export function SystemView({ services }: { services: Views["services"] }) {
  const [active, choose] = useState(2);
  const service = services[active]!;
  function node(index: number) {
    const component = services[index]!;
    const Symbol = symbols.get(component.icon) ?? IconCode;
    return <button aria-pressed={active === index} onClick={() => choose(index)}>
      <Symbol size={23} /><span>{component.label}<small>{component.tech}</small></span>
    </button>;
  }
  return <>
    <div className="dv-head"><div><h1>아키텍처</h1>
      <p>클라이언트와 운영 Admin은 하나의 API를 사용합니다. Dev Admin은 로컬 문서를 읽습니다.</p></div>
      <a className="dv-btn" href="#architecture/2"><IconFileText size={16} />설계 원문</a>
    </div>
    <div className="dv-map-layout">
      <section className="dv-canvas">
        <div className="dv-legend"><span>서비스 구성도</span><small>주요 구성 요소</small></div>
        <div className="dv-arch dv-dots">
          <div>{node(0)}{node(1)}</div>
          <div className="dv-pipe"><IconArrowDown /> HTTP /v1</div>
          {node(2)}
          <div className="dv-pipe"><IconArrowDown /> SQL</div>
          <div>{node(3)}<span>↔</span>{node(4)}</div>
          <div className="dv-local-docs">
            {node(5)}
            <IconArrowRight size={16} />
            <span>로컬 문서<small>zm-docs · eekoo</small></span>
          </div>
        </div>
      </section>
      <article className="dv-paper">
        <div className="dv-kicker">구성 요소 / 0{active + 1}</div>
        <h2>{service.label}</h2><p>{service.body}</p>
        <h3>기술</h3><p>{service.tech}</p>
        <h3>구현 위치</h3><code>{service.path}</code>
        <a className="dv-next" href={service.href}>연결된 화면 보기<IconArrowRight size={16} /></a>
      </article>
    </div>
    <div className="dv-note"><IconCode size={17} />세 웹은 각각 빌드합니다. 개발 문서 조회에는 서비스 계정이나 데이터베이스가 필요하지 않습니다.</div>
  </>;
}
