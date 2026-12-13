import { Children, isValidElement, useEffect, useId, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { IconArrowsSort, IconCode, IconLayoutBoard, IconSearch, IconSitemap, IconSortAscending, IconSortDescending } from "@tabler/icons-react";

let mermaidReady: Promise<typeof import("mermaid")["default"]> | null = null;

function loadMermaid() {
  if (!mermaidReady) {
    mermaidReady = import("mermaid").then(mod => {
      const m = mod.default;
      m.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "base",
        fontFamily: '"Pretendard Variable", system-ui, sans-serif',
        flowchart: { padding: 16, nodeSpacing: 36, rankSpacing: 48 },
        themeVariables: {
          darkMode: true,
          fontSize: "13px",
          background: "#16171e",
          primaryColor: "#28253a",
          primaryTextColor: "#eef0f7",
          primaryBorderColor: "#7c6eb8",
          secondaryColor: "#1d222e",
          secondaryTextColor: "#d9dce8",
          secondaryBorderColor: "#4b5066",
          tertiaryColor: "#1a2824",
          tertiaryTextColor: "#cdece0",
          lineColor: "#9c94bf",
          textColor: "#e6e8f2",
          clusterBkg: "#1c1d27",
          clusterBorder: "#454759",
          edgeLabelBackground: "#1b1c26",
        },
      });
      return m;
    });
  }
  return mermaidReady;
}

export function MermaidBlock({ code }: { code: string }) {
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [showSrc, setShowSrc] = useState(false);

  useEffect(() => {
    let alive = true;
    setError("");
    loadMermaid()
      .then(m => m.render("mmd-" + rawId + "-" + Date.now(), code))
      .then(res => { if (alive) setSvg(res.svg); })
      .catch(err => { if (alive) setError(err instanceof Error ? err.message : "Mermaid 렌더링 실패"); });
    return () => { alive = false; };
  }, [code, rawId]);

  return <figure className="dv-rich-box">
    <figcaption className="dv-rich-head">
      <span><IconSitemap size={14} />도식화 (Mermaid)</span>
      <button type="button" onClick={() => setShowSrc(v => !v)}>
        <IconCode size={13} />{showSrc ? "도식 보기" : "원문 코드"}
      </button>
    </figcaption>
    {showSrc
      ? <pre className="dv-rich-pre"><code>{code}</code></pre>
      : error
        ? <div className="dv-rich-err"><p>도식을 그리지 못했습니다: {error}</p><pre className="dv-rich-pre"><code>{code}</code></pre></div>
        : svg
          ? <div className="dv-mmd-svg" dangerouslySetInnerHTML={{ __html: svg }} />
          : <div className="dv-rich-loading">도식을 그리는 중…</div>}
  </figure>;
}

type WfBlock =
  | { kind: "nav"; items: string[] }
  | { kind: "tabs"; items: { label: string; active: boolean }[] }
  | { kind: "hero"; title: string; sub: string }
  | { kind: "search"; placeholder: string }
  | { kind: "cards"; items: { title: string; body: string }[] }
  | { kind: "list"; items: string[] }
  | { kind: "actions"; items: { label: string; primary: boolean }[] }
  | { kind: "note"; text: string };

export function parseWireframe(code: string): { title: string; blocks: WfBlock[] } {
  let title = "화면 와이어프레임";
  const blocks: WfBlock[] = [];
  for (const raw of code.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([a-z]+)\s*:\s*(.+)$/i);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (key === "title") { title = val; continue; }
    if (key === "nav") {
      blocks.push({ kind: "nav", items: val.split("|").map(s => s.trim()).filter(Boolean) });
    } else if (key === "tabs") {
      blocks.push({
        kind: "tabs",
        items: val.split("|").map(s => s.trim()).filter(Boolean).map(s => ({
          label: s.replace(/\*$/, "").trim(),
          active: s.endsWith("*"),
        })),
      });
    } else if (key === "hero") {
      const [h, sub = ""] = val.split(/\s+[—-]\s+|\s*\|\s*/);
      blocks.push({ kind: "hero", title: h?.trim() ?? val, sub: sub.trim() });
    } else if (key === "search") {
      blocks.push({ kind: "search", placeholder: val });
    } else if (key === "card") {
      const [ct, cb = ""] = val.split("|").map(s => s.trim());
      const prev = blocks[blocks.length - 1];
      if (prev?.kind === "cards") prev.items.push({ title: ct ?? "", body: cb });
      else blocks.push({ kind: "cards", items: [{ title: ct ?? "", body: cb }] });
    } else if (key === "list") {
      blocks.push({ kind: "list", items: val.split("|").map(s => s.trim()).filter(Boolean) });
    } else if (key === "actions") {
      const btns = [...val.matchAll(/\[([^\]]+)\]/g)].map(b => b[1]!.trim());
      const list = btns.length ? btns : val.split("|").map(s => s.trim()).filter(Boolean);
      blocks.push({
        kind: "actions",
        items: list.map(s => ({ label: s.replace(/\*$/, "").trim(), primary: s.endsWith("*") })),
      });
    } else if (key === "note") {
      blocks.push({ kind: "note", text: val });
    }
  }
  return { title, blocks };
}

export function WireframeBlock({ code }: { code: string }) {
  const [showSrc, setShowSrc] = useState(false);
  const parsed = useMemo(() => parseWireframe(code), [code]);

  return <figure className="dv-rich-box">
    <figcaption className="dv-rich-head">
      <span><IconLayoutBoard size={14} />와이어프레임 · {parsed.title}</span>
      <button type="button" onClick={() => setShowSrc(v => !v)}>
        <IconCode size={13} />{showSrc ? "화면 보기" : "원문 코드"}
      </button>
    </figcaption>
    {showSrc
      ? <pre className="dv-rich-pre"><code>{code}</code></pre>
      : <div className="dv-wf-frame">
          <div className="dv-wf-chrome"><i /><i /><i /><span>{parsed.title}</span></div>
          <div className="dv-wf-body">
            {parsed.blocks.map((b, i) => {
              if (b.kind === "nav") return <div key={i} className="dv-wf-nav">{b.items.map(it => <span key={it}>{it}</span>)}</div>;
              if (b.kind === "tabs") return <div key={i} className="dv-wf-tabs">{b.items.map(it => <span key={it.label} className={it.active ? "is-on" : ""}>{it.label}</span>)}</div>;
              if (b.kind === "hero") return <div key={i} className="dv-wf-hero"><strong>{b.title}</strong>{b.sub && <p>{b.sub}</p>}</div>;
              if (b.kind === "search") return <div key={i} className="dv-wf-search"><IconSearch size={13} />{b.placeholder}</div>;
              if (b.kind === "cards") return <div key={i} className="dv-wf-cards">{b.items.map((c, j) => <div key={j} className="dv-wf-card"><strong>{c.title}</strong>{c.body && <p>{c.body}</p>}</div>)}</div>;
              if (b.kind === "list") return <div key={i} className="dv-wf-list">{b.items.map((it, j) => <div key={j}>{it}</div>)}</div>;
              if (b.kind === "actions") return <div key={i} className="dv-wf-actions">{b.items.map((a, j) => <span key={j} className={a.primary ? "is-pri" : ""}>{a.label}</span>)}</div>;
              return <p key={i} className="dv-wf-note">{b.text}</p>;
            })}
          </div>
        </div>}
  </figure>;
}

function nodeText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return nodeText(node.props.children);
  return "";
}

export function RichTable({ children }: { children?: ReactNode }) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ col: number; dir: "asc" | "desc" } | null>(null);

  const extracted = useMemo(() => {
    const sectionsArr = Children.toArray(children).filter(isValidElement) as ReactElement<{ children?: ReactNode }>[];
    const thead = sectionsArr.find(el => el.type === "thead");
    const tbody = sectionsArr.find(el => el.type === "tbody");
    if (!thead || !tbody) return null;
    const headRows = Children.toArray(thead.props.children).filter(isValidElement) as ReactElement<{ children?: ReactNode }>[];
    const headCells = headRows[0] ? Children.toArray(headRows[0].props.children).filter(isValidElement) as ReactElement<{ children?: ReactNode }>[] : [];
    const bodyRows = Children.toArray(tbody.props.children).filter(isValidElement) as ReactElement<{ children?: ReactNode }>[];
    if (bodyRows.length < 4 || headCells.length < 2) return null;
    const parsedRows = bodyRows.map((row, idx) => {
      const cells = Children.toArray(row.props.children).filter(isValidElement) as ReactElement<{ children?: ReactNode }>[];
      const texts = cells.map(c => nodeText(c.props.children).trim());
      return { idx, row, texts, full: texts.join(" ").toLowerCase() };
    });
    return { headCells, parsedRows };
  }, [children]);

  if (!extracted) {
    return <div className="dv-table"><table>{children}</table></div>;
  }

  const q = query.trim().toLowerCase();
  const filtered = q ? extracted.parsedRows.filter(r => r.full.includes(q)) : extracted.parsedRows;
  const rows = sort
    ? [...filtered].sort((a, b) => {
        const av = a.texts[sort.col] ?? "";
        const bv = b.texts[sort.col] ?? "";
        const cmp = av.localeCompare(bv, "ko", { numeric: true });
        return sort.dir === "asc" ? cmp : -cmp;
      })
    : filtered;

  function toggleSort(col: number) {
    setSort(prev => {
      if (!prev || prev.col !== col) return { col, dir: "asc" };
      if (prev.dir === "asc") return { col, dir: "desc" };
      return null;
    });
  }

  return <div className="dv-table-wrap">
    <div className="dv-table-bar">
      <div className="dv-table-search">
        <IconSearch size={13} />
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder="표 안에서 필터…"
          aria-label="표 안에서 필터"
        />
      </div>
      <small>{q ? `${rows.length} / ${extracted.parsedRows.length}행` : `${extracted.parsedRows.length}행 · 열 제목 클릭으로 정렬`}</small>
    </div>
    <div className="dv-table">
      <table>
        <thead>
          <tr>
            {extracted.headCells.map((cell, i) => <th key={i}>
              <button type="button" className="dv-th-sort" onClick={() => toggleSort(i)}>
                <span>{cell.props.children}</span>
                {sort?.col === i
                  ? (sort.dir === "asc" ? <IconSortAscending size={13} /> : <IconSortDescending size={13} />)
                  : <IconArrowsSort size={12} className="is-idle" />}
              </button>
            </th>)}
          </tr>
        </thead>
        <tbody>
          {rows.length > 0
            ? rows.map(r => r.row)
            : <tr><td colSpan={extracted.headCells.length} className="dv-table-empty">일치하는 행이 없습니다.</td></tr>}
        </tbody>
      </table>
    </div>
  </div>;
}
