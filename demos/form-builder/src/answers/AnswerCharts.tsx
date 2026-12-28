import { CountBars } from "../components/CountBars"
import { DayBars } from "../components/DayBars"
import type { ChartData } from "../server/charts.server"
import { AgreementChart } from "./AgreementChart"
import { agreed } from "./answerValues"
import { ChartCard } from "./ChartCard"
import { ChoiceChart } from "./ChoiceChart"
import { RatingChart } from "./RatingChart"

interface AnswerChartsProps {
  charts: Omit<ChartData, "photos" | "allPhotos"> & { days: readonly Date[] }
  /** How many answered the form. */
  all: number
}

/** What the answers come to: when they came, what was picked and where people came from. */
export function AnswerCharts({ charts: { days, arrivals, questions, counts, sources }, all }: AnswerChartsProps) {
  const amounts = days.map((date, at) => {
    const next = days[at + 1]
    return { date, amount: arrivals.filter((arrival) => arrival >= date && (!next || arrival < next)).length }
  })
  return (
    <div className="charts">
      <ChartCard title="Answers each day" className="is-wide">
        <DayBars days={amounts} one="answer" labelEvery={7} />
      </ChartCard>
      {questions.map((question) => {
        const given = counts[question.id] ?? {}
        if (question.kind === "rating") {
          return <RatingChart key={question.id} question={question} counts={given} />
        }
        if (question.kind === "agreement") {
          return <AgreementChart key={question.id} question={question} agreed={given[agreed] ?? 0} all={all} />
        }
        return <ChoiceChart key={question.id} question={question} counts={given} />
      })}
      <ChartCard title="Where they came from">
        <CountBars
          rows={sources.map(({ name, answers }) => ({
            key: name ?? "",
            label: name ?? "The address itself",
            amount: answers
          }))}
        />
      </ChartCard>
    </div>
  )
}
