import { Link } from "react-router-dom";
import { Contact, List, Section, WrittenPage } from "../components/WrittenPage";
import { useTitle } from "../hooks/useTitle";

const UPDATED = "29 December 2026";

export default function Terms() {
  useTitle("Terms of use");
  return (
    <WrittenPage title="Terms of use" intro={<>What Eventora is, and what we expect from each other. You accept these terms when you sign up. Last updated on {UPDATED}.</>}>
      <Section title="What Eventora is">
        <p>Eventora is a free portfolio project, run by Alibek Kerimov in the United Kingdom to demonstrate software. It is not a ticket shop.</p>
        <List items={[
          ["Tickets are simulated.", "They have no value, can't be sold or exchanged, and don't admit anyone anywhere."],
          ["No money is involved.", "Purchases and refunds are simulated. Eventora never asks for card or bank details. Don't give any to somebody who claims to act for Eventora."],
          ["Events may not be real.", "Anyone with an artist account can publish one. Don't travel or make plans because of something you see here."],
        ]} />
      </Section>

      <Section title="Your account">
        <List items={[
          ["Age:", "you must be 18 or over. We may close the account of someone who isn't."],
          ["Details:", "use an email address of your own and keep your details correct. Your name is shown with your comments and events. Don't pretend to be somebody else."],
          ["Safety:", "choose a password that you use nowhere else and don't share your account. If you think somebody else has used it, change your password, log out everywhere in your account settings, and tell us."],
        ]} />
      </Section>

      <Section title="What you publish">
        <p>You are responsible for your comments, events and photos. They stay yours. You allow Eventora to store them and show them to visitors as part of the site. Publish only what you have the right to publish, and nothing that:</p>
        <ul className="list-disc space-y-2 pl-5 marker:text-muted-foreground">
          <li>is against the law, or encourages others to break it</li>
          <li>threatens, harasses, or attacks people for who they are</li>
          <li>is sexually explicit</li>
          <li>deceives people, asks them for money, or advertises something</li>
          <li>contains personal data about somebody else, or shows them in a photo, without their agreement</li>
        </ul>
      </Section>

      <Section title="Using the site fairly">
        <p>Don&apos;t try to get into accounts or data that aren&apos;t yours, get around limits or the check against robots, disturb the service, or collect data from it automatically. If you find a security problem, please tell us, and don&apos;t use it or make it public before it is solved.</p>
      </Section>

      <Section title="Moderation">
        <p>An administrator can hide a comment or an event, cancel an event, and suspend or close an account, if these terms are broken or if it is needed to protect people or the service. If your comment or event is hidden, you can see the reason. If you think a decision is wrong, or want to report something, write to us and we will look at it.</p>
      </Section>

      <Section title="Availability">
        <p>Eventora is provided free of charge, as it is. It may change, be unavailable, lose recent data after a failure, or end. Keep your own copy of anything that matters to you.</p>
      </Section>

      <Section title="Leaving, and your rights">
        <p>You can stop using Eventora at any time and ask us to close your account. The <Link to="/privacy" className="link">privacy notice</Link> explains how, and what happens to your data. Nothing in these terms takes away rights that the law gives you.</p>
        <p>If these terms change, the new version appears here with a new date.</p>
      </Section>

      <Section title="Contact"><Contact /></Section>
    </WrittenPage>
  );
}
