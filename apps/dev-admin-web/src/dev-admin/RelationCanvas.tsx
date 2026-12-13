import { useEffect, useRef, useState } from "react";
import { IconFocus2, IconMinus, IconPlus } from "@tabler/icons-react";
import type { Core } from "cytoscape";

export type Vertex = { id: string; name: string };
export type Connection = { from: string; to: string; label: string; state?: string; both?: boolean };
export type Scene = { center: Vertex; neighbors: Vertex[]; lines: Connection[] };

export function positions(w: number, h: number, count: number) {
  const x = Math.max(56, w * 0.155),
    y = Math.max(54, h * 0.17);
  const corners = [
    { x, y },
    { x: w - x, y },
    { x, y: h - y },
    { x: w - x, y: h - y },
  ];
  if (count === 1)
    return [
      { x: w / 2, y: h * 0.28 },
      { x: w / 2, y: h * 0.76 },
    ];
  const center = { x: w / 2, y: h / 2 };
  if (count === 2 && w >= 500) return [center, { x, y: h / 2 }, { x: w - x, y: h / 2 }];
  if (count === 2) return [center, corners[0]!, corners[3]!];
  if (count === 3) return [center, corners[0]!, corners[1]!, { x: w / 2, y: h - y - 19 }];
  return [center, ...corners];
}

export function RelationCanvas({ scene, go }: { scene: Scene; go: (id: string) => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const core = useRef<Core | null>(null);
  const [error, setError] = useState(false);
  const navigate = useRef(go);
  navigate.current = go;
  useEffect(() => {
    const target = mount.current!;
    let mounted = true;
    let watcher: ResizeObserver | undefined;
    let frame = 0;
    setError(false);
    import("cytoscape")
      .then(({ default: cytoscape }) => {
        if (!mounted) return;
        const style = getComputedStyle(target);
        const color = (name: string) => style.getPropertyValue(name).trim();
        const font = style.fontFamily;
        const cy = cytoscape({
          container: target,
          layout: { name: "preset", fit: false },
          minZoom: 0.58,
          maxZoom: 2.6,
          userZoomingEnabled: false,
          autoungrabify: true,
          autounselectify: true,
          boxSelectionEnabled: false,
          style: [
            {
              selector: "node",
              style: {
                "background-color": color("--tile"),
                "border-width": 1.5,
                "border-color": color("--dim"),
                label: "data(name)",
                color: color("--z-text"),
                "font-family": font,
                "font-size": 14,
                "font-weight": 600,
                "text-wrap": "wrap",
                "text-max-width": "74px",
                "text-valign": "center",
                "text-halign": "center",
                width: 90,
                height: 90,
                "overlay-opacity": 0,
              },
            },
            {
              selector: ".current",
              style: {
                "background-color": color("--z-accent"),
                color: color("--bg"),
                "border-width": 6,
                "border-color": color("--z-accent"),
                "border-opacity": 0.18,
                width: 108,
                height: 108,
                "font-size": 16,
                "font-weight": 700,
                "text-max-width": "90px",
              },
            },
            { selector: "node.over", style: { "border-width": 3, "border-color": color("--z-accent") } },
            {
              selector: "edge",
              style: {
                label: "data(name)",
                width: 1.6,
                "curve-style": "straight",
                "text-background-color": color("--bg"),
                "text-background-opacity": 1,
                "text-background-padding": "3px",
                "font-size": 13,
                "font-weight": 500,
                "font-family": font,
                color: color("--z-text"),
                "line-color": color("--dim"),
                "target-arrow-shape": "triangle",
                "target-arrow-color": color("--dim"),
              },
            },
            {
              selector: "edge.both",
              style: { "source-arrow-shape": "triangle", "source-arrow-color": color("--dim") },
            },
            {
              selector: "edge.pending",
              style: {
                "line-style": "dashed",
                "line-color": color("--z-warn"),
                "target-arrow-color": color("--z-warn"),
                color: color("--z-warn"),
              },
            },
            {
              selector: "edge.candidate",
              style: {
                "line-style": "dotted",
                "line-color": color("--z-accent"),
                "target-arrow-color": color("--z-accent"),
                color: color("--z-accent"),
              },
            },
          ],
        });
        core.current = cy;
        const all = [scene.center, ...scene.neighbors];
        cy.add([
          ...all.map((v, i) => ({ data: { id: v.id, name: v.name }, classes: i === 0 ? "current" : "other" })),
          ...scene.lines.map((l, i) => ({
            data: { id: "line-" + i, source: l.from, target: l.to, name: l.label },
            classes: l.both ? "both" : l.state === "미결" ? "pending" : l.state === "후보" ? "candidate" : "",
          })),
        ]);
        cy.on("tap", "node.other", (e) => navigate.current(e.target.id()));
        cy.on("mouseover", "node.other", (e) => {
          e.target.addClass("over");
          target.classList.add("over");
        });
        cy.on("mouseout", "node.other", (e) => {
          e.target.removeClass("over");
          target.classList.remove("over");
        });
        const arrange = () => {
          cy.resize();
          cy.reset();
          const points = positions(target.clientWidth, target.clientHeight, scene.neighbors.length);
          cy.nodes().positions((n) => points[all.findIndex((v) => v.id === n.id())]!);
        };
        arrange();
        watcher = new ResizeObserver(() => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(arrange);
        });
        watcher.observe(target);
      })
      .catch(() => {
        if (mounted) setError(true);
      });
    return () => {
      mounted = false;
      watcher?.disconnect();
      cancelAnimationFrame(frame);
      core.current?.destroy();
      core.current = null;
      target.classList.remove("over");
    };
  }, [scene]);
  function zoom(scale: number) {
    const cy = core.current;
    if (!cy) return;
    if (!scale) cy.reset();
    else cy.zoom({ level: cy.zoom() * scale, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  }
  return (
    <div className="rel-view">
      <div
        ref={mount}
        className="rel-canvas"
        role="img"
        aria-label={
          scene.center.name +
          " 중심 관계도. " +
          scene.lines.map((l) => [l.from, l.label, l.to, l.state].join(" ")).join(". ")
        }
      />
      {error && <p role="alert">그림을 불러오지 못했습니다. 연결 항목에서 이동할 수 있습니다.</p>}
      <div className="rel-zoom">
        <button aria-label="관계도 축소" onClick={() => zoom(0.82)}>
          <IconMinus size={17} />
        </button>
        <button aria-label="관계도 위치 초기화" onClick={() => zoom(0)}>
          <IconFocus2 size={18} />
        </button>
        <button aria-label="관계도 확대" onClick={() => zoom(1.22)}>
          <IconPlus size={17} />
        </button>
      </div>
    </div>
  );
}
