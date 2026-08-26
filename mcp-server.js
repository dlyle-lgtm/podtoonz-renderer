const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  InitializeRequestSchema,
  TextContent
} = require('@modelcontextprotocol/sdk/types.js');

class PodToonzMcpServer {
  constructor(renderFn) {
    this.renderFn = renderFn;
    this.server = new Server({
      name: 'podtoonz-renderer',
      version: '0.1.0'
    });

    this.setupHandlers();
  }

  setupHandlers() {
    this.server.setRequestHandler(InitializeRequestSchema, async (request) => {
      return {
        protocolVersion: '2024-11-05',
        capabilities: {
          tools: {}
        },
        serverInfo: {
          name: 'podtoonz-renderer',
          version: '0.1.0'
        }
      };
    });

    this.server.setRequestHandler(ListToolsRequestSchema, async (request) => {
      return {
        tools: [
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
        ]
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      if (name === 'check_renderer_health') {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                status: 'ok',
                timestamp: new Date().toISOString()
              }, null, 2)
            }
          ]
        };
      }

      if (name === 'render_podtoonz_video') {
        try {
          const result = await this.renderFn(args);
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  success: true,
                  story_id: args.story_id,
                  message: 'Video rendered successfully',
                  output_file: result.outputFile,
                  size_bytes: result.sizeBytes
                }, null, 2)
              }
            ]
          };
        } catch (error) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  success: false,
                  error: error.message,
                  story_id: args.story_id
                }, null, 2)
              }
            ],
            isError: true
          };
        }
      }

      throw new Error(`Unknown tool: ${name}`);
    });
  }

  getServer() {
    return this.server;
  }
}

module.exports = {
  PodToonzMcpServer
};
