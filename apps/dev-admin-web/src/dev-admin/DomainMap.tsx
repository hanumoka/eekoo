import type { OntologyGraph } from "./ontology";
import { useEffect, useRef, useState } from "react";
import {
  IconAffiliate, IconArrowUpRight, IconBox, IconBuildingCommunity, IconChevronRight, IconCode,
  IconCreditCard, IconDeviceGamepad2, IconFileText, IconFolder, IconGitBranch, IconList,
  IconMessages, IconNotes, IconPuzzle, IconRoute, IconSearch, IconShieldCheck, IconSpeakerphone,
  IconTrophy, IconUser, IconUserPlus, IconUsersGroup, IconVectorTriangle, IconZoomIn, IconZoomOut,
} from "@tabler/icons-react";
import { groups, type Domain, type Views } from "./model";
import { ChatTrigger, type ChatSummary, type ChatTarget } from "./ChatDrawer";

const icons = [IconBox, IconUser, IconBuildingCommunity, IconUserPlus, IconFolder, IconGitBranch,
  IconUsersGroup, IconBox, IconDeviceGamepad2, IconSearch, IconMessages, IconSpeakerphone, IconTrophy,
  IconPuzzle, IconShieldCheck, IconCreditCard];
const art = ["harbor", "post", "tram", "orbit"];
const number = (id: number) => "D-" + String(id).padStart(2, "0");

function Wires({ selected, zoom, links }: { selected: number; zoom: number; links: Views["links"] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const container = canvas.parentElement!;
    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const scale = window.devicePixelRatio;
      const bounds = container.getBoundingClientRect();
      canvas.width = Math.round(bounds.width * scale);
      canvas.height = Math.round(bounds.height * scale);
      ctx.scale(scale, scale);
      const box = (id: number) => container.querySelector('[data-node="' + id + '"]')?.getBoundingClientRect();
      for (const [from, to] of links) {
        const src = box(from);
        const dest = box(to);
        if (!src || !dest) continue;
        const active = selected === from || selected === to;
        const direct = from === 1 && to === 4;
        const horizontal = Math.abs(src.top - dest.top) < 3;
        const dir = src.left > dest.left ? -1 : 1;
        const x1 = (horizontal ? dir > 0 ? src.right : src.left : src.left + src.width / 2) - bounds.x;
        const x2 = (horizontal ? dir > 0 ? dest.left : dest.right : dest.left + dest.width / 2) - bounds.x;
        const y1 = (horizontal ? src.top + src.height / 2 : src.bottom) - bounds.y;
        const y2 = (horizontal ? dest.top + dest.height / 2 : dest.top) - bounds.y;
        ctx.strokeStyle = active ? "#bdabfc" : "#636575";
        ctx.fillStyle = ctx.strokeStyle;
        ctx.lineWidth = active ? 1.8 : 1.35;
        ctx.beginPath();
        ctx.setLineDash(direct ? [4, 4] : []);
        if (direct) {
          const lane = src.left - bounds.x - ((box(3)?.width ?? 0) ? (src.left - box(3)!.right) / 2 : 14);
          const start = src.top + src.height / 2 - bounds.y;
          ctx.moveTo(src.left - bounds.x, start);
          ctx.arcTo(lane, start, lane, y2 - 16, 8);
          ctx.arcTo(lane, y2 - 16, x2 - 26, y2 - 16, 8);
          ctx.arcTo(x2 - 26, y2 - 16, x2 - 26, y2, 7);
          ctx.lineTo(x2 - 26, y2);
        } else {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.save();
        ctx.translate(direct ? x2 - 26 : x2, y2);
        ctx.rotate(horizontal ? (dir > 0 ? 0 : Math.PI) : Math.PI / 2);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-7, -4); ctx.lineTo(-7, 4); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(container);
    container.querySelectorAll("[data-node]").forEach(node => observer.observe(node));
    document.fonts.ready.then(() => { if (canvas.isConnected) draw(); });
    draw();
    return () => observer.disconnect();
  }, [selected, zoom, links]);
  return <canvas ref={ref} aria-hidden="true" />;
}

function Inspector({ graph, item, items, counts, onChat }: {
  graph: OntologyGraph; item: Domain; items: Domain[]; counts: ChatSummary; onChat: (t: ChatTarget) => void;
}) {
  const concepts = [...graph.concepts.values()].filter(c => c.domain.id === item.id);
  const neighbors = new Set<number>();
  const evidence = graph.links.filter(r => {
    const a = graph.concepts.get(r.from)!.domain.id;
    const b = graph.concepts.get(r.to)!.domain.id;
    if (a !== item.id && b !== item.id) return false;
    if (a !== b) neighbors.add(a === item.id ? b : a);
    return true;
  });
  const related = items.filter(d => neighbors.has(d.id));
  const Glyph = icons[item.id] ?? IconBox;
  const scenario = item.id === 1 ? 1 : item.group === 1 && item.id !== 10 ? 2 : 0;
  const target: ChatTarget = {
    key: "domain:" + number(item.id),
    title: `${number(item.id)} ${item.name}`,
    docPath: "docs/projects/eekoo/architecture.md",
    sectionTitle: `재기획을 위한 도메인 후보 15개 · ${item.id}. ${item.name}`,
    excerpt: `${item.id}. ${item.name} (${groups[item.group]})\n설명: ${item.description}\n주요 개념: ${item.concepts.join(", ")}\n연결된 도메인: ${related.map(d => d.name).join(", ") || "없음"}\n${evidence.map(r => [r.state, r.from, r.label, r.to, r.note].join(" · ")).join("\n")}`,
  };
  return <aside className={"dv-inspect tone-" + item.group} aria-label="도메인 상세">
    <div className="dv-art" style={{ backgroundImage: "url(" + import.meta.env.BASE_URL + "showcase/" + art[(item.id + 2) % 4] + ".webp)" }} />
    <div className="dv-inside">
      <div className="dv-insignia"><Glyph size={27} /></div>
      <div className="dv-eyebrow">{number(item.id)}<span />{groups[item.group]}</div>
      <div className="dv-inspect-head">
        <h2>{item.name}</h2>
        <ChatTrigger target={target} counts={counts} onOpen={onChat} label="AI 대화" />
      </div>
      <p>{item.description}</p>
      <h3>주요 개념</h3>
      <div className="dv-concepts">{item.concepts.map(c => <span key={c}>{c}</span>)}</div>
      {related.length > 0 && <><h3>연결된 도메인</h3>
        <div className="dv-rels">{related.map(d => {
          const Symbol = icons[d.id] ?? IconBox;
          return <a key={d.id} href={"#domains/" + d.id}><Symbol size={17} />{d.name}<IconChevronRight size={15} /></a>;
        })}</div>
      </>}
      <h3>업무 관계</h3>
      {!concepts.length && <a className="dv-link" href="#ontology/lint">업무 관계가 비어 있습니다. 근거 점검하기</a>}
      {concepts.map(c =>
        <a key={c.id} className="dv-link" href={"#ontology/business/"+encodeURIComponent(c.id)}>{c.title} 관계 보기<IconArrowUpRight size={15}/></a>)}
      <h3>관련 문서</h3>
      <a className="dv-link" href="#architecture/1"><IconFileText size={16} />도메인 설계 원문<IconArrowUpRight size={15} /></a>
      {item.group < 2 && <a className="dv-link" href={"#cases/" + scenario}><IconRoute size={16} />관련 유스케이스<IconArrowUpRight size={15} /></a>}
      {item.id === 1 && <a className="dv-link" href="#history/DEC-0304"><IconNotes size={16} />이메일 계정 정책<IconArrowUpRight size={15} /></a>}
      {item.group === 1 && item.id < 10 && <a className="dv-link" href="#api"><IconCode size={16} />API 명세 보기<IconArrowUpRight size={15} /></a>}
    </div>
  </aside>;
}

export function DomainMap({ graph, items, selected, views, counts = {}, onChat = () => {} }: {
  graph: OntologyGraph; items: Domain[]; selected: number; views: Views; counts?: ChatSummary; onChat?: (t: ChatTarget) => void;
}) {
  const { positions, links } = views;
  const [list, setList] = useState(false);
  const [zoom, setZoom] = useState(1);
  const current = items.find(d => d.id === selected) ?? items.find(d => d.id === 2) ?? items[0]!;
  const more = items.filter(d => !positions.some(([id]) => id === d.id));
  function button(d: Domain, column?: number, row?: number) {
    const Glyph = icons[d.id] ?? IconBox;
    return <a key={d.id} href={"#domains/" + d.id} data-node={d.id}
      aria-current={current.id === d.id ? "true" : undefined}
      className={"dv-node tone-" + d.group} style={{ gridColumn: column, gridRow: row }}>
      <span className="dv-glyph"><Glyph size={20} /></span><span>{d.name}</span>
    </a>;
  }
  return <>
    <div className="dv-head">
      <div><h1>도메인 지도 <sup>{items.length}</sup></h1>
        <p>개발자가 팀을 꾸리고 게임을 공개하기까지, 도메인 후보와 연결 관계를 살펴봅니다.</p>
      </div>
      <div className="dv-switch" role="group" aria-label="표시 방식">
        <button aria-pressed={!list} onClick={() => setList(false)}><IconVectorTriangle size={16} />지도</button>
        <button aria-pressed={list} onClick={() => setList(true)}><IconList size={17} />목록</button>
      </div>
    </div>
    <div className="dv-map-layout">
      <div className="dv-canvas">
        <div className="dv-legend">
          {groups.map((name, i) => <span key={name} className={"tone-" + i}><i />{name} <b>{items.filter(d => d.group === i).length}</b></span>)}
          {!list && <div className="dv-zoom">
            <button title="축소" aria-label="축소" disabled={zoom <= .8} onClick={() => setZoom(zoom - .2)}><IconZoomOut size={17} /></button>
            <button title="원래 크기" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
            <button title="확대" aria-label="확대" disabled={zoom >= 1.4} onClick={() => setZoom(zoom + .2)}><IconZoomIn size={17} /></button>
          </div>}
        </div>
        {list ? <div className="dv-all">{items.map(d => {
          const Glyph = icons[d.id] ?? IconBox;
          return <a className={"tone-" + d.group} key={d.id} href={"#domains/" + d.id} aria-current={d.id === current.id ? "true" : undefined}>
            <small>{number(d.id)}</small><Glyph size={18} /><b>{d.name}</b><span>{d.concepts.join(" · ")}</span>
          </a>;
        })}</div> :
          <div className="dv-dots">
            <div className="dv-scroll">
              <div className="dv-graph" style={{ zoom }}>
                <Wires selected={current.id} links={links} zoom={zoom} />
                {positions.map(([id, x, y]) => {
                  const d = items.find(entry => entry.id === id);
                  return d && button(d, x, y);
                })}
              </div>
            </div>
            <div className="dv-key"><IconAffiliate size={15} />화살표는 활동 흐름의 예시입니다. 점선은 개인 프로젝트 경로입니다.</div>
            {more.length > 0 && <section className="dv-more">
              <h3>서비스 확장 후보</h3>
              <div>{more.map(d => button(d))}</div>
            </section>}
          </div>}
      </div>
      <Inspector graph={graph} item={current} items={items} counts={counts} onChat={onChat} />
    </div>
  </>;
}
