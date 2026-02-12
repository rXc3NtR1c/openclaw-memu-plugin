# memU Memory Plugin for OpenClaw

Integrates [memU](https://github.com/NevaMind-AI/memU) semantic long-term memory with OpenClaw using the plugin hooks system.

## Features

- **Auto-Retrieve**: Automatically fetches relevant memories before each agent response via `before_agent_start` hook
- **Auto-Memorize**: Automatically stores conversations after they complete via `agent_end` hook
- **Explicit Tools**: `memu_recall` and `memu_remember` tools for manual control
- **Status Command**: `/memu status` to check connection and `/memu recall <query>` for manual search

## Prerequisites

1. **memU server** running locally (Docker or source):
   ```bash
   # Using Docker
   docker run -p 8000:8000 -e OPENAI_API_KEY=your_key nevamindai/memu-server:latest

   # Or from source
   cd memU-server && uv sync && uv run fastapi dev
   ```

2. **OpenClaw** with plugin support (2026.1.0+)

## Installation

1. Clone to OpenClaw extensions:
   ```bash
   git clone https://github.com/YOUR_USERNAME/memu-memory-plugin.git ~/.openclaw/extensions/memu-memory
   ```

2. The plugin auto-discovers from `~/.openclaw/extensions/`

3. Configure in `~/.openclaw/openclaw.json`:
   ```json
   {
     "plugins": {
       "entries": {
         "memu-memory": {
           "enabled": true,
           "config": {
             "baseUrl": "http://localhost:8000",
             "autoRetrieve": true,
             "autoMemorize": true,
             "retrieveTopK": 5,
             "retrieveMinScore": 0.3
           }
         }
       }
     }
   }
   ```

4. Restart the gateway:
   ```bash
   openclaw gateway restart
   ```

## Configuration

| Option | Default | Description |
|--------|---------|-------------|
| `baseUrl` | `http://localhost:8000` | memU server URL |
| `autoRetrieve` | `true` | Auto-retrieve context before responses |
| `autoMemorize` | `true` | Auto-memorize after conversations |
| `retrieveTopK` | `5` | Number of memories to retrieve |
| `retrieveMinScore` | `0.3` | Minimum relevance score (0-1) |
| `memorizeMinMessages` | `2` | Minimum messages to trigger memorization |

## Usage

### Automatic (default)

Just chat normally. The plugin will:
1. Search memU for relevant context before each response
2. Store the conversation in memU after it completes

Context appears as:
```
## Relevant Memories (from long-term semantic memory)

- [EVENT] User welded the RX7 cage in February 2026
- [KNOWLEDGE] The RX7 uses a MicroTech ECU with proprietary CAN protocol
```

### Manual Tools

**Recall memories:**
```
User: What ECU does my RX7 use?
Agent: [uses memu_recall] Based on your memories, your RX7 uses a MicroTech ECU...
```

**Store memories:**
```
User: Remember that my daily protein target is 248g
Agent: [uses memu_remember] Stored: Daily protein target is 248g
```

### Commands

- `/memu status` - Check memU connection and config
- `/memu recall <query>` - Search memories directly

## Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────┐
│   User Message  │────▶│  OpenClaw Agent  │────▶│  memU API   │
│                 │     │                  │     │  (port 8000)│
│  before_start   │     │    agent_end     │     │             │
│  hook (retrieve)│     │  hook (memorize) │     │             │
└─────────────────┘     └──────────────────┘     └─────────────┘
```

### Hooks Used

- `before_agent_start`: Injects retrieved memories as `prependContext`
- `agent_end`: Stores completed conversations in memU
- `registerTool`: Exposes `memu_recall` and `memu_remember`
- `registerCommand`: Exposes `/memu` command

## Files

```
memu-memory-plugin/
├── index.js              # Main plugin (pure JS, no build)
├── openclaw.plugin.json   # Plugin manifest
├── package.json          # NPM package info
└── README.md            # This file
```

## Development

```bash
# Edit index.js directly (pure JavaScript, no build)
code index.js

# Test changes
openclaw gateway restart
# Check logs
tail -f ~/.openclaw/logs/openclaw.log
```

## memU API Endpoints Used

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/retrieve` | POST | Search memories |
| `/memorize` | POST | Store memories |
| `/` | GET | Health check |

## Troubleshooting

### "memU server not available"

```bash
# Check if server is running
curl http://localhost:8000/

# Check Docker containers
docker ps | grep memu
```

### Plugin not loading

```bash
# List plugins
openclaw plugins list

# Check gateway logs
tail -f /tmp/openclaw/openclaw-*.log
```

### Memories not being stored

1. Ensure `autoMemorize: true`
2. Check minimum message threshold (`memorizeMinMessages: 2`)
3. Verify conversations are marked as successful (`event.success`)

## License

MIT - Fork, modify, and share!

## Contributing

PRs welcome. Key areas for improvement:
- Better context formatting
- Category-based retrieval
- Memory editing/deletion tools
- Integration with OpenClaw's session memory
