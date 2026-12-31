import { it } from "vite-plus/test"
import { memoryAdapter } from "../../../adapters/database-memory/src/index.js"
import { adapterTestSchema, runAdapterTests } from "./index.js"

runAdapterTests(it, () => memoryAdapter()({ schema: adapterTestSchema }))
