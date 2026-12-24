import { defineDurableObject } from "void/durable"
import { LetterRoom } from "../../collab-editor/src/text/letter-room"

export default defineDurableObject({ name: "letter-room", class: LetterRoom })
