const express = require('express');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { z } = require('zod');
const { McpServer, createMcpHandler, legacyStatelessFallback } = require('@modelcontextprotocol/server');
const { toNodeHandler } = require('@modelcontextprotocol/node');

// Log package versions at startup
console.log(`[STARTUP] Using official MCP v2 implementation`);
try {
  const serverPkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules/@modelcontextprotocol/server/package.json'), 'utf-8'));
  const nodePkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules/@modelcontextprotocol/node/package.json'), 'utf-8'));
  console.log(`[STARTUP] @modelcontextprotocol/server: ${serverPkg.version}`);
  console.log(`[STARTUP] @modelcontextprotocol/node: ${nodePkg.version}`);
} catch (e) {
  console.log(`[STARTUP] Could not read package versions: ${e.message}`);
}
console.log(`[STARTUP] Node.js version: ${process.version}`);
console.log(`[STARTUP] Modern MCP protocol support: 2026-07-28`);
console.log(`[STARTUP] Legacy protocol fallback: stateless (2025-11-25 and earlier)`);

const PORT = process.env.PORT || 3000;
const TEMP_DIR = path.join(__dirname, 'tmp');

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

const unlink = promisify(fs.unlink);
const writeFile = promisify(fs.writeFile);

// Video rendering function (unchanged)
async function performRender(renderParams) {
  const { story_id, audio_url, scenes } = renderParams;

  if (!story_id || !audio_url || !Array.isArray(scenes) || scenes.length === 0) {
    throw new Error('Missing required fields: story_id, audio_url, scenes array');
  }

  const tempFiles = [];
  let outputFile = null;

  try {
    const audioFile = await downloadFile(audio_url, `audio_${story_id}.mp3`);
    tempFiles.push(audioFile);

    const processedScenes = [];
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (!scene.url || !scene.duration) {
        throw new Error(`Scene ${i} missing url or duration`);
      }

      const sceneFile = await downloadFile(scene.url, `scene_${story_id}_${i}.mp4`);
      tempFiles.push(sceneFile);

      const processedScene = await processScene(
        sceneFile,
        `scene_${story_id}_${i}_processed.mp4`,
        scene.duration
      );
      tempFiles.push(processedScene);
      processedScenes.push(processedScene);
    }

    outputFile = path.join(TEMP_DIR, `output_${story_id}.mp4`);
    await concatenateAndRender(processedScenes, audioFile, outputFile);

    const fileContent = fs.readFileSync(outputFile);
    const sizeBytes = fileContent.length;

    return {
      fileContent,
      sizeBytes,
      outputFile
    };
  } finally {
    for (const file of tempFiles) {
      try {
        await unlink(file);
      } catch (e) {
        console.warn(`Failed to delete temp file ${file}:`, e.message);
      }
    }
    if (outputFile) {
      try {
        await unlink(outputFile);
      } catch (e) {
        console.warn(`Failed to delete output file ${outputFile}:`, e.message);
      }
    }
  }
}

async function downloadFile(url, filename) {
  const filepath = path.join(TEMP_DIR, filename);

  try {
    const response = await axios({
      method: 'get',
      url: url,
      responseType: 'stream',
      timeout: 60000
    });

    return new Promise((resolve, reject) => {
      const writer = fs.createWriteStream(filepath);
      response.data.pipe(writer);

      writer.on('finish', () => resolve(filepath));
      writer.on('error', (err) => {
        fs.unlink(filepath, () => {});
        reject(new Error(`Failed to download ${url}: ${err.message}`));
      });
      response.data.on('error', (err) => {
        fs.unlink(filepath, () => {});
        reject(new Error(`Download stream error for ${url}: ${err.message}`));
      });
    });
  } catch (error) {
    throw new Error(`Download failed for ${url}: ${error.message}`);
  }
}

async function processScene(inputPath, outputPath, durationSeconds) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .size('1080x1920')
      .videoCodec('libx264')
      .audioCodec('aac')
      .duration(durationSeconds)
      .outputOptions([
        '-c:v libx264',
        '-preset medium',
        '-c:a aac',
        '-aspect 9:16'
      ])
      .on('error', (err) => {
        reject(new Error(`FFmpeg scene processing failed: ${err.message}`));
      })
      .on('end', () => {
        resolve(path.join(TEMP_DIR, outputPath));
      })
      .save(path.join(TEMP_DIR, outputPath));
  });
}

async function concatenateAndRender(scenePaths, audioPath, outputPath) {
  return new Promise((resolve, reject) => {
    if (scenePaths.length === 0) {
      reject(new Error('No scenes to concatenate'));
      return;
    }

    let command = ffmpeg();

    for (const scenePath of scenePaths) {
      command = command.input(scenePath);
    }

    command
      .input(audioPath)
      .on('error', (err) => {
        reject(new Error(`FFmpeg concatenation failed: ${err.message}`));
      })
      .on('end', () => {
        resolve();
      })
      .complexFilter([
        `${Array.from({ length: scenePaths.length }, (_, i) => `[${i}:v]`).join('')}concat=n=${scenePaths.length}:v=1:a=0[v]`
      ])
      .outputOptions([
        '-map', '[v]',
        '-map', `${scenePaths.length}:a`,
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-c:a', 'aac',
        '-b:a', '128k'
      ])
      .save(outputPath);
  });
}

// Create MCP Server with v2 API
function createMcpServer() {
  const server = new McpServer({
    name: 'podtoonz-renderer',
    version: '1.0.0'
  });

  // Define schemas using Zod for v2 API
  const healthSchema = z.object({});

  const renderSchema = z.object({
    story_id: z.string().describe('Unique identifier for the story'),
    audio_url: z.string().url().describe('URL to the podcast audio file'),
    scenes: z.array(
      z.object({
        url: z.string().url().describe('URL to the scene video clip'),
        duration: z.number().positive().describe('Duration in seconds for this scene')
      })
    ).min(1).describe('Array of scene objects with url and duration')
  });

  // Register tools with v2 API using Zod schemas and callbacks
  server.registerTool('check_renderer_health', {
    description: 'Check the health status of the renderer',
    inputSchema: healthSchema
  }, async () => {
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
  });

  server.registerTool('render_podtoonz_video', {
    description: 'Render a podcast video from audio and scene clips',
    inputSchema: renderSchema
  }, async (args) => {
    try {
      const result = await performRender(args);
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
              error: error.message
            }, null, 2)
          }
        ],
        isError: true
      };
    }
  });

  return server;
}

// Create Express app with both REST and MCP endpoints
const restApp = express();

// Standard JSON body parser
restApp.use(express.json({
  type: ['application/json', 'application/*+json'],
  limit: '50mb'
}));

// CORS headers
restApp.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, MCP-Protocol-Version');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Health check endpoint (unchanged)
restApp.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// REST API POST /render (unchanged)
restApp.post('/render', async (req, res) => {
  const { story_id, audio_url, scenes } = req.body;

  try {
    const result = await performRender({ story_id, audio_url, scenes });
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="podtoonz_${story_id}.mp4"`);
    res.send(result.fileContent);
  } catch (error) {
    console.error('Render error:', error);
    res.status(500).json({
      error: 'Render failed',
      message: error.message
    });
  }
});

// Diagnostic endpoint
restApp.get('/mcp-debug', (req, res) => {
  res.json({
    status: 'ok',
    protocol: '2026-07-28',
    implementation: 'Official MCP v2 (@modelcontextprotocol/server)',
    tools: [
      'check_renderer_health',
      'render_podtoonz_video'
    ],
    endpoints: {
      health: 'GET /health',
      mcp: 'POST /mcp (MCP JSON-RPC)',
      render: 'POST /render (REST API)'
    },
    cors: {
      allowOrigin: '*',
      allowMethods: 'GET, POST, OPTIONS, PUT, DELETE'
    }
  });
});

// Create factory function for MCP servers (stateless pattern)
const mcpServerFactory = () => {
  return createMcpServer();
};

console.log(`[STARTUP] Creating modern MCP handler...`);
try {
  // Create modern MCP handler with explicit 2026-07-28 support and legacy fallback
  const mcpHandler = createMcpHandler(mcpServerFactory, {
    legacy: 'stateless',        // Enable legacy 2025-era stateless serving
    responseMode: 'auto'        // Auto-upgrade to SSE when needed for streaming
  });

  // Convert MCP handler to Node.js Express-compatible handler
  const nodeHandler = toNodeHandler(mcpHandler);

  // Register MCP endpoint on the REST app
  restApp.post('/mcp', async (req, res) => {
    try {
      await nodeHandler(req, res, req.body);
    } catch (error) {
      if (!res.headersSent) {
        res.status(500).json({ error: 'MCP request failed', message: error?.message });
      }
    }
  });

  console.log(`[STARTUP] MCP endpoint registered at /mcp`);
  console.log(`[STARTUP] Modern protocol (2026-07-28) enabled with server/discover support`);
} catch (error) {
  console.error(`[STARTUP] Failed to create MCP integration:`, error.message);
  console.error(error.stack);
  process.exit(1);
}

// Start server
restApp.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 PodToonz Renderer listening on 0.0.0.0:${PORT}`);
  console.log(`📡 MCP endpoint: https://podtoonz-renderer-production.up.railway.app/mcp`);
  console.log(`💚 Health check: https://podtoonz-renderer-production.up.railway.app/health`);
  console.log(`🎬 REST API: POST /render (no auth required)\n`);
});
