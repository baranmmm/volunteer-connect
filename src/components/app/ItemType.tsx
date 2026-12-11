import { useTranslation } from "react-i18next";
import {
  CalendarHeart,
  GraduationCap,
  History,
  Lock,
  SquareCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import { ITEM_TYPE_LABEL, type ItemType } from "@/lib/item-types";
import { cn } from "@/lib/utils";

/** The icon(s) of each type (lucide has no calendar-star: CalendarHeart is the closest). */
const ITEM_TYPE_ICONS: Record<ItemType, LucideIcon[]> = {
  "public-event": [CalendarHeart],
  "members-event": [Lock],
  meeting: [Users],
  "core-team-meeting": [Users, Lock],
  training: [GraduationCap],
  "past-record": [History],
  task: [SquareCheck],
};

/** The type's icon(s) in its accent colour (3:1 on cards, tints and the page). */
export function ItemTypeIcon({ type, className }: { type: ItemType; className?: string }) {
  return (
    <span data-item-type={type} className="item-icon inline-flex shrink-0 items-center">
      {ITEM_TYPE_ICONS[type].map((Icon, i) => (
        <Icon key={i} aria-hidden className={cn("shrink-0", i ? "-ml-0.5 size-3" : className)} />
      ))}
    </span>
  );
}

/**
 * The type's label chip: icon plus written label, in the type colours. `compact` (month grids, tight rows) shows the
 * icon with the label for screen readers and as a tooltip (the Calendar legend names every icon).
 */
export function ItemTypeChip({
  type,
  compact = false,
  className,
}: {
  type: ItemType;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = t(ITEM_TYPE_LABEL[type]);
  if (compact)
    return (
      <span
        data-testid="item-type-chip"
        data-item-type={type}
        title={label}
        className={cn("item-icon inline-flex shrink-0 items-center", className)}
      >
        {ITEM_TYPE_ICONS[type].map((Icon, i) => (
          <Icon
            key={i}
            aria-hidden
            className={cn("shrink-0", i ? "-ml-0.5 size-2.5" : "size-3.5")}
          />
        ))}
        <span className="sr-only">{label}</span>
      </span>
    );
  return (
    <span
      data-testid="item-type-chip"
      data-item-type={type}
      className={cn(
        "item-chip inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold",
        className,
      )}
    >
      <span className="inline-flex items-center">
        {ITEM_TYPE_ICONS[type].map((Icon, i) => (
          <Icon key={i} aria-hidden className={cn("shrink-0", i ? "-ml-0.5 size-3" : "size-3.5")} />
        ))}
      </span>
      {label}
    </span>
  );
}

/**
 * The type key under the Calendar: a sample of each type's stripe and tint, its icon and its label. Test ids:
 * `calendar-legend-type` items with `data-item-type`.
 */
export function ItemTypeLegendList({ types }: { types: ItemType[] }) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {types.map((type) => (
        <li
          key={type}
          data-testid="calendar-legend-type"
          data-item-type={type}
          className="flex items-center gap-2"
        >
          <span
            aria-hidden
            data-item-type={type}
            className="item-pill inline-block h-4 w-6 rounded-sm"
          />
          <ItemTypeIcon type={type} className="size-4" />
          <span>{t(ITEM_TYPE_LABEL[type])}</span>
        </li>
      ))}
    </ul>
  );
}
