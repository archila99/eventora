import { MapPin } from "lucide-react";
import { locations } from "../../api";
import { PlacePage } from "../../components/admin/PlacePage";
import { useTitle } from "../../hooks/useTitle";
import { count } from "../../lib/utils";

const input = ({ name, maxCapacity }: Record<string, string>) => ({ name, maxCapacity: Number(maxCapacity) });

export default function AdminVenues() {
  useTitle("Venues · Administration");
  return (
    <PlacePage
      title="Venues" noun="venue" Noun="Venue" icon={MapPin} intro="The places where artists can hold events, and how many people each one holds."
      load={locations.all} blank={{ name: "", maxCapacity: "100" }} valuesOf={(v) => ({ name: v.name, maxCapacity: String(v.maxCapacity) })}
      columns={[{ header: "Venue", cell: (v) => <span className="font-semibold">{v.name}</span> }, { header: "Capacity", cell: (v) => `Up to ${count(v.maxCapacity, "person").replace("persons", "people")}` }]}
      entries={[
        { name: "name", label: "Name", input: { maxLength: 100, autoComplete: "off" } },
        { name: "maxCapacity", label: "Maximum capacity", hint: "No event here can offer more tickets.", input: { type: "number", inputMode: "numeric", min: 1, step: 1 } },
      ]}
      editNote="Once events use a venue, its name can’t change, and its capacity can’t go below what an upcoming event offers."
      create={(values) => locations.create(input(values))} update={(id, values) => locations.update(id, input(values))}
      setActive={(id, active) => (active ? locations.update(id, { isActive: true }) : locations.deactivate(id))}
    />
  );
}
