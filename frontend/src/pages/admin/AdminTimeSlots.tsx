import { Clock } from "lucide-react";
import { timeSlots } from "../../api";
import { PlacePage } from "../../components/admin/PlacePage";
import { useTitle } from "../../hooks/useTitle";
import { timeRange } from "../../lib/dates";

type Values = { name: string; startTime: string; endTime: string };
const input = ({ name, startTime, endTime }: Values) => ({ name, startTime, endTime });

export default function AdminTimeSlots() {
  useTitle("Time slots · Administration");
  return (
    <PlacePage
      title="Time slots" noun="time slot" Noun="Time slot" icon={Clock} intro="The times of day that artists can choose for an event, in UK time."
      load={timeSlots.all} blank={{ name: "", startTime: "13:00", endTime: "17:00" }} valuesOf={input}
      columns={[{ header: "Time slot", cell: (s) => <span className="font-semibold">{s.name}</span> }, { header: "Times", cell: (s) => <span className="tabular-nums">{timeRange(s)}{s.endTime < s.startTime && " (next day)"}</span> }]}
      entries={[
        { name: "name", label: "Name", input: { maxLength: 100, autoComplete: "off" } },
        { name: "startTime", label: "Start time", input: { type: "time" } },
        { name: "endTime", label: "End time", hint: "An end before the start means the next day.", input: { type: "time" } },
      ]}
      editNote="Once events use a time slot, it can’t change. Add a new one and deactivate this one instead."
      create={(values) => timeSlots.create(input(values as Values))} update={(id, values) => timeSlots.update(id, input(values as Values))}
      setActive={(id, active) => (active ? timeSlots.update(id, { isActive: true }) : timeSlots.deactivate(id))}
    />
  );
}
