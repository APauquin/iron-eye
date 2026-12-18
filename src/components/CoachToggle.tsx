import { COLOURS } from "../theme.ts";

interface CoachToggleProps {
  on: boolean;
  colour: string;
  onChange: (on: boolean) => void;
}

/** Coach notes on or off. Off means only the local measurements run: nothing is sent for coaching. */
export default function CoachToggle({ on, colour, onChange }: CoachToggleProps) {
  return (
    <div style={{ background: COLOURS.surface, border: "1px solid #1a1a1a", borderRadius: 12, padding: "12px 14px", display: "flex", alignItems: "center", gap: 12 }}>
      <i className="ti ti-message-circle" style={{ fontSize: 18, color: on ? colour : "#555", flexShrink: 0 }} aria-hidden="true" />
      <span style={{ flex: 1 }} id="coach-toggle-label">
        <span style={{ display: "block", fontSize: 13, color: COLOURS.text, fontWeight: 600 }}>Coach notes</span>
        <span style={{ display: "block", fontSize: 11, color: "#666", marginTop: 2 }}>
          {on ? "Summary, corrections and cues for this rep" : "Off: bar speed, bar path and frame-by-frame only"} · saved on this device
        </span>
      </span>
      <button
        role="switch"
        aria-checked={on}
        aria-labelledby="coach-toggle-label"
        onClick={() => onChange(!on)}
        style={{
          width: 46,
          height: 26,
          borderRadius: 13,
          border: "none",
          padding: 3,
          background: on ? colour : "#2a2a2a",
          cursor: "pointer",
          flexShrink: 0,
          transition: "background 0.15s",
        }}
      >
        <span
          style={{
            display: "block",
            width: 20,
            height: 20,
            borderRadius: "50%",
            background: "#fff",
            transform: on ? "translateX(20px)" : "translateX(0)",
            transition: "transform 0.15s",
          }}
        />
      </button>
    </div>
  );
}
