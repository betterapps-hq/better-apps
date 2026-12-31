import { CheckIcon, ReceiptTextIcon, SendIcon, type LucideIcon } from "lucide-react"

interface Stop {
  icon: LucideIcon
  who: string
  did: string
  day: string
  isPaid?: boolean
}

const stops: Stop[] = [
  { icon: SendIcon, who: "Alan", did: "asked for approval", day: "Mon" },
  { icon: CheckIcon, who: "Grace", did: "checked the accounts", day: "Mon" },
  { icon: CheckIcon, who: "Ada", did: "approved it", day: "Tue" },
  { icon: CheckIcon, who: "Linden Books", did: "paid", day: "Fri", isPaid: true }
]

const lines = [
  { title: "Shop front lettering", amount: "$1,450.00" },
  { title: "Gift card design", amount: "$620.00" },
  { title: "Printing, 500 cards", amount: "$410.00" }
]

/** What the app is for, in one made-up invoice that gets approved and paid. Only for looks, so it's hidden from readers. */
export function SignInPicture() {
  return (
    <div className="sign-in-picture" aria-hidden="true">
      <div className="picture-papers">
        <div className="picture-sheet">
          <div className="picture-top">
            <span className="brand-mark">
              <ReceiptTextIcon size={16} />
            </span>
            <strong>Invoice INV-1042</strong>
          </div>
          <p className="picture-to">
            <span>Bill to</span>
            <strong>Linden Books</strong>
          </p>
          <ul>
            {lines.map(({ title, amount }) => (
              <li key={title}>
                <span>{title}</span>
                <span>{amount}</span>
              </li>
            ))}
          </ul>
          <p className="picture-total">
            <span>Total</span>
            <strong>$2,480.00</strong>
          </p>
        </div>
        <ol className="picture-stops">
          {stops.map(({ icon: Icon, who, did, day, isPaid }) => (
            <li key={who} data-paid={isPaid}>
              <span className="picture-marker">
                <Icon />
              </span>
              <span>
                <strong>{who}</strong> {did}
              </span>
              <span className="picture-day">{day}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}
