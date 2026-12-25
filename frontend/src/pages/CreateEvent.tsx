import { useNavigate } from "react-router-dom";
import { CreateEventForm } from "../components/events/CreateEventForm";

export default function CreateEvent() {
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-2xl pb-8">
      <h1 className="text-2xl font-semibold tracking-tight">Create an event</h1>
      <p className="mb-6 mt-1 text-sm text-muted-foreground">It is public as soon as you publish it. You can’t change the venue, date, time or capacity afterwards.</p>
      <CreateEventForm
        onPublished={({ id, title }) => navigate("/artist", { state: { published: { id, title } } })}
        onCancel={() => navigate("/artist")}
      />
    </div>
  );
}
