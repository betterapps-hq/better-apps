import { ToggleGroup, ToggleGroupItem } from "@buildkitgg/shadcn"
import { FileTextIcon, FilesIcon, HeartIcon, ImageIcon, StarIcon, type LucideIcon } from "lucide-react"
import { useId } from "react"
import { mostFiles } from "../answers/whyNotAnswer"
import { fileSize } from "../lib/words"
import { hasExample, hasOptions, type Question } from "../questions/question"
import { answerFiles } from "../server/recordTypes"
import { DaySetting } from "./DaySetting"
import { NumberSetting } from "./NumberSetting"
import { OptionList } from "./OptionList"
import { TextSetting } from "./TextSetting"
import { useQuestions } from "./useQuestions"

/** Everything about a question that isn't its words or its kind. */
export function QuestionSettings({ question }: { question: Question }) {
  const { id, kind, help, example, lowest, highest, firstDay, lastDay, shape, accepts } = question
  const { edit } = useQuestions()
  const change = (changed: Partial<Question>) => edit(id, changed)
  return (
    <div className="question-settings">
      {kind === "rating" && (
        <PickSetting
          label="Hearts or stars"
          value={shape}
          options={[
            { value: "hearts", label: "Hearts", icon: HeartIcon },
            { value: "stars", label: "Stars", icon: StarIcon }
          ]}
          onChange={(picked) => change({ shape: picked })}
        />
      )}
      {hasExample(kind) && (
        <TextSetting
          label="Example"
          value={example}
          maxLength={100}
          placeholder={kind === "email" ? "alex@example.com" : ""}
          onChange={(words) => change({ example: words })}
        />
      )}
      <TextSetting label="Help text" value={help} maxLength={300} onChange={(words) => change({ help: words })} />
      {kind === "number" && (
        <>
          <NumberSetting label="Lowest" value={lowest} onChange={(number) => change({ lowest: number })} />
          <NumberSetting label="Highest" value={highest} onChange={(number) => change({ highest: number })} />
        </>
      )}
      {kind === "date" && (
        <>
          <DaySetting label="First day" value={firstDay} onChange={(day) => change({ firstDay: day })} />
          <DaySetting label="Last day" value={lastDay} onChange={(day) => change({ lastDay: day })} />
        </>
      )}
      {kind === "file" && (
        <PickSetting
          isUnder
          label="People can add"
          value={accepts}
          options={[
            { value: "photos", label: "Photos", icon: ImageIcon },
            { value: "documents", label: "Documents", icon: FileTextIcon },
            { value: "anything", label: "Anything", icon: FilesIcon }
          ]}
          onChange={(picked) => change({ accepts: picked })}
        />
      )}
      {kind === "file" && (
        <p className="muted small setting-note">
          Up to {mostFiles} files in an answer, {fileSize(answerFiles.maxSize)} each.
        </p>
      )}
      {hasOptions(kind) && <OptionList question={question} />}
    </div>
  )
}

interface PickSettingProps<TValue extends string> {
  label: string
  value: TValue
  options: readonly { value: TValue; label: string; icon: LucideIcon }[]
  onChange: (value: TValue) => void
  /** Whether its name shows above it. */
  isUnder?: boolean
}

/** One of a few things side by side. One of them is always picked. */
function PickSetting<TValue extends string>({
  label,
  value,
  options,
  onChange,
  isUnder = false
}: PickSettingProps<TValue>) {
  const id = useId()
  return (
    <div className={`setting is-pick ${isUnder ? "is-under" : ""}`}>
      <span id={id} className="setting-label">
        {label}
      </span>
      <ToggleGroup
        aria-labelledby={id}
        value={[value]}
        onValueChange={([picked]) => {
          const option = options.find((each) => each.value === picked)
          if (option) {
            onChange(option.value)
          }
        }}
      >
        {options.map(({ value: each, label: name, icon: Icon }) => (
          <ToggleGroupItem key={each} value={each}>
            <Icon />
            {name}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}
