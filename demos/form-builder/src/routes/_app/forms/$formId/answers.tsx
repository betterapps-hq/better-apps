import { Button } from "@buildkitgg/shadcn"
import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"
import { AnswerCharts } from "../../../../answers/AnswerCharts"
import { AnswerList } from "../../../../answers/AnswerList"
import { getAnswers, getCharts } from "../../../../answers/answers.functions"
import { AnswerSearch } from "../../../../answers/AnswerSearch"
import { AnswersHeading } from "../../../../answers/AnswersHeading"
import { AnswerStage } from "../../../../answers/AnswerStage"
import { AnswerTable } from "../../../../answers/AnswerTable"
import { ColumnsMenu } from "../../../../answers/ColumnsMenu"
import { NoAnswers } from "../../../../answers/NoAnswers"
import { PhotoStage } from "../../../../answers/PhotoStage"
import { useOpenAnswer } from "../../../../answers/useOpenAnswer"
import { useFormDraft } from "../../../../editor/useFormDraft"
import { useFreshData } from "../../../../lib/useFreshData"

/** How many answers a page starts with, and how many more a press adds. */
const step = 50

const searchSchema = z.object({
  view: z.enum(["table", "charts"]).optional().catch(undefined),
  /** The one that's open. */
  answer: z.string().max(100).optional().catch(undefined),
  search: z.string().max(100).optional().catch(undefined),
  /** How many are read, once it's more than the first page. */
  show: z.number().int().min(step).max(5000).optional().catch(undefined)
})

export const Route = createFileRoute("/_app/forms/$formId/answers")({
  validateSearch: searchSchema,
  // Opening an answer that's in the list has nothing to wait for, so it isn't in here.
  loaderDeps: ({ search: { view, search, show } }) => ({ isCharts: view === "charts", search, show }),
  loader: async ({ params: { formId }, deps: { isCharts, search, show = step }, location }) => {
    if (isCharts) {
      return { charts: await getCharts({ data: { formId } }), list: null }
    }
    const { answer: open } = searchSchema.parse(location.search)
    return { charts: null, list: await getAnswers({ data: { formId, search, show, open } }) }
  },
  component: AnswersPage
})

function AnswersPage() {
  const { charts, list } = Route.useLoaderData()
  const { form } = useFormDraft()
  useFreshData((charts ?? list).pulse, form.id)

  if (form.answers === 0) {
    return <NoAnswers form={form} />
  }
  if (list) {
    return <Answers list={list} />
  }
  const hasPhotos = charts.photos.length > 0
  return (
    <div className={hasPhotos ? "sides" : "sides is-one"}>
      <main id="main" className="side-work" tabIndex={-1}>
        <AnswersHeading form={form} />
        <AnswerCharts charts={charts} all={form.answers} />
      </main>
      {hasPhotos && <PhotoStage formId={form.id} photos={charts.photos} all={charts.allPhotos} />}
    </div>
  )
}

function Answers({ list }: { list: Awaited<ReturnType<typeof getAnswers>> }) {
  const { answers, found, opened, questions } = list
  const { answer, view, search, show = step } = Route.useSearch()
  const { form } = useFormDraft()
  const { open } = useOpenAnswer()
  const navigate = Route.useNavigate()
  const hasMore = answers.length < found
  const isTable = view === "table"
  const current = (answer === opened?.id ? opened : answers.find(({ id }) => id === answer)) ?? answers[0]
  const isOpened = current !== undefined && current.id === answer && !isTable
  const at = current ? answers.findIndex(({ number }) => number < current.number) : -1
  const older = answers[at]
  const isNearLast = hasMore && at > answers.length - 3

  return (
    <div className={`sides answers ${isTable ? "is-one" : ""} ${isOpened ? "is-opened" : ""}`}>
      <main id="main" className="side-work" tabIndex={-1}>
        <AnswersHeading form={form} found={search ? found : undefined}>
          <AnswerSearch search={search} />
          {isTable && <ColumnsMenu questions={questions} />}
        </AnswersHeading>
        {answers.length === 0 && <output className="muted">No answer has “{search}” in it.</output>}
        {answers.length > 0 &&
          (isTable ? (
            <AnswerTable questions={questions} answers={answers} />
          ) : (
            <AnswerList answers={answers} openId={current?.id} />
          ))}
        {hasMore && (
          <Button
            variant="outline"
            className="button-line more-answers"
            onClick={() =>
              void navigate({
                search: (previous) => ({ ...previous, show: show + step }),
                replace: true,
                resetScroll: false
              })
            }
          >
            Show {Math.min(step, found - answers.length)} more
          </Button>
        )}
      </main>
      {!isTable && current && (
        <AnswerStage
          formId={form.id}
          answer={current}
          isOpened={isOpened}
          newer={answers.findLast(({ number }) => number > current.number)}
          older={older}
          onOlder={() => void open(older?.id, isNearLast ? show + step : undefined)}
        />
      )}
      {!isTable && !current && <div className="side-stage is-only-wide" />}
    </div>
  )
}
