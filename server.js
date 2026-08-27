const express = require('express');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { createMcpServer } = require('./mcp-server.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');

const app = express();

// Standard JSON body parser with reasonable limit
app.use(express.json({ limit: '50mb' }));

// CORS headers
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, MCP-Protocol-Version');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

const PORT = process.env.PORT || 3000;
const TEMP_DIR = path.join(__dirname, 'tmp');

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

const unlink = promisify(fs.unlink);
const writeFile = promisify(fs.writeFile);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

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

app.post('/render', async (req, res) => {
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

// MCP Handler - POST only (stateless pattern)
app.post('/mcp', async (req, res) => {
  const requestId = req.get('x-request-id') || Math.random().toString(36).substr(2, 9);

  // Log incoming request details
  const incomingHeaders = {
    method: req.method,
    accept: req.get('accept'),
    contentType: req.get('content-type'),
    mcpProtocolVersion: req.get('mcp-protocol-version'),
    userAgent: req.get('user-agent'),
  };

  // Detect MCP method from body
  const mcpMethod = req.body?.method || 'unknown';
  console.log(`[MCP] [${requestId}] POST /mcp START - method: ${mcpMethod}`, JSON.stringify(incomingHeaders));

  const server = createMcpServer(performRender);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  // Cleanup on response close
  res.on('close', () => {
    console.log(`[MCP] [${requestId}] Response closed`);
    transport.close().catch(err => console.error(`[MCP] [${requestId}] Transport close error:`, err.message));
    server.close().catch(err => console.error(`[MCP] [${requestId}] Server close error:`, err.message));
  });

  try {
    console.log(`[MCP] [${requestId}] Connecting transport...`);
    await server.connect(transport);

    console.log(`[MCP] [${requestId}] Handling request with body:`, req.body ? `${mcpMethod} message` : 'empty');
    await transport.handleRequest(req, res, req.body);

    console.log(`[MCP] [${requestId}] POST /mcp completed with status ${res.statusCode}`);
  } catch (error) {
    console.error(`[MCP] [${requestId}] Error:`, error.message);
    console.error(`[MCP] [${requestId}] Stack:`, error.stack);

    if (!res.headersSent) {
      console.log(`[MCP] [${requestId}] Sending 500 error response`);
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: error.message
        }
      });
    } else {
      console.log(`[MCP] [${requestId}] Headers already sent, cannot send error response`);
    }
  }
});

// MCP Handler - GET returns 405 (no long-lived SSE stream)
app.get('/mcp', (req, res) => {
  console.log(`[MCP] GET /mcp - returning 405 Method Not Allowed (stateless mode)`);
  res.status(405).set('Allow', 'POST').json({
    error: 'Method Not Allowed',
    message: 'Use POST for MCP requests (stateless Streamable HTTP)'
  });
});

// MCP Handler - DELETE returns 405
app.delete('/mcp', (req, res) => {
  console.log(`[MCP] DELETE /mcp - returning 405 Method Not Allowed`);
  res.status(405).set('Allow', 'POST').json({
    error: 'Method Not Allowed'
  });
});

// Diagnostic endpoint to verify MCP configuration
app.get('/mcp-debug', (req, res) => {
  res.json({
    status: 'ok',
    transport: 'streamable-http',
    protocol: '2024-11-05',
    auth: 'none',
    authHeaders: 'none - no WWW-Authenticate sent',
    tools: [
      'check_renderer_health',
      'render_podtoonz_video'
    ],
    endpoints: {
      health: 'GET /health',
      mcp: 'POST /mcp (JSON-RPC 2.0)',
      render: 'POST /render (video rendering)'
    },
    cors: {
      allowOrigin: '*',
      allowMethods: 'GET, POST, OPTIONS, PUT, DELETE',
      allowHeaders: 'Origin, X-Requested-With, Content-Type, Accept, MCP-Protocol-Version'
    },
    diagnostic: {
      port: PORT,
      environment: 'production',
      timestamp: new Date().toISOString()
    }
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`PodToonz Renderer listening on 0.0.0.0:${PORT}`);
  console.log(`MCP endpoint: https://podtoonz-renderer-production.up.railway.app/mcp`);
  console.log(`Health check: https://podtoonz-renderer-production.up.railway.app/health`);
  console.log(`REST API: POST /render (no auth required)`);
});
