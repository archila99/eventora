import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ApiError, events, locations, outcomeUnknown, timeSlots, type EventItem, type OfferedSlot } from "../../api";
import { todayUK } from "../../lib/dates";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { Combobox } from "../ui/combobox";
import { control, Field } from "../ui/field";
import { EventTextFields, titleProblem } from "./EventTextFields";
import { ImageField } from "./ImageField";

type Venue = { id: string; name: string; maxCapacity: number };
type Values = { title: string; description: string; locationId: string; date: string; timeSlotId: string; capacity: string; imageUrl: string };
/** In the order of the form. The server uses the same names in its refusals. */
const ORDER = ["title", "locationId", "date", "timeSlotId", "capacity", "imageUrl"] as const;
type Errors = Partial<Record<(typeof ORDER)[number], string>>;

/** Checks here only save a round trip. The server checks everything again. */
export function CreateEventForm({ onPublished, onCancel }: { onPublished: (event: EventItem) => void; onCancel: () => void }) {
  const [form, setForm] = useState<Values>({ title: "", description: "", locationId: "", date: "", timeSlotId: "", capacity: "", imageUrl: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState("");
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const sent = useRef(false);
  const latest = useRef(form);
  latest.current = form;
  const id = useId();

  const set = (changes: Partial<Values>) => {
    setForm((f) => ({ ...f, ...changes }));
    setErrors((e) => ({ ...e, ...Object.fromEntries(Object.keys(changes).map((name) => [name, undefined])) }));
  };

  const [venues, setVenues] = useState<Venue[] | null>(null);
  const [venuesFailed, setVenuesFailed] = useState(false);
  const [venueTyped, setVenueTyped] = useState(false);
  const loadVenues = useCallback(() => { setVenuesFailed(false); locations.list().then(setVenues, () => setVenuesFailed(true)); }, []);
  useEffect(loadVenues, [loadVenues]);
  const venue = venues?.find((v) => v.id === form.locationId);

  const [slots, setSlots] = useState<OfferedSlot[] | null>(null);
  const [slotsFailed, setSlotsFailed] = useState(false);
  const slotRequest = useRef<AbortController | null>(null);
  const { locationId, date } = form;
  const loadSlots = useCallback(async () => {
    slotRequest.current?.abort();
    const { signal } = (slotRequest.current = new AbortController());
    setSlots(null);
    setSlotsFailed(false);
    if (!locationId || !date) return;
    try {
      const offered = await timeSlots.available(locationId, date, signal);
      if (signal.aborted) return;
      setSlots(offered);
      // A time that fitted the last venue or date may not fit this one.
      const { timeSlotId } = latest.current;
      if (!timeSlotId || offered.some((s) => s.id === timeSlotId && s.available)) return;
      setForm((f) => ({ ...f, timeSlotId: "" }));
      setErrors((e) => ({ ...e, timeSlotId: "The time you chose is not available at this venue on this date. Choose another." }));
    } catch {
      if (!signal.aborted) setSlotsFailed(true);
    }
  }, [locationId, date]);
  useEffect(() => { void loadSlots(); return () => slotRequest.current?.abort(); }, [loadSlots]);
  const free = slots?.filter((s) => s.available) ?? [];
  const noVenues = venues?.length === 0;
  const slotHint = noVenues ? "Times can be chosen once Eventora has a venue."
    : !locationId || !date ? "Choose a venue and date first."
    : slotsFailed ? <>Times could not be loaded. <button type="button" className="link" onClick={() => void loadSlots()}>Try again</button></>
    : !slots ? "Checking which times are free…"
    : !slots.length ? "Eventora has no time slots yet. An administrator has to add one first."
    : !free.length ? "No time is available at this venue on this date. Choose another date or venue."
    : "UK time. Times that are not available can’t be chosen.";

  const check = (): Errors => {
    const found: Errors = {
      title: titleProblem(form.title),
      locationId: form.locationId ? undefined : venueTyped ? "Choose a venue from the list. Typing its name is not enough." : "Choose a venue",
      date: !form.date ? "Choose a date" : form.date < todayUK() ? "Choose a date that has not passed" : undefined,
      timeSlotId: form.timeSlotId ? undefined : "Choose a start time",
      capacity: !/^\d+$/.test(form.capacity) || Number(form.capacity) < 1 ? "Enter a whole number of 1 or more"
        : venue && Number(form.capacity) > venue.maxCapacity ? `${venue.name} holds at most ${venue.maxCapacity.toLocaleString("en-GB")}` : undefined,
      imageUrl: form.imageUrl ? undefined : "Choose an image",
    };
    return found;
  };
  const show = (found: Errors) => {
    setErrors(found);
    const first = ORDER.find((name) => found[name]);
    // After the messages are on the page, so that they are read out with the field.
    if (first) requestAnimationFrame(() => document.getElementById(`${id}-${first}`)?.focus());
    return !first;
  };

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    // A second press can come before the button is disabled.
    if (sent.current || uploading || !show(check())) return;
    sent.current = true;
    setSending(true);
    setFailure("");
    try {
      onPublished(await events.create({ ...form, title: form.title.trim(), description: form.description.trim(), capacity: Number(form.capacity) }));
    } catch (err) {
      const field = err instanceof ApiError ? ORDER.find((name) => name === err.data.field) : undefined;
      if (field) {
        // Somebody else was faster, or something was changed meanwhile. All other entries stay.
        if (field === "timeSlotId") { setForm((f) => ({ ...f, timeSlotId: "" })); void loadSlots(); }
        show({ [field]: (err as Error).message });
      } else {
        setFailure(outcomeUnknown(err) ? "We could not confirm that your event was published. Look under My events before you try again." : err instanceof Error ? err.message : "Your event could not be published");
        if (outcomeUnknown(err)) void loadSlots();
      }
      sent.current = false;
      setSending(false);
    }
  };

  return (
    <form noValidate onSubmit={publish} aria-label="Create an event" className="card space-y-8 p-4 sm:p-8">
      <FormGroup title="About the event" text={<><span aria-hidden="true" className="text-danger">*</span> Required</>}>
        <EventTextFields id={id} title={form.title} description={form.description} titleError={errors.title} onTitle={(title) => set({ title })} onDescription={(description) => set({ description })} />
      </FormGroup>
      <FormGroup title="Where and when" text="Only times that are free at the venue can be chosen.">
        <Field id={`${id}-locationId`} label="Venue" required error={errors.locationId}
          hint={venuesFailed ? <>Venues could not be loaded. <button type="button" className="link" onClick={loadVenues}>Try again</button></> : noVenues ? "Eventora has no venues yet, so events can’t be created. An administrator has to add one first." : venue ? `Up to ${venue.maxCapacity.toLocaleString("en-GB")} people` : "Type part of the name, then choose a venue from the list."}>
          {(field) => (
            <Combobox field={field} choices={venues?.map((v) => ({ id: v.id, name: v.name, detail: `up to ${v.maxCapacity.toLocaleString("en-GB")}` })) ?? (venuesFailed ? [] : null)}
              value={form.locationId} onChange={(chosen) => set({ locationId: chosen })} onTyped={setVenueTyped} placeholder="Type to search venues..." noun={["venue", "venues"]} />
          )}
        </Field>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field id={`${id}-date`} label="Event date" required error={errors.date}>
            {(field) => <input {...field} type="date" min={todayUK()} value={form.date} onChange={(e) => set({ date: e.target.value })} className={control(!!errors.date)} />}
          </Field>
          <Field id={`${id}-timeSlotId`} label="Start time" required error={errors.timeSlotId} hint={slotHint}>
            {(field) => (
              <select {...field} value={form.timeSlotId} disabled={!locationId || !date} onChange={(e) => set({ timeSlotId: e.target.value })} className={control(!!errors.timeSlotId)}>
                <option value="">Choose a time</option>
                {slots?.map((s) => <option key={s.id} value={s.id} disabled={!s.available}>{s.startTime}–{s.endTime} · {s.name}{s.reason && ` (${s.reason})`}</option>)}
              </select>
            )}
          </Field>
        </div>
      </FormGroup>
      <FormGroup title="Tickets" text="Tickets have no price. Purchases on Eventora are simulated, and no money is taken.">
        <Field id={`${id}-capacity`} label="Ticket capacity" required error={errors.capacity} className="sm:max-w-[calc(50%-0.625rem)]" hint={venue ? `At most ${venue.maxCapacity.toLocaleString("en-GB")} at this venue` : "The venue sets the maximum."}>
          {(field) => <input {...field} type="number" inputMode="numeric" min={1} max={venue?.maxCapacity} step={1} value={form.capacity} onChange={(e) => set({ capacity: e.target.value })} className={control(!!errors.capacity)} />}
        </Field>
      </FormGroup>
      <FormGroup title="Picture" text="Shown on the home page and at the top of your event.">
        <ImageField id={`${id}-imageUrl`} value={form.imageUrl} error={errors.imageUrl} onChange={(imageUrl) => set({ imageUrl })} onUploading={setUploading} />
      </FormGroup>
      {failure && <Alert kind="danger">{failure}</Alert>}
      <div className="flex flex-col gap-3 border-t pt-6 sm:flex-row-reverse">
        <Button type="submit" loading={sending} disabled={uploading}>{sending ? "Publishing…" : "Publish event"}</Button>
        <Button variant="secondary" onClick={onCancel} disabled={sending}>Cancel</Button>
      </div>
    </form>
  );
}

const FormGroup = ({ title, text, children }: { title: string; text: React.ReactNode; children: React.ReactNode }) => (
  <section aria-label={title} className="space-y-5 border-t pt-7 first:border-0 first:pt-0">
    <div><h2 className="font-bold tracking-tight">{title}</h2><p className="text-sm text-muted-foreground">{text}</p></div>
    {children}
  </section>
);
