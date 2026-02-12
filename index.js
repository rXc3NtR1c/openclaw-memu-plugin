/**
 * memU Memory Integration Plugin for OpenClaw
 * 
 * This plugin integrates memU semantic memory with OpenClaw:
 * 1. Auto-retrieves relevant context before agent responses
 * 2. Auto-memorizes conversations after they complete
 * 3. Provides explicit memu_recall and memu_remember tools
 */

class MemUClient {
  constructor(baseUrl, logger) {
    this.baseUrl = baseUrl;
    this.logger = logger;
  }

  async isHealthy() {
    try {
      const res = await fetch(`${this.baseUrl}/`, { method: "GET" });
      return res.ok;
    } catch {
      return false;
    }
  }

  async retrieve(query, topK = 5) {
    try {
      const res = await fetch(`${this.baseUrl}/retrieve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, top_k: topK }),
      });
      if (!res.ok) {
        return { status: "error", result: { items: [], categories: [] } };
      }
      return await res.json();
    } catch (e) {
      this.logger?.warn?.(`memU retrieve error: ${e.message}`);
      return { status: "error", result: { items: [], categories: [] } };
    }
  }

  async memorize(messages) {
    try {
      const res = await fetch(`${this.baseUrl}/memorize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages }),
      });
      if (!res.ok) {
        return { status: "error", result: { items: [] } };
      }
      return await res.json();
    } catch (e) {
      this.logger?.warn?.(`memU memorize error: ${e.message}`);
      return { status: "error", result: { items: [] } };
    }
  }
}

function formatMemoriesAsContext(result, minScore) {
  const items = result.result.items.filter(item => item.score >= minScore);
  if (items.length === 0) return undefined;

  const lines = ["## Relevant Memories (from long-term semantic memory)", ""];
  for (const item of items.slice(0, 5)) {
    const type = item.memory_type.toUpperCase();
    lines.push(`- [${type}] ${item.summary}`);
  }

  const categories = result.result.categories;
  if (categories.length > 0) {
    lines.push("");
    lines.push("**Related topics**: " + categories.map(c => c.name).join(", "));
  }

  return lines.join("\n");
}

function convertMessagesToMemU(messages) {
  const result = [];
  const now = new Date().toISOString();

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    const role = msg.role;
    if (role !== "user" && role !== "assistant") continue;

    let text = "";
    if (typeof msg.content === "string") {
      text = msg.content;
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part && typeof part === "object" && "text" in part) {
          text += part.text + "\n";
        }
      }
    }

    if (text.trim()) {
      result.push({
        role,
        content: { text: text.trim() },
        created_at: now,
      });
    }
  }

  return result;
}

function extractUserQuery(prompt) {
  return prompt.slice(0, 500);
}

/**
 * @param {import("openclaw").OpenClawPluginApi} api
 */
async function registerPlugin(api) {
  const config = api.pluginConfig ?? {};
  const baseUrl = config.baseUrl ?? "http://localhost:8000";
  const autoRetrieve = config.autoRetrieve ?? true;
  const autoMemorize = config.autoMemorize ?? true;
  const retrieveTopK = config.retrieveTopK ?? 5;
  const retrieveMinScore = config.retrieveMinScore ?? 0.3;
  const memorizeMinMessages = config.memorizeMinMessages ?? 2;

  const client = new MemUClient(baseUrl, api.logger);

  const healthy = await client.isHealthy();
  if (!healthy) {
    api.logger.warn(`memU server not available at ${baseUrl} - plugin features disabled`);
  } else {
    api.logger.info(`memU memory plugin connected to ${baseUrl}`);
  }

  // Hook: before_agent_start - Retrieve relevant context
  if (autoRetrieve) {
    api.on("before_agent_start", async (event, ctx) => {
      if (!healthy) return;
      const query = extractUserQuery(event.prompt);
      if (!query.trim()) return;

      api.logger.debug?.(`[memU] Retrieving context for: ${query.slice(0, 50)}...`);
      const result = await client.retrieve(query, retrieveTopK);

      if (result.status !== "success") {
        api.logger.debug?.("[memU] Retrieve returned non-success status");
        return;
      }

      const context = formatMemoriesAsContext(result, retrieveMinScore);
      if (context) {
        api.logger.debug?.(`[memU] Injecting ${result.result.items.length} memories as context`);
        return { prependContext: context };
      }
    });
  }

  // Hook: agent_end - Auto-memorize conversation
  if (autoMemorize) {
    api.on("agent_end", async (event, ctx) => {
      if (!healthy) return;
      if (!event.success) return;

      const messages = event.messages;
      if (!Array.isArray(messages) || messages.length < memorizeMinMessages) {
        api.logger.debug?.(`[memU] Skipping memorization: only ${messages?.length ?? 0} messages`);
        return;
      }

      const memuMessages = convertMessagesToMemU(messages);
      if (memuMessages.length < memorizeMinMessages) {
        api.logger.debug?.("[memU] Skipping memorization: not enough valid messages");
        return;
      }

      api.logger.debug?.(`[memU] Memorizing ${memuMessages.length} messages`);
      const result = await client.memorize(memuMessages);

      if (result.status === "success" && result.result.items.length > 0) {
        api.logger.debug?.(`[memU] Extracted ${result.result.items.length} memories`);
      }
    });
  }

  // Tool: memu_recall
  api.registerTool({
    name: "memu_recall",
    description: "Search semantic long-term memory for relevant information.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        limit: { type: "number", description: "Max results (default: 5)" },
      },
      required: ["query"],
    },
    async execute(_id, params) {
      const result = await client.retrieve(params.query, params.limit ?? 5);
      if (result.status !== "success" || result.result.items.length === 0) {
        return { content: [{ type: "text", text: "No relevant memories found." }] };
      }

      const lines = [];
      for (const item of result.result.items) {
        lines.push(`[${item.memory_type.toUpperCase()}] ${item.summary} (relevance: ${(item.score * 100).toFixed(0)}%)`);
      }
      if (result.result.categories.length > 0) {
        lines.push("");
        lines.push("Related categories: " + result.result.categories.map(c => c.name).join(", "));
      }
      return { content: [{ type: "text", text: lines.join("\n") }] };
    },
  });

  // Tool: memu_remember
  api.registerTool({
    name: "memu_remember",
    description: "Store something in long-term semantic memory.",
    parameters: {
      type: "object",
      properties: {
        content: { type: "string", description: "Information to remember" },
        context: { type: "string", description: "Optional context" },
      },
      required: ["content"],
    },
    async execute(_id, params) {
      const text = params.context ? `${params.context}: ${params.content}` : params.content;
      const result = await client.memorize([
        { role: "user", content: { text }, created_at: new Date().toISOString() },
      ]);

      if (result.status !== "success") {
        return { content: [{ type: "text", text: "Failed to store in memory." }] };
      }
      if (result.result.items.length > 0) {
        return { content: [{ type: "text", text: `Stored in long-term memory. Extracted: ${result.result.items.map(i => i.summary).join("; ")}` }] };
      }
      return { content: [{ type: "text", text: "Stored in long-term memory." }] };
    },
  });

  // Command: /memu
  api.registerCommand({
    name: "memu",
    description: "memU memory system status and commands",
    acceptsArgs: true,
    handler: async (ctx) => {
      const args = ctx.args?.trim() ?? "";

      if (args === "status" || args === "") {
        const isHealthy = await client.isHealthy();
        return {
          text: isHealthy
            ? `✅ memU connected to ${baseUrl}\n• Auto-retrieve: ${autoRetrieve ? "on" : "off"}\n• Auto-memorize: ${autoMemorize ? "on" : "off"}\n• Retrieve top-k: ${retrieveTopK}\n• Min score: ${retrieveMinScore}`
            : `❌ memU not available at ${baseUrl}`,
        };
      }

      if (args.startsWith("recall ")) {
        const query = args.slice(7).trim();
        const result = await client.retrieve(query, retrieveTopK);
        if (result.result.items.length === 0) {
          return { text: "No relevant memories found." };
        }
        const lines = result.result.items.map(i => `[${i.memory_type}] ${i.summary}`);
        return { text: lines.join("\n") };
      }

      return { text: "Usage:\n• /memu status - Check connection\n• /memu recall <query> - Search memories" };
    },
  });
}

export default { register: registerPlugin };
