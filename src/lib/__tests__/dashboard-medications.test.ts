import { describe, expect, it } from "vitest";
import { medicationDashboardDayLabel, nextUpcomingMedicationIntakesByMember } from "@/lib/dashboard-utils";

describe("nextUpcomingMedicationIntakesByMember", () => {
  const now = new Date("2026-09-12T10:00:00.000Z");

  it("keeps an overdue pending dose together with the next dose", () => {
    const results = nextUpcomingMedicationIntakesByMember(
      [
        {
          member_id: "adri",
          name: "Nexium",
          medication_intakes: [
            { id: "old", status: "pending", scheduled_for: "2026-09-11T21:01:00.000Z" },
            { id: "tonight", status: "pending", scheduled_for: "2026-09-12T21:01:00.000Z" },
          ],
        },
      ],
      now,
    );

    expect(results.map((intake) => intake.id)).toEqual(["old", "tonight"]);
  });

  it("keeps every pending dose for the same member", () => {
    const results = nextUpcomingMedicationIntakesByMember(
      [
        {
          member_id: "luz",
          medication_intakes: [
            { id: "later", status: "pending", scheduled_for: "2026-09-12T14:59:00.000Z" },
            { id: "first", status: "pending", scheduled_for: "2026-09-12T12:00:00.000Z" },
          ],
        },
      ],
      now,
    );

    expect(results.map((intake) => intake.id)).toEqual(["first", "later"]);
  });

  it("does not show a dose scheduled beyond the next 24 hours", () => {
    const results = nextUpcomingMedicationIntakesByMember(
      [{ member_id: "luz", medication_intakes: [
        { id: "later", status: "pending", scheduled_for: "2026-09-13T10:01:00.000Z" },
      ] }],
      now,
    );

    expect(results).toHaveLength(0);
  });

  it("does not duplicate an intake returned more than once", () => {
    const intake = { id: "same", status: "pending", scheduled_for: "2026-09-12T12:00:00.000Z" };
    const results = nextUpcomingMedicationIntakesByMember(
      [{ member_id: "luz", medication_intakes: [intake, intake] }],
      now,
    );

    expect(results.map((item) => item.id)).toEqual(["same"]);
  });
});

describe("medicationDashboardDayLabel", () => {
  it("identifies a next-day dose as tomorrow instead of leaving its time ambiguous", () => {
    const now = new Date("2026-09-12T12:00:00");
    expect(medicationDashboardDayLabel("2026-09-13T07:59:00", now)).toBe("Mañana");
  });

  it("identifies a same-day dose as today", () => {
    const now = new Date("2026-09-12T12:00:00");
    expect(medicationDashboardDayLabel("2026-09-12T23:01:00", now)).toBe("Hoy");
  });
});
