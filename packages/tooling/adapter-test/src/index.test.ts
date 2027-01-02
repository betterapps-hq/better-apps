import { it } from "vite-plus/test"
import { memoryAdapter } from "../../../adapters/database-memory/src/index"
import { adapterTestSchema, runAdapterTests } from "./index"

runAdapterTests(it, () => memoryAdapter()({ schema: adapterTestSchema }))
