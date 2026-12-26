// No change gives up while the tests run, or how a crowd ends would depend on how busy the computer is. A change that
// never gets its turn ends with its test's own time limit.
import { vi } from "vite-plus/test"

vi.mock("../src/patience.js", () => ({ patience: Infinity }))
