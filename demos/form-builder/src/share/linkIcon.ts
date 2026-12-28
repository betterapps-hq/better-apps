import {
  LinkIcon,
  MailIcon,
  MegaphoneIcon,
  MessageCircleIcon,
  PanelTopIcon,
  QrCodeIcon,
  StoreIcon,
  type LucideIcon
} from "lucide-react"

const icons: readonly [RegExp, LucideIcon][] = [
  [/poster|\bqr\b|print|sign\b|board/i, QrCodeIcon],
  [/news|e-?mail|letter|signature/i, MailIcon],
  [/door|shop|store|window|counter|desk|table/i, StoreIcon],
  [/flyer|leaflet|festival|event|fair|market/i, MegaphoneIcon],
  [/instagram|facebook|linkedin|bluesky|mastodon|whatsapp|chat|group|social|post\b/i, MessageCircleIcon],
  [/website|web ?site|homepage|page\b|blog/i, PanelTopIcon]
]

/** A picture for a short link, from the name of the place it's shared. */
export const linkIcon = (name: string): LucideIcon => icons.find(([words]) => words.test(name))?.[1] ?? LinkIcon

/** Whether a link is for something printed, which its poster then shows for. */
export const isPrinted = (name: string): boolean => linkIcon(name) === QrCodeIcon
