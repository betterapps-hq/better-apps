import "react"

declare module "react" {
  interface CSSProperties {
    /** The app's own properties, such as `--row-height`. */
    [property: `--${string}`]: string | number | undefined
  }
}
