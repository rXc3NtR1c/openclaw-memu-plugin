/**
 * memU Server API Client
 */

export interface MemUMessage {
  role: "user" | "assistant" | "system";
  content: { text: string };
  created_at: string;
}

export interface MemUMemoryItem {
  memory_type: string;
  summary: string;
  score: number;
  metadata?: Record<string, unknown>;
}

export interface MemUCategory {
  name: string;
  description: string;
}

export interface MemURetrieveResult {
  status: string;
  result: {
    needs_retrieval: boolean;
    original_query: string;
    rewritten_query: string;
    categories: MemUCategory[];
    items: MemUMemoryItem[];
    resources: unknown[];
  };
}

export interface MemUMemorizeResult {
  status: string;
  result: {
    items: Array<{
      memory_type: string;
      summary: string;
    }>;
  };
}

export class MemUClient {
  private baseUrl: string;
  private logger?: { debug?: (msg: string) => void; error: (msg: string) => void };

  constructor(baseUrl: string, logger?: typeof this.logger) {
    this.baseUrl = baseUrl.replace(/\/$/, ""); // Remove trailing slash
    this.logger = logger;
  }

  /**
   * Retrieve relevant memories for a query
   */
  async retrieve(query: string, topK = 5): Promise<MemURetrieveResult> {
    try {
      const res = await fetch(`${this.baseUrl}/retrieve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, top_k: topK }),
      });

      if (!res.ok) {
        throw new Error(`memU retrieve failed: ${res.status} ${res.statusText}`);
      }

      return await res.json();
    } catch (error) {
      this.logger?.error(`memU retrieve error: ${error}`);
      return {
        status: "error",
        result: {
          needs_retrieval: false,
          original_query: query,
          rewritten_query: query,
          categories: [],
          items: [],
          resources: [],
        },
      };
    }
  }

  /**
   * Store messages in memory
   */
  async memorize(content: MemUMessage[]): Promise<MemUMemorizeResult> {
    try {
      const res = await fetch(`${this.baseUrl}/memorize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });

      if (!res.ok) {
        throw new Error(`memU memorize failed: ${res.status} ${res.statusText}`);
      }

      return await res.json();
    } catch (error) {
      this.logger?.error(`memU memorize error: ${error}`);
      return {
        status: "error",
        result: { items: [] },
      };
    }
  }

  /**
   * Health check
   */
  async isHealthy(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/`, { method: "GET" });
      return res.ok;
    } catch {
      return false;
    }
  }
}
