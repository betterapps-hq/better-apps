import type { CSSProperties } from "react"
import { formColors } from "../brand/formColors"
import { Logo } from "../components/Logo"
import { WebName } from "../components/WebName"
import { titleSize, type PosterWords } from "./posterWords"
import { QrCode } from "./QrCode"

interface PosterProps {
  words: PosterWords
  color: string
  coverUrl: string | null
  brand: { name: string; logoUrl: string | null }
  link: { url: string; address: string }
}

/** A form's poster. Printing the page prints only this, as large as the paper. */
export function Poster({ words: { title, under, beside }, color, coverUrl, brand, link }: PosterProps) {
  return (
    <section className="poster" style={formColors(color)} aria-label="Poster">
      <div className="poster-in">
        <div className="poster-top">
          <p className="poster-by">
            <Logo name={brand.name} logoUrl={brand.logoUrl} />
            {brand.name}
          </p>
          <p className="poster-title" style={{ "--title": `${titleSize(title)}cqi` } as CSSProperties}>
            {title}
          </p>
          {under && <p className="poster-under">{under}</p>}
          {coverUrl && <img className="poster-cover" src={coverUrl} alt="" />}
        </div>
        <div className="poster-bottom">
          <QrCode {...link} />
          <div className="poster-words">
            <p className="poster-beside">{beside}</p>
            <p className="poster-how">Point your phone at the code, or go to</p>
            <p className="poster-link">
              <WebName>{link.address}</WebName>
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
