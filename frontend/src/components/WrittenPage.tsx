import { usePrivacyContact } from "../hooks/usePrivacyContact";
import { PageHeader } from "./ui/page-header";

/** A page of text, such as the privacy notice and the terms of use. */
export const WrittenPage = ({ title, intro, children }: { title: string; intro: React.ReactNode; children: React.ReactNode }) => (
  <article className="written max-w-3xl">
    <PageHeader title={title}>{intro}</PageHeader>
    <div className="space-y-9 leading-relaxed">{children}</div>
  </article>
);
export const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-3">
    <h2 className="text-lg font-bold tracking-tight sm:text-xl">{title}</h2>
    {children}
  </section>
);
export const List = ({ items }: { items: Array<[string, React.ReactNode]> }) => (
  <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">
    {items.map(([name, text]) => <li key={name}><strong className="font-semibold">{name}</strong> {text}</li>)}
  </ul>
);

/** The privacy contact as a link, followed by `children`. */
export function Contact({ children }: { children?: React.ReactNode }) {
  const contact = usePrivacyContact();
  return contact ? <p>Write to <a className="link break-words" href={`mailto:${contact}`}>{contact}</a>. {children}</p>
    : <p role="status">{contact === undefined ? "Loading the contact address…" : "The contact address can't be shown at the moment. Please reload the page."}</p>;
}
