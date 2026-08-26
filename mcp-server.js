const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  TextContent,
  Tool
} = require('@modelcontextprotocol/sdk/types.js');

let renderFunction = null;

function setRenderFunction(fn) {
  renderFunction = fn;
}

class HttpMcpServer {
  constructor(renderFn, apiKey) {
    this.renderFn = renderFn;
    this.apiKey = apiKey;
    this.requestId = 0;
  }

  validateApiKey(authHeader) {
    if (!authHeader) return false;
    const parts = authHeader.split(' ');
    if (parts.length !== 2 || parts[0] !== 'Bearer') return false;
    return parts[1] === this.apiKey;
  }

  getToolDefinitions() {
    return [
      {
        name: 'render_podtoonz_video',
        description: 'Render a podcast video from audio and scene clips',
        inputSchema: {
          type: 'object',
          properties: {
            story_id: {
              type: 'string',
              description: 'Unique identifier for the story'
            },
            audio_url: {
              type: 'string',
              description: 'URL to the podcast audio file'
            },
            scenes: {
              type: 'array',
              description: 'Array of scene objects with url and duration',
              items: {
                type: 'object',
                properties: {
                  url: {
                    type: 'string',
                    description: 'URL to the scene video clip'
                  },
                  duration: {
                    type: 'number',
                    description: 'Duration in seconds for this scene'
                  }
                },
                required: ['url', 'duration']
              }
            }
          },
          required: ['story_id', 'audio_url', 'scenes']
        }
      },
      {
        name: 'check_renderer_health',
        description: 'Check the health status of the renderer',
        inputSchema: {
          type: 'object',
          properties: {}
        }
      }
    ];
  }

  async handleToolCall(toolName, toolInput) {
    if (toolName === 'check_renderer_health') {
      return {
        type: 'text',
        text: JSON.stringify({ status: 'ok', timestamp: new Date().toISOString() })
      };
    }

    if (toolName === 'render_podtoonz_video') {
      try {
        const result = await this.renderFn(toolInput);
        return {
          type: 'text',
          text: JSON.stringify({
            success: true,
            story_id: toolInput.story_id,
            message: 'Video rendered successfully',
            output_file: result.outputFile,
            size_bytes: result.sizeBytes
          })
        };
      } catch (error) {
        return {
          type: 'text',
          text: JSON.stringify({
            success: false,
            error: error.message,
            story_id: toolInput.story_id
          })
        };
      }
    }

    throw new Error(`Unknown tool: ${toolName}`);
  }

  handleJsonRpcRequest(req) {
    const { method, params, id, jsonrpc } = req;

    if (jsonrpc !== '2.0') {
      return {
        jsonrpc: '2.0',
        error: { code: -32700, message: 'Invalid JSON-RPC version' },
        id
      };
    }

    switch (method) {
      case 'tools/list':
        return {
          jsonrpc: '2.0',
          result: { tools: this.getToolDefinitions() },
          id
        };

      case 'tools/call':
        return this.handleToolCallRequest(params, id);

      default:
        return {
          jsonrpc: '2.0',
          error: { code: -32601, message: `Method not found: ${method}` },
          id
        };
    }
  }

  async handleToolCallRequest(params, id) {
    try {
      const { name, arguments: args } = params;
      const result = await this.handleToolCall(name, args);
      return {
        jsonrpc: '2.0',
        result,
        id
      };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        error: { code: -32603, message: error.message },
        id
      };
    }
  }
}

module.exports = {
  HttpMcpServer,
  setRenderFunction
};
