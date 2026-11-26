/**
 * Pure helpers used by the dashboard to group calendar events and schedule shifts
 * for "today / tomorrow". No React and no data access, so they are easy to test.
 */

export const WORK_SLOT_KINDS = new Set(["work", "subject", "extracurricular"]);

export function startOfLocalDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

export function dateKey(date: Date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function localDayIndex(date: Date) {
  return (date.getDay() + 6) % 7;
}

export function timeToMinutes(value: string) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

export function slotCrossesMidnight(slot: { start_time: string; end_time: string }) {
  return timeToMinutes(slot.end_time) <= timeToMinutes(slot.start_time);
}

export function formatTime(value: string) {
  return value?.slice(0, 5) ?? "--:--";
}

export function eventDayLabel(date: Date) {
  return dateKey(date) === dateKey(new Date()) ? "Hoy" : "Mañana";
}

export function splitEventsUpcoming(events: any[]) {
  const now = new Date();
  const max = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const grouped = { today: [] as any[], tomorrow: [] as any[] };
  for (const event of events ?? []) {
    const start = new Date(event.start_at);
    if (start < now || start > max) continue;
    if (dateKey(start) === dateKey(now)) grouped.today.push(event);
    else grouped.tomorrow.push(event);
  }
  return grouped;
}

/**
 * Returns the next pending dose for each household member. The Dashboard is a
 * "next" view, so overdue records must not hide a later dose that is still
 * pending today. Overdue doses remain available from Salud, where they can be
 * reviewed deliberately.
 */
export function nextUpcomingMedicationIntakesByMember(
  medications: any[],
  now = new Date(),
) {
  const nowMs = now.getTime();
  const maxMs = nowMs + 24 * 60 * 60 * 1000;
  const result: any[] = [];
  const seen = new Set<string>();

  for (const medication of medications ?? []) {
    // Una medicación silenciada no debe aparecer en la tarjeta SALUD.
    if (medication.reminders_enabled === false) {
      continue;
    }

    for (const intake of medication.medication_intakes ?? []) {
      if (intake.status !== "pending") {
        continue;
      }

      const scheduledMs = new Date(
        intake.scheduled_for,
      ).getTime();

      if (
        !Number.isFinite(scheduledMs)
        || scheduledMs < nowMs
        || scheduledMs >= maxMs
      ) {
        continue;
      }

      if (seen.has(intake.id)) {
        continue;
      }

      seen.add(intake.id);

      result.push({
        ...intake,
        medication,
      });
    }
  }

  return result.sort(
    (a: any, b: any) =>
      new Date(a.scheduled_for).getTime()
      - new Date(b.scheduled_for).getTime(),
  );
}

/**
 * The medication card can include the next calendar day (for example, a
 * morning dose when the Dashboard is opened the previous afternoon). Make
 * that explicit so its time is never mistaken for a dose due today.
 */
export function medicationDashboardDayLabel(scheduledFor: string | Date, now = new Date()) {
  const scheduledAt = new Date(scheduledFor);
  if (Number.isNaN(scheduledAt.getTime())) return "Próximamente";

  const today = startOfLocalDay(now);
  const tomorrow = addDays(today, 1);
  if (dateKey(scheduledAt) === dateKey(today)) return "Hoy";
  if (dateKey(scheduledAt) === dateKey(tomorrow)) return "Mañana";
  return scheduledAt.toLocaleDateString([], { day: "numeric", month: "short" });
}

export function slotDateTime(date: Date, time: string, nextDay: boolean) {
  const base = nextDay ? addDays(date, 1) : date;
  const [hour, minute] = formatTime(time).split(":").map(Number);
  return new Date(base.getFullYear(), base.getMonth(), base.getDate(), hour, minute, 0, 0);
}

export function resolveScheduleSlotsForDate(schedule: any, memberId: string, date: Date, settings: any) {
  const key = dateKey(date);
  const status = (schedule.status ?? []).find((row: any) => row.member_id === memberId && row.date === key);
  if (status && ["vacation", "holiday", "sick", "off"].includes(status.state)) return [];

  const daySlots = schedule.daySlots ?? [];
  const overrides = daySlots.filter((slot: any) => slot.member_id === memberId && slot.date === key);
  if (overrides.length > 0 || status?.use_day_override) return overrides;

  if (!settings.use_template) return [];
  return (schedule.template ?? []).filter(
    (slot: any) => slot.member_id === memberId && slot.day_of_week === localDayIndex(date),
  );
}

export function buildScheduleUpcoming(schedule: any) {
  if (!schedule?.members?.length) return [];
  const now = new Date();
  const max = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const today = startOfLocalDay(now);
  const dates = [addDays(today, -1), today, addDays(today, 1)];
  const settingsByMember = new Map<string, any>((schedule.settings ?? []).map((row: any) => [row.member_id, row]));
  const upcoming: any[] = [];

  for (const member of schedule.members ?? []) {
    const settings = settingsByMember.get(member.id) ?? { use_template: true, notify_household: false };
    const relevantForUser = member.user_id === schedule.currentUserId || member.is_child || settings.notify_household;
    if (!relevantForUser) continue;

    for (const day of dates) {
      const slots = resolveScheduleSlotsForDate(schedule, member.id, day, settings).filter((slot: any) =>
        WORK_SLOT_KINDS.has(slot.slot_kind),
      );
      for (const slot of slots) {
        const start = slotDateTime(day, slot.start_time, false);
        const end = slotDateTime(day, slot.end_time, slotCrossesMidnight(slot));
        if (end <= now || start > max) continue;
        upcoming.push({
          ...slot,
          memberName: member.display_name,
          isChild: member.is_child,
          displayDate: start < now ? now : start,
          startAt: start,
          endAt: end,
          carried: start < startOfLocalDay(now),
        });
      }
    }
  }

  const grouped = new Map<string, any>();
  for (const slot of upcoming.sort((a, b) => a.startAt.getTime() - b.startAt.getTime())) {
    const key = dateKey(slot.displayDate);
    const existing = grouped.get(key) ?? {
      date: startOfLocalDay(slot.displayDate),
      label: eventDayLabel(slot.displayDate),
      slots: [],
    };
    existing.slots.push(slot);
    grouped.set(key, existing);
  }

  return Array.from(grouped.values());
}
