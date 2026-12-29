import { Link } from "react-router-dom";
import { Contact, List, Section, WrittenPage } from "../components/WrittenPage";
import { useTitle } from "../hooks/useTitle";

const UPDATED = "29 December 2026";
const outside = { target: "_blank", rel: "noreferrer" };

/**
 * The periods here are the ones in the backend: retentionService, closureService, sessionService and signupService. What still needs the
 * owner's confirmation is listed in DEPLOYMENT.md.
 */
export default function Privacy() {
  useTitle("Privacy notice");
  return (
    <WrittenPage title="Privacy notice" intro={<>What Eventora keeps about you, why, for how long, and who else is involved. Last updated on {UPDATED}.</>}>
      <Section title="Who is responsible">
        <p>Eventora is run by one person, Alibek Kerimov in the United Kingdom, who is the data controller: the one who decides how the data described here is used. It is a free, independent portfolio project. Purchases and refunds are simulated: Eventora never asks for card or bank details, no money moves, and tickets don&apos;t admit anyone to a real event.</p>
        <p>Eventora is for people aged 18 or over. You confirm this when you sign up. We don&apos;t ask for your date of birth.</p>
      </Section>

      <Section title="What we keep">
        <List items={[
          ["Your account:", "name, email address, the kind of account, and when it was created and verified. Your password is stored only as a hash, from which it can't be read back."],
          ["Your sessions:", "for each browser you sign in with, its general type (such as “Chrome on Mac”), when you signed in and when it was last used, so that you can see and end them in your account settings."],
          ["Reservations and tickets:", "which events you reserved or bought tickets for, how many and when."],
          ["Events and comments:", "what you publish is public, together with your name. This includes photos you upload for an event. We remove hidden data from them, such as the place where they were taken. Please don't put anything private into a comment, a title, a description or a photo."],
          ["A record of important actions:", "such as signing up, failed sign-ins, purchases, edited events and decisions by an administrator, with the time and the account."],
          ["Technical logs:", "the web server records your IP address, the address of each page or file you ask for, the time and the result. When something fails, it also records the page you came from. Counters that limit repeated attempts are stored without a readable address."],
        ]} />
        <p>Without a name, an email address and a password we can&apos;t give you an account. You can look at events without one. We don&apos;t sell data, show advertising, send marketing emails, or use analytics or tracking.</p>
      </Section>

      <Section title="Why we may use it">
        <List items={[
          ["Contract:", <>your account, sessions, reservations, tickets, events and comments, and the emails about them, are needed to provide what you sign up for under the <Link to="/terms" className="link">terms of use</Link>.</>],
          ["Legitimate interests:", "keeping Eventora secure, preventing abuse, and recovering after a failure. This covers the record of important actions, technical logs, limits, the checks against robots and leaked passwords, moderation and backups. You can object to it."],
          ["Legal obligation:", "where the law requires something of us, such as answering a request about your data."],
        ]} />
      </Section>

      <Section title="Who can see it">
        <List items={[
          ["Everybody:", "your name with the comments and events you publish."],
          ["Artists:", "how many tickets were sold for their events, but not to whom."],
          ["Administrators:", "names, email addresses, the state of accounts, reservations, purchases, the record of important actions, and comments that were hidden. They need this to run the site and handle abuse. They never see passwords."],
          ["The operator of the server:", "also has access to the database and its backups, including withdrawn comments until their text is deleted."],
        ]} />
      </Section>

      <Section title="Cookies and browser storage">
        <List items={[
          ["Sign-in cookie:", "keeps you signed in for up to 30 days, or until you haven't used the site for 7. Scripts on the page can't read it."],
          ["Sign-up cookie:", "connects your browser with the code we emailed you, for up to an hour."],
          ["Sign-in time:", "when you sign in or out, your browser stores the time of it, so that other open tabs notice. It is never sent to us and stays until you clear your browser's storage."],
          ["Theme:", "only if you switch between light and dark, your choice is saved in your browser. It is never sent to us and stays until you clear your browser's storage."],
        ]} />
        <p>These are needed for what you ask the site to do. There are no marketing or analytics cookies. We have not turned on the optional cookie of the Cloudflare check described below. We are still confirming whether that check stores anything else in your browser.</p>
      </Section>

      <Section title="Services that help us">
        <List items={[
          ["OVHcloud", "hosts the server, with the database and its backups, in its Canada East region in Beauharnois. It also makes a backup of the whole server every day."],
          ["Resend", <>sends our emails: verification codes, password links and security messages. It receives your email address and the message. The emails leave from Ireland, but Resend <a className="link" href="https://resend.com/docs/dashboard/domains/regions" {...outside}>stores messages and delivery records in the United States</a>.</>],
          ["Cloudflare Turnstile", <>checks that a person, and not a robot, is signing up or asking for a new password. It is loaded only on those two pages, as soon as you open them. Your browser then connects to Cloudflare, which processes details such as your IP address and technical information about your browser and connection. See <a className="link" href="https://www.cloudflare.com/turnstile-privacy-policy/" {...outside}>Cloudflare&apos;s notice for Turnstile</a>.</>],
          ["Have I Been Pwned", "tells us whether a new password has appeared in a known leak. It receives only the first five characters of a scrambled form of the password, which many passwords share, and nothing about you."],
          ["Email providers", "pass on and store what you write to our contact address."],
        ]} />
        <p>So your data is processed outside the United Kingdom: in Canada, in the United States, and wherever Cloudflare answers your browser. Data protection law in those places can differ from yours. We are still confirming which contracts and legal safeguards apply to these services and transfers, so we don&apos;t claim any here. Ask us if you want to know the current state.</p>
      </Section>

      <Section title="How long we keep it">
        <List items={[
          ["Unfinished sign-ups:", "about one hour. Password links work for 30 minutes."],
          ["Accounts:", "while they are reasonably needed. A person reviews suspended accounts, and accounts that nobody has used for six months. We write to you before we close an account for being unused. None is closed or deleted automatically for that."],
          ["Accounts being closed:", "30 days, in case it was a mistake. Until then your name stays with your comments and past events. Then name, email address and password are erased. After a verified request for erasure we don't wait."],
          ["Reservations and tickets:", "kept after your account is erased, so that the records of an event stay correct. They are then linked only to an account number, not to your name or email address. Together with other information, such as a backup, that number could still point to you."],
          ["Withdrawn or hidden comments:", "other visitors can't read them from that moment, and their text is deleted after 90 days. Until then a hidden comment can be read by you and by administrators, and a withdrawn one only by the operator of the server."],
          ["The record of important actions:", "12 months."],
          ["Technical logs:", "14 days for the web server, and up to 30 days for the application and its database."],
          ["Backups:", "30 days, on the server and as encrypted copies on the operator's own computer. A database that was replaced by a backup is also deleted within 30 days. OVHcloud's daily backup of the whole server is separate. We are still confirming how long OVHcloud keeps it, where, and whether it is encrypted, so it may hold data for longer."],
        ]} />
        <p>Something erased or withdrawn can remain in backups until they are deleted. If we ever restore one, we repeat recorded erasures and withdrawals before the site opens again. For this we keep a list for 45 days, with numbers of accounts, comments and events, dates, and what was done, but no names or texts. If the whole server is lost, what happened since the last copy may be missing from that list.</p>
        <p>An account that an administrator only suspends is not erased, because a suspension can be taken back.</p>
      </Section>

      <Section title="Your rights, and closing your account">
        <p>You can ask us for a copy of your data, to correct it, to erase it, or to close your account. You can also object to how we use it, ask us to limit that, or ask for your data in a form you can take elsewhere. Which of these rights apply depends on the situation. We first check that the request comes from the owner of the account, usually by sending a code to its email address. We don&apos;t ask for identity documents.</p>
        <p>When an account is erased, its unpaid reservations are released and an artist&apos;s upcoming events are cancelled. Photos uploaded for events are deleted. Comments and event descriptions stay under the name “Deleted account” unless you ask us to remove them too. Tell us about any text in which you, or somebody else, can still be recognised, and we will look at it.</p>
        <p>If you are unhappy with our answer, you can complain to your data protection authority. In the United Kingdom that is the <a className="link" href="https://ico.org.uk/make-a-complaint/" {...outside}>Information Commissioner&apos;s Office</a>.</p>
      </Section>

      <Section title="Contact"><Contact>Our automatic emails come from an address that nobody reads, so please don&apos;t reply to those.</Contact></Section>
    </WrittenPage>
  );
}
