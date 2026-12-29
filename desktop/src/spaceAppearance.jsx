import {
  Briefcase,
  CalendarBlank,
  ChartBar,
  CheckCircle,
  ClipboardText,
  EnvelopeSimple,
  FileText,
  Folder,
  Globe,
  Hash,
  Lightning,
  Megaphone,
  NotePencil,
  PuzzlePiece,
  ShieldCheck,
  Stack,
  UsersThree,
} from "@phosphor-icons/react";
import { TEAMMATE_COLORS } from "../electron/workspace/teammate-tools.mjs";

export const SPACE_COLORS = TEAMMATE_COLORS;

export const SPACE_ICON_OPTIONS = [
  { id: "check", label: "Check", Icon: CheckCircle },
  { id: "clipboard", label: "Clipboard", Icon: ClipboardText },
  { id: "folder", label: "Folder", Icon: Folder },
  { id: "note", label: "Note", Icon: NotePencil },
  { id: "file", label: "File", Icon: FileText },
  { id: "stack", label: "Stack", Icon: Stack },
  { id: "chart", label: "Chart", Icon: ChartBar },
  { id: "mail", label: "Mail", Icon: EnvelopeSimple },
  { id: "calendar", label: "Calendar", Icon: CalendarBlank },
  { id: "people", label: "People", Icon: UsersThree },
  { id: "globe", label: "Globe", Icon: Globe },
  { id: "briefcase", label: "Briefcase", Icon: Briefcase },
  { id: "megaphone", label: "Megaphone", Icon: Megaphone },
  { id: "bolt", label: "Bolt", Icon: Lightning },
  { id: "puzzle", label: "Puzzle", Icon: PuzzlePiece },
  { id: "shield", label: "Shield", Icon: ShieldCheck },
  { id: "hash", label: "Hash", Icon: Hash },
];

export function spaceIconComponent(id) {
  return SPACE_ICON_OPTIONS.find((option) => option.id === id)?.Icon || null;
}

export function SpaceAppearanceFields({ icon = "", color = "", onChange }) {
  return (
    <div className="workspace-space-appearance">
      <div className="workspace-space-icon-grid" role="listbox" aria-label="Icon">
        {SPACE_ICON_OPTIONS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className={icon === id ? "is-selected" : ""}
            aria-label={label}
            aria-pressed={icon === id}
            onClick={() => onChange?.({ icon: icon === id ? "" : id, color })}
          >
            <Icon size={16} weight="bold" aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="avatar-color-grid" aria-label="Color">
        {SPACE_COLORS.map((swatch) => (
          <button
            key={swatch}
            type="button"
            className={color === swatch ? "is-selected" : ""}
            style={{ "--swatch": swatch }}
            aria-label={`Use color ${swatch}`}
            aria-pressed={color === swatch}
            onClick={() => onChange?.({ icon, color: color === swatch ? "" : swatch })}
          />
        ))}
      </div>
    </div>
  );
}
