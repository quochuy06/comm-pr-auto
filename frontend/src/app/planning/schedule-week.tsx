import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import styles from "./planning.module.css";

const weekdays = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const weekFormat = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
});

// Use the same local calendar as datetime-local, even across daylight saving changes.
function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function localDay(date: Date) {
  return date.toLocaleDateString("vi-VN");
}

function weekOf(date: Date) {
  const first = addDays(date, -((date.getDay() + 6) % 7));
  return weekdays.map((_, index) => addDays(first, index));
}

export function ScheduleWeek({
  entries,
  selected,
  onSelect,
}: {
  entries: { scheduledAt: string }[];
  selected: string[];
  onSelect: (days: string[]) => void;
}) {
  const [days, setDays] = useState(() => weekOf(new Date()));
  const today = localDay(new Date());
  const thisWeek = days.some((day) => localDay(day) === today);
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const day = localDay(new Date(entry.scheduledAt));
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const hasEntries = days.some((day) => counts.has(localDay(day)));
  function showWeek(date: Date) {
    const next = weekOf(date);
    setDays(next);
    onSelect(next.map(localDay));
  }
  return (
    <>
      <div className={styles.weekHeading}>
        <button
          className="icon-button"
          aria-label="Tuần trước"
          onClick={() => showWeek(addDays(days[0], -7))}
        >
          <ChevronLeft size={19} />
        </button>
        <h2 aria-live="polite">
          {days[0].getFullYear() === days[6].getFullYear()
            ? weekFormat.format(days[0])
            : localDay(days[0])}{" "}
          – {weekFormat.format(days[6])}/{days[6].getFullYear()}
        </h2>
        <button
          className="icon-button"
          aria-label="Tuần sau"
          onClick={() => showWeek(addDays(days[0], 7))}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div
        className={`week-days ${styles.days}`}
        role="group"
        aria-label="Lọc lịch đăng theo ngày"
      >
        {days.map((date, i) => {
          const key = localDay(date);
          const count = counts.get(key) ?? 0;
          const pressed = selected.length === 1 && selected[0] === key;
          return (
            <button
              key={key}
              aria-label={`${key}, ${count} bài`}
              aria-current={key === today ? "date" : undefined}
              aria-pressed={pressed}
              onClick={() => onSelect(pressed ? days.map(localDay) : [key])}
            >
              {weekdays[i]}
              <strong>{date.getDate()}</strong>
              {hasEntries && <small>{count ? `${count} bài` : "\u00a0"}</small>}
            </button>
          );
        })}
      </div>
      <div className={styles.scope}>
        <h3 aria-live="polite">
          {selected.length === 1
            ? `Ngày ${selected[0]}`
            : selected.length
              ? "Lịch trong tuần"
              : "Tất cả lịch đăng"}
        </h3>
        {!thisWeek && (
          <button className="text-action" onClick={() => showWeek(new Date())}>
            Tuần này
          </button>
        )}
        {selected.length > 0 && (
          <button className="text-action" onClick={() => onSelect([])}>
            Xem tất cả
          </button>
        )}
      </div>
    </>
  );
}
