import { defineDurableObject } from "void/durable"
import { PageRoom } from "../../collab-editor/src/text/pageRoom"

export default defineDurableObject({ name: "page-room", class: PageRoom })
