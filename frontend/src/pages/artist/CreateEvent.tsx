import { useNavigate } from "react-router-dom";
import { CreateEventForm } from "../../components/events/CreateEventForm";
import { PageHeader } from "../../components/ui/page-header";
import { useTitle } from "../../hooks/useTitle";

export default function CreateEvent() {
  useTitle("Create an event");
  const navigate = useNavigate();
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Create an event">It is public as soon as you publish it. You can’t change the venue, date, time or capacity afterwards.</PageHeader>
      <CreateEventForm
        onPublished={({ id, title }) => navigate("/artist/events", { state: { published: { id, title } } })}
        onCancel={() => navigate("/artist/events")}
      />
    </div>
  );
}
