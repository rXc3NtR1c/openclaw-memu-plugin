/**
 * memU Memory Integration Plugin for OpenClaw
 * 
 * This plugin integrates memU semantic memory with OpenClaw:
 * 1. Auto-retrieves relevant context before agent responses
 * 2. Auto-memorizes conversations after they complete
 * 3. Provides explicit memu_recall and memu_remember tools
 */

import type { 
  OpenClawPluginApi,
  PluginHookBeforeAgentStartEvent,
  PluginHookAgentEndEvent,
  PluginHookAgentContext,
  PluginCommandContext,
} from "../../node_modules/openclaw/dist/plugin-sdk/plugins/types.js";
import { MemUClient, type MemUMessage, type MemURetrieveResult } from "./memu-client.js";

interface PluginConfig {
  baseUrl?: string;
  autoRetrieve?: boolean;
  autoMemorize?: boolean;
  retrieveTopK?: number;
  retrieveMinScore?: number;
  memorizeMinMessages?: number;
}

/**
 * Format retrieved memories as context for the agent
 */
function formatMemoriesAsContext(result: MemURetrieveResult, minScore: number): string | undefined {
  const items = result.result.items.filter(item => item.score >= minScore);
  
  if (items.length === 0) {
    return undefined;
  }

  const lines: string[] = [
    "## Relevant Memories (from long-term semantic memory)",
    "",
  ];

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

/**
 * Convert OpenClaw agent messages to memU format
 */
function convertMessagesToMemU(messages: unknown[]): MemUMessage[] {
  const result: MemUMessage[] = [];
  const now = new Date().toISOString();

  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    
    const m = msg as Record<string, unknown>;
    const role = m.role as string;
    
    if (role !== "user" && role !== "assistant") continue;
    
    let text = "";
    
    // Handle different content formats
    if (typeof m.content === "string") {
      text = m.content;
    } else if (Array.isArray(m.content)) {
      // Multi-part content (text + images, etc.)
      for (const part of m.content) {
        if (part && typeof part === "object" && "text" in part) {
          text += (part as { text: string }).text + "\n";
        }
      }
    }
    
    if (text.trim()) {
      result.push({
        role: role as "user" | "assistant",
        content: { text: text.trim() },
        created_at: now,
      });
    }
  }

  return result;
}

/**
 * Extract the user's query from the prompt
 */
function extractUserQuery(prompt: string): string {
  // The prompt may contain context prefixes, try to get the core query
  // For now, just use the full prompt (could be improved with smarter extraction)
  return prompt.slice(0, 500); // Limit query length
}

const memuPlugin = {
  id: "memu-memory",
  name: "memU Memory Integration",
  description: "Semantic long-term memory via memU-server",

  async register(api: OpenClawPluginApi) {
    const config = (api.pluginConfig ?? {}) as PluginConfig;
    const baseUrl = config.baseUrl ?? "http://localhost:8000";
    const autoRetrieve = config.autoRetrieve ?? true;
    const autoMemorize = config.autoMemorize ?? true;
    const retrieveTopK = config.retrieveTopK ?? 5;
    const retrieveMinScore = config.retrieveMinScore ?? 0.3;
    const memorizeMinMessages = config.memorizeMinMessages ?? 2;

    const client = new MemUClient(baseUrl, api.logger);

    // Check if memU is available
    const healthy = await client.isHealthy();
    if (!healthy) {
      api.logger.warn(`memU server not available at ${baseUrl} - plugin features disabled`);
    } else {
      api.logger.info(`memU memory plugin connected to ${baseUrl}`);
    }

    // =========================================================================
    // Hook: before_agent_start - Retrieve relevant context
    // =========================================================================
    if (autoRetrieve) {
      api.on(
        "before_agent_start",
        async (event: PluginHookBeforeAgentStartEvent, _ctx: PluginHookAgentContext) => {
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
        }
      );
    }

    // =========================================================================
    // Hook: agent_end - Auto-memorize conversation
    // =========================================================================
    if (autoMemorize) {
      api.on(
        "agent_end",
        async (event: PluginHookAgentEndEvent, ctx: PluginHookAgentContext) => {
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
        }
      );
    }

    // =========================================================================
    // Tool: memu_recall - Explicit memory search
    // =========================================================================
    api.registerTool(
      {
        name: "memu_recall",
        description: "Search semantic long-term memory for relevant information. Use this when you need to recall past conversations, facts, or preferences.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query - what are you looking for?",
            },
            limit: {
              type: "number",
              description: "Maximum number of results (default: 5)",
            },
          },
          required: ["query"],
        },
        async handler(params: { query: string; limit?: number }) {
          const result = await client.retrieve(params.query, params.limit ?? 5);
          
          if (result.status !== "success" || result.result.items.length === 0) {
            return "No relevant memories found.";
          }

          const lines: string[] = [];
          for (const item of result.result.items) {
            lines.push(`[${item.memory_type.toUpperCase()}] ${item.summary} (relevance: ${(item.score * 100).toFixed(0)}%)`);
          }

          if (result.result.categories.length > 0) {
            lines.push("");
            lines.push("Related categories: " + result.result.categories.map(c => c.name).join(", "));
          }

          return lines.join("\n");
        },
      },
      { name: "memu_recall" }
    );

    // =========================================================================
    // Tool: memu_remember - Explicit memory storage
    // =========================================================================
    api.registerTool(
      {
        name: "memu_remember",
        description: "Store something in long-term semantic memory. Use when user says 'remember this' or shares important information.",
        parameters: {
          type: "object",
          properties: {
            content: {
              type: "string",
              description: "The information to remember",
            },
            context: {
              type: "string",
              description: "Optional context (who said it, when, why it matters)",
            },
          },
          required: ["content"],
        },
        async handler(params: { content: string; context?: string }) {
          const text = params.context 
            ? `${params.context}: ${params.content}`
            : params.content;

          const result = await client.memorize([
            {
              role: "user",
              content: { text },
              created_at: new Date().toISOString(),
            },
          ]);

          if (result.status !== "success") {
            return "Failed to store in memory.";
          }

          if (result.result.items.length > 0) {
            return `Stored in long-term memory. Extracted: ${result.result.items.map(i => i.summary).join("; ")}`;
          }

          return "Stored in long-term memory.";
        },
      },
      { name: "memu_remember" }
    );

    // =========================================================================
    // Command: /memu - Status and manual operations
    // =========================================================================
    api.registerCommand({
      name: "memu",
      description: "memU memory system status and commands",
      acceptsArgs: true,
      handler: async (ctx: PluginCommandContext) => {
        const args = ctx.args?.trim() ?? "";
        
        if (args === "status" || args === "") {
          const isHealthy = await client.isHealthy();
          return {
            text: isHealthy
              ? `✅ memU connected to ${baseUrl}\n` +
                `• Auto-retrieve: ${autoRetrieve ? "on" : "off"}\n` +
                `• Auto-memorize: ${autoMemorize ? "on" : "off"}\n` +
                `• Retrieve top-k: ${retrieveTopK}\n` +
                `• Min score: ${retrieveMinScore}`
              : `❌ memU not available at ${baseUrl}`,
          };
        }
        
        if (args.startsWith("recall ")) {
          const query = args.slice(7).trim();
          const result = await client.retrieve(query, retrieveTopK);
          
          if (result.result.items.length === 0) {
            return { text: "No relevant memories found." };
          }
          
          const lines = result.result.items.map(
            i => `[${i.memory_type}] ${i.summary}`
          );
          return { text: lines.join("\n") };
        }

        return {
          text: "Usage:\n• /memu status - Check connection\n• /memu recall <query> - Search memories",
        };
      },
    });
  },
};

export default memuPlugin;
