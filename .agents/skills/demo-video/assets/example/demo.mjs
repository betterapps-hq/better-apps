// A complete small demo. Run it to check that everything works, and copy it to start your own.
export default {
  title: "Approving an expense",
  url: new URL("./app.html", import.meta.url).href,
  beats: [
    {
      card: { title: "Approving an expense", text: "From the list to done, without leaving the page" },
      say: "Here's how a manager approves an expense, without leaving the page."
    },
    {
      say: "Each expense shows who it's from, and whether it's still waiting.",
      run: async (t) => {
        await t.heard("Each expense shows")
        await t.point("li", "Team lunch")
      }
    },
    {
      say: "Tom's team lunch needs a closer look, so let's open it.",
      run: async (t) => {
        await t.heard("closer look")
        await t.click("li:nth-child(2) button", "Review")
        await t.see("Team lunch Note")
      }
    },
    {
      say: "A note tells Tom what was agreed.",
      run: async (t) => {
        await t.click("textarea")
        await t.type("Fine this once. Budget is £100.")
      }
    },
    {
      say: "Approve it, and the list is up to date straight away.",
      run: async (t) => {
        await t.click("button", "Approve")
        await t.see("Team lunch approved")
      }
    },
    {
      card: { title: "Two clicks and a note", text: "Everyone can see where each expense stands" },
      say: "That's it. Two clicks, a note, and Tom knows where he stands."
    }
  ]
}
