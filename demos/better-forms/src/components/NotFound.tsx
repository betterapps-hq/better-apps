import { buttonVariants } from "@buildkitgg/shadcn"
import { Link } from "@tanstack/react-router"
import { BrandMark } from "./BrandMark"

/** What shows for an address with nothing at it. */
export function NotFound() {
  return (
    <main id="main" className="message-page">
      <div className="nothing">
        <BrandMark />
        <h1 className="page-title">There’s nothing here</h1>
        <p>The page may have moved, or the address may be wrong.</p>
        <Link to="/" className={buttonVariants()}>
          Go to your forms
        </Link>
      </div>
    </main>
  )
}
