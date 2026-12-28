# Oatara TypeScript SDK

Minimal client for the local read-only MCP server.

```ts
import { OataraClient } from "@oatara/sdk"

const client = new OataraClient()
await client.initialize()
console.log(await client.listMeetings(5))
client.close()
```

The client spawns `oatara --mcp` and uses the same tools listed in the README.
