import { MAX_EVENT_DESCRIPTION, MAX_EVENT_TITLE } from "../../lib/limits";
import { cn } from "../../lib/utils";
import { control, Field } from "../ui/field";

type Props = {
  id: string; title: string; description: string; titleError?: string;
  onTitle: (title: string) => void; onDescription: (description: string) => void;
};

/** What an artist writes about an event, when creating and when editing it. */
export function EventTextFields({ id, title, description, titleError, onTitle, onDescription }: Props) {
  return (
    <>
      <Field id={`${id}-title`} label="Event title" required error={titleError} count={{ used: title.length, maximum: MAX_EVENT_TITLE }}>
        {(field) => <input {...field} type="text" value={title} maxLength={MAX_EVENT_TITLE} placeholder="e.g. Cardiff Summer Music Festival" autoComplete="off" onChange={(e) => onTitle(e.target.value)} className={control(!!titleError)} />}
      </Field>
      <Field id={`${id}-description`} label="Event description" count={{ used: description.length, maximum: MAX_EVENT_DESCRIPTION }}>
        {(field) => <textarea {...field} value={description} maxLength={MAX_EVENT_DESCRIPTION} rows={6} placeholder="Tell visitors about your event..." onChange={(e) => onDescription(e.target.value)} className={cn(control(), "h-auto py-2.5")} />}
      </Field>
    </>
  );
}

export const titleProblem = (title: string) => (title.trim() ? undefined : "Enter a title for your event");
