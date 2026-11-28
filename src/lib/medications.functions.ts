import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { normalizeMedicationTime } from "@/lib/medication-time";
import { canRecordMedicationIntake } from "@/lib/medication-intake-window";
import { stockAfterIntake } from "@/lib/medication-calc";
import { getHouseholdHistoryAccess } from "@/lib/household.functions";
import webPush from "web-push";

const MedicationFormEnum = z.enum(["pill", "ml", "drops", "inhaler", "patch", "injection", "other"]);
const RecordIntakeInput = z.object({
  intake_id: z.string().uuid(),
  status: z.enum(["taken", "skipped"]),
});

const ScheduleInput = z.object({
  id: z.string().uuid().optional(),
  time_of_day: z.preprocess(
    (value) => (typeof value === "string" ? normalizeMedicationTime(value) : value),
    z.string().regex(/^\d{2}:\d{2}$/),
  ),
  days_of_week: z.array(z.number().int().min(0).max(6)),
  frequency_type: z.enum(["daily", "interval"]),
  interval_hours: z.number().positive().min(0.25).optional(),
  active: z.boolean().default(true),
});

const CreateMedicationInput = z.object({
  member_id: z.string().uuid(),
  name: z.string().min(1).max(200),
  form: MedicationFormEnum,
  dose_amount: z.number().positive(),
  unit: z.string().min(1).max(50),
  total_quantity: z.number().nonnegative().nullable().optional(),
  current_quantity: z.number().nonnegative().nullable().optional(),
  low_stock_threshold: z.number().nonnegative().nullable().optional(),
  reminders_enabled: z.boolean().default(true),
  escalation_after_minutes: z.number().int().min(0).max(720).nullable().optional(),
  notes: z.string().max(1000).optional(),
  doctor_instructions: z.string().max(2000).nullable().optional(),
  cima_nregistro: z.string().max(30).nullable().optional(),
  cima_cn: z.string().max(30).nullable().optional(),
  cima_name: z.string().max(300).nullable().optional(),
  cima_active_ingredients: z.array(z.string().max(180)).max(40).optional(),
  cima_excipients: z.array(z.string().max(180)).max(80).optional(),
  cima_prospect_url: z.string().url().max(500).nullable().optional(),
  cima_ficha_tecnica_url: z.string().url().max(500).nullable().optional(),
  cima_url: z.string().url().max(500).nullable().optional(),
  cima_prescription_required: z.boolean().nullable().optional(),
  expiry_month: z.number().int().min(1).max(12).nullable().optional(),
  expiry_year: z.number().int().min(2000).max(2100).nullable().optional(),
  timezone: z.string().min(1).max(64).default("UTC"),
  schedules: z.array(ScheduleInput).min(1),
});

const UpdateMedicationInput = z.object({
  id: z.string().uuid(),
  member_id: z.string().uuid(),
  name: z.string().min(1).max(200),
  form: MedicationFormEnum,
  dose_amount: z.number().positive(),
  unit: z.string().min(1).max(50),
  total_quantity: z.number().nonnegative().nullable().optional(),
  current_quantity: z.number().nonnegative().nullable().optional(),
  low_stock_threshold: z.number().nonnegative().nullable().optional(),
  reminders_enabled: z.boolean().default(true),
  escalation_after_minutes: z.number().int().min(0).max(720).nullable().optional(),
  notes: z.string().max(1000).optional(),
  doctor_instructions: z.string().max(2000).nullable().optional(),
  cima_nregistro: z.string().max(30).nullable().optional(),
  cima_cn: z.string().max(30).nullable().optional(),
  cima_name: z.string().max(300).nullable().optional(),
  cima_active_ingredients: z.array(z.string().max(180)).max(40).optional(),
  cima_excipients: z.array(z.string().max(180)).max(80).optional(),
  cima_prospect_url: z.string().url().max(500).nullable().optional(),
  cima_ficha_tecnica_url: z.string().url().max(500).nullable().optional(),
  cima_url: z.string().url().max(500).nullable().optional(),
  cima_prescription_required: z.boolean().nullable().optional(),
  expiry_month: z.number().int().min(1).max(12).nullable().optional(),
  expiry_year: z.number().int().min(2000).max(2100).nullable().optional(),
  timezone: z.string().min(1).max(64).default("UTC"),
  schedules: z.array(ScheduleInput).min(1),
});


const SnoozeIntakeInput = z.object({
  intake_id: z.string().uuid(),
  minutes: z.number().int().min(1).max(240).default(10),
});

function getWeekday(date: Date) {
  return date.getDay();
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function toISODate(date: Date) {
  return date.toISOString().split("T")[0];
}

// Build a UTC Date representing YYYY-MM-DD at HH:MM in the given IANA timezone.
function zonedTimeToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  // Start with the naive UTC guess.
  const naive = new Date(Date.UTC(y, m, d, hh, mm, 0, 0));
  // Find what that instant looks like in the target tz vs UTC, then correct.
  const tzStr = naive.toLocaleString("en-US", { timeZone: tz });
  const utcStr = naive.toLocaleString("en-US", { timeZone: "UTC" });
  const diff = new Date(tzStr).getTime() - new Date(utcStr).getTime();
  return new Date(naive.getTime() - diff);
}

function parseTime(time: string, base: Date, tz: string) {
  const [h, m] = time.split(":").map(Number);
  // Get the Y/M/D of `base` as seen in tz.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(base);
  const y = Number(parts.find((p) => p.type === "year")!.value);
  const mo = Number(parts.find((p) => p.type === "month")!.value) - 1;
  const d = Number(parts.find((p) => p.type === "day")!.value);
  return zonedTimeToUtc(y, mo, d, h, m, tz);
}

function weekdayInTz(date: Date, tz: string): number {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(date);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}


export async function generateUpcomingIntakes(
  supabase: any,
  medicationId: string,
  householdId: string,
  daysAhead = 7,
) {
  const now = new Date();
  const until = addDays(now, daysAhead);
  until.setHours(23, 59, 59, 999);

  const { data: med, error } = await supabase
    .from("medications")
    .select("*, medication_schedules(*)")
    .eq("id", medicationId)
    .eq("household_id", householdId)
    .single();
  if (error || !med) throw error || new Error("Medication not found");

  const existing = await supabase
    .from("medication_intakes")
    .select("id, scheduled_for, schedule_id")
    .eq("medication_id", medicationId)
    .gte("scheduled_for", now.toISOString())
    .lte("scheduled_for", until.toISOString());

  const existingKeys = new Set(
    (existing.data ?? []).map((r: any) => `${r.schedule_id || "none"}_${new Date(r.scheduled_for).toISOString()}`),
  );

  const inserts: any[] = [];
  const tz: string = med.timezone || "UTC";

  for (const schedule of med.medication_schedules ?? []) {
    if (!schedule.active) continue;
    const daysSet = new Set(schedule.days_of_week ?? [0, 1, 2, 3, 4, 5, 6]);

    if (schedule.frequency_type === "interval" && schedule.interval_hours) {
      let cursor = parseTime(schedule.time_of_day, now, tz);
      while (cursor <= until) {
        if (daysSet.has(weekdayInTz(cursor, tz))) {
          const iso = cursor.toISOString();
          const key = `${schedule.id}_${iso}`;
          if (!existingKeys.has(key)) {
            inserts.push({
              medication_id: medicationId,
              schedule_id: schedule.id,
              scheduled_for: iso,
              status: "pending",
            });
          }
        }
        cursor = new Date(cursor.getTime() + schedule.interval_hours * 60 * 60 * 1000);
      }
    } else {
      for (let d = new Date(now); d <= until; d = addDays(d, 1)) {
        if (!daysSet.has(weekdayInTz(d, tz))) continue;
        const scheduled = parseTime(schedule.time_of_day, d, tz);
        if (scheduled < now) continue;
        const iso = scheduled.toISOString();
        const key = `${schedule.id}_${iso}`;
        if (!existingKeys.has(key)) {
          inserts.push({
            medication_id: medicationId,
            schedule_id: schedule.id,
            scheduled_for: iso,
            status: "pending",
          });
        }
      }
    }
  }


  if (inserts.length) {
    // The database constraint makes concurrent generators idempotent.  A cron
    // run and a medication edit may generate the same future intake at once.
    const { error: insertError } = await supabase
      .from("medication_intakes")
      .upsert(inserts, { onConflict: "medication_id,schedule_id,scheduled_for", ignoreDuplicates: true });
    if (insertError) throw insertError;
  }
  return { generated: inserts.length };
}

/**
 * Silenced medication is still visible and actionable, but an unprocessed dose
 * must not accumulate forever. At the start of a new local medication day,
 * close only the previous day's pending doses as skipped.
 */
export async function rolloverSilencedPendingIntakes(supabase: any) {
  const { data: pending, error } = await supabase
    .from("medication_intakes")
    .select("id, scheduled_for, medications!inner(reminders_enabled, timezone)")
    .eq("status", "pending")
    .eq("medications.reminders_enabled", false);
  if (error) throw error;

  const now = new Date();
  let rolledOver = 0;
  for (const intake of pending ?? []) {
    const timezone = intake.medications?.timezone || "UTC";
    const scheduledDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(intake.scheduled_for));
    const currentDay = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    if (scheduledDay >= currentDay) continue;

    const { error: updateError } = await supabase
      .from("medication_intakes")
      .update({ status: "skipped", taken_at: now.toISOString() })
      .eq("id", intake.id)
      .eq("status", "pending");
    if (updateError) throw updateError;
    rolledOver += 1;
  }
  return { rolledOver };
}

export const listMedications = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    await rolloverSilencedPendingIntakes(context.supabase);

    const { data, error } = await context.supabase
      .from("medications")
      .select("*, medication_schedules(*), medication_intakes(*), household_members(*)")
      .eq("household_id", householdId.data)
      .order("name");
    if (error) throw error;
    return { medications: data ?? [], ...(await getHouseholdHistoryAccess(context.supabase, householdId.data, context.userId)) };
  });

export const createMedication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => CreateMedicationInput.parse(input))
  .handler(async ({ data, context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    const { schedules, expiry_month, expiry_year, ...medPayload } = data;

    const { data: med, error } = await context.supabase
      .from("medications")
      .insert({
        ...medPayload,
        household_id: householdId.data,
        created_by: context.userId,
      })
      .select()
      .single();
    if (error || !med) throw error || new Error("Failed to create medication");

    const scheduleRows = schedules.map((s) => ({
      medication_id: med.id,
      time_of_day: s.time_of_day,
      days_of_week: s.days_of_week,
      frequency_type: s.frequency_type,
      interval_hours: s.interval_hours ?? null,
      active: s.active,
    }));

    const { error: schedError } = await context.supabase.from("medication_schedules").insert(scheduleRows);
    if (schedError) throw schedError;

    // Sync inventory (medicines): shared medicine fields live in both sections.
    const { data: existingMedicine } = await context.supabase
      .from("medicines")
      .select("id")
      .eq("household_id", householdId.data)
      .ilike("name", med.name)
      .maybeSingle();
    if (existingMedicine) {
      await context.supabase
        .from("medicines")
        .update({
          form: med.form,
          dose_amount: med.dose_amount,
          unit: med.unit,
          total_quantity: med.total_quantity ?? null,
          current_quantity: med.current_quantity ?? null,
          low_stock_threshold: med.low_stock_threshold ?? null,
          note: med.notes ?? null,
          notes: med.notes ?? null,
          expiry_month: expiry_month ?? null,
          expiry_year: expiry_year ?? null,
        })
        .eq("id", existingMedicine.id);
    } else {
      await context.supabase.from("medicines").insert({
        household_id: householdId.data,
        name: med.name,
        form: med.form,
        dose_amount: med.dose_amount,
        unit: med.unit,
        total_quantity: med.total_quantity ?? null,
        current_quantity: med.current_quantity ?? null,
        low_stock_threshold: med.low_stock_threshold ?? null,
        note: med.notes ?? null,
        notes: med.notes ?? null,
        needs_purchase: false,
        expiry_month: expiry_month ?? null,
        expiry_year: expiry_year ?? null,
      });
    }

    await generateUpcomingIntakes(context.supabase, med.id, householdId.data);

    return med;
  });

export const updateMedication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => UpdateMedicationInput.parse(input))
  .handler(async ({ data, context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    const { id, schedules, expiry_month, expiry_year, ...medPayload } = data;

    const { data: previousMedication, error: previousMedicationError } = await context.supabase
      .from("medications")
      .select("id, name, household_id")
      .eq("id", id)
      .eq("household_id", householdId.data)
      .single();
    if (previousMedicationError || !previousMedication) {
      throw previousMedicationError || new Error("Medication not found");
    }

    const { error } = await context.supabase
      .from("medications")
      .update(medPayload)
      .eq("id", id)
      .eq("household_id", householdId.data);
    if (error) throw error;

    // Sync inventory (medicines): shared medicine fields live in both sections.
    const medRow = { ...medPayload, id };
    if (medRow?.name) {
      const { data: existingMedicine } = await context.supabase
        .from("medicines")
        .select("id")
        .eq("household_id", householdId.data)
        .eq("name", previousMedication.name)
        .maybeSingle();
      if (existingMedicine) {
        await context.supabase
          .from("medicines")
          .update({
            form: medRow.form,
            dose_amount: medRow.dose_amount,
            unit: medRow.unit,
            total_quantity: medRow.total_quantity ?? null,
            current_quantity: medRow.current_quantity ?? null,
            low_stock_threshold: medRow.low_stock_threshold ?? null,
            note: medRow.notes ?? null,
            notes: medRow.notes ?? null,
            expiry_month: expiry_month ?? null,
            expiry_year: expiry_year ?? null,
          })
          .eq("id", existingMedicine.id);
      } else {
        await context.supabase.from("medicines").insert({
          household_id: householdId.data,
          name: medRow.name,
          form: medRow.form,
          dose_amount: medRow.dose_amount,
          unit: medRow.unit,
          total_quantity: medRow.total_quantity ?? null,
          current_quantity: medRow.current_quantity ?? null,
          low_stock_threshold: medRow.low_stock_threshold ?? null,
          note: medRow.notes ?? null,
          notes: medRow.notes ?? null,
          needs_purchase: false,
          expiry_month: expiry_month ?? null,
          expiry_year: expiry_year ?? null,
        });
      }
    }

    const keptIds = schedules.map((s) => s.id).filter(Boolean) as string[];
    await context.supabase.from("medication_schedules").delete().eq("medication_id", id).not("id", "in", `(${keptIds.join(",")})`);

    for (const s of schedules) {
      const row = {
        medication_id: id,
        time_of_day: s.time_of_day,
        days_of_week: s.days_of_week,
        frequency_type: s.frequency_type,
        interval_hours: s.interval_hours ?? null,
        active: s.active,
      };
      if (s.id) {
        await context.supabase.from("medication_schedules").update(row).eq("id", s.id);
      } else {
        await context.supabase.from("medication_schedules").insert(row);
      }
    }

    // Purge future pending intakes so timezone/schedule changes regenerate correctly.
    await context.supabase
      .from("medication_intakes")
      .delete()
      .eq("medication_id", id)
      .eq("status", "pending")
      .gte("scheduled_for", new Date().toISOString());

    await generateUpcomingIntakes(context.supabase, id, householdId.data);
    return { ok: true };
  });

export const snoozeIntake = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => SnoozeIntakeInput.parse(input))
  .handler(async ({ data, context }) => {
    const { data: intake, error: fetchError } = await context.supabase
      .from("medication_intakes")
      .select("scheduled_for")
      .eq("id", data.intake_id)
      .single();
    if (fetchError || !intake) throw fetchError || new Error("Intake not found");

    const base = new Date(intake.scheduled_for);
    const now = new Date();
    const from = base > now ? base : now;
    const next = new Date(from.getTime() + data.minutes * 60 * 1000).toISOString();

    const { error } = await context.supabase
      .from("medication_intakes")
      .update({ scheduled_for: next, status: "pending", last_reminder_sent_at: null })
      .eq("id", data.intake_id);
    if (error) throw error;
    return { ok: true, scheduled_for: next };
  });

/** Record a dose only once it is within the protected one-hour action window. */
export const recordIntake = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => RecordIntakeInput.parse(input))
  .handler(async ({ data, context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    const { data: intake, error: fetchError } = await context.supabase
      .from("medication_intakes")
      .select("*, medications(*)")
      .eq("id", data.intake_id)
      .single();
    if (fetchError || !intake) throw fetchError || new Error("Intake not found");
    if (intake.medications?.household_id !== householdId.data) throw new Error("Sin permiso para esta toma");
    if (intake.status !== "pending") throw new Error("Esta toma ya estaba registrada");
    if (!canRecordMedicationIntake(intake.scheduled_for)) {
      throw new Error("Esta toma solo se puede confirmar u omitir desde una hora antes de la hora programada");
    }

    // The pending predicate is the concurrency guard: two simultaneous presses
    // cannot both confirm the dose or discount stock twice.
    const { data: recorded, error } = await context.supabase
      .from("medication_intakes")
      .update({ status: data.status, taken_at: new Date().toISOString(), confirmed_by: context.userId })
      .eq("id", data.intake_id)
      .eq("status", "pending")
      .select("id");
    if (error) throw error;
    if (!(recorded ?? []).length) throw new Error("Esta toma ya estaba registrada");

    if (data.status === "taken" && intake.medications?.dose_amount) {
      const newQty = stockAfterIntake(intake.medications.current_quantity, intake.medications.dose_amount);
      await context.supabase.from("medications").update({ current_quantity: newQty }).eq("id", intake.medication_id);
      await context.supabase
        .from("medicines")
        .update({ current_quantity: newQty })
        .eq("household_id", householdId.data)
        .ilike("name", intake.medications.name);

      const threshold = intake.medications.low_stock_threshold;
      const previousQty = intake.medications.current_quantity;
      if (threshold != null && previousQty != null && newQty <= threshold && previousQty > threshold) {
        const { addMedicationToShoppingList, resolveHouseholdUserIds, sendPushToUsers, sendTelegramToUsers } =
          await import("@/lib/notify.server");
        const added = await addMedicationToShoppingList(context.supabase, householdId.data, intake.medications.name);
        if (added) {
          const users = await resolveHouseholdUserIds(context.supabase, householdId.data);
          const title = "💊 Stock bajo de medicación";
          const body = `${intake.medications.name}: quedan ${newQty} (umbral ${threshold}). Añadido a la lista de la compra.`;
          await sendPushToUsers(context.supabase, users, { title, body, url: "/shopping" });
          await sendTelegramToUsers(context.supabase, users, `${title}\n${body}`);
        }
      }
    }

    return { ok: true };
  });


export const deleteMedication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    const { error } = await context.supabase
      .from("medications")
      .delete()
      .eq("id", data.id)
      .eq("household_id", householdId.data);
    if (error) throw error;
    return { ok: true };
  });

export const getMedicationIntakes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({
        medicationId: z.string().uuid(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    const now = new Date();
    const from = data.from ? new Date(data.from).toISOString() : new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const to = data.to ? new Date(data.to).toISOString() : new Date(now.getFullYear(), now.getMonth() + 1, 0).toISOString();

    const { data: intakes, error } = await context.supabase
      .from("medication_intakes")
      .select("*, medications(name, unit, dose_amount, household_id)")
      .eq("medications.household_id", householdId.data)
      .eq("medication_id", data.medicationId)
      .gte("scheduled_for", from)
      .lte("scheduled_for", to)
      .order("scheduled_for", { ascending: false });
    if (error) throw error;
    return intakes ?? [];
  });

export const getDueIntakes = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const householdId = await context.supabase.rpc("current_household");
    if (!householdId.data) throw new Error("No household");

    const now = new Date().toISOString();
    const window = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const { data, error } = await context.supabase
      .from("medication_intakes")
      .select("*, medications(*, household_members(display_name))")
      .eq("medications.household_id", householdId.data)
      .eq("status", "pending")
      .lte("scheduled_for", now)
      .order("scheduled_for", { ascending: true });
    if (error) throw error;
    return data ?? [];
  });

export const getTelegramProfile = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("telegram_profiles")
      .select("*")
      .eq("user_id", context.userId)
      .single();
    if (error && error.code !== "PGRST116") throw error;
    return data ?? null;
  });

export const unlinkTelegram = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { error } = await context.supabase.from("telegram_profiles").delete().eq("user_id", context.userId);
    if (error) throw error;
    return { ok: true };
  });

export const linkTelegram = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) => z.object({ token: z.string().min(1) }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: pending, error: findError } = await supabaseAdmin
      .from("telegram_pending_links")
      .select("chat_id")
      .eq("token", data.token)
      .single();
    if (findError || !pending) throw new Error("Enlace inválido o caducado");

    const { error: upsertError } = await context.supabase
      .from("telegram_profiles")
      .upsert({ user_id: context.userId, chat_id: pending.chat_id }, { onConflict: "user_id" });
    if (upsertError) throw upsertError;

    await supabaseAdmin.from("telegram_pending_links").delete().eq("token", data.token);
    return { ok: true, chat_id: pending.chat_id };
  });

export const sendMedicationReminders = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z.object({ intakeIds: z.array(z.string().uuid()) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { data: intakes, error } = await context.supabase
      .from("medication_intakes")
      .select("*, medications(*, household_members(display_name, household_id))")
      .in("id", data.intakeIds);
    if (error) throw error;

    const results = [];
    for (const intake of intakes ?? []) {
      results.push(await notifyIntake(context.supabase, intake));
    }
    return { sent: results.length };
  });

async function notifyIntake(supabase: any, intake: any) {
  // Manual sends share the same atomic reservation as the cron endpoint.
  // Without this, a manual send concurrent with the cron could duplicate a
  // notification even though each path individually looked valid.
  const { data: claim, error: claimError } = await supabase.rpc(
    "claim_medication_intake_reminder",
    { _intake_id: intake.id, _minimum_interval_minutes: 5 },
  );
  if (claimError) throw claimError;
  if (!(claim ?? []).length) return { ok: false, skipped: "already_claimed" };

  const med = intake.medications;
  const memberName = med?.household_members?.display_name || "familiar";
  const title = `💊 Toca medicación: ${med?.name}`;
  const body = `${memberName} debe tomar ${med?.dose_amount} ${med?.unit} de ${med?.name}.`;

  const householdId = med?.household_members?.household_id;

  const { data: members } = await supabase
    .from("household_members")
    .select("user_id")
    .eq("household_id", householdId);

  const userIds = (members ?? []).map((m: any) => m.user_id).filter(Boolean);

  await sendPushToUsers(supabase, userIds, title, body, "/medications");

  const { data: profiles } = await supabase
    .from("telegram_profiles")
    .select("chat_id")
    .in("user_id", userIds);

  for (const profile of profiles ?? []) {
    if (profile.chat_id) {
      await sendTelegramMessage(profile.chat_id, `${title}\n${body}\n\nAbre HomeSync para confirmar.`);
    }
  }

  return { ok: true };
}

async function sendPushToUsers(supabase: any, userIds: string[], title: string, body: string, url: string) {
  webPush.setVapidDetails(
    "mailto:admin@homesync.app",
    process.env.VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );

  const { data: subs } = await supabase.from("push_subscriptions").select("*").in("user_id", userIds);
  for (const sub of subs ?? []) {
    try {
      await webPush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify({ title, body, url }),
      );
    } catch (err) {
      console.error("Push failed", err);
    }
  }
}

async function sendTelegramMessage(chatId: string, text: string) {
  if (!process.env.TELEGRAM_API_KEY) {
    console.warn("Telegram not configured");
    return;
  }

  try {
    const { sendTelegramMessage: sendTelegram } = await import("@/lib/telegram-bot.server");
    const res = await sendTelegram({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
    });
    if (!res.ok) {
      console.error("Telegram send failed", res.text);
    }
  } catch (err) {
    console.error("Telegram send error", err);
  }
}
