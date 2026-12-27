import type { CSSProperties } from "react";
import { templateTone, type SummaryTemplate } from "../lib/templates";

export interface TemplateChipsProps {
  templates: SummaryTemplate[];
  selected: string[];
  onToggle: (id: string) => void;
  disabled?: boolean;
}

export function TemplateChips({ templates, selected, onToggle, disabled }: TemplateChipsProps) {
  return (
    <div className="chips" role="group" aria-label="选择纪要形式">
      {templates.map((t) => {
        const active = selected.includes(t.id);
        return (
          <button
            key={t.id}
            type="button"
            className={`chip${active ? " chip-active" : ""}`}
            aria-pressed={active}
            onClick={() => onToggle(t.id)}
            disabled={disabled}
            style={{ "--chip-tone": templateTone(t.tone) } as CSSProperties}
          >
            <span className="chip-dot" aria-hidden="true" />
            {t.name}
          </button>
        );
      })}
    </div>
  );
}
