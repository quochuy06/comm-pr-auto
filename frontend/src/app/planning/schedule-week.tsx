import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

const weekdays = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

// Match the local timezone used by datetime-local and the schedule form.
// Calendar arithmetic keeps day boundaries stable over daylight saving changes.
function addDays(date: Date, days: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

export function localDay(date: Date) {
  return date.toLocaleDateString("vi-VN");
}

export function ScheduleWeek({
  entries,
  selected,
  onSelect,
}: {
  entries: { scheduledAt: string }[];
  selected: string;
  onSelect: (day: string) => void;
}) {
  const [monday, setMonday] = useState(() => {
    const now = new Date();
    return addDays(now, -((now.getDay() + 6) % 7));
  });
  const days = weekdays.map((_, i) => addDays(monday, i));
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const day = localDay(new Date(entry.scheduledAt));
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  function move(amount: number) {
    setMonday(addDays(monday, amount));
    onSelect("");
  }
  return (
    <>
      <div className="row between wrap">
        <h2>
          {localDay(monday)} – {localDay(days[6])}
        </h2>
        <div className="row">
          <button
            className="icon-button"
            aria-label="Tuần trước"
            onClick={() => move(-7)}
          >
            <ChevronLeft size={19} />
          </button>
          <button
            className="icon-button"
            aria-label="Tuần sau"
            onClick={() => move(7)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
      </div>
      <div
        className="week-days"
        role="group"
        aria-label="Lọc lịch đăng theo ngày"
      >
        {days.map((date, i) => {
          const key = localDay(date);
          const count = counts.get(key) ?? 0;
          return (
            <button
              key={key}
              aria-label={`${key}, ${count} bài`}
              aria-pressed={selected === key}
              onClick={() => onSelect(key === selected ? "" : key)}
            >
              {weekdays[i]}
              <strong>{date.getDate()}</strong>
              <small>{count} bài</small>
            </button>
          );
        })}
      </div>
      <div className="row between wrap mt mb">
        <h3 aria-live="polite">
          {selected ? `Ngày ${selected}` : "Tất cả lịch đăng"}
        </h3>
        {selected && (
          <button className="btn secondary small" onClick={() => onSelect("")}>
            Xem tất cả
          </button>
        )}
      </div>
      {selected && !counts.has(selected) && (
        <p className="muted">Ngày này chưa có lịch đăng.</p>
      )}
    </>
  );
}
