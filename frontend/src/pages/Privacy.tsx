import { useEffect, useState } from "react";
import { siteConfig } from "../api";
import { PageHeader } from "../components/ui/page-header";
import { useTitle } from "../hooks/useTitle";

const UPDATED = "27 December 2026";
const outside = { target: "_blank", rel: "noreferrer" };

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="space-y-3">
    <h2 className="text-lg font-bold tracking-tight sm:text-xl">{title}</h2>
    {children}
  </section>
);
const List = ({ items }: { items: Array<[string, React.ReactNode]> }) => (
  <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">
    {items.map(([name, text]) => <li key={name}><strong className="font-semibold">{name}</strong> {text}</li>)}
  </ul>
);

/** The periods here are the ones in the backend: retentionService, closureService, sessionService and signupService. */
export default function Privacy() {
  useTitle("Privacy notice");
  // Undefined while loading, null when the server has none.
  const [contact, setContact] = useState<string | null>();
  useEffect(() => {
    const stop = new AbortController();
    siteConfig(stop.signal).then((c) => setContact(c.privacyContact), () => { if (!stop.signal.aborted) setContact(null); });
    return () => stop.abort();
  }, []);

  return (
    <article className="written max-w-3xl">
      <PageHeader title="Privacy notice">What Eventora keeps about you, why, for how long, and who else is involved. Last updated on {UPDATED}.</PageHeader>
      <div className="space-y-9 leading-relaxed">
        <Section title="Who runs Eventora">
          <p>Eventora is an independent portfolio project run by one developer based in the United Kingdom, who decides how the data described here is used. It is not a ticket shop. Purchases and refunds are simulated: Eventora never asks for card or bank details, no money moves, and tickets don&apos;t admit anyone to a real event.</p>
        </Section>

        <Section title="What we keep, and why">
          <List items={[
            ["Your account:", "name, email address, the kind of account, and when it was created and verified. Needed to sign you in and to contact you about your account. Your password is stored only as a hash, from which it can't be read back."],
            ["Your sessions:", "for each browser you sign in with, its general type (such as “Chrome on Mac”) and when it was last used, so that you can see and end them in your account settings."],
            ["Reservations and tickets:", "which events you reserved or bought tickets for, how many and when. Needed to keep the number of tickets right and to show you yours. Artists see how many tickets were sold, but not to whom."],
            ["Events and comments:", "what you publish is public, together with your name. Please don't put anything private into a comment, a title or a description."],
            ["A record of important actions:", "such as signing up, failed sign-ins, purchases and decisions by an administrator, with the time and the account. Used to investigate problems and abuse."],
            ["Technical logs:", "the web server records your IP address, the page address, the time and your browser's description. Used to keep the site working and safe. Counters that limit repeated attempts are stored without a readable address."],
          ]} />
          <p>We don&apos;t sell data, show advertising, or use analytics or tracking.</p>
        </Section>

        <Section title="Cookies and browser storage">
          <List items={[
            ["Sign-in cookie:", "keeps you signed in for up to 30 days, or until you haven't used the site for 7. Scripts on the page can't read it."],
            ["Sign-up cookie:", "connects your browser with the code we emailed you, for up to an hour."],
            ["Theme:", "your choice of light or dark is saved in your browser and never sent to us."],
          ]} />
          <p>These are needed for what you ask the site to do. There are no marketing or analytics cookies.</p>
        </Section>

        <Section title="Services that help us">
          <List items={[
            ["OVHcloud", "hosts the server and its database, in eastern Canada."],
            ["Resend", <>sends our emails: verification codes, password links and security messages. It receives your email address and the message. The emails leave from Ireland, but Resend <a className="link" href="https://resend.com/docs/dashboard/domains/regions" {...outside}>stores messages and delivery records in the United States</a>.</>],
            ["Cloudflare Turnstile", <>checks that a person, and not a robot, is signing up or asking for a new password. It is loaded only on those two pages. Your browser then connects to Cloudflare, which processes details such as your IP address and technical information about your browser and connection. See <a className="link" href="https://www.cloudflare.com/turnstile-privacy-policy/" {...outside}>Cloudflare&apos;s notice for Turnstile</a>.</>],
            ["Have I Been Pwned", "tells us whether a new password has appeared in a known leak. It receives only the first five characters of a scrambled form of the password, which many passwords share, and nothing about you."],
          ]} />
          <p>So your data is processed outside the United Kingdom and the European Economic Area: in Canada, in the United States, and wherever Cloudflare answers your browser. Data protection law in those places can differ from yours.</p>
        </Section>

        <Section title="How long we keep it">
          <List items={[
            ["Unfinished sign-ups:", "one hour. Password links work for 30 minutes."],
            ["Active accounts:", "while the account is reasonably needed."],
            ["Accounts being closed:", "30 days, in case it was a mistake. Then name, email address and password are erased. After a verified request for erasure we don't wait."],
            ["Reservations and tickets:", "kept, without your name and address once your account is erased, so that the records of an event stay correct."],
            ["Withdrawn or hidden comments:", "nobody else can read them from that moment, and their text is deleted after 90 days."],
            ["The record of important actions:", "12 months."],
            ["Technical logs:", "up to 30 days."],
            ["Backups:", "30 days. Something erased from the site can remain in older backups until then. If we ever restore one, we repeat the erasure before the site opens again. To do so we keep a list of erased account numbers and dates, without names, for 45 days."],
          ]} />
          <p>An account that an administrator only suspends is not erased, because a suspension can be taken back.</p>
        </Section>

        <Section title="Closing your account, and your rights">
          <p>You can ask us to close your account, to erase your data, to send you a copy, or to correct it. You can also object to how we use it or ask us to limit that. Which of these rights apply depends on where you live and on the situation. We will first check that the request really comes from the owner of the account.</p>
          <p>When an account is erased, its unpaid reservations are released and an artist&apos;s upcoming events are cancelled. Comments and event descriptions stay under the name “Deleted account” unless you ask us to remove them too. Tell us about any text in which you, or somebody else, can still be recognised, and we will look at it.</p>
          <p>If you are unhappy with our answer, you can complain to your data protection authority. In the United Kingdom that is the <a className="link" href="https://ico.org.uk/make-a-complaint/" {...outside}>Information Commissioner&apos;s Office</a>.</p>
        </Section>

        <Section title="Contact">
          {contact ? <p>Write to <a className="link break-words" href={`mailto:${contact}`}>{contact}</a>. Our automatic emails come from an address that nobody reads, so please don&apos;t reply to those.</p>
            : <p role="status">{contact === undefined ? "Loading the contact address…" : "The contact address can't be shown at the moment. Please reload the page."}</p>}
        </Section>
      </div>
    </article>
  );
}
