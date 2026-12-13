import { useEffect, useRef, type ReactNode } from "react";
import { IconBookmark, IconBookmarkFilled, IconChevronRight, IconX } from "@tabler/icons-react";
import { Link, paths, type PreviewPage } from "../router";
import type { Work } from "./catalog";

export function Brand({ admin = false }: { admin?: boolean }) {
  const content = <><img src={import.meta.env.BASE_URL + "showcase/mark.png"} alt="" />Eekoo</>;
  return admin ? <a className="z-brand" href={paths.adminPreview()}>{content}<span>Admin</span></a>
    : <Link className="z-brand" to={paths.preview()}>{content}</Link>;
}
export function Avatar({ work }: { work: Work }) {
  return <img className="z-avatar" src={import.meta.env.BASE_URL + "showcase/" + work.key + ".png"} alt="" />;
}
export function Cover({ work }: { work: Work }) {
  return <img className="z-cover" src={import.meta.env.BASE_URL + "showcase/" + work.key + ".webp"} alt="" />;
}
export function More({ page, children = "모두 보기" }: { page: PreviewPage; children?: ReactNode }) {
  return <Link className="z-more" to={paths.preview(page)}>{children}<IconChevronRight size={15} /></Link>;
}
export function Segments({ choices, selected, select, label }: {
  choices: string[]; selected: string; select: (next: string) => void; label: string;
}) {
  return <div className="z-segments" role="group" aria-label={label}>
    {choices.map(value => <button key={value} aria-pressed={selected === value} onClick={() => select(value)}>{value}</button>)}
  </div>;
}
export function Save({ saved, toggle, work }: { saved: boolean; toggle: () => void; work: Work }) {
  return <button className="z-icon z-outline" aria-label={work.title + " 보관"} aria-pressed={saved}
    onClick={toggle} title={saved ? "보관함에서 빼기" : "보관함에 추가"}>
    {saved ? <IconBookmarkFilled size={19} /> : <IconBookmark size={19} />}
  </button>;
}
export function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector("input")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className="z-modal" ref={ref} aria-labelledby="dialog-title" onCancel={close}
    onClick={event => { if (event.target === ref.current) close(); }}>
    <div>
      <header className="z-line"><h2 id="dialog-title">{title}</h2>
        <button aria-label="닫기" className="z-icon" onClick={close}><IconX size={20} /></button>
      </header>
      {children}
    </div>
  </dialog>;
}
