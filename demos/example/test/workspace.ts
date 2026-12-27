// The app as its first start leaves it. Every test gets it back as it was.
import { beforeEach } from "vite-plus/test"
import { app, db, ids, startAgain } from "./firstStart"

beforeEach(startAgain)

export { app, db, ids }
