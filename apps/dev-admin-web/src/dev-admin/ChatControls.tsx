import { useMemo, useState } from "react";
import { IconRobot, IconSearch, IconSparkles, IconX } from "@tabler/icons-react";
import type { ChatEngine } from "./ChatDrawer";

export type SkillScope = "zm-docs" | "eekoo" | "user-common" | "claude" | "codex";

export type SkillItem = {
  name: string;
  description: string;
  scope: SkillScope;
  engines: ChatEngine[];
  manualOnly: boolean;
  recommended: boolean;
  displayPath: string;
};

export type AgentItem = {
  name: string;
  description: string;
  readOnly: boolean;
};

export type OptionItem = { id: string; label: string };

export type EngineCaps = {
  defaultModel: string;
  defaultEffort: string;
  models: OptionItem[];
  efforts: OptionItem[];
};

export type ChatCapabilities = {
  skills: SkillItem[];
  agents: AgentItem[];
  engines: Record<ChatEngine, EngineCaps>;
};

const SCOPE_LABEL: Record<SkillScope, string> = {
  "zm-docs": "zm-docs",
  "eekoo": "Eekoo",
  "claude": "Claude 전용",
  "codex": "Codex 전용",
  "user-common": "개인 공용",
};

export function ChatSettingsPanel({
  engine,
  caps,
  model,
  effort,
  agent,
  disabled,
  onModel,
  onEffort,
  onAgent,
  onReset,
}: {
  engine: ChatEngine;
  caps: ChatCapabilities | null;
  model: string;
  effort: string;
  agent: string;
  disabled: boolean;
  onModel: (v: string) => void;
  onEffort: (v: string) => void;
  onAgent: (v: string) => void;
  onReset: () => void;
}) {
  const engineCaps = caps?.engines[engine];
  const models = engineCaps?.models ?? [{ id: "", label: "기본값 (CLI 설정)" }];
  const efforts = engineCaps?.efforts ?? [{ id: "", label: "기본값 (CLI 설정)" }];
  const agents = caps?.agents ?? [];
  const selectedAgent = agents.find(a => a.name === agent);
  const hasCustom = Boolean(model || effort || agent);

  return <div className="dv-chat-opts" role="region" aria-label="모델·Effort·에이전트 설정">
    <div className="dv-chat-opts-grid">
      <label className="dv-chat-field">
        <span>모델</span>
        <select value={model} disabled={disabled} onChange={e => onModel(e.target.value)}>
          {models.map(m => <option key={m.id || "_default"} value={m.id}>{m.label}</option>)}
        </select>
      </label>
      <label className="dv-chat-field">
        <span>Effort</span>
        <select value={effort} disabled={disabled} onChange={e => onEffort(e.target.value)}>
          {efforts.map(ef => <option key={ef.id || "_default"} value={ef.id}>{ef.label}</option>)}
        </select>
      </label>
    </div>
    <label className="dv-chat-field">
      <span>전문 에이전트 <small>(zm-docs 읽기 전용)</small></span>
      <select value={agent} disabled={disabled} onChange={e => onAgent(e.target.value)}>
        <option value="">기본 에이전트 (일반 대화·문서 반영)</option>
        {agents.map(a => <option key={a.name} value={a.name}>@{a.name}</option>)}
      </select>
    </label>
    {selectedAgent && <p className="dv-chat-agent-desc">
      <IconRobot size={13} />
      <span><strong>@{selectedAgent.name}</strong> — {selectedAgent.description}</span>
    </p>}
    {hasCustom && <div className="dv-chat-opts-foot">
      <button type="button" className="dv-chat-reset-opts" disabled={disabled} onClick={onReset}>기본값으로 되돌리기</button>
    </div>}
  </div>;
}

export function SkillPicker({
  engine,
  skills,
  selected,
  fromSlash,
  slashQuery,
  onPick,
  onClose,
}: {
  engine: ChatEngine;
  skills: SkillItem[];
  selected: string;
  fromSlash: boolean;
  slashQuery: string;
  onPick: (skill: SkillItem) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const available = useMemo(() => {
    const q = (fromSlash ? slashQuery : query).trim().toLowerCase();
    return skills.filter(s => {
      if (!s.engines.includes(engine)) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q)
        || s.description.toLowerCase().includes(q)
        || SCOPE_LABEL[s.scope].toLowerCase().includes(q);
    });
  }, [skills, engine, query, fromSlash, slashQuery]);

  const groups = useMemo(() => {
    const rec = available.filter(s => s.recommended);
    const hub = available.filter(s => !s.recommended && (s.scope === "zm-docs" || s.scope === "eekoo"));
    const extra = available.filter(s => !s.recommended && s.scope !== "zm-docs" && s.scope !== "eekoo");
    return [
      { id: "rec", title: "기획·문서 추천 스킬", items: rec },
      { id: "hub", title: "zm-docs 프로젝트 스킬", items: hub },
      { id: "extra", title: "현재 엔진 사용자 스킬", items: extra },
    ].filter(g => g.items.length > 0);
  }, [available]);

  return <div className="dv-skill-pop" role="dialog" aria-label="스킬 선택">
    <div className="dv-skill-pop-head">
      {fromSlash
        ? <div className="dv-skill-pop-slash">
            <IconSparkles size={14} />
            <span><code>/{slashQuery}</code> 일치 스킬 {available.length}개</span>
          </div>
        : <div className="dv-skill-pop-search">
            <IconSearch size={14} />
            <input
              type="search"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="스킬 이름·설명 검색…"
              autoFocus
            />
          </div>}
      <button type="button" className="dv-skill-pop-close" onClick={onClose} aria-label="스킬 목록 닫기"><IconX size={15} /></button>
    </div>
    <div className="dv-skill-pop-list">
      {groups.length === 0 && <p className="dv-skill-pop-empty">일치하는 스킬이 없습니다.</p>}
      {groups.map(g => <div key={g.id} className="dv-skill-group">
        <small>{g.title}</small>
        {g.items.map(s => <button
          key={s.name}
          type="button"
          className={"dv-skill-item" + (selected === s.name ? " is-selected" : "")}
          onClick={() => onPick(s)}
        >
          <div className="dv-skill-item-top">
            <span className="dv-skill-name"><IconSparkles size={13} />/{s.name}</span>
            <em className={"scope-" + s.scope}>{SCOPE_LABEL[s.scope]}</em>
          </div>
          {s.description && <p>{s.description}</p>}
        </button>)}
      </div>)}
    </div>
  </div>;
}
