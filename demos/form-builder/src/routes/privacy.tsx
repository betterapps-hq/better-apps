import { createFileRoute } from "@tanstack/react-router"
import { PlainPage } from "../components/PlainPage"

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: "Privacy | Better Forms" }] }),
  component: Privacy
})

function Privacy() {
  return (
    <PlainPage title="Privacy">
      <p>Better Forms is a demo app. This page says what it keeps, and who can see it.</p>
      <h2>When you answer a form</h2>
      <p>
        We keep what you answered and the files you added, for whoever made the form. Their team can read, download and
        delete it, and have a copy of what you answered sent to other apps they use. We don’t read it, sell it or use it
        for anything else. Ask whoever made the form to change or delete your answer.
      </p>
      <p>
        We remember what we sent to other apps for 30 days. If your answer is deleted, we forget that right away too.
        What those apps do with their copy is up to whoever made the form.
      </p>
      <p>
        Until you send an answer, it’s only in your browser. If you add a file, a cookie remembers that the file is
        yours. To stop floods of answers, we also keep a scrambled form of your network’s address for about an hour.
      </p>
      <h2>When you make forms</h2>
      <p>
        We keep your name, your email address and a scrambled form of your password. Cookies keep you signed in, and
        remember your time zone. People in your organization see your name and email address.
      </p>
      <h2>Short links</h2>
      <p>We count how often a link is opened each day. We don’t keep who opened it.</p>
      <h2>Where it’s kept</h2>
      <p>Everything we keep is on Cloudflare, which runs the app for us.</p>
    </PlainPage>
  )
}
