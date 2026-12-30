export default function Toggles({ options, value, onChange, disabled }) {
  return (
    <div className="iq-chips">
      {Object.entries(options).map(([key, label]) => {
        const on = value.includes(key);
        return (
          <button
            key={key} type="button" disabled={disabled} aria-pressed={on}
            className={`iq-chip${on ? " is-on" : ""}`}
            onClick={() => onChange(on ? value.filter((k) => k !== key) : [...value, key])}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
