import { GitMerge, ArrowRight } from "lucide-react";
import type { ConflictGroup } from "../model/types";

export function ConflictPanel({ conflicts, onRelax }: { conflicts: ConflictGroup[]; onRelax?: () => void }) {
  if (conflicts.length === 0) return null;
  return (
    <section className="safety-card conflict-panel" aria-live="assertive">
      <h2>
        <span><GitMerge size={15} /> 无可行修改稿 · 固定条件相争</span>
        <span className="report-badge fail">{conflicts.length} 组冲突</span>
      </h2>
      {conflicts.map((group) => (
        <div key={group.id} className="conflict-group">
          <h3>{group.title}</h3>
          <dl className="conflict-conditions">
            {group.conditions.map((condition, index) => (
              <div key={index}>
                <dt>{condition.label}</dt>
                <dd>{condition.value}</dd>
              </div>
            ))}
          </dl>
          <p>{group.explanation}</p>
          <ul className="relax-list">
            {group.relaxations.map((item) => (
              <li key={item}>
                <ArrowRight size={12} /> {item}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {onRelax && (
        <button className="full" onClick={onRelax}>
          按建议放开约束并重新求解
        </button>
      )}
    </section>
  );
}
