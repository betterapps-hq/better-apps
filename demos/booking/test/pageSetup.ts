// What happy-dom leaves out of a page's window, and where its requests go.
import { vi } from "vite-plus/test"
import { answer } from "./answer"
import { currentVisit } from "./visit"

vi.stubGlobal("fetch", answer)
// Files go up with `fetch` too where there's none of this, which happy-dom would send over the network.
vi.stubGlobal("XMLHttpRequest", undefined)
// The router reads which host it's on from this, and happy-dom doesn't have it.
vi.stubGlobal("origin", window.location.origin)
// A test's window stays where it is, and says where it would have gone.
vi.spyOn(window.location, "assign").mockImplementation((address) => void currentVisit().wentTo.push(String(address)))
