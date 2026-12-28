import { createFileRoute } from "@tanstack/react-router"
import { PlainPage } from "../components/PlainPage"

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [{ title: "Terms | Better Forms" }] }),
  component: Terms
})

function Terms() {
  return (
    <PlainPage title="Terms">
      <p>
        Better Forms is a demo app. It’s free, and it comes without any promise that it stays up or keeps your data.
      </p>
      <h2>Your forms and answers are yours</h2>
      <p>You decide what you ask, and what happens to the answers. Download them if you need to keep them.</p>
      <h2>What you can’t do with it</h2>
      <p>
        Don’t ask for passwords, card numbers or other secrets. Don’t pretend to be someone else, and don’t use it for
        anything that’s against the law. We can close a form or an account that does.
      </p>
      <h2>Leaving</h2>
      <p>Delete an organization in its settings, and its forms, answers and files go with it.</p>
    </PlainPage>
  )
}
