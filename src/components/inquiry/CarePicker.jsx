import { useState } from "react";
import { CARES, CARE_CATEGORIES } from "../../services/inquiryService";
import Toggles from "./Toggles";

/** 「最在意什麼」：先選類別再選項目。停用的舊選項只有選過才會出現，不認得的代碼原樣保留。 */
export default function CarePicker({ value, onChange, disabled }) {
  const [active, setActive] = useState(0);
  const items = CARE_CATEGORIES[active].items.filter((item) => !item.legacy || value.includes(item.key));
  const groups = [...new Set(items.map((item) => item.group || ""))]; // 課業依科目分組，其他類別沒有分組
  const chosen = value.map((key) => CARES[key] || `其他（${key}）`).join("、");

  if (disabled) return <p className="iq-cares__chosen">{chosen || "還沒有選"}</p>;
  return (
    <div className="iq-cares">
      <div className="iq-cares__tabs">
        {CARE_CATEGORIES.map((category, index) => {
          const count = category.items.filter((item) => value.includes(item.key)).length;
          return (
            <button
              key={category.label} type="button" aria-pressed={index === active}
              className={index === active ? "is-active" : ""} onClick={() => setActive(index)}
            >
              {category.label}{count ? <b aria-label={`已選 ${count} 項`}>{count}</b> : null}
            </button>
          );
        })}
      </div>
      {groups.map((group) => (
        <div key={group} className={group ? "iq-cares__group" : undefined}>
          {group ? <span className="iq-label">{group}</span> : null}
          <Toggles
            options={Object.fromEntries(items.filter((item) => (item.group || "") === group).map((item) => [item.key, item.label]))}
            value={value} onChange={onChange}
          />
        </div>
      ))}
      {chosen ? <p className="iq-cares__chosen">已選：{chosen}</p> : null}
    </div>
  );
}
